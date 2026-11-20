# Архітектура

## Шари

```mermaid
flowchart TB
  subgraph Client["client/ (React + Vite)"]
    UI["Вкладки КПК: журнал, карта, місце, герой, рюкзак, рейтинг"]
    GP["GameProvider: стан, годинник клієнта, сповіщення"]
    I18N["react-i18next: uk / en"]
    UI --> GP
    UI --> I18N
  end
  subgraph Server["server/ (Express)"]
    HTTP["http/: auth, game (zod-валідація, помилки кодами)"]
    SVC["GameService: load → engine → save → view"]
    ENG["engine/: чистий рушій без Express і бази"]
    REPO["repo/: інтерфейси + prisma + memory"]
    CONT["content/ JSON + balance.json"]
    HTTP --> SVC
    SVC --> ENG
    SVC --> REPO
    REPO --> DB[("PostgreSQL (Prisma)")]
    CONT -->|seed| DB
  end
  GP -->|"fetch /api, JWT"| HTTP
  SIM["sim/: боти балансу"] --> ENG
  TESTS["test/: vitest"] --> ENG
  TESTS --> REPO
```

- **Рушій** (`server/src/engine/`) не імпортує Express, базу даних, `Date` чи `Math.random`. Кожен метод `GameEngine` бере стан і повертає новий стан із подіями. Його використовують HTTP-сервіс, тести й симулятор.
- **Сервіс** (`server/src/http/game.ts`) завантажує забіг через репозиторій, перевіряє власника, викликає рушій, зберігає й повертає `RunView`.
- **View** (`engine/view.ts`) вирішує, що клієнт може бачити: туман війни, оцінка ризику без вмісту місць, лише ключі локалізації.
- **Клієнт** отримує після кожного запиту повний стан забігу й перекладає ключі сам.

## Модель часу

- Ігровий час — ціле `elapsed_minutes`. Година `floor(m / 60) % 24`, день `floor(m / 1440) + 1`, ніч 22:00-05:00.
- Клієнт раз на секунду шле `POST /runs/:id/advance { minutes: speed }` (×1 = 1 хв, ×2 = 2 хв, ×4 = 4 хв), лише коли вкладка видима, гра не на паузі й немає автопаузи. Закрита вкладка = час стоїть.
- Сервер обмежує виклик `maxAdvanceMinutes` (30), відхиляє його на паузі (`clock_paused`) і під час автопаузи (`clock_blocked`).
- Усередині: щохвилини голод і поточна дія (без випадковості); на кожній мітці, кратній `stepMinutes` (10), крок світу з власним `Rng(seed, tick_counter)`. Через абсолютну сітку `advance(60)` дорівнює двом `advance(30)`.
- Цикл зупиняється на першій хвилині, коли з'явилась автопауза (бій, вибір, рівень, смерть), або коли загроза поставила ручну паузу. Відповідь містить `applied` — скільки хвилин минуло насправді.
- Усі таймери абсолютні: `refresh_at_minutes`, `vacant_until_minutes`, `until_minutes` кулдаунів, `wait_until_minutes` груп. Фонових процесів на сервері немає.

## Потік `advance`

```mermaid
sequenceDiagram
  participant C as Клієнт
  participant H as HTTP /advance
  participant S as GameService
  participant R as RunRepository
  participant E as GameEngine
  C->>H: POST /runs/7/advance { minutes: 4 }
  H->>H: zod: minutes 1..1440
  H->>S: apply(user, 7, advance)
  S->>R: findById(7) + перевірка власника
  S->>E: advance(state, 4)
  E->>E: clone, createCtx (EventBus + підписники)
  E->>E: стан годинника: paused / blocked → помилка
  loop кожна хвилина (≤ maxAdvanceMinutes)
    E->>E: голод, регенерація
    E->>E: tickAction (Command)
    E->>E: день / ніч
    alt хвилина кратна stepMinutes
      E->>E: rng = nextRng(seed, tick_counter)
      E->>E: worldStep: табори, групи, сутички, контроль
      E->>E: tickPoints: оновлення точок
      E->>E: зустрічі: загроза, дорога в зоні, привал, місце
    end
    E->>E: syncAutoPause → стоп, якщо бій / вибір / рівень / смерть
  end
  E-->>S: { run, events, applied }
  S->>R: save(run) — одна транзакція
  S-->>C: { run: RunView, events, applied }
  C->>C: оновити екран, сповіщення з подій
```

## Стани

Діаграми станів забігу й точки див. у `PATTERNS.md` (розділ State). Стан годинника:

```mermaid
stateDiagram-v2
  direction LR
  paused --> running: clock paused=false
  running --> paused: clock paused=true або загроза (прапорець)
  running --> blocked: бій, зустріч із групою, вибір, торгівля, лікар, рівень, смерть
  paused --> blocked: те саме
  blocked --> running: ситуацію розв'язано, ручна пауза була знята
  blocked --> paused: ситуацію розв'язано, ручна пауза стояла
```

## ER-схема

Каталог заповнюється seed-ом із `server/content/*.json`; дані гравців у `users`, `runs` і `run_*`.

