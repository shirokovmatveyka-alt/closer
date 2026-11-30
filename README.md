# Closer

Telegram Mini App для дружбы, знакомств и общения. Русский интерфейс, 18+. React, Vite, Tailwind CSS, Framer Motion, Lucide, NestJS, grammY, PostgreSQL, Prisma, Redis, Socket.IO и закрытое S3-хранилище.

## Локальный запуск

Нужны Node.js 24, npm и Docker Compose. Команды выполняются из корня проекта.

```sh
cp .env.example .env
docker compose -f compose.dev.yml up -d --wait
npm ci
npm run generate
npm run migrate
npm run seed
npm run dev
```

Откройте `http://localhost:3000`. Саша и Алина позволяют проверять взаимодействие в двух независимых браузерных сессиях. Для проверки регистрации выберите «Новая анкета», для панели `/admin` — «Модератор». При включённом `VITE_CLOSER_PREVIEW` первый локальный запуск открывает профиль Саши. Можно отключить эту переменную и выбирать аккаунт на экране входа. Настоящие Telegram-контакты и отправка ботом требуют настройки Telegram.

Seed создаёт тестовые анкеты с отрицательными внутренними Telegram ID. Сценарий запускается только с `DEV_AUTH=true` вне production. Тестовые анкеты помечены в интерфейсе, а исходные фото исключены из production-образа. Источники фото перечислены в [dev/photos/SOURCES.md](dev/photos/SOURCES.md).

## Проверки

```sh
npm run build
npm run build:api
npm test
npm run test:integration
npx playwright install chromium
npm run test:e2e
```

Интеграционные тесты используют PostgreSQL, Redis и S3 из локального окружения. Они запускают собственный API на порту 14000, подписывают тестовые Telegram-данные и удаляют созданные аккаунты в конце. Bot API на этом этапе отключён. E2E запускается против локального приложения с seed-данными и `VITE_CLOSER_PREVIEW=true`. Для системного Chromium можно задать `CHROMIUM_PATH`.

Перед публичным запуском выполните отдельную проверку двумя реальными аккаунтами в Telegram на Android и iOS. Пройдите через /start, Mini App, подтверждение 18+, фото, совпадение, диалог, обмен Telegram, доставку уведомлений и блокировку. Затем проверьте запуск и переходы по ссылкам в Telegram Web. Браузерные тесты используют Chromium вне нативного Telegram WebView.

## Настройка Telegram

1. Откройте официальный @BotFather, выполните `/newbot` и сохраните токен в `BOT_TOKEN`. В `BOT_USERNAME` укажите имя бота без `@`.
2. Настройте Main Mini App через `/mybots` → выберите бота → **Bot Settings** → **Configure Mini App**. Укажите HTTPS-адрес из `APP_URL`. Для именованной Mini App задайте её short name в `BOT_APP_SHORT_NAME`. Если поле пустое, deep links адресуют Main Mini App.
3. Бот устанавливает постоянную кнопку меню и команды при запуске. Те же настройки доступны через BotFather, **Menu Button**. Если у бота раньше был webhook, отключите его перед первым запуском polling-процесса.
4. Откройте бота и отправьте `/start`. В приложении выберите типы Telegram-уведомлений. Тот же переключатель доступен по ссылке из меню бота.
5. Для владельца задайте `ADMIN_TELEGRAM_ID` и отдельный `ADMIN_PASSWORD` длиной от 12 символов. Узнать ID можно командой `/myid`. Команда `/admin` в личном чате откроет Mini App для ввода пароля. Доступ владельца действует 30 минут в текущей сессии. Для модератора назначьте роль `MODERATOR` в `AdminRole` после его входа.

Deep links поддерживают `profile`, `support`, `notifications`, `likes`, `friends_incoming` и `chat_<uuid>`. Доступ к диалогу проверяется после перехода.

## Обратная связь и почта

