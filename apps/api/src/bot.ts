import { Bot, GrammyError, InlineKeyboard, type Context } from 'grammy';
import brand from '../../../config/brand.json';
import { rules } from '../../../config/catalog';
import { db } from './db';
import { isBanned } from './security';
import { isAdminOwner } from './session';

const appUrl = () => (process.env.APP_URL ?? '').replace(/\/$/, '');
function deepLink(route: string) {
  const username = process.env.BOT_USERNAME;
  const shortName = process.env.BOT_APP_SHORT_NAME;
  return username
    ? `https://t.me/${username}${shortName ? `/${shortName}` : ''}?startapp=${encodeURIComponent(route)}`
    : `${appUrl()}/?section=${encodeURIComponent(route)}`;
}
const routeButton = (label: string, route: string) => new InlineKeyboard().url(label, deepLink(route));

async function grant(ctx: Context) {
  if (ctx.chat?.type !== 'private' || !ctx.from) return false;
  const identity = ctx.from;
  const data = { firstName: identity.first_name, lastName: identity.last_name ?? '',
    telegramUsername: identity.username ?? null, locale: identity.language_code ?? 'ru', canMessage: true };
  await db.user.upsert({
    where: { telegramId: BigInt(identity.id) },
    create: { telegramId: BigInt(identity.id), ...data, settings: { create: { notifications: [] } } },
    update: data,
  });
  return true;
}

const commands = [
  { command: 'start', description: 'Открыть Closer' }, { command: 'profile', description: 'Мой профиль' },
  { command: 'help', description: 'Помощь' }, { command: 'rules', description: 'Правила сообщества' },
  { command: 'notifications', description: 'Настройки уведомлений' },
];

const telegramError = (error: unknown) => error instanceof GrammyError ? error.error_code : 'network or internal error';

const startProblems: Record<string, string> = {
  APP_URL: 'Для Mini App нужен публичный HTTPS-адрес. Укажите его в APP_URL на Bothost и перезапустите Closer.',
  DATABASE_URL: 'В Bothost не задана DATABASE_URL. В Neon откройте Connect → Postgres database, скопируйте строку с postgresql:// и сохраните её в переменных Closer.',
  DATABASE_URL_INVALID: 'В Bothost указана некорректная DATABASE_URL. Вставьте полную строку подключения из Neon → Connect → Postgres database.',
  S3_CREDENTIALS: 'Проверьте оба ключа S3 и их доступ к бакету. Для Neon скопируйте AWS_ACCESS_KEY_ID и AWS_SECRET_ACCESS_KEY из Connect → Storage.',
  REDIS_URL: 'Добавьте REDIS_URL или UPSTASH_REDIS_REST_URL и UPSTASH_REDIS_REST_TOKEN на Bothost.',
  REDIS_URL_INVALID: 'Проверьте адрес Redis. Для Upstash REST используйте UPSTASH_REDIS_REST_URL.',
  UPSTASH_REDIS_REST_TOKEN: 'Добавьте действующий токен Upstash с правом записи в UPSTASH_REDIS_REST_TOKEN на Bothost.',
  S3_BUCKET: 'Укажите в S3_BUCKET имя существующего закрытого бакета, например uploads.',
  PostgreSQL: 'Сервер пока не подключился к PostgreSQL или не применил миграции.',
  PostgreSQLAuth: 'PostgreSQL отклонил учётные данные. Скопируйте новую строку из Neon → Connect → Postgres database в DATABASE_URL.',
  PostgreSQLRole: 'Роль PostgreSQL не подходит для миграций. В Neon выберите neondb_owner и скопируйте прямую строку в DATABASE_URL.',
  PostgreSQLMigration: 'Не удалось применить миграции PostgreSQL. Проверьте состояние миграций и права владельца схемы.',
  Redis: 'Проверьте адрес Redis и учётные данные. Для Upstash REST нужен действующий токен с правом записи.',
  S3: 'Сервер пока не подключился к хранилищу фотографий S3.',
  production_database_contains_test_accounts: 'Для публикации Closer нужна отдельная база без тестовых анкет.',
};

