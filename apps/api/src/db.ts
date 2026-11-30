import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import Redis from 'ioredis';
import { HttpException } from '@nestjs/common';

export const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
export const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: 1, lazyConnect: true });
redis.on('error', () => { /* Requests fail closed while Redis is unavailable. */ });
export type Db = Prisma.TransactionClient;

export async function limit(key: string, capacity: number, seconds: number) {
  const count = await redis.eval(
    "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
    1, `closer:limit:${key}`, seconds,
  );
  if (Number(count) > capacity) throw new HttpException('Слишком много действий. Попробуйте немного позже', 429);
}

export async function lock(tx: Db, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export async function lockPair(tx: Db, a: string, b: string) {
  await lock(tx, [a, b].sort().join(':'));
}

export const localAuth = process.env.NODE_ENV !== 'production' && process.env.DEV_AUTH === 'true';
