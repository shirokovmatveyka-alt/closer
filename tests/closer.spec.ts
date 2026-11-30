import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://telegram.org/**', route => route.abort());
});

async function open(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Знакомства', exact: true })).toBeVisible();
}

test('Лента, фильтры, частные настройки и навигация помещаются на экране', async ({ page }) => {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await open(page);
    await expect(page.locator('.hero-photo')).toBeVisible();
    await expect(page.getByText('Тестовая анкета', { exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const nav = page.getByRole('navigation', { name: width <= 640 ? 'Нижняя навигация' : 'Основная навигация' });
    await expect(nav.getByRole('button')).toHaveCount(6);
    await nav.getByRole('button', { name: 'Друзья' }).click();
    await expect(page.getByRole('heading', { name: 'Друзья', exact: true })).toBeVisible();
    await nav.getByRole('button', { name: 'Симпатии' }).click();
    await expect(page.getByRole('heading', { name: 'Симпатии', exact: true })).toBeVisible();
    await nav.getByRole('button', { name: 'Чаты' }).click();
    await expect(page.getByRole('heading', { name: 'Чаты', exact: true })).toBeVisible();
    await nav.getByRole('button', { name: 'Профиль' }).click();
    await expect(page.getByRole('heading', { name: 'Профиль', exact: true })).toBeVisible();
    await nav.getByRole('button', { name: 'Знакомства' }).click();
  }
  await page.getByRole('button', { name: 'Фильтры' }).click();
  await expect(page.getByRole('dialog', { name: 'Фильтры поиска' })).toBeVisible();
  await page.getByRole('button', { name: 'Показать анкеты' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('Карточка сдвигается жестом, пропускается и возвращается', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const original = await page.locator('.hero-photo').getAttribute('src');
  const rect = await page.locator('.hero-card').boundingBox();
  expect(rect).not.toBeNull();
  await page.mouse.move(rect!.x + rect!.width * .75, rect!.y + rect!.height * .4);
  await page.mouse.down();
  await page.mouse.move(rect!.x + rect!.width * .08, rect!.y + rect!.height * .4, { steps: 14 });
  await page.mouse.up();
  await expect(page.locator('.hero-photo')).not.toHaveAttribute('src', original!);
  await page.getByRole('button', { name: 'Вернуть последнюю пропущенную анкету' }).click();
  await expect(page.locator('.hero-photo')).toHaveAttribute('src', original!);
  await page.getByRole('button', { name: 'Открыть анкету' }).click();
  await expect(page.getByRole('dialog', { name: 'Анкета' })).toBeVisible();
  await page.getByRole('button', { name: 'Пожаловаться', exact: true }).click();
  const report = page.getByRole('dialog', { name: 'Пожаловаться' });
  await report.getByRole('button', { name: 'Причина' }).click();
  const reasons = page.getByRole('dialog', { name: 'Причина' });
  await expect(reasons.getByRole('button', { name: 'Мошенничество' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reasons).toHaveCount(0);
  await expect(report.getByRole('button', { name: 'Причина' })).toBeFocused();
  await report.getByRole('button', { name: 'Причина' }).click();
  await reasons.getByRole('button', { name: 'Мошенничество' }).click();
  await expect(report.getByRole('button', { name: 'Причина' })).toHaveText('Мошенничество');
  await report.getByRole('button', { name: 'Закрыть' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Регистрация, дружба, чат и обмен контактами в двух браузерных сессиях', async ({ page, browser, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.request.post('/api/auth', { data: { devUser: 'new' } });
  const existing = await page.request.get('/api/me');
  if ((await existing.json()).profile) {
    await page.request.delete('/api/me', { data: { confirm: true } });
    await page.request.post('/api/auth', { data: { devUser: 'new' } });
  }
  const peerContext = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Начать', exact: true }).click();
    const next = () => page.getByRole('button', { name: 'Продолжить' }).click();
    await page.getByLabel('Имя', { exact: true }).fill('Виктория');
    await page.getByLabel('Фамилия', { exact: true }).fill('Александрова-Романовская');
    await next();
    const birthDate = page.getByRole('textbox', { name: 'Дата рождения' });
    await birthDate.fill('31.02.1999');
    await page.getByRole('checkbox', { name: 'Мне исполнилось 18 лет' }).check();
    await next();
    await expect(page.getByRole('status')).toContainText('Проверь дату рождения');
    await birthDate.fill('11071999');
    await expect(birthDate).toHaveValue('11.07.1999');
    await page.getByRole('button', { name: 'Календарь' }).click();
    const calendar = page.getByRole('dialog', { name: 'Дата рождения' });
    await expect(calendar.getByRole('button', { name: /11 июля 1999/ })).toHaveAttribute('aria-pressed', 'true');
    await calendar.getByRole('button', { name: 'Выбрать год' }).click();
    await calendar.getByRole('button', { name: '2000', exact: true }).click();
    await calendar.getByRole('button', { name: 'февраль', exact: true }).click();
    await calendar.getByRole('button', { name: /29 февраля 2000/ }).click();
    await calendar.getByRole('button', { name: 'Выбрать дату' }).click();
    await expect(birthDate).toHaveValue('29.02.2000');
    await next();
    await page.getByRole('button', { name: 'Женщина', exact: true }).click();
    await next();
    await page.getByLabel('Город', { exact: true }).fill('Казань');
    await page.getByLabel('Страна', { exact: true }).fill('Россия');
    await next();
    await page.getByRole('button', { name: 'Дружба', exact: true }).click();
    await next();
    await expect(page.getByText('Шаг 7 из 12')).toBeVisible();
    await next();
    await page.getByRole('button', { name: 'Книги' }).click();
    await next();
    await page.getByLabel('О себе').fill('Люблю читать и гулять.');
    await page.getByRole('button', { name: 'Формат общения' }).click();
    await page.getByRole('dialog', { name: 'Формат общения' }).getByRole('button', { name: 'Переписка' }).click();
    await expect(page.getByRole('button', { name: 'Формат общения' })).toHaveText('Переписка');
    await next();
    await page.locator('input[type=file]').setInputFiles('dev/photos/masha.jpg');
    await expect(page.getByAltText('Главная фотография')).toBeVisible();
    await next();
    await expect(page.getByRole('heading', { name: 'Твоя анкета' })).toBeVisible();
    await next();
    await page.getByRole('checkbox', { name: 'Я принимаю правила сообщества и политику конфиденциальности' }).check();
    await page.getByRole('button', { name: 'Опубликовать анкету' }).click();
    await expect(page.getByRole('heading', { name: 'Знакомства', exact: true })).toBeVisible();
    const saved = await (await page.request.get('/api/me')).json();
    expect(saved.profile.city).toBe('Казань');
    expect(saved.profile.birthDate).toBe('2000-02-29');
    expect(saved.profile.format).toBe('Переписка');
    expect(saved.profile.photos).toHaveLength(1);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.getByRole('navigation', { name: 'Нижняя навигация' }).getByRole('button', { name: 'Профиль' }).click();
    await expect(page.getByRole('heading', { name: 'Виктория Александрова-Романовская' })).toBeVisible();
    await expect(page.locator('.own-age')).toBeVisible();
    const banner = await page.locator('.own-banner').boundingBox();
    const identity = await page.locator('.own-identity').boundingBox();
    const edit = await page.getByRole('button', { name: 'Редактировать', exact: true }).boundingBox();
    expect(identity!.y).toBeGreaterThan(banner!.y + banner!.height);
    expect(edit!.y).toBeGreaterThanOrEqual(identity!.y + identity!.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.setViewportSize({ width: 390, height: 844 });

    const peer = await peerContext.newPage();
    await peer.route('https://telegram.org/**', route => route.abort());
    await peer.request.post('/api/auth', { data: { devUser: 'sasha' } });
    await open(peer);

    const bottom = (p: Page) => p.getByRole('navigation', { name: 'Нижняя навигация' });
    await bottom(page).getByRole('button', { name: 'Друзья' }).click();
    const sasha = page.locator('.relation-item').filter({ hasText: /Саша, / });
    await sasha.getByRole('button', { name: 'Предложить дружбу' }).click();
    await page.getByRole('button', { name: 'Давай познакомимся' }).click();
    await page.getByRole('button', { name: 'Отправить предложение' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await bottom(peer).getByRole('button', { name: /Друзья/ }).click();
    await peer.getByRole('button', { name: 'Входящие' }).click();
    const request = peer.locator('.relation-item').filter({ hasText: /Виктория, / });
    await request.getByRole('button', { name: 'Принять' }).click();
    await expect(peer.getByText('Не знаешь, с чего начать?')).toBeVisible();

    await bottom(page).getByRole('button', { name: /Чаты/ }).click();
    await page.locator('.chat-list-row').filter({ hasText: /Саша/ }).click();
    await page.getByRole('button', { name: 'Как прошёл твой день?' }).click();
    await expect(page.getByRole('textbox', { name: 'Сообщение' })).toHaveValue('Как прошёл твой день?');
    await expect(peer.locator('.message-bubble')).toHaveCount(0);
    await page.getByRole('button', { name: 'Отправить сообщение' }).click();
    await expect(peer.locator('.message-bubble')).toContainText('Как прошёл твой день?');

    const contact = 'Обмен Telegram-контактами';
    await page.getByRole('button', { name: contact }).click();
    await page.getByRole('checkbox', { name: 'Я согласен раскрыть username после взаимного подтверждения' }).check();
    await page.getByRole('button', { name: 'Запросить обмен' }).click();
    await expect(page.getByText('Ожидаем согласия собеседника.')).toBeVisible();
    await peer.getByRole('button', { name: contact }).click();
    await peer.getByRole('button', { name: 'Согласен поделиться' }).click();
    await expect(page.getByRole('button', { name: 'Открыть в Telegram · @closer_test_sasha' })).toBeVisible();

    await page.getByRole('button', { name: 'Закрыть' }).click();
    await page.getByRole('button', { name: 'К списку чатов' }).click();
    const liked = await peer.request.post(`/api/profiles/${saved.id}/reaction`, { data: { action: 'like' } });
    expect(liked.ok()).toBe(true);
    await bottom(page).getByRole('button', { name: /Симпатии/ }).click();
    await page.getByRole('button', { name: 'Ответить взаимностью' }).click();
    await expect(page.getByRole('heading', { name: 'Это взаимно!' })).toBeVisible();
    await page.getByRole('button', { name: 'Начать общение' }).click();
    await expect(page.locator('.message-bubble')).toContainText('Как прошёл твой день?');
    await page.getByRole('textbox', { name: 'Сообщение' }).fill('Временное сообщение');
    await page.getByRole('button', { name: 'Отправить сообщение' }).click();
    await expect(peer.getByText('Временное сообщение', { exact: true })).toBeVisible();
    await page.locator('.message-row').filter({ hasText: 'Временное сообщение' })
      .getByRole('button', { name: 'Действия с сообщением' }).click();
    await page.getByRole('button', { name: 'Удалить сообщение', exact: true }).click();
    await page.getByRole('button', { name: 'Удалить у всех', exact: true }).click();
    await expect(peer.getByText('Сообщение удалено', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Настройки диалога' }).click();
    await page.getByRole('button', { name: 'Удалить диалог', exact: true }).click();
    await page.getByRole('button', { name: 'Удалить у себя' }).click();
    await expect(page.locator('.chat-list-row')).toHaveCount(0);
    await expect(bottom(page)).toBeVisible();
    await expect(peer.locator('.message-bubble').getByText('Как прошёл твой день?', { exact: true })).toBeVisible();

    await bottom(page).getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.getByRole('button', { name: /Частые вопросы/ }).click();
    const faq = page.getByRole('dialog', { name: 'Частые вопросы' });
    const question = faq.getByRole('button', { name: 'Что происходит, если удалить диалог?' });
    await question.click();
    await expect(question).toHaveAttribute('aria-expanded', 'true');
    await question.click();
    await expect(question).toHaveAttribute('aria-expanded', 'false');
    await faq.getByRole('button', { name: 'Закрыть' }).click();
    await page.getByRole('button', { name: /Сообщить о баге или предложить идею/ }).click();
    const feedback = page.getByRole('dialog', { name: 'Сообщить о баге или предложить идею' });
    await feedback.getByRole('button', { name: 'Идея' }).click();
    await feedback.getByLabel('Что предлагаешь?').fill('Добавить больше тем для общения');
    await feedback.getByLabel('Добавить скриншот').setInputFiles('dev/photos/masha.jpg');
    await expect(feedback.getByAltText('Выбранный скриншот')).toBeVisible();
    await feedback.getByRole('button', { name: 'Отправить обращение' }).click();
    await expect(feedback.getByText('Добавить больше тем для общения')).toBeVisible();
  } finally {
    await peerContext.close();
    await page.request.delete('/api/me', { data: { confirm: true } });
  }
});

test('Маршрут модерации защищён по роли', async ({ page }) => {
  await page.request.post('/api/auth', { data: { devUser: 'sasha' } });
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Доступ ограничен' })).toBeVisible();
  await page.request.post('/api/auth', { data: { devUser: 'moderator' } });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Модерация', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Пользователи' }).click();
  await page.getByRole('textbox', { name: 'Поиск пользователей' }).fill('closer_test_alina');
  await expect(page.getByText('@closer_test_alina', { exact: false })).toBeVisible();
});
