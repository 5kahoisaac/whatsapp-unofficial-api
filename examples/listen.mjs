#!/usr/bin/env node
/**
 * Stream live gateway events over WebSocket.
 *   API_KEY=... node examples/listen.mjs
 *
 * Node 22+ has a global WebSocket, so this needs no dependencies.
 */
const base = process.env.BASE ?? 'http://localhost:3000';
const apiKey = process.env.API_KEY;

if (!apiKey) {
  console.error('set API_KEY');
  process.exit(1);
}

// Browsers cannot set headers on a WS handshake, so the gateway also accepts ?apiKey=.
const url = `${base.replace(/^http/, 'ws')}/ws/events?apiKey=${encodeURIComponent(apiKey)}`;
const socket = new WebSocket(url);

socket.addEventListener('open', () => console.log(`connected to ${base}`));
socket.addEventListener('close', () => console.log('disconnected'));
socket.addEventListener('error', (event) => console.error('socket error', event.message ?? event));

socket.addEventListener('message', (event) => {
  const frame = JSON.parse(event.data);

  switch (frame.event) {
    case 'qr':
      console.log(`[qr] attempt ${frame.data.attempt} — scan it, or GET /session/qr?format=png`);
      break;
    case 'status':
      console.log(`[status] ${frame.data.status}`);
      break;
    case 'message':
      console.log(`[in ] ${frame.data.chatId} ${frame.data.type}: ${frame.data.body ?? frame.data.caption ?? ''}`);
      break;
    case 'message_create':
      console.log(`[out] ${frame.data.chatId} ${frame.data.type}: ${frame.data.body ?? ''}`);
      break;
    case 'message_ack':
      console.log(`[ack] ${frame.data.messageId} → ${frame.data.ack}`);
      break;
    default:
      console.log(`[${frame.event}]`, frame.data);
  }
});
