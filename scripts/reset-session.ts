/**
 * Force-destroy the stored WhatsApp session. The next start shows a fresh QR.
 * Run with: npm run session:reset
 *
 * Deliberately standalone — it must work when the service refuses to boot.
 */
import { rm } from 'node:fs/promises';
import path from 'node:path';

const sessionPath = path.resolve(process.env.SESSION_PATH ?? './.wwebjs_auth');
const cachePath = path.resolve('./.wwebjs_cache');

async function main(): Promise<void> {
  for (const target of [sessionPath, cachePath]) {
    await rm(target, { recursive: true, force: true });
    console.log(`removed ${target}`);
  }
  console.log('\nSession reset. Start the service and scan the new QR code.');
}

main().catch((error: unknown) => {
  console.error('reset failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