export function registerBot(bot: Bot, getProblem: () => string | null) {
  const available = (ctx: Context) => {
    const problem = getProblem();
    if (!problem && appUrl().startsWith('https://')) return true;
    const message = startProblems[problem ?? 'APP_URL'] ?? 'Сервер ещё запускается. Попробуйте /start через минуту.';
    return ctx.reply(`Привет! Бот Closer на связи. ${message}`).then(() => false);
  };
  bot.command('admin', async ctx => {
    if (ctx.chat.type !== 'private' || !ctx.from || !isAdminOwner(BigInt(ctx.from.id)) || !await available(ctx)) return;
    await ctx.reply('Открой панель Closer и введи пароль внутри приложения.', {
      reply_markup: new InlineKeyboard().webApp('Открыть панель', `${appUrl()}/admin`),
    });
  });
  bot.command('myid', async ctx => {
    if (ctx.chat.type === 'private' && ctx.from) await ctx.reply(`Твой Telegram ID — ${ctx.from.id}`);
  });
  bot.command('start', async ctx => {
    if (ctx.chat.type !== 'private' || !await available(ctx)) return;
    try {
      if (!await grant(ctx)) return;
    } catch {
      console.error('Closer could not register the Telegram user in PostgreSQL');
      await ctx.reply('Бот Closer на связи. Сервис знакомства временно недоступен. Попробуйте /start позже.');
      return;
    }
    try {
      await ctx.reply(`Привет! 💜\n\n${brand.name} — место, где можно найти друзей, близких по духу людей или встретить свою любовь.\n\nНеважно, насколько сложно тебе знакомиться в жизни. Здесь можно начать с одного лайка.`, {
        reply_markup: new InlineKeyboard().webApp('Открыть приложение', appUrl()).row()
          .url('Мой профиль', deepLink('profile')).text('Помощь', 'help').row()
          .text('Правила сообщества', 'rules').row().url('Настройки уведомлений', deepLink('notifications')),
      });
    } catch (error) {
      if (!(error instanceof GrammyError) || error.error_code !== 400) throw error;
      console.error('Telegram rejected the Mini App button in /start', telegramError(error));
      await ctx.reply('Бот Closer на связи. Telegram пока не принимает кнопку Mini App. Проверьте HTTPS-адрес в Bothost и BotFather.');
    }
  });
  bot.on('message:write_access_allowed', async ctx => { if (!getProblem()) await grant(ctx); });
  bot.command('profile', async ctx => {
    if (await available(ctx)) await ctx.reply('Твоя анкета в Mini App.', { reply_markup: routeButton('Мой профиль', 'profile') });
  });
  bot.command('notifications', async ctx => {
    if (await available(ctx)) await ctx.reply('Управляй уведомлениями в настройках.', { reply_markup: routeButton('Настройки уведомлений', 'notifications') });
  });
  const help = async (ctx: Context) => {
    if (await available(ctx)) await ctx.reply('Открой поддержку в приложении и напиши нам.', { reply_markup: routeButton('Помощь', 'support') });
  };
  bot.command('help', help);
  bot.command('rules', ctx => ctx.reply(rules));
  bot.callbackQuery('help', async ctx => { await ctx.answerCallbackQuery(); await help(ctx); });
  bot.callbackQuery('rules', async ctx => { await ctx.answerCallbackQuery(); await ctx.reply(rules); });
  bot.catch(err => console.error('Telegram update failed', telegramError(err.error)));
}

