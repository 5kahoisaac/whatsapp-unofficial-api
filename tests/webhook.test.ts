import { describe, expect, it } from 'vitest';

import { signPayload, verifySignature } from '../src/events/webhook.js';

const SECRET = 'shhh-webhook-secret';

describe('webhook signature', () => {
  it('produces a sha256-prefixed hex digest', () => {
    expect(signPayload('{"a":1}', SECRET)).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it('verifies a signature it produced', () => {
    const body = '{"event":"message.received"}';

    expect(verifySignature(body, SECRET, signPayload(body, SECRET))).toBe(true);
  });

  it('rejects a body that was tampered with', () => {
    const signature = signPayload('{"amount":1}', SECRET);

    expect(verifySignature('{"amount":1000}', SECRET, signature)).toBe(false);
  });

  it('rejects a signature made with a different secret', () => {
    const body = '{"a":1}';

    expect(verifySignature(body, SECRET, signPayload(body, 'wrong-secret'))).toBe(false);
  });

  it('rejects a malformed signature without throwing', () => {
    expect(verifySignature('{"a":1}', SECRET, 'garbage')).toBe(false);
  });

  it('is stable for the same input', () => {
    expect(signPayload('{"a":1}', SECRET)).toBe(signPayload('{"a":1}', SECRET));
  });
});
