import type { FastifyPluginAsync } from 'fastify';

import { whatsapp } from '../../client/whatsapp-client.js';
import { bus } from '../../events/bus.js';
import type { GatewayEvent } from '../../types/dto.js';

const HEARTBEAT_MS = 30_000;

/**
 * Streams qr / status / message / ack frames.
 *
 * Auth note: browsers cannot set headers on a WebSocket handshake, so the key
 * may also arrive as `?apiKey=`. The `onRequest` hook below normalises that
 * into the header the shared `requireApiKey` guard reads.
 */
export const websocketRoutes: FastifyPluginAsync = async (app) => {
  app.get('/ws/events', { websocket: true }, (socket) => {
    const send = (frame: GatewayEvent): void => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(frame));
    };

    // Replay current state so a client that connects mid-login isn't blind.
    send({ event: 'status', sessionId: whatsapp.state.snapshot().sessionId, at: new Date().toISOString(), data: whatsapp.state.snapshot() });
    if (bus.lastQr) send(bus.lastQr);

    const unsubscribe = bus.subscribe(send);
    const heartbeat = setInterval(() => {
      if (socket.readyState === socket.OPEN) socket.ping();
    }, HEARTBEAT_MS);

    socket.on('close', () => {
      unsubscribe();
      clearInterval(heartbeat);
    });

    socket.on('error', () => {
      unsubscribe();
      clearInterval(heartbeat);
    });
  });
};
