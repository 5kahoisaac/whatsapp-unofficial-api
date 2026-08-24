#!/usr/bin/env node
/**
 * Minimal webhook receiver. Verifies the signature, then prints the message.
 *
 *   WEBHOOK_SECRET=... node examples/webhook-receiver.mjs
 *
 * Then point the gateway at it:
 *   WEBHOOK_URL=http://localhost:4000/hook
 *   WEBHOOK_SECRET=<same secret>
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 4000);
const SECRET = process.env.WEBHOOK_SECRET ?? '';

function isSignatureValid(body, signature) {
  if (!SECRET) return true; // no secret configured: nothing to verify
  const expected = Buffer.from(`sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`);
  const provided = Buffer.from(signature ?? '');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

createServer((req, res) => {
  if (req.method !== 'POST') {
    res.writeHead(405).end();
    return;
  }

  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');

    // Verify before parsing — the signature covers the raw bytes.
    if (!isSignatureValid(body, req.headers['x-webhook-signature'])) {
      console.error('rejected: bad signature');
      res.writeHead(401).end();
      return;
    }

    const { data } = JSON.parse(body);
    const text = data.body ?? data.caption ?? `[${data.type}]`;
    console.log(`${data.chatId} ${data.type}: ${text}`);
    if (data.media?.url) console.log(`  media: ${data.media.url} (${data.media.mimetype})`);

    // Reply 2xx promptly; the gateway retries on 5xx/408/429.
    res.writeHead(204).end();
  });
}).listen(PORT, () => console.log(`webhook receiver on http://localhost:${PORT}/hook`));