export function startTelegram(bot: Bot, setProblem: (problem: string | null) => void = () => {}) {
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const poll = () => {
    void bot.start({
      allowed_updates: ['message', 'callback_query'],
      onStart: identity => {
        process.env.BOT_USERNAME = identity.username;
        setProblem(null);
        console.info(`Closer Telegram polling started as @${identity.username}`);
        if (appUrl().startsWith('https://')) {
          void bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: brand.name, web_app: { url: appUrl() } } })
            .catch(error => console.error('Telegram rejected the Mini App menu button', telegramError(error)));
        }
        void bot.api.setMyCommands(commands)
          .catch(error => console.error('Telegram could not set bot commands', telegramError(error)));
      },
    }).catch(error => {
      const code = telegramError(error);
      setProblem(code === 401 || code === 404 ? 'BOT_TOKEN' : code === 409 ? 'telegram_polling_conflict' : 'Telegram');
      console.error('Closer Telegram polling failed', code);
      if (!stopped && code !== 401 && code !== 404) retry = setTimeout(poll, 20_000);
    });
  };
  poll();
  return async () => {
    stopped = true;
    clearTimeout(retry);
    if (bot.isRunning()) await bot.stop().catch(error => console.error('Telegram polling shutdown failed', telegramError(error)));
  };
}

export function launchBot(getProblem: () => string | null, setTelegramProblem: (problem: string | null) => void) {
  if (process.env.NODE_ENV === 'test') return () => {};
  const token = process.env.BOT_TOKEN;
  if (!token) {
    if (process.env.NODE_ENV === 'production') {
      setTelegramProblem('BOT_TOKEN');
      console.error('Telegram polling disabled: BOT_TOKEN is missing');
    }
    return () => {};
  }
  const bot = new Bot(token);
  registerBot(bot, getProblem);
  const stopTelegram = startTelegram(bot, setTelegramProblem);

  let busy = false;
  const timer = setInterval(async () => {
    if (busy || getProblem() || !bot.isInited()) return;
    busy = true;
    try {
      const now = new Date();
      const pending = await db.notification.findMany({
        where: { sentAt: null, nextAt: { lte: now }, attempts: { lt: 6 } }, orderBy: { nextAt: 'asc' }, take: 20,
        include: { user: { include: { settings: true } } },
      });
      for (const item of pending) {
        const lease = await db.notification.updateMany({
          where: { id: item.id, sentAt: null, attempts: item.attempts, nextAt: { lte: now } },
          data: { attempts: { increment: 1 }, nextAt: new Date(Date.now() + 120_000) },
        });
        if (!lease.count) continue;
        const blocked = item.sourceId && await db.block.count({ where: { OR: [
          { fromId: item.userId, toId: item.sourceId }, { fromId: item.sourceId, toId: item.userId },
        ] } });
        const source = item.sourceId ? await db.user.findUnique({ where: { id: item.sourceId } }) : null;
        const muted = item.type === 'MESSAGE' && await db.conversationMember.findFirst({
          where: { userId: item.userId, conversationId: item.route.slice(5), OR: [{ muted: true }, { hidden: true }] },
        });
        const recipient = await db.user.findUnique({ where: { id: item.userId }, include: { settings: true } });
        if (!recipient?.canMessage || isBanned(recipient) || !recipient.settings?.notifications.includes(item.type)
          || blocked || muted || (item.sourceId && (!source || isBanned(source)))) {
          await db.notification.deleteMany({ where: { id: item.id } });
          continue;
        }
        try {
          await bot.api.sendMessage(Number(recipient.telegramId), item.text, { reply_markup: routeButton('Открыть Closer', item.route) });
          await db.notification.updateMany({ where: { id: item.id }, data: { sentAt: new Date() } });
        } catch (error) {
          if (error instanceof GrammyError && error.error_code === 403) {
            await db.user.updateMany({ where: { id: item.userId }, data: { canMessage: false } });
            await db.notification.deleteMany({ where: { id: item.id } });
          } else {
            const seconds = error instanceof GrammyError && error.parameters.retry_after ? error.parameters.retry_after : Math.min(900, 20 * 2 ** item.attempts);
            await db.notification.updateMany({ where: { id: item.id }, data: { nextAt: new Date(Date.now() + seconds * 1000) } });
            if (error instanceof GrammyError && error.error_code === 429) break;
          }
        }
      }
    } catch {
      console.error('Notification delivery loop failed');
    } finally {
      busy = false;
    }
  }, 2400);
  timer.unref();
  return () => { clearInterval(timer); return stopTelegram(); };
}
