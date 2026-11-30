export function databaseUrl(env: NodeJS.ProcessEnv = process.env) {
  const value = [env.DATABASE_URL, env.POSTGRES_URL, env.POSTGRES_URL_NON_POOLING, env.DATABASE_URL_UNPOOLED]
    .find(candidate => candidate?.trim());
  if (!value) return undefined;
  const connection = value.trim()
    .replace(/^(?:export\s+)?DATABASE_URL\s*=\s*|^psql\s+/i, '').trim()
    .replace(/^(["'])(.*)\1$/, '$2').trim();
  if (/\s/.test(connection)) return undefined;
  try {
    const url = new URL(connection);
    if (['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname && !url.hash) return connection;
  } catch {
    // Configuration diagnostics never include the supplied credentials.
  }
  return undefined;
}

export function redisConfig(env: NodeJS.ProcessEnv = process.env) {
  const value = env.REDIS_URL?.trim();
  if (value && /^rediss?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname && !url.hash && !/\s/.test(value)) return { mode: 'tcp' as const, url: value };
    } catch { /* Invalid TCP configuration. */ }
  }

  const candidate = env.UPSTASH_REDIS_REST_URL?.trim() || value;
  if (candidate) {
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' && url.hostname.endsWith('.upstash.io') &&
        !url.username && !url.password && !url.search && !url.hash && url.pathname === '/') {
        return { mode: 'rest' as const, url: url.origin, token: env.UPSTASH_REDIS_REST_TOKEN?.trim() || undefined };
      }
    } catch { /* Invalid REST configuration. */ }
  }
  return undefined;
}

export function storageConfig(env: NodeJS.ProcessEnv = process.env) {
  const endpoint = env.S3_ENDPOINT?.trim() || env.AWS_ENDPOINT_URL_S3?.trim();
  let neon = false;
  try {
    const url = endpoint ? new URL(endpoint) : undefined;
    neon = Boolean(url && url.protocol === 'https:' && (url.hostname.endsWith('.neon.tech') || url.hostname.endsWith('.neon.com')));
  } catch {
    // The client reports an invalid endpoint during its readiness check.
  }
  const accessKeyId = env.S3_ACCESS_KEY_ID || (neon ? env.AWS_ACCESS_KEY_ID : undefined);
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY || (neon ? env.AWS_SECRET_ACCESS_KEY : undefined);
  return {
    endpoint,
    bucket: env.S3_BUCKET?.trim() || (neon ? 'uploads' : undefined),
    region: env.S3_REGION?.trim() || env.AWS_REGION?.trim() || 'us-east-1',
    pathStyle: neon || env.S3_PATH_STYLE === 'true',
    credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
    neon,
  };
}
