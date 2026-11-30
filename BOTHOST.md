# Closer на Bothost и в Telegram

## Создание второго бота

Откройте [BotFather](https://t.me/BotFather), отправьте `/newbot` и создайте отдельного бота.

| Поле | Значение |
| --- | --- |
| Имя | `Closer` |
| Username | Выберите свободное имя, оканчивающееся на `bot`, например `CloserMeetBot` |
| About | `Ближе, чем кажется. Знакомства и дружба в твоём темпе. 18+.` |
| Description | `Найди друзей, собеседников и людей с общими интересами. Начни со свайпа или предложи дружбу. Переписка откроется после взаимного согласия. 18+.` |

Токен, который выдаст BotFather, вставьте в поле **Bot Token** в Bothost. Сохраните токен в настройках хостинга. Telegram `api_id` и `api_hash` для Closer не требуются.

## Проект на Bothost

Откройте [форму создания бота](https://bothost.ru/create-bot.php). Создайте отдельный проект с именем `Closer`.

| Поле Bothost | Значение |
| --- | --- |
| Платформа | Telegram |
| Стек | Dockerfile, если он есть в списке. Иначе Node.js и флаг «Использовать собственный Dockerfile» |
| Источник | Git URL репозитория Closer и ветка `main`. При загрузке из архива выберите собственный Dockerfile |
| Dockerfile | `Dockerfile` в корне репозитория. Если панель запрашивает этап, укажите `bothost` |
| Главный файл | Оставьте пустым при использовании Dockerfile. Команда задана в `CMD` |
| Опубликовать веб-интерфейс | Включить домен и HTTPS |
| Внутренний порт | `4000` |
| Telegram webhook | Оставить выключенным. Closer получает обновления через polling |

Последний этап Dockerfile `bothost` обслуживает Mini App, API, Socket.IO и бота на одном порту. При старте контейнер применяет миграции и запускает приложение. PostgreSQL, Redis и закрытый S3 bucket создаются отдельно. Если PostgreSQL доступен в вашем кабинете Bothost, можно использовать его адрес подключения. Пользуйтесь доступными вашему контейнеру адресами сервисов.

Инструкции платформы: [быстрый старт](https://bothost.ru/docs/getting-started) · [Dockerfile](https://bothost.ru/docs/custom-dockerfile) · [домены и порты](https://bothost.ru/docs/domains-and-ports) · [архив](https://bothost.ru/docs/upload-bot-archive).

## Переменные

Перенесите значения из [шаблона для Bothost](.env.bothost.example) в раздел переменных проекта. Подстановки `YOUR_…`, `USER`, `PASSWORD` и имена сервисов в примере необходимо заменить. [Документация Bothost по переменным](https://bothost.ru/docs/environment-variables).

| Переменная | Что указать |
| --- | --- |
| `BOT_TOKEN` | Токен из BotFather. Bothost передаёт его из поля **Bot Token** |
| `BOT_USERNAME` | Можно оставить пустым. При подключении Closer получает имя бота от Telegram |
| `APP_URL` | Публичный HTTPS-адрес из карточки Bothost. Внутренний порт `4000` в адрес не добавляется. Если переменная пуста, Closer использует домен, который Bothost передал в `DOMAIN` |
| `BOT_APP_SHORT_NAME` | Пусто для Main Mini App. Для отдельной именованной Mini App укажите её short name из BotFather |
| `ADMIN_TELEGRAM_IDS` | Числовые ID своих администраторов через запятую. Оставьте пустым, если доступ к панели пока не нужен |
| `PORT` | `4000`, как и внутренний порт в панели |
| `NODE_ENV`, `DEV_AUTH`, `VITE_CLOSER_PREVIEW` | `production`, `false`, `false` |
| `DATABASE_URL` | Прямая строка подключения к чистой PostgreSQL. Учётная запись должна иметь право применять миграции. Если провайдер требует TLS, сохраните его параметры |
| `REDIS_URL` | Строка подключения Redis. Для сервера с TLS используйте выданный провайдером адрес `rediss://…` |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | Адрес, регион и имя закрытого bucket |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Ключи с доступом к bucket и объектам в `images/` |
| `S3_PATH_STYLE` | `true` для S3-провайдера, использующего path-style, или `false` для стандартного AWS S3 |

### Neon и Upstash

- **PostgreSQL.** В Neon откройте **Connect → Postgres database** и выберите базу `neondb` и роль `neondb_owner` с правом применять миграции. Выключите **Connection pooling** и вставьте в `DATABASE_URL` только строку, начинающуюся с `postgresql://`, сохранив параметры TLS. Роль `authenticator` предназначена для Neon Data API.
- **Upstash.** Во вкладке **Connect → REST** скопируйте значения в `UPSTASH_REDIS_REST_URL` и `UPSTASH_REDIS_REST_TOKEN`. Снимите **Read-Only Token**, чтобы Closer мог записывать данные. Удалите старую переменную `REDIS_URL` при переходе с TCP на REST. Если предпочитаете TCP, в `REDIS_URL` вставьте полную строку `rediss://…` из вкладки **TCP**.
- **Neon Object Storage.** Создайте закрытый бакет `uploads` в ветке `production`. Укажите его имя в `S3_BUCKET`. Из **Connect → Storage** скопируйте значения в `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` и `AWS_REGION`. Ключи должны разрешать работу с объектами этого бакета.

Сохраните изменения и нажмите **«Сохранить и пересобрать»**. Вставляйте секреты в поля переменных Bothost без кавычек.

## Привязка веб-приложения

1. Разверните проект. После назначения домена установите `APP_URL` и перезапустите контейнер. Откройте этот HTTPS-адрес с путём `/api/health`: ожидаемый ответ — `{"status":"ok"}`.
2. В BotFather откройте `/mybots`, выберите нового бота, затем **Bot Settings → Configure Mini App → Enable Mini App** и укажите точный `APP_URL`.
3. Настройте кнопку меню через `/setmenubutton` или **Bot Settings → Menu Button**. URL совпадает с `APP_URL`, текст можно выбрать «Открыть Closer». Приложение также устанавливает кнопку и команды при старте.
4. Откройте бота, отправьте `/start` и нажмите «Открыть приложение». Ссылка для пользователей будет вида `https://t.me/ИМЯ_БОТА`. Проверьте регистрацию и чат с двух Telegram-аккаунтов.

[Официальная документация Telegram Mini Apps](https://core.telegram.org/bots/webapps).

## Если бот молчит или Mini App недоступно

Откройте публичный адрес с путём `/api/health`.

- `404 page not found` на главной странице и на `/api/health` означает, что запросы ещё не доходят до Closer. Проверьте, что в Bothost включена публикация веб-интерфейса, выбран нужный домен, а внутренний порт установлен на `4000`. Если ответ сохраняется, обратитесь в поддержку Bothost с публичным адресом и ID проекта.
- HTTP 503 с полем `waitingFor` показывает, чего ждёт приложение. Для `APP_URL` проверьте HTTPS-домен, для `BOT_TOKEN` проверьте новый токен в поле Bot Token, для `PostgreSQL`, `Redis` или `S3` проверьте данные соответствующего сервиса.
- `PostgreSQLAuth` означает, что PostgreSQL отклонил учётные данные. `PostgreSQLRole` указывает на роль без доступа к базе или прав на миграции. `PostgreSQLMigration` означает отдельный сбой применения миграций. Ищите причину в состоянии миграций и настройках роли.
- `telegram_polling_conflict` означает конфликт получения обновлений. Проверьте, что у Closer запущен один экземпляр с этим токеном и в панели отключён webhook.

Ошибка WebSocket в терминале Bothost относится к подключению к терминалу. Если реальные логи скрыты, проверка `/api/health` поможет независимо от терминала. [Домены и порты Bothost](https://bothost.ru/docs/domains-and-ports) · [Диагностика Telegram-ботов в Bothost](https://bothost.ru/docs/bot-not-responding).
