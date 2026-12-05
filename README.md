# The Home

Текстова гра на виживання в браузері з живим світом у реальному часі. Ви поворотець, що ходить у Залишене по здобич і відлунки: табори ростуть, групи змінених, ключників і сусідів ходять дорогами, час іде сам, і його можна ставити на паузу або прискорювати до ×8. Бій і перевірки за правилами d20 з чотирма ступенями успіху. Одне життя на забіг, чотири таблиці лідерів.

Курсовий проєкт: React 18 (Vite) + Node.js (Express) + PostgreSQL (Prisma), TypeScript strict, дві мови (українська й англійська), сім патернів проєктування.

**Продакшн:** клієнт — _посилання після деплою_, API — _посилання після деплою_ (див. розділ «Деплой»).

| | |
|---|---|
| ![Двір табору](docs/screenshots/place-hub.webp) | ![Карта світу](docs/screenshots/map.webp) |
| ![Сцена з вибором](docs/screenshots/scene.webp) | ![Зустріч із групою](docs/screenshots/encounter.webp) |
| ![Герой і спорядження](docs/screenshots/hero.webp) | ![Карта на телефоні](docs/screenshots/map-mobile.webp) |

## Стек

| Частина | Що використано |
|---|---|
| Клієнт | React 18, Vite 5, React Router 6, Context API + `useReducer`, CSS-модулі, react-i18next (uk / en), `fetch` |
| Сервер | Node.js, Express 4, zod (валідація), JWT + bcrypt, helmet, CORS, стиснення brotli/gzip |
| База | PostgreSQL, Prisma 7 (схема й міграції в `server/prisma/`) |
| Якість | TypeScript strict без `any`, ESLint (typescript-eslint, react-hooks, react-refresh), Vitest, наскрізний сценарій через API |

## Структура

```
client/                  React-клієнт (КПК)
  src/App.tsx            маршрути (/, /map, /place, /hero, /bag, /board, /login, /new-run, /dead, /dev/icons, 404)
  src/game.tsx           GameProvider: стан сесії (useReducer), годинник, дії
  src/api.ts             усі запити до API (fetch, токен, помилки)
  src/components/        Shell, спільні елементи, іконки (+ *.module.css)
  src/tabs/, src/screens/  вкладки й екрани (+ *.module.css)
  src/locales/uk|en/     тексти
server/
  content/               увесь контент і баланс у JSON
  prisma/                schema.prisma і migrations/
  src/engine/            рушій гри: чисті функції без Express і бази
  src/repo/              репозиторії: інтерфейси, prisma/, memory/
  src/http/              маршрути auth і game
  src/db/                підключення Prisma, seed каталогу
  test/                  Vitest
scripts/                 наскрізний сценарій (e2e), бот через API, генератор іконок
docs/                    документація
```

## Запуск локально

Потрібен Node.js 20.19+ (або 22.12+).

```bash
npm install                 # залежності й Prisma Client
cp .env.example .env        # впишіть JWT_SECRET і DATABASE_URL (нижче)
npm run db:deploy           # створює таблиці: застосовує server/prisma/migrations
npm run db:seed             # заповнює каталог із server/content/*.json
npm run dev                 # сервер на :3000 і клієнт на :5173
```

Відкрийте http://localhost:5173 (запити `/api` Vite проксує на сервер).

**Адреса API.** У розробці (`npm run dev`) клієнт завжди звертається до `/api`, а Vite проксує ці запити на локальний сервер (порт `PORT` з `.env`, за замовчуванням 3000); `VITE_API_URL` тут ігнорується, тож адреса хостингу в `.env` не зламає локальну гру. `VITE_API_URL` діє лише у production-збірці клієнта (`npm run build`): її задають у налаштуваннях сервісу, що збирає клієнт (Vercel чи Netlify, див. «Деплой»), а в `.env` і в Git вона лишається порожньою. Порожня у збірці — клієнт звертається до `/api` того самого сервера, що його віддає (`npm start`).

**`.env`** лежить у корені й не потрапляє в Git; приклад з усіма змінними — `.env.example`.