В разделе «Ещё» пользователи могут отправить вопрос, баг или идею и приложить скриншот. Текст сохраняется в панели вместе с историей ответов. Для доставки почты задайте `SUPPORT_EMAIL`, `SUPPORT_FROM_EMAIL` и `RESEND_API_KEY`. Адрес отправителя должен относиться к подтверждённому домену Resend. Материалы жалоб и скриншоты открываются в защищённой панели. Оператору доступны настройки в [инструкции Bothost](BOTHOST.md#поддержка-и-модерация).

## Развёртывание на VPS

Для Bothost используйте отдельную [инструкцию по настройке бота и домена](BOTHOST.md). На платформе используется последний этап Dockerfile `bothost`.

### Окружение

1. Установите Docker Engine и Compose. Настройте A/AAAA-записи и откройте TCP 80/443. Задайте `PUBLIC_DOMAIN` и `APP_URL=https://PUBLIC_DOMAIN` с фактическим именем домена.
2. Создайте отдельный private S3 bucket. Задайте `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` и `S3_SECRET_ACCESS_KEY`. Политика ключа должна разрешать HEAD bucket, GET, PUT и DELETE в префиксе `images/`. Для AWS S3 используйте пустой endpoint и `S3_PATH_STYLE=false`. Отключите публичный доступ. Для удаления данных из версионируемого bucket настройте удаление прошлых версий согласно сроку хранения.
3. Заполните остальные переменные из [.env.example](.env.example). Используйте длинный пароль PostgreSQL, `DATABASE_URL=postgresql://closer:КОДИРОВАННЫЙ_ПАРОЛЬ@db:5432/closer`, `NODE_ENV=production`, `DEV_AUTH=false`, `VITE_CLOSER_PREVIEW=false`. Спецсимволы пароля в URL кодируются. PostgreSQL и Redis доступны только по сети Compose.
4. Подготовьте контактные данные оператора, канал обработки запросов и фактические сроки хранения. Тексты правил и приватности находятся в `config/catalog.ts`. При изменении условий обновите `termsVersion` и согласуйте пользовательский сценарий повторного принятия.

### HTTPS и запуск

На новом VPS, пока порт 80 свободен, получите сертификат Certbot для домена.

```sh
sudo certbot certonly --standalone -d YOUR_DOMAIN
sudo mkdir -p /var/www/certbot
docker compose up -d --build
docker compose ps
curl -fsS https://YOUR_DOMAIN/api/health
```

Nginx раздаёт Mini App и проксирует `/api/` и `/socket.io/`. Миграции выполняет отдельный сервис до старта API. Для обновления сертификата переведите конфигурацию Certbot на webroot `/var/www/certbot`, проверьте `sudo certbot renew --dry-run` и настройте deploy hook с `docker compose exec -T web nginx -s reload` из каталога проекта. Если VPS уже использует внешний reverse proxy, адаптируйте TLS и порты к нему, сохранив передачу Upgrade для WebSocket и корректный Origin.

Health check проверяет соединения PostgreSQL и Redis и доступ к bucket. Продакшен-конфигурация запускает один экземпляр API и один grammY polling в том же процессе. Для нескольких реплик потребуется общий Socket.IO-адаптер и выделенный процесс бота. Фоновые задачи очищают истёкшие сессии, очередь уведомлений и неиспользуемые объекты. Доставка уведомлений через Telegram допускает повтор при сбое после отправки и до записи результата.

### Резервные копии и обновления

```sh
umask 077
docker compose exec -T db pg_dump -U closer -d closer -Fc > closer-db.dump
```

Шифруйте бэкапы и храните их отдельно от VPS. Для фото настройте резервное копирование S3 с тем же окном восстановления. Проверяйте восстановление в отдельную БД с `pg_restore --no-owner --exit-on-error` и отдельный bucket. Исторические резервные копии должны истекать по установленному сроку хранения.

Перед обновлением сохраните бэкап и проверьте миграции на копии данных. Затем установите новую версию исходников и выполните `docker compose up -d --build`. Проверьте `docker compose logs migrate api` и `/api/health`. При откате версии учтите совместимость миграций. Если схема несовместима, восстанавливайте её из проверенной резервной копии.

## Структура

- `apps/web` — Mini App, регистрация, лента, переписка, настройки и панель модерации.
- `apps/api` — NestJS, авторизация Telegram, доменные операции, медиа, бот и WebSocket.
- `prisma` — схема, SQL-миграции, ограничения целостности и локальный seed.
- `config/brand.json` — название, слоган, логотип и базовый цвет.
- `apps/web/src/locales` — словари навигации и ленты с выбором по языку Telegram и русским по умолчанию. `config/catalog.ts` содержит русский каталог и тексты правил.
- `infra` — production-конфигурация Nginx.
- `tests` — проверки подписи, возраста, реальных HTTP и WebSocket, а также браузерных сценариев.
