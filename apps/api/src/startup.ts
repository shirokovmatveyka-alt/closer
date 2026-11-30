import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export function configureHosting(env: NodeJS.ProcessEnv = process.env) {
  const token = env.BOT_TOKEN?.trim() || env.TELEGRAM_BOT_TOKEN?.trim() || env.API_TOKEN?.trim();
  if (token) env.BOT_TOKEN = token;
  const current = env.APP_URL?.trim();
  const platformDomain = env.CLOSER_MIGRATE_ON_START === 'true' ? env.DOMAIN?.trim() : undefined;
  const candidate = current && !/^https:\/\/your-host\.bothost\.tech\/?$/i.test(current) ? current : platformDomain;
  if (!candidate) { delete env.APP_URL; return; }
  try {
    const url = new URL(candidate.includes('://') ? candidate : `https://${candidate}`);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) {
      env.APP_URL = url.origin;
      return;
    }
  } catch {
    // An invalid value must not be used to configure the Telegram button.
  }
  delete env.APP_URL;
}

export function startupProblem(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== 'production') return null;
  if (env.DEV_AUTH === 'true') return 'DEV_AUTH';
  if (!env.BOT_TOKEN?.trim()) return 'BOT_TOKEN';
  if (!env.APP_URL?.startsWith('https://') || /^https:\/\/your-host\.bothost\.tech$/i.test(env.APP_URL)) return 'APP_URL';
  if (!env.DATABASE_URL) return 'DATABASE_URL';
  if (!env.REDIS_URL) return 'REDIS_URL';
  if (!env.S3_BUCKET) return 'S3_BUCKET';
  return null;
}

export async function migrateOnStart() {
  await promisify(execFile)('./node_modules/.bin/prisma', ['migrate', 'deploy'], { timeout: 90_000 });
}
