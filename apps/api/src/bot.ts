import { Bot, GrammyError, InlineKeyboard, type Context } from 'grammy';
import brand from '../../../config/brand.json';
import { rules } from '../../../config/catalog';
import { db } from './db';
import { isBanned } from './security';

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

export function launchBot() {
  const token = process.env.BOT_TOKEN;
  if (!token || process.env.NODE_ENV === 'test') return () => {};
  const bot = new Bot(token);
  bot.command('start', async ctx => {
    if (!await grant(ctx)) return;
    await ctx.reply(`Привет! 💜\n\n${brand.name} — место, где можно найти друзей, близких по духу людей или встретить свою любовь.\n\nНеважно, насколько сложно тебе знакомиться в жизни. Здесь можно начать с одного лайка.`, {
      reply_markup: new InlineKeyboard().webApp('Открыть приложение', appUrl()).row()
        .url('Мой профиль', deepLink('profile')).text('Помощь', 'help').row()
        .text('Правила сообщества', 'rules').row().url('Настройки уведомлений', deepLink('notifications')),
    });
  });
  bot.on('message:write_access_allowed', async ctx => { await grant(ctx); });
  bot.command('profile', ctx => ctx.reply('Твоя анкета в Mini App.', { reply_markup: routeButton('Мой профиль', 'profile') }));
  bot.command('notifications', ctx => ctx.reply('Управляй уведомлениями в настройках.', { reply_markup: routeButton('Настройки уведомлений', 'notifications') }));
  const help = (ctx: Context) => ctx.reply('Открой поддержку в приложении и напиши нам.', { reply_markup: routeButton('Помощь', 'support') });
  bot.command('help', help);
  bot.command('rules', ctx => ctx.reply(rules));
  bot.callbackQuery('help', async ctx => { await ctx.answerCallbackQuery(); await help(ctx); });
  bot.callbackQuery('rules', async ctx => { await ctx.answerCallbackQuery(); await ctx.reply(rules); });
  bot.catch(err => console.error('Telegram update failed', err.error instanceof GrammyError ? err.error.error_code : 'internal'));
  void (async () => {
    await bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: brand.name, web_app: { url: appUrl() } } });
    await bot.api.setMyCommands([
      { command: 'start', description: 'Открыть Closer' }, { command: 'profile', description: 'Мой профиль' },
      { command: 'help', description: 'Помощь' }, { command: 'rules', description: 'Правила сообщества' },
      { command: 'notifications', description: 'Настройки уведомлений' },
    ]);
    await bot.start({ allowed_updates: ['message', 'callback_query'] });
  })().catch(() => console.error('Telegram bot failed to start. Check token, App URL and existing webhook.'));

  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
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
          where: { userId: item.userId, conversationId: item.route.slice(5), muted: true },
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
  return () => { clearInterval(timer); if (bot.isRunning()) void bot.stop(); };
}
