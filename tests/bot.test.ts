import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { Bot } from 'grammy';
import { registerBot, startTelegram } from '../apps/api/src/bot';
import { configureHosting, startupProblem } from '../apps/api/src/startup';

test('Bothost can supply the domain and Telegram token through platform variables', () => {
  const env = {
    NODE_ENV: 'production', CLOSER_MIGRATE_ON_START: 'true', DOMAIN: 'closer.bothost.tech/',
    APP_URL: 'https://YOUR-HOST.bothost.tech', TELEGRAM_BOT_TOKEN: 'fixture-only', DATABASE_URL: 'postgresql://db/closer',
  };
  configureHosting(env);
  assert.equal(env.APP_URL, 'https://closer.bothost.tech');
  assert.equal(startupProblem(env), 'REDIS_URL');
  const invalid = { ...env, APP_URL: 'https://user:secret@closer.bothost.tech' };
  configureHosting(invalid);
  assert.equal(startupProblem(invalid), 'APP_URL');
});

test('Telegram receives /start while Redis is unavailable even if Telegram rejects the menu', async () => {
  const originalUrl = process.env.APP_URL;
  const originalUsername = process.env.BOT_USERNAME;
  process.env.APP_URL = 'https://closer.example.test';
  const identity = {
    id: 10, first_name: 'Closer', is_bot: true as const, username: 'CloserFixtureBot',
    can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false,
    can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false,
    allows_users_to_create_topics: false, can_manage_bots: false, supports_guest_queries: false,
  };
  const bot = new Bot('10:fixture', { botInfo: identity });
  const messages: string[] = [];
  let requestedMenu = false;
  let deliveredUpdate = false;
  bot.api.config.use(async (_previous, method, payload) => {
    switch (method) {
      case 'setChatMenuButton':
        requestedMenu = true;
        return { ok: false as const, error_code: 400, description: 'Bad Request' };
      case 'getUpdates':
        if (deliveredUpdate) {
          await delay(10);
          return { ok: true as const, result: [] };
        }
        deliveredUpdate = true;
        return { ok: true as const, result: [{
          update_id: 100,
          message: {
            message_id: 1, date: 1, chat: { id: 20, type: 'private', first_name: 'Test' },
            from: { id: 20, is_bot: false, first_name: 'Test' }, text: '/start',
            entities: [{ type: 'bot_command', offset: 0, length: 6 }],
          },
        }] };
      case 'sendMessage':
        messages.push(String('text' in payload ? payload.text : ''));
        return { ok: true as const, result: {} };
      default:
        return { ok: true as const, result: true };
    }
  });
  registerBot(bot, () => 'Redis');
  const stop = startTelegram(bot);
  try {
    for (let i = 0; i < 100 && !messages.length; i++) await delay(10);
    assert.equal(requestedMenu, true);
    assert.match(messages[0] ?? '', /Бот Closer на связи.*Redis/);
    assert.equal(process.env.BOT_USERNAME, identity.username);
  } finally {
    await stop();
    if (originalUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalUrl;
    if (originalUsername === undefined) delete process.env.BOT_USERNAME;
    else process.env.BOT_USERNAME = originalUsername;
  }
});
