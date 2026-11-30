import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import helmet from 'helmet';
import { PublicController, ApiController, AdminController } from './controller';
import { db, redis } from './db';
import { allowedChat } from './chat';
import { cleanupMedia, prepareStorage } from './media';
import { initCatalog } from './profiles';
import { realtime } from './realtime';
import { launchBot } from './bot';
import { deliverSupportMail } from './support';
import { configureHosting, migrateOnStart, postgresProblem, startupProblem } from './startup';

@Module({ controllers: [PublicController, ApiController, AdminController] })
class AppModule {}

async function main() {
  const isProduction = process.env.NODE_ENV === 'production';
  configureHosting();
  const hosted = process.env.CLOSER_MIGRATE_ON_START === 'true';
  const configProblem = startupProblem();
  if (isProduction && process.env.DEV_AUTH === 'true') throw new Error('Production requires disabled DEV_AUTH');
  if (configProblem && !hosted) throw new Error(`Missing or invalid production configuration: ${configProblem}`);
  let problem: string | null = configProblem ?? 'startup';
  let telegramProblem: string | null = isProduction && hosted ? 'Telegram' : null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let migrationsApplied = !hosted;
  let stopping = false;
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['log', 'error', 'warn'] });
  app.set('trust proxy', isProduction ? 1 : false);
  app.use(helmet({ contentSecurityPolicy: false, strictTransportSecurity: isProduction }));
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.set('Cache-Control', 'no-store');
    if (hosted && req.path === '/health') req.url = '/api/health';
    if (hosted && req.path === '/api/health' && (problem || telegramProblem)) {
      return res.status(503).json({ status: 'starting', waitingFor: problem ?? telegramProblem });
    }
    if (hosted && problem && (req.path === '/api' || req.path.startsWith('/api/')) && req.path !== '/api/legal') {
      return res.status(503).json({ message: 'Closer запускается. Попробуйте чуть позже.', waitingFor: problem });
    }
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
  async function initialize() {
    if (configProblem) {
      console.error(`Closer is waiting for valid configuration: ${configProblem}`);
      return;
    }
    try {
      problem = 'PostgreSQL';
      if (!migrationsApplied) {
        await migrateOnStart();
        migrationsApplied = true;
      }
      await db.$connect();
      if (isProduction && await db.user.count({ where: { isTest: true } })) {
        problem = 'production_database_contains_test_accounts';
        throw new Error('Production requires a database without local test accounts');
      }
      await initCatalog();
      problem = 'Redis';
      await redis.ping();
      await redis.set(`closer:startup:${randomUUID()}`, '1', 'EX', 10);
      problem = 'S3';
      await prepareStorage();
      problem = null;
      console.info('Closer API is ready');
    } catch (error) {
      if (!hosted) throw error;
      if (problem === 'PostgreSQL') problem = postgresProblem(error, !migrationsApplied);
      if (problem === 'S3') {
        const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
        if (status === 404) problem = 'S3_BUCKET';
        if (status === 401 || status === 403) problem = 'S3_CREDENTIALS';
      }
      console.error(`Closer is waiting for ${problem}`);
      if (!stopping) retry = setTimeout(() => { void initialize(); }, 15_000);
    }
  }
  if (!hosted) await initialize();
  realtime(app.getHttpServer(), async (id, cid) => (await allowedChat(db, id, cid)).peerId, () => problem === null);
  await app.listen(Number(process.env.PORT ?? 4000), '0.0.0.0');
  const stopBot = launchBot(() => problem, value => { telegramProblem = value; });
  if (hosted) void initialize();
  const maintenance = setInterval(async () => {
    if (problem) return;
    void deliverSupportMail().catch(() => console.error('Closer support mail queue failed'));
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
    stopping = true;
    clearTimeout(retry);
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
