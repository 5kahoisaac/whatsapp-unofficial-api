import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { buildServer } from './api/server.js';
import { whatsapp } from './client/whatsapp-client.js';
import { env } from './config/env.js';
import { registerMessageHandlers } from './events/handlers.js';
import { logger } from './logger.js';
import { setMediaDownloader, sweepExpiredMedia } from './utils/media.js';

const MEDIA_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

async function main(): Promise<void> {
  logger.warn(
    'Unofficial WhatsApp Web client. This violates WhatsApp Terms of Service and can get the ' +
      'linked account banned. Personal / low-volume / testing use only.',
  );

  await mkdir(path.resolve(env.MEDIA_PATH), { recursive: true });
  await mkdir(path.resolve(env.SESSION_PATH), { recursive: true });

  // Listeners are attached to every client instance, including ones created by
  // a reconnect — so registration happens before the first `start()`.
  whatsapp.onClientCreated(registerMessageHandlers);

  // The media layer downloads through the client, but cannot import it without
  // closing an import cycle — wire it up here instead.
  setMediaDownloader((messageId) => whatsapp.downloadMediaById(messageId));

  const app = await buildServer();
  await app.listen({ port: env.PORT, host: env.HOST });
  logger.info({ port: env.PORT, docs: `http://localhost:${env.PORT}/docs` }, 'HTTP server listening');

  // Boot the browser after the server is up, so /health and /session/qr are
  // reachable while the QR is still being generated.
  void whatsapp.start();

  const sweep = setInterval(() => void sweepExpiredMedia(), MEDIA_SWEEP_INTERVAL_MS);
  sweep.unref();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    clearInterval(sweep);

    try {
      await app.close();
      await whatsapp.shutdown();
      logger.info('shutdown complete');
      process.exit(0);
    } catch (error) {
      logger.error({ err: (error as Error).message }, 'error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason instanceof Error ? reason.message : String(reason) }, 'unhandled rejection');
  });
}

main().catch((error) => {
  logger.fatal({ err: (error as Error).message }, 'failed to start');
  process.exit(1);
});
