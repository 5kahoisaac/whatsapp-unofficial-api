/**
 * Turn anything thrown into a loggable object.
 *
 * `error.message` alone is not enough: Fastify's serializer can throw a plain
 * string or a validation object, and reading `.message` off a string yields
 * `undefined` — or, if something indexes it, a single character. Logging
 * `err: "r"` is what that looks like, and it says nothing about the fault.
 */
export interface SerializedError {
  name: string;
  message: string;
  code?: string;
  statusCode?: number;
  stack?: string;
  /** Fastify request-validation detail, when present. */
  validation?: unknown;
  validationContext?: string;
  /** Whatever was thrown, when it was not an Error at all. */
  raw?: string;
  cause?: SerializedError;
}

const MAX_STACK = 2_000;
const MAX_RAW = 1_000;

export function serializeError(error: unknown, depth = 0): SerializedError {
  if (error instanceof Error) {
    const candidate = error as Error & {
      code?: string;
      statusCode?: number;
      validation?: unknown;
      validationContext?: string;
    };

    return {
      name: candidate.name,
      message: candidate.message,
      ...(candidate.code ? { code: candidate.code } : {}),
      ...(candidate.statusCode ? { statusCode: candidate.statusCode } : {}),
      ...(candidate.validation ? { validation: candidate.validation } : {}),
      ...(candidate.validationContext ? { validationContext: candidate.validationContext } : {}),
      ...(candidate.stack ? { stack: candidate.stack.slice(0, MAX_STACK) } : {}),
      // A serialization failure usually carries the real reason in `cause`.
      ...(depth < 2 && candidate.cause ? { cause: serializeError(candidate.cause, depth + 1) } : {}),
    };
  }

  if (typeof error === 'string') {
    return { name: 'ThrownString', message: error.slice(0, MAX_RAW) };
  }

  let raw: string;
  try {
    raw = JSON.stringify(error) ?? String(error);
  } catch {
    raw = String(error);
  }

  return {
    name: 'ThrownValue',
    message: raw.slice(0, MAX_RAW),
    raw: raw.slice(0, MAX_RAW),
  };
}

/** Short, user-safe text for an error response body. */
export function publicErrorMessage(error: unknown): string {
  const serialized = serializeError(error);
  return serialized.message || serialized.name;
}
