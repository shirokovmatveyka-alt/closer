import Redis from 'ioredis';
import { redisConfig } from './service-config';

type RedisCommand = string | number;

export function createRedis(env: NodeJS.ProcessEnv = process.env, request = fetch) {
  const config = redisConfig(env);
  const tcp = config?.mode === 'rest' ? undefined : new Redis(config?.url ?? 'redis://localhost:6379', {
    maxRetriesPerRequest: 1, lazyConnect: true, commandTimeout: 5000, connectTimeout: 5000,
  });
  tcp?.on('error', () => { /* Requests fail closed while Redis is unavailable. */ });

  async function run<T>(...command: RedisCommand[]): Promise<T> {
    if (tcp) return await tcp.call(String(command[0]), ...command.slice(1)) as T;
    if (config?.mode !== 'rest' || !config.token) throw new Error('Missing Upstash REST configuration');
    const response = await request(config.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Upstash REST request failed (HTTP ${response.status})`);
    const data = await response.json() as { error?: string; result?: T };
    if (data.error || data.result === undefined) throw new Error('Upstash REST command failed');
    return data.result;
  }

  return {
    ping: () => run<string>('PING'),
    get: (key: string) => run<string | null>('GET', key),
    set: (key: string, value: string, expiry: 'EX', seconds: number, condition?: 'NX') =>
      run<'OK' | null>('SET', key, value, expiry, seconds, ...(condition ? [condition] : [])),
    del: (key: string) => run<number>('DEL', key),
    eval: (script: string, keys: number, ...args: RedisCommand[]) => run<number>('EVAL', script, keys, ...args),
    disconnect: () => tcp?.disconnect(),
  };
}
