import { describe, expect, it } from 'vitest';

import { publicErrorMessage, serializeError } from '../src/utils/serialize-error.js';

describe('serializeError', () => {
  it('keeps name, message and stack for a real Error', () => {
    const result = serializeError(new TypeError('bad thing'));

    expect(result.name).toBe('TypeError');
    expect(result.message).toBe('bad thing');
    expect(result.stack).toContain('TypeError');
  });

  it('captures code and statusCode from a Fastify error', () => {
    const error = Object.assign(new Error('serialize failed'), {
      code: 'FST_ERR_RESPONSE_SERIALIZATION',
      statusCode: 500,
    });

    expect(serializeError(error)).toMatchObject({
      code: 'FST_ERR_RESPONSE_SERIALIZATION',
      statusCode: 500,
    });
  });

  it('captures validation detail', () => {
    const error = Object.assign(new Error('bad body'), {
      validation: [{ message: 'must be a string' }],
      validationContext: 'body',
    });

    expect(serializeError(error).validationContext).toBe('body');
  });

  it('unwraps a cause, which carries the real reason', () => {
    const error = new Error('outer', { cause: new Error('the actual problem') });

    expect(serializeError(error).cause?.message).toBe('the actual problem');
  });

  it('handles a thrown string instead of yielding one character', () => {
    // `("r").message` is undefined — this is the bug that logged err: "r".
    const result = serializeError('r');

    expect(result.name).toBe('ThrownString');
    expect(result.message).toBe('r');
  });

  it('handles a thrown plain object', () => {
    const result = serializeError({ reason: 'nope' });

    expect(result.name).toBe('ThrownValue');
    expect(result.message).toContain('nope');
  });

  it('handles null and undefined without throwing', () => {
    expect(serializeError(null).name).toBe('ThrownValue');
    expect(serializeError(undefined).name).toBe('ThrownValue');
  });

  it('truncates a huge stack', () => {
    const error = new Error('big');
    error.stack = 'x'.repeat(10_000);

    expect((serializeError(error).stack ?? '').length).toBeLessThanOrEqual(2_000);
  });

  it('always yields non-empty public text', () => {
    for (const thrown of [new Error('boom'), 'oops', {}, null]) {
      expect(publicErrorMessage(thrown).length).toBeGreaterThan(0);
    }
  });
});
