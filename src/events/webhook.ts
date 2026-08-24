import { createHmac, timingSafeEqual } from 'node:crypto';

import { env } from '../config/env.js';
import { logger } from '../logger.js';
import type { MessageDto } from '../types/dto.js';
import { backoffDelay, sleep } from '../utils/backoff.js';

const webhookLogger = logger.child({ component: 'webhook' });

const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 30_000;

export interface WebhookPayload {
  event: 'message.received';
  sessionId: string;
  at: string;
  data: MessageDto;
}

/**
 * HMAC-SHA256 over the exact bytes we send, so the receiver can verify the
 * request really came from this gateway. Compare with `verifySignature`, never
 * with `===` — a plain compare leaks the secret to a timing attack.
 */
export function signPayload(body: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** Helper for receivers written against this gateway; also used by the tests. */
export function verifySignature(body: string, secret: string, signature: string): boolean {
  const expected = Buffer.from(signPayload(body, secret));
  const provided = Buffer.from(signature);
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

/** 2xx is success. 4xx (except 408/429) is permanent — retrying it is pointless. */
function isRetryable(status: number): boolean {
  if (status >= 200 && status < 300) return false;
  if (status === 408 || status === 429) return true;
  return status >= 500;
}

async function deliver(payload: WebhookPayload): Promise<void> {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'user-agent': 'whatsapp-web-gateway/0.1',
    'x-webhook-event': payload.event,
    'x-webhook-delivery': payload.data.id,
  };

  if (env.WEBHOOK_SECRET) {
    headers['x-webhook-signature'] = signPayload(body, env.WEBHOOK_SECRET);
  }

  for (let attempt = 1; attempt <= env.WEBHOOK_MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(env.WEBHOOK_URL, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(env.WEBHOOK_TIMEOUT_MS),
      });

      if (response.ok) {
        webhookLogger.debug({ messageId: payload.data.id, status: response.status, attempt }, 'webhook delivered');
        return;
      }

      if (!isRetryable(response.status)) {
        webhookLogger.warn(
          { messageId: payload.data.id, status: response.status },
          'webhook rejected permanently, not retrying',
        );
        return;
      }

      webhookLogger.warn(
        { messageId: payload.data.id, status: response.status, attempt },
        'webhook returned a retryable status',
      );
    } catch (error) {
      webhookLogger.warn(
        { messageId: payload.data.id, attempt, err: (error as Error).message },
        'webhook delivery failed',
      );
    }

    if (attempt < env.WEBHOOK_MAX_ATTEMPTS) {
      await sleep(backoffDelay(attempt, RETRY_BASE_MS, RETRY_MAX_MS));
    }
  }

  webhookLogger.error(
    { messageId: payload.data.id, attempts: env.WEBHOOK_MAX_ATTEMPTS },
    'webhook giving up after all attempts',
  );
}

export interface WebhookProbeResult {
  delivered: boolean;
  status: number | null;
  durationMs: number;
  error: string | null;
  signed: boolean;
}

/**
 * Single delivery attempt used by the dashboard's webhook tester.
 *
 * Separate from `deliver` on purpose: no retries, and it reports what happened
 * instead of swallowing it, so a misconfigured endpoint is visible immediately.
 */
export async function probeWebhook(sample: MessageDto): Promise<WebhookProbeResult> {
  const startedAt = Date.now();
  const body = JSON.stringify({
    event: 'message.received',
    sessionId: sample.sessionId,
    at: new Date().toISOString(),
    data: sample,
  } satisfies WebhookPayload);

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'user-agent': 'whatsapp-web-gateway/0.1',
    'x-webhook-event': 'message.received',
    'x-webhook-delivery': sample.id,
    'x-webhook-test': 'true',
  };
  if (env.WEBHOOK_SECRET) headers['x-webhook-signature'] = signPayload(body, env.WEBHOOK_SECRET);

  try {
    const response = await fetch(env.WEBHOOK_URL, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(env.WEBHOOK_TIMEOUT_MS),
    });

    return {
      delivered: response.ok,
      status: response.status,
      durationMs: Date.now() - startedAt,
      error: response.ok ? null : `Endpoint returned ${response.status}`,
      signed: Boolean(env.WEBHOOK_SECRET),
    };
  } catch (error) {
    return {
      delivered: false,
      status: null,
      durationMs: Date.now() - startedAt,
      error: (error as Error).message,
      signed: Boolean(env.WEBHOOK_SECRET),
    };
  }
}

/**
 * Fire-and-forget POST for an inbound message.
 *
 * Deliberately not awaited by the caller: a slow or dead endpoint must never
 * stall message handling or back up the WhatsApp event loop.
 */
export function dispatchMessageWebhook(dto: MessageDto): void {
  if (!env.webhookEnabled) return;
  if (dto.fromMe && !env.WEBHOOK_INCLUDE_OWN_MESSAGES) return;

  const payload: WebhookPayload = {
    event: 'message.received',
    sessionId: dto.sessionId,
    at: new Date().toISOString(),
    data: dto,
  };

  void deliver(payload).catch((error: unknown) => {
    webhookLogger.error({ err: (error as Error).message }, 'unexpected webhook dispatch error');
  });
}
