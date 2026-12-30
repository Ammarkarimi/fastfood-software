/*
 * The live channel: tells a shop's billing computer to ask the server now, instead of it asking all the time.
 *
 *   GET  /<room>  (WebSocket)  the billing computer keeps this open
 *   POST /<room>               the server calls this when there is something to ask for
 *
 * Only the word "look" is passed on. A room is a long random name made by the server for each shop
 * (sync/<CODE>/ask.json); no shop name, licence code or bill comes here. Nothing is stored. While nobody
 * sends anything the room sleeps with its connections open, which costs nothing.
 */
import { DurableObject } from 'cloudflare:workers';

const MAX = 20; // connections in one room; the oldest is closed

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // the shop app's "are you there?", answered without waking the room
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const open = this.ctx.getWebSockets();
    if (request.method === 'POST') {
      let sent = 0;
      for (const ws of open) try { ws.send('look'); sent++; } catch (e) { /* just closed */ }
      return Response.json({ ok: true, sent });
    }
    for (const ws of open.slice(0, Math.max(0, open.length - MAX + 1))) try { ws.close(1000, 'Too many'); } catch (e) { /* closed */ }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage() { /* the app says nothing but "ping" */ }
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch (e) { /* closed */ } }
}

export default {
  async fetch(request, env) {
    const m = /^\/([A-Za-z0-9_-]{43})$/.exec(new URL(request.url).pathname);
    const joins = request.method === 'GET' && request.headers.get('Upgrade') === 'websocket';
    if (!m || !(joins || request.method === 'POST')) return new Response('Not found', { status: 404 });
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(request);
  }
};
