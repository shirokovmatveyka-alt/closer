import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRedis } from '../apps/api/src/redis';
import { databaseUrl, redisConfig, storageConfig } from '../apps/api/src/service-config';
import { postgresProblem, startupProblem } from '../apps/api/src/startup';

const postgres = 'postgresql://neondb_owner:fixture@ep-example.c-1.us-east-2.aws.neon.tech/neondb?sslmode=require';
const upstash = 'https://closer-example.upstash.io';
const env = {
  NODE_ENV: 'production', BOT_TOKEN: 'fixture', APP_URL: 'https://closer.example.test', DATABASE_URL: postgres,
  REDIS_URL: upstash, UPSTASH_REDIS_REST_TOKEN: 'fixture',
  AWS_ENDPOINT_URL_S3: 'https://br-example.storage.c-1.us-east-2.aws.neon.tech',
  AWS_ACCESS_KEY_ID: 'fixture-id', AWS_SECRET_ACCESS_KEY: 'fixture-secret', AWS_REGION: 'us-east-2',
};

test('startup accepts Neon and Upstash values and rejects misplaced credentials', () => {
  assert.equal(databaseUrl({ DATABASE_URL: `psql '${postgres}'` }), postgres);
  assert.equal(databaseUrl({ DATABASE_URL: 'https://example.test/neondb/rest/v1' }), undefined);
  assert.equal(startupProblem(env), null);
  assert.equal(startupProblem({ ...env, DATABASE_URL: postgres.replace('neondb_owner', 'authenticator') }), 'PostgreSQLRole');
  assert.equal(startupProblem({ ...env, S3_BUCKET: 'nak_live_fixture' }), 'S3_BUCKET');
  assert.equal(startupProblem({ ...env, AWS_ACCESS_KEY_ID: '' }), 'S3_CREDENTIALS');
  assert.equal(storageConfig(env).bucket, 'uploads');
  assert.equal(storageConfig({ ...env, S3_BUCKET: 'assets' }).bucket, 'assets');
  assert.equal(startupProblem({ ...env, UPSTASH_REDIS_REST_TOKEN: '' }), 'UPSTASH_REDIS_REST_TOKEN');
  assert.equal(redisConfig({ ...env, REDIS_URL: '', UPSTASH_REDIS_REST_URL: upstash })?.mode, 'rest');
  assert.equal(redisConfig({ ...env, REDIS_URL: 'rediss://default:fixture@closer-example.upstash.io:6379' })?.mode, 'tcp');
  assert.equal(redisConfig({ REDIS_URL: 'https://other.example.test' }), undefined);
});

test('PostgreSQL diagnostics classify known errors without disclosing connection details', () => {
  assert.equal(postgresProblem({ stderr: 'Error: P1000: Authentication failed' }, true), 'PostgreSQLAuth');
  assert.equal(postgresProblem({ stderr: 'Error: P3018\nDatabase error code: 42501' }, true), 'PostgreSQLRole');
  assert.equal(postgresProblem({ stderr: 'Error: P1001: Cannot reach database' }, true), 'PostgreSQL');
  assert.equal(postgresProblem({ stderr: 'Error: P3009' }, true), 'PostgreSQLMigration');
});

test('Upstash REST sends Redis commands unchanged and propagates failures', async () => {
  const commands: unknown[] = [];
  const values = ['PONG', '{"catalog":[]}', 'OK', null, 1, 2];
  const request: typeof fetch = async (url, options) => {
    assert.equal(url, upstash);
    assert.equal(options?.method, 'POST');
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture');
    assert.equal(options.redirect, 'error');
    commands.push(JSON.parse(String(options.body)));
    return values.length ? Response.json({ result: values.shift() }) : Response.json({ error: 'redacted' });
  };
  const redis = createRedis(env, request);
  assert.equal(await redis.ping(), 'PONG');
  assert.equal(await redis.get('catalog'), '{"catalog":[]}');
  assert.equal(await redis.set('replay', '1', 'EX', 120, 'NX'), 'OK');
  assert.equal(await redis.set('replay', '1', 'EX', 120, 'NX'), null);
  assert.equal(await redis.del('catalog'), 1);
  assert.equal(await redis.eval('return 2', 0), 2);
  await assert.rejects(redis.get('error'), /Upstash REST command failed/);
  assert.deepEqual(commands, [
    ['PING'], ['GET', 'catalog'], ['SET', 'replay', '1', 'EX', 120, 'NX'],
    ['SET', 'replay', '1', 'EX', 120, 'NX'], ['DEL', 'catalog'], ['EVAL', 'return 2', 0], ['GET', 'error'],
  ]);
  redis.disconnect();
});
