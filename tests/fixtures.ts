import { createHmac, randomInt } from 'node:crypto';

export const fixtureToken = '123456:integration-only-secret';
export function signedInitData(user: Record<string, unknown>, authTime = Date.now(), token = fixtureToken) {
  const parameters = {
    auth_date: String(Math.floor(authTime / 1000)),
    query_id: String(randomInt(1, 2 ** 45)),
    user: JSON.stringify(user),
  };
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  const signature = createHmac('sha256', key).update(Object.entries(parameters).map(([k, v]) => `${k}=${v}`).join('\n')).digest('hex');
  return new URLSearchParams({ ...parameters, hash: signature }).toString();
}
