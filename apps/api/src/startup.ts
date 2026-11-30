import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { databaseUrl, redisConfig, storageConfig } from './service-config';

export function configureHosting(env: NodeJS.ProcessEnv = process.env) {
  const connection = databaseUrl(env);
  if (connection) env.DATABASE_URL = connection;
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
  const connection = databaseUrl(env);
  if (!connection) return env.DATABASE_URL?.trim() ? 'DATABASE_URL_INVALID' : 'DATABASE_URL';
  const postgres = new URL(connection);
  if (postgres.username === 'authenticator' && postgres.hostname.endsWith('.neon.tech')) return 'PostgreSQLRole';
  const redis = redisConfig(env);
  if (!redis) return env.REDIS_URL?.trim() || env.UPSTASH_REDIS_REST_URL?.trim() ? 'REDIS_URL_INVALID' : 'REDIS_URL';
  if (redis.mode === 'rest' && !redis.token) return 'UPSTASH_REDIS_REST_TOKEN';
  const storage = storageConfig(env);
  if (!storage.bucket || /^na[ks]_live_/i.test(storage.bucket)) return 'S3_BUCKET';
  if (storage.neon && !storage.credentials) return 'S3_CREDENTIALS';
  return null;
}

export async function migrateOnStart() {
  await promisify(execFile)('./node_modules/.bin/prisma', ['migrate', 'deploy'], { timeout: 90_000 });
}

export function postgresProblem(error: unknown, migrating: boolean) {
  const { code, stderr } = (error ?? {}) as { code?: string; stderr?: string };
  const diagnostic = [code, stderr].join(' ');
  if (/\b(P1000|28P01|28000)\b/.test(diagnostic)) return 'PostgreSQLAuth';
  if (/\b(P1010|42501)\b/.test(diagnostic)) return 'PostgreSQLRole';
  if (/\b(P1001|P1002|P1011|ECONNREFUSED|ETIMEDOUT|ENOTFOUND)\b/.test(diagnostic)) return 'PostgreSQL';
  return migrating ? 'PostgreSQLMigration' : 'PostgreSQL';
}
