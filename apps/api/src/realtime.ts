import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { limit } from './db';
import { authenticate, tokenFromCookie } from './session';

let io: Server | undefined;
export function emitUser(id: string, event: string, value?: unknown) {
  io?.to(`user:${id}`).emit(event, value);
}
export function revokeSockets(id: string) {
  io?.in(`user:${id}`).disconnectSockets(true);
}
export function realtime(http: HttpServer, allowTyping: (id: string, conversationId: string) => Promise<string>, ready: () => boolean) {
  io = new Server(http, {
    maxHttpBufferSize: 2048,
    allowRequest: (req, done) => {
      const origin = req.headers.origin;
      const expected = new URL(process.env.APP_URL ?? 'http://localhost:3000').origin;
      const sameDevelopmentHost = process.env.NODE_ENV !== 'production' && origin?.split('://').at(-1) === req.headers.host;
      done(null, ready() && (!origin || origin === expected || sameDevelopmentHost));
    },
  });
  io.use(async (socket, next) => {
    try {
      const token = tokenFromCookie(socket.request.headers.cookie);
      const actor = await authenticate(token);
      socket.data.id = actor.id;
      socket.data.token = token;
      next();
    } catch {
      next(new Error('AUTH_REQUIRED'));
    }
  });
  io.on('connection', socket => {
    const id = socket.data.id as string;
    void socket.join(`user:${id}`);
    const check = setInterval(() => {
      void authenticate(socket.data.token).catch(() => socket.disconnect(true));
    }, 60000);
    check.unref();
    socket.on('disconnect', () => clearInterval(check));
    socket.on('typing', async (value: unknown) => {
      if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/i.test(value)) return;
      try {
        await authenticate(socket.data.token);
        await limit(`typing:${id}`, 50, 60);
        const peer = await allowTyping(id, value);
        emitUser(peer, 'typing', { conversationId: value, userId: id });
      } catch {
        return;
      }
    });
  });
}