```mermaid
erDiagram
  users ||--o{ runs : "має"
  runs ||--o{ run_items : "рюкзак і спорядження"
  runs ||--o{ run_points : "стан точок"
  runs ||--o{ run_camps : "табори"
  runs ||--o{ run_units : "групи"
  runs ||--o{ run_location_control : "захоплення"
  runs ||--o| run_actions : "поточна дія"
  runs ||--o{ run_events : "журнал"
  runs ||--o{ run_exposure_cooldowns : "кулдауни"
  locations ||--o{ location_spots : "місця плану"
  locations ||--o{ location_links : "дороги"
  locations ||--o{ scenarios : "сценарії"
  scenarios ||--o{ events : "стадії"
  events ||--o{ event_choices : "варіанти"
  event_choices ||--o{ event_outcomes : "наслідки за ступенем"
  event_outcomes }o--o| events : "next_event_id"
  locations ||--o| hubs : "двір"
  hubs ||--o{ hub_stock : "асортимент"

  users {
    int id PK
    text login UK
    text password_hash
  }
  runs {
    int id PK
    int user_id FK
    text status
    text mode
    int elapsed_minutes
    int paused
    int speed
    int rng_seed
    int tick_counter
    int level
    int xp
    int hp
    int str_dex_con_per_cha
    int food
    int coupons
    int coupons_earned_total
    int kills
    int clears
    int clear_score
    text location_id
  }
  run_items {
    int run_id FK
    text item_id
    int qty
    text equipped_slot
  }
  run_points {
    int run_id FK
    text location_id
    text state
    text scenario_id
    int refresh_at_minutes
    int cleared
    text spots_json
  }
  run_camps {
    int run_id FK
    int id
    text kind
    text location_id
    int pop
    text state
    int vacant_until_minutes
  }
  run_units {
    int run_id FK
    int id
    text kind
    int size
    int home_camp_id
    text at_location_id
    text edge_from
    text edge_to
    int edge_elapsed
    int edge_total
    text state
    text target_location_id
  }
  run_location_control {
    int run_id FK
    text location_id
    text controlled_by
    int unit_id
    int since_minutes
  }
  run_actions {
    int run_id PK
    text type
    int elapsed_minutes
    int duration_minutes
    text payload_json
  }
  run_events {
    int id PK
    int run_id FK
    int minute
    text type
    text data_json
  }
  run_exposure_cooldowns {
    int run_id FK
    text source_key
    int until_minutes
  }
  locations {
    text id PK
    text kind
    text type
    int danger
    real x
    real y
    text icon_key
  }
  location_links {
    text a_id FK
    text b_id FK
    real distance
    int hours
  }
  scenarios {
    text id PK
    text location_id FK
    int level
    int is_anomaly
    text first_event_id
  }
  events {
    text id PK
    text scenario_id FK
    text context
    text kind
    real weight_day
    real weight_night
  }
  event_outcomes {
    int id PK
    text event_id FK
    text choice_id
    text degree
    text effects_json
    text combat_json
    text next_event_id FK
  }
  enemies {
    text id PK
    text kind
    int level
    int hp
    int ac
    int attack_bonus
    text damage_dice
    int xp
    real weight_day
    real weight_night
  }
  weapons {
    text id PK
    text class
    text damage_dice
    int potency
    text ammo_item_id
    text icon_key
  }
  items {
    text id PK
    text type
    int price
    text rarity
    text icon_key
    text data_json
  }
```

Таблиці `enemies`, `weapons`, `items` не мають зовнішніх ключів до інших таблиць каталогу (на них посилаються JSON-поля ефектів), тому на діаграмі без зв'язків. Індекси: `runs(user_id, status)`, по одному індексу на кожну таблицю рейтингу, `events(context, kind)`, `run_events(run_id, id)`.

## Структура репозиторію

```
client/
  src/
    api.ts            типи відповіді (з рушія) і fetch
    game.tsx          GameProvider: стан, годинник клієнта, дії, сповіщення
    components/       Shell (рамка КПК, керування часом), ItemIcon, дрібні UI-елементи
    tabs/             Журнал, Карта, Місце (план + торгівля + лікар), Герой і Рюкзак, Рейтинг
    screens/          вхід, новий забіг, смерть, підвищення рівня
    dev/IconsPage.tsx /dev/icons
    locales/uk|en/    ui, world, scenarios, encounters
    assets/icons/     згенеровані SVG
server/
  content/            JSON-контент і balance.json
  src/
    engine/           рушій (types, rng, dice, clock, graph, events, advance, game, view,
                      actions/, combat/, hero/, run/, scenes/, world/)
    repo/             інтерфейси, prisma/, memory/
    http/             auth, game
    db/               підключення Prisma, seed каталогу
    generated/        Prisma Client (генерується при npm install, не в Git)
  prisma/             schema.prisma і migrations/ (SQL кожної міграції)
    sim/              боти й звіт балансу (sim.ts), поєдинки (duel.ts)
  test/               vitest
scripts/              gen-icons.ts (іконки й favicon), e2e.ts (наскрізний сценарій), play-api.ts, smoke-health.ts
docs/                 ця документація
```
