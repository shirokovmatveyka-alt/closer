import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type NextFunction, type Request, type Response } from 'express';
import { resolve } from 'node:path';
import helmet from 'helmet';
import { PublicController, ApiController, AdminController } from './controller';
import { db, redis } from './db';
import { allowedChat } from './chat';
import { cleanupMedia, prepareStorage } from './media';
import { initCatalog } from './profiles';
import { realtime } from './realtime';
import { launchBot } from './bot';

@Module({ controllers: [PublicController, ApiController, AdminController] })
class AppModule {}

async function main() {
  const isProduction = process.env.NODE_ENV === 'production';
  if (isProduction && (process.env.DEV_AUTH === 'true' || !process.env.BOT_TOKEN || !process.env.BOT_USERNAME || !process.env.APP_URL?.startsWith('https://'))) {
    throw new Error('Production requires HTTPS, Telegram bot configuration and disabled DEV_AUTH');
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['log', 'error', 'warn'] });
  app.set('trust proxy', isProduction ? 1 : false);
  app.use(helmet({ contentSecurityPolicy: false, strictTransportSecurity: isProduction }));
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('origin');
    const expected = new URL(process.env.APP_URL ?? 'http://localhost:3000').origin;
    const developmentOrigin = !isProduction && origin && req.get('host') === origin.split('://').at(-1);
    const write = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    if (write && (isProduction || origin) && origin !== expected && !developmentOrigin) {
      return res.status(403).json({ message: 'Источник запроса недоступен' });
    }
    next();
  });
  if (process.env.CLOSER_WEB_ROOT) {
    const webRoot = resolve(process.env.CLOSER_WEB_ROOT);
    const origin = new URL(process.env.APP_URL ?? 'http://localhost:3000');
    const webSocket = origin.protocol === 'https:' ? `wss://${origin.host}` : `ws://${origin.host}`;
    const http = app.getHttpAdapter().getInstance() as express.Express;
    http.get(['/','/admin'], (_req, res, next) => {
      res.removeHeader('X-Frame-Options');
      res.set('Content-Security-Policy', [
        "default-src 'self'", "script-src 'self' https://telegram.org", "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:", "font-src 'self'", `connect-src 'self' ${webSocket}`,
        "object-src 'none'", "base-uri 'self'", "form-action 'self'",
        "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",
      ].join('; '));
      res.sendFile('index.html', { root: webRoot, dotfiles: 'deny' }, err => { if (err) next(err); });
    });
    http.use('/assets', express.static(resolve(webRoot, 'assets'), {
      index: false, immutable: true, maxAge: '1y', fallthrough: true,
    }));
    http.use(express.static(webRoot, { index: false, redirect: false, dotfiles: 'deny' }));
  }
  await redis.connect();
  await db.$connect();
  if (isProduction && await db.user.count({ where: { isTest: true } })) {
    throw new Error('Production requires a database without local test accounts');
  }
  await initCatalog();
  await prepareStorage();
  realtime(app.getHttpServer(), async (id, cid) => (await allowedChat(db, id, cid)).peerId);
  await app.listen(Number(process.env.PORT ?? 4000), '0.0.0.0');
  const stopBot = launchBot();
  const maintenance = setInterval(async () => {
    try {
      await cleanupMedia();
      await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
      await db.notification.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } });
    } catch {
      console.error('Maintenance job failed');
    }
  }, 60000);
  maintenance.unref();
  const stop = async () => {
    clearInterval(maintenance);
    stopBot();
    await db.$disconnect();
    redis.disconnect();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
void main().catch(error => { console.error(error instanceof Error ? error.message : 'Startup failed'); process.exit(1); });
