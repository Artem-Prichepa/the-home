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

Перевірки (ті самі, що перед кожним комітом):

```bash
npm run lint                # ESLint клієнта й сервера
npm run typecheck           # TypeScript усіх workspace і scripts/
npm test                    # Vitest сервера й клієнта; з TEST_DATABASE_URL ще й на PostgreSQL
npm run build               # production-збірка клієнта (lint + tsc + vite)
npm run e2e                 # наскрізний сценарій через HTTP API (у пам'яті або на TEST_DATABASE_URL)
```

Відкрийте http://localhost:5173 (запити `/api` Vite проксує на сервер).

**Адреса API.** У розробці (`npm run dev`) клієнт завжди звертається до `/api`, а Vite проксує ці запити на локальний сервер (порт `PORT` з `.env`, за замовчуванням 3000); `VITE_API_URL` тут ігнорується, тож адреса хостингу в `.env` не зламає локальну гру. `VITE_API_URL` діє лише у production-збірці клієнта (`npm run build`): її задають у налаштуваннях сервісу, що збирає клієнт (Vercel, див. «Деплой»), а в `.env` і в Git вона лишається порожньою. Порожня у збірці — клієнт звертається до `/api` того самого сервера, що його віддає (`npm start`).

**`.env`** лежить у корені й не потрапляє в Git; приклад з усіма змінними — `.env.example`.