- `JWT_SECRET` — обов'язково: будь-який довгий випадковий рядок, наприклад з `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Без нього сервер не стартує.
- `DATABASE_URL` — рядок підключення до PostgreSQL. Варіанти:
  - безкоштовна база [Neon](https://neon.tech) (та сама, що й для деплою, або окрема гілка);
  - локальна без Docker: `npm run db:local` запускає Prisma Postgres на вашому комп'ютері й друкує адресу `postgres://…` (її ж можна вписати в `SHADOW_DATABASE_URL` — тіньова база, яку друкує та сама команда, потрібна лише для `db:migrate`).
  - Без `DATABASE_URL` сервер у розробці працює з пам'яттю (гравці й забіги зникають після зупинки), а з `NODE_ENV=production` не стартує.

### Тестовий користувач і інструменти розробника

Лише для локальної розробки: тестовий гравець, чий новий забіг одразу має всю зброю й броню, по 99 витратних предметів і відлунків, 999 набоїв, 9999 талонів і повне HP, а сторінка `/dev/tools` дає змінювати характеристики (до 99), видавати предмети, задавати ресурси й рівень і перемотувати час. Кожна зміна потрапляє в журнал забігу. Режим вимкнений у production (`NODE_ENV=production`): тестер не створюється, а `/api/dev/*` відповідає 404, як і будь-кому, крім тестера, — щоб на живому сервері не з'явився обліковий запис із відомим паролем і читами. Увімкнути локально — у `.env`:

```
ENABLE_DEV_TOOLS=true
DEV_TESTER_LOGIN=tester_1
DEV_TESTER_PASSWORD=
VITE_ENABLE_DEV_TOOLS=true
```

Тестер створюється при старті сервера (і командою `npm run db:seed`), далі `npm run dev`, вхід `tester_1` (пароль задається у локальному .env (DEV_TESTER_PASSWORD)), сторінка http://localhost:5173/dev/tools. Сторінка є лише в `npm run dev`: у production-збірку клієнта вона не потрапляє навіть із прапорцем.

### Одним сервером

```bash
npm start
```

Збирає клієнт і запускає сервер, який віддає і API, і гру на http://localhost:3000 (так само можна розгорнути все одним сервісом).

## Скрипти

| Команда | Що робить |
|---|---|
| `npm run dev` | сервер і клієнт у режимі розробки |
| `npm start` | збірка клієнта й запуск сервера на :3000 |
| `npm run build` | збірка клієнта (спершу ESLint і перевірка типів) |
| `npm run lint` | ESLint клієнта й сервера |
| `npm run typecheck` | перевірка типів сервера, клієнта й скриптів |
| `npm test` | тести сервера (Vitest): рушій, світ, бій, зустрічі, API, авторизація, репозиторії, seed, локалізація, іконки |
| `npm run e2e` | наскрізний сценарій через HTTP API на справжньому сервері (піднімає його сам): реєстрація, час, торгівля, подорож із подією в зоні, точка, пошук, бій, зустріч із групою, привал, рівень, смерть, рейтинг |
| `npm run db:deploy` | застосовує міграції (так само на хостингу) |
| `npm run db:migrate` | після зміни `server/prisma/schema.prisma`: нова міграція (`prisma migrate dev`) |
| `npm run db:seed` | ідемпотентно перезаповнює каталог із `server/content/*.json` (дані гравців не чіпає; сервер робить це й сам при старті) |
| `npm run db:local` | локальний PostgreSQL без Docker (`prisma dev`) |
| `npm run sim -- [забіги] [днів]` | симуляція балансу ботами без реального часу, наприклад `npm run sim -- 40 60` |
| `npm run sim:duel` | поєдинки героя з ворогами свого рівня |
| `npm run play:api -- [url] [днів]` | пройти забіг через API запущеного сервера |
| `npm run icons` | перегенерувати SVG-іконки |

**Тести з PostgreSQL.** Без бази тести репозиторіїв, авторизації й API йдуть на in-memory реалізації, а їхні PostgreSQL-варіанти пропускаються. Задайте `TEST_DATABASE_URL` (наприклад, адресу з `npm run db:local`) — і `npm test` та `npm run e2e` перевірять те саме на PostgreSQL: кожен тестовий файл створює собі тимчасову схему й видаляє її після себе.

## Деплой

Схема: **клієнт — Vercel** (або Netlify), **API — Render**, **база — Neon**. Усі секрети задаються в панелях сервісів, у репозиторії їх немає.

1. **База (Neon).** Створіть проєкт на neon.tech і скопіюйте рядок підключення (`postgresql://…?sslmode=require`) — пряму адресу, не `-pooler`: міграціям потрібна звичайна сесія.
2. **API (Render).** New → Blueprint → цей репозиторій: Render прочитає `render.yaml`. Коли попросить значення:
   - `DATABASE_URL` — рядок із Neon;
   - `CORS_ORIGIN` — адреса клієнта з кроку 3 (наприклад `https://the-home.vercel.app`; можна вписати після кроку 3);
   - `JWT_SECRET` Render згенерує сам.

   Збірка: `npm ci --include=dev && npm run db:deploy` (залежності й міграції), старт: `npm run start -w server`, перевірка: `/api/health`. Каталог гри сервер заповнює сам при старті. Безкоштовний план засинає без запитів: перший запит після паузи може тривати до хвилини.
3. **Клієнт (Vercel).** New Project → цей репозиторій, **Root Directory: `client`** (решту візьме `client/vercel.json`: збірка `npm run build`, папка `dist`, усі шляхи → `index.html`, кеш `/assets`). Змінна оточення: `VITE_API_URL` = адреса API з `/api`, наприклад `https://the-home-api.onrender.com/api`. Після деплою впишіть адресу клієнта в `CORS_ORIGIN` на Render.
   - Netlify замість Vercel: Base directory `client`, решту візьме `client/netlify.toml`; `_redirects` і `_headers` уже в `client/public/`.
4. Перевірте: відкрийте клієнт, зареєструйтесь, створіть забіг, перезавантажте сторінку на `/map` (має відкритись карта, а не 404).

Змінні оточення:

| Змінна | Де | Навіщо |
|---|---|---|
| `JWT_SECRET` | сервер | підпис токенів входу; обов'язкова |
| `DATABASE_URL` | сервер | PostgreSQL; обов'язкова в production |
| `CORS_ORIGIN` | сервер | адреси клієнта, яким можна звертатись до API з браузера (через кому) |
| `PORT` | сервер | порт (хостинг задає сам; локально 3000) |
| `NODE_ENV` | сервер | `production` на хостингу |
| `VITE_API_URL` | клієнт (лише production-збірка) | адреса API, якщо клієнт і сервер на різних доменах; задається на хостингу клієнта; `npm run dev` її ігнорує |
| `SHADOW_DATABASE_URL`, `TEST_DATABASE_URL` | лише локально | `db:migrate` і тести з PostgreSQL |

Альтернатива без Vercel: один сервіс на Render зі збіркою `npm ci --include=dev && npm run db:deploy && npm run build` і стартом `npm run start -w server` — тоді сервер віддає і клієнт, а `VITE_API_URL` і `CORS_ORIGIN` не потрібні.

## Як грати

1. Зареєструйтесь (у рейтингу видно лише логін) і розподіліть 3 очки характеристик (кожне дає +1 до характеристики й до її бонусу).
2. Забіг починається на паузі в дворі Поріг. Купіть їжу й набої, запустіть час: Пробіл або ▶ угорі, швидкість ×1 / ×2 / ×4 / ×8 (клавіші 1–4).
3. На вкладці «Карта» оберіть місце: видно маршрут, час дороги й відомі небезпечні ділянки. «Вирушити».
4. На місці відкривається план: оберіть місце для пошуку. Оцінка ризику приблизна. Далі вибори з перевірками, бої, наслідки. Пройти сценарій до кінця = зачистка й бали. Якщо на вашу локацію заходить група, гра стає на паузу й пропонує сховатися, напасти першим, чекати, тікати чи битися.
5. Їжа спадає постійно, тож повертайтесь у двір: продати здобич, полікуватись, переночувати. У дорозі й на точках можна розбити привал.
6. Смерть завершує забіг, і він потрапляє в рейтинги.

Сторінка `/dev/icons` показує весь набір іконок.

## API (коротко)

Усе під `/api`; крім `/health` і `/auth/*` потрібен заголовок `Authorization: Bearer <token>`. Кожна відповідь гри — `{ run, events, applied? }` з повним станом забігу й ключами локалізації; помилки — `{ error: { code, params } }`.

`POST /auth/register`, `POST /auth/login`, `GET /content`, `POST /runs`, `GET /runs/current`, `POST /runs/:id/advance`, `/clock`, `/travel`, `/plan`, `/spot`, `/choice`, `/combat`, `/encounter`, `/equip`, `/use`, `/levelup`, `/npc`, `/rest`, `/camp`, `/action/cancel`, `/abandon`, `GET /leaderboard?type=days|coupons|kills|clears`.

## Документація

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — шари, модель часу, потік `advance`, діаграми станів, ER-схема;
- [docs/PATTERNS.md](docs/PATTERNS.md) — сім патернів: проблема, UML, де в коді, чому;
- [docs/DECISIONS.md](docs/DECISIONS.md) — ухвалені рішення (зокрема розділ «Вимоги курсу»: маршрути, стан, CSS-модулі, PostgreSQL, безпека, Lighthouse);
- [docs/PROGRESS.md](docs/PROGRESS.md) — усі вимоги з позначками виконання й результатами Lighthouse;
- [docs/AI_USAGE.md](docs/AI_USAGE.md) — журнал використання ШІ-агента;
- [docs/WORLD.md](docs/WORLD.md) — світ, назви, глосарій;
- [docs/OPEN_QUESTIONS.md](docs/OPEN_QUESTIONS.md) — що варто переглянути;
- [docs/AUDIT.md](docs/AUDIT.md) — аудит першої версії гри;
- [docs/mechanics-journal.md](docs/mechanics-journal.md) і [docs/claude-code-prompt-full.md](docs/claude-code-prompt-full.md) — вихідне завдання.
