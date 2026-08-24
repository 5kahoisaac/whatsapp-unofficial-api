import { z } from 'zod';

/** Every response uses the same envelope. See rules/common/patterns.md. */
export interface ApiResponse<T> {
  success: boolean;
  data: T | null;
  error: string | null;
  meta?: Record<string, unknown>;
}

export function ok<T>(data: T, meta?: Record<string, unknown>): ApiResponse<T> {
  return meta ? { success: true, data, error: null, meta } : { success: true, data, error: null };
}

export function fail(error: string): ApiResponse<never> {
  return { success: false, data: null, error };
}

export const errorResponseSchema = z.object({
  success: z.literal(false),
  data: z.null(),
  error: z.string(),
});

export function envelope<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    success: z.literal(true),
    data: dataSchema,
    error: z.null(),
    meta: z.record(z.string(), z.unknown()).optional(),
  });
}