- `JWT_SECRET` — обов'язково: будь-який довгий випадковий рядок, наприклад з `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Без нього сервер не стартує.
- `DATABASE_URL` — рядок підключення до PostgreSQL. Варіанти:
  - безкоштовна база [Neon](https://neon.tech) (та сама, що й для деплою, або окрема гілка);
  - локальна без Docker: `npm run db:local` запускає Prisma Postgres на вашому комп'ютері й друкує адресу `postgres://…` (її ж можна вписати в `SHADOW_DATABASE_URL` — тіньова база, яку друкує та сама команда, потрібна лише для `db:migrate`).
  - Без `DATABASE_URL` сервер у розробці працює з пам'яттю (гравці й забіги зникають після зупинки), а з `NODE_ENV=production` не стартує.

## Деплой

Схема: **клієнт — Vercel**, **API — Render**, **база — Neon**. Усі секрети задаються в панелях сервісів, у репозиторії їх немає.

1. **База (Neon).** Створіть проєкт на neon.tech і скопіюйте рядок підключення (`postgresql://…?sslmode=require`) — пряму адресу, не `-pooler`: міграціям потрібна звичайна сесія.
2. **API (Render).** New → Blueprint → цей репозиторій: Render прочитає `render.yaml`. Коли попросить значення:
   - `DATABASE_URL` — рядок із Neon;
   - `CORS_ORIGIN` — адреса клієнта з кроку 3 (наприклад `https://the-home.vercel.app`; можна вписати після кроку 3);
   - `JWT_SECRET` Render згенерує сам.

   Збірка: `npm ci --include=dev && npm run typecheck -w server && npm run db:deploy` (залежності, перевірка типів, міграції), старт: `npm run start -w server`, перевірка: `/api/health` (процес живий). `/api/ready` додатково перевіряє базу й карти локацій (503 зі списком проблем). Render її не опитує, щоб не будити безкоштовну базу Neon щохвилини; відкрийте її вручну після деплою. Каталог гри сервер заповнює сам при старті. Безкоштовний план засинає без запитів: перший запит після паузи може тривати до хвилини.
3. **Клієнт (Vercel).** New Project → цей репозиторій, **Root Directory: `client`** (решту візьме `client/vercel.json`: збірка `npm run build`, папка `dist`, усі шляхи → `index.html`, кеш `/assets`). Змінна оточення: `VITE_API_URL` = адреса API з `/api`, наприклад `https://the-home-api.onrender.com/api`. Після деплою впишіть адресу клієнта в `CORS_ORIGIN` на Render.
4. Перевірте: відкрийте клієнт, зареєструйтесь, створіть забіг, перезавантажте сторінку на `/map` (має відкритись карта, а не 404).

Змінні оточення:

| Змінна | Де | Навіщо |
|---|---|---|
| `JWT_SECRET` | сервер | підпис токенів входу; обов'язкова |
| `DATABASE_URL` | сервер | PostgreSQL; обов'язкова в production |
| `CORS_ORIGIN` | сервер | адреси клієнта, яким можна звертатись до API з браузера (через кому) |
| `WORLD_SEED`, `WORLD_SEASON` | сервер | сід і мітка світу нових забігів (перекривають `server/content/world.json`); див. «Світ і сезони» |
| `TRUST_PROXY` | сервер | скільки проксі перед сервером додають `X-Forwarded-For` (на Render `1`, задано в `render.yaml`); ліміти запитів рахують IP клієнта |
| `PORT` | сервер | порт (хостинг задає сам; локально 3000) |
| `NODE_ENV` | сервер | `production` на хостингу |
| `VITE_API_URL` | клієнт (лише production-збірка) | адреса API, якщо клієнт і сервер на різних доменах; задається на хостингу клієнта; `npm run dev` її ігнорує |
| `SHADOW_DATABASE_URL`, `TEST_DATABASE_URL` | лише локально | `db:migrate` і тести з PostgreSQL |

Альтернатива без Vercel: один сервіс на Render зі збіркою `npm ci --include=dev && npm run typecheck -w server && npm run db:deploy && npm run build` і стартом `npm run start -w server` — тоді сервер віддає і клієнт, а `VITE_API_URL` і `CORS_ORIGIN` не потрібні.

## Як грати

1. Зареєструйтесь (пароль від 8 символів; у рейтингу видно лише логін) і розподіліть 6 очок характеристик (кожне дає +1 до характеристики й до її бонусу; зниження до 8 повертає очко). Готові класи сервер уже віддає (`GET /api/classes`), екран вибору класу ще в роботі.
2. Забіг починається на паузі в дворі Поріг. Купіть їжу й набої, запустіть час: Пробіл або ▶ угорі, швидкість ×1 / ×2 / ×4 / ×8 (клавіші 1–4).
3. На вкладці «Карта» оберіть місце: видно маршрут, час дороги й відомі небезпечні ділянки. «Вирушити».
4. На місці відкривається план: оберіть місце для пошуку. Оцінка ризику приблизна. Далі вибори з перевірками, бої, наслідки. Сцени, бої й протистояння відкриваються на вкладці «Герой», у підвкладці «Інфо» з журналом. Пройти сценарій до кінця = зачистка й бали. Якщо на вашу локацію заходить група, гра стає на паузу й пропонує сховатися, напасти першим, чекати, тікати чи битися.
5. Їжа спадає постійно, тож повертайтесь у двір: продати здобич, полікуватись, переночувати. У дорозі й на точках можна розбити привал.
6. Смерть завершує забіг, і він потрапляє в рейтинги.

Сторінка `/dev/icons` показує весь набір іконок (лише в `npm run dev`; у production-збірці її немає).

## Світ і сезони

Усі гравці сезону грають в одному світі: світ породжується з одного сіду (`server/content/world.json`, або змінні `WORLD_SEED` і `WORLD_SEASON`). **Спільне:** вміст контейнерів, розстановка ворогів на картах, початкові табори, хід світу (табори, групи, сутички) і вміст точок у кожному циклі оновлення. **Локальне** (своє в кожному забігу): кидки в бою й перевірках, що помічає швидкий обшук, події з героєм, а також усе, що гравець відкрив, убив, забрав чи змінив. Це не мультиплеєр: стан кожного забігу свій.

Новий сезон: змініть `seed` і `season` у `world.json` (або змінні на хостингу) і перезапустіть сервер. Забіги, що вже тривають, лишаються у своєму світі. Рейтинг без параметра показує поточний сезон, інший — `GET /api/leaderboard?type=days&season=s1`; забіги до сезонів мають сезон `legacy`. Сам сід не віддається в API. Подробиці — у `docs/DECISIONS.md` («Єдиний сід світу»).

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
