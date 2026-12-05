# Прогрес

Усі вимоги розділів 2-12 основного промту й додатку, згруповані за 9 етапами розділу 11.

Позначки: `[x]` працює й перевірено (у дужках чим), `[~]` зроблено частково (написано, чого бракує), `[!]` залежить від відкритого питання (посилання на `OPEN_QUESTIONS.md`), `[ ]` не зроблено.

Скорочення перевірок: **encounter** `encounter.test.ts`, **core** `server/test/engine-core.test.ts`, **world** `world.test.ts`, **hero** `hero-combat.test.ts`, **contracts** `contracts.test.ts`, **api** `api.test.ts`, **seed** `seed.test.ts`, **i18n** `i18n-icons.test.ts`, **auth** `auth.test.ts`; **e2e** `npm run e2e`; **sim** `npm run sim`; **duel** `npm run sim:duel`; **знімки** — headless Edge (див. `AUDIT.md`).

Файл створено після додатку до промту, коли код уже існував; кожен пункт перевірено заново.

## Етап 0. Вихідні документи

- [x] Прочитано промт і `mechanics-journal.md`; при розбіжностях діє журнал (час іде сам, зони замість небезпеки доріг).
- [!] `game-design.md` і `map-points.md` у проєкт не потрапили, роботу зроблено без них → [OPEN_QUESTIONS #1](OPEN_QUESTIONS.md).
- [x] Невизначені числа й контент вибрано самостійно, рішення в `DECISIONS.md`.

## Етап 1. Каркас, `/health`, клієнт-заглушка, i18n

- [x] Монорепозиторій `client/` + `server/`, npm workspaces, запуск однією командою (`npm run dev`, `npm start`; B1 у `AUDIT.md`).
- [x] TypeScript `strict` на сервері й клієнті (`npm run typecheck` без помилок).
- [x] `GET /api/health` → `{ ok: true, title: "The Home" }` (api, e2e).
- [x] `react-i18next`, українська й англійська, перемикання будь-коли (знімки: UK і EN).
- [x] `GAME_TITLE` в одному конфігу сервера, `app.title` у локалях, заголовок сторінки з того ж ключа (i18n: назва однакова в обох мовах).
- [x] Документи українською, код, коментарі й коміти англійською.

## Етап 2. Схема БД, контент-скелет, seed

- [x] Схема SQLite: `users`, `runs` (`elapsed_minutes`, `paused`, `speed`, `rng_seed`, `tick_counter`, `coupons_earned_total`, ресурси, `level`, `xp`, характеристики), `locations`, `location_links`, `scenarios`, `events` (`context`, `kind`), `event_outcomes` (`next_event_id`), `enemies` (`kind`, `weight_day`, `weight_night`), `weapons`, `items`, `run_items` (`equipped_slot`), `hub_stock`, `run_points`, `run_camps`, `run_units`, `run_location_control`, `run_actions`, `run_events`, `run_exposure_cooldowns` (`server/src/db/schema.ts`).
- [x] Зовнішні ключі й індекси (рейтинги, `runs(user_id, status)`, `events(context, kind)`, `run_events(run_id, id)`).
- [x] Увесь контент у `server/content/*.json`, усі числа в `balance.json` (константи балансу винесено з коду під час аудиту).
- [x] `npm run db:seed` ідемпотентний (seed: двічі поспіль, каталог з бази дорівнює JSON).
- [x] Тест seed: 12 локацій, 22 з'єднання, `hours ≥ 1` (seed); у хабах немає таборів і зони не накривають хаби (world).
- [x] Рівно 22 дороги зі списку промту (contracts: «exactly the 22 roads»).
- [x] Час дороги = відстань / 130, округлено, мінімум 1 год (seed перевіряє формулу для кожної дороги).

## Етап 3. Репозиторії й авторизація

- [x] Repository: інтерфейси `UserRepository`, `CatalogRepository`, `RunRepository`, `LeaderboardRepository`.
- [x] Реалізації на `better-sqlite3` і in-memory; однаковий контрактний тест для обох (contracts: «Repository contract: sqlite / memory»).
- [x] Агрегат забігу пишеться однією транзакцією й читається без втрат (core: «run repository»; contracts).
- [x] Реєстрація й вхід: JWT + bcrypt, лише логін, валідація формату, дублікат, невірний пароль (auth, api).
- [x] Чужий забіг недоступний (api: «does not let one player touch another player's run» → 404).

## Етап 4. Ядро рушія: годинник, `advance`, голод, доба, State, Command, EventBus

- [x] Рушій у `server/src/engine/`, без Express і SQLite, без `Math.random`/`Date.now` (grep у `AUDIT.md`).
- [x] `elapsed_minutes`; година, день, ніч 22:00-05:00 (core: «tracks day, hour and the day/night switch»).
- [x] Швидкості пауза / ×1 / ×2 / ×4; ×1 = 1 ігрова хвилина за реальну секунду, у `balance.json` (core: «clock state»; знімок: 08:00 → 08:24 за 6 с на ×4).
- [x] `POST /runs/:id/advance { minutes }`: обмеження `maxAdvanceMinutes` 30, відмова на паузі, підкроки по `stepMinutes` 10, збір подій (core: «caps one call…», «rejects advance while paused»).
- [x] Пауза й швидкість зберігаються в забігу; `POST /runs/:id/clock` (api, e2e).
- [x] Час іде лише коли клієнт відкритий і не на паузі (клієнт не шле `advance`, якщо вкладка прихована; фонових процесів на сервері немає).
- [x] Детермінізм: `rng_seed` + `tick_counter`; той самий seed — той самий забіг (core: «same seed reproduces the same world»).
- [x] `advance(60)` = двічі `advance(30)`, а три дні батчами по 30, 7 і 1 хвилині дають однаковий стан (core).
- [x] Рушій чистий: вхідний стан не змінюється (core: «is pure»).
- [x] Таймери в абсолютних хвилинах (`refresh_at_minutes`, `vacant_until_minutes`, `until_minutes`, `wait_until_minutes`).
- [x] Голод безперервний, також у хабі; на нулі спадає HP; попередження; смерть від голоду (core: «hunger»).
- [x] State: режими map / travel / plan / scene / combat / dead; заборонена дія повертає зрозумілу помилку (core: «run mode state machine»).
- [x] State точки fresh / in_progress / recovering (hero: «points, scenarios and checks»).
- [x] State годинника running / paused / blocked (core: «auto-pause blocks both advance and resume»).
- [x] Command: `Travel`, `SearchSpot`, `Rest`, `MakeCamp`, `Heal`, `Trade` (+ `Equip`) із `start/tick/complete/interrupt` (core, contracts: «Command: interrupt»).
- [x] Нова дія лише коли поточної немає; `POST /runs/:id/action/cancel`; Travel можна скасувати й повернутися назад по ребру (core, contracts).
- [x] Пошук місця триває 20-90 хв (контент: 20-90; hero: «searching a spot is a lasting action»).
- [x] Observer: EventBus із підписниками журнал (останні N у `run_events`), відповідь `advance`, лічильники рейтингу, автопауза/автосповільнення.
- [x] Доменні події: `UnitSpawned`, `UnitArrived`, `SkirmishResolved`, `CampCollapsed`, `CampFounded`, `LocationControlChanged`, `PlayerEncounter`, `RoadZoneEntered`, `RoadEncounter`, `ScenarioRefreshed`, `DayNightChanged`, `HungerWarning`, `ThreatNear`, `ActionCompleted`, `ActionInterrupted`, `PlayerDied` (+ `RoadZoneLeft`; core, world, contracts; e2e і `play:api` друкують побачені події).
- [x] Автопауза: бій, вибір у сценарії, торгівля й лікар, смерть, рівень; загроза за прапорцем `autoPause.threat` (core, world).
- [x] Автосповільнення до ×1, коли ворожа група за один перехід, і сповіщення (world: «slows the clock to x1 and warns once»).

## Етап 5. Живий світ

- [x] Три види з кольорами: змінені червоні, сусіди зелені, ключники жовті з червоною обводкою (знімки карти).
- [x] 6 таборів на старті (2+2+2), на різних точках, не в хабах (world: «starts with 2+2+2 camps…»).
- [!] Табори щонайменше за 2 переходи: гарантовано для перших трьох, решта «якомога далі», бо на цьому графі лише 4 точки попарно не сусідні → [OPEN_QUESTIONS #2](OPEN_QUESTIONS.md).
- [x] Стан табору `pop`, `state`, `vacant_until_minutes`; ріст щогодини Strategy за видом; стеля від небезпеки (world: «growth follows the strategy…»).
- [x] Колапс при малій чисельності, кулдаун 48 год, відродження на вільній точці за тим самим правилом (world).
- [x] Групи `run_units`: вид, розмір, дім (або NULL), місце або ребро з прогресом, стан idle/moving/holding/returning, ціль (схема; рішення про `edge_elapsed/edge_total` у `DECISIONS.md`).
- [x] Народження групи, коли `pop` перевищує поріг (world: «a camp sends out a group…»).
- [x] Рух по ребрах зі швидкістю за часом ребра (world: «move along graph edges…»).
- [x] Strategy руху: змінені полюють уночі й повертаються до світанку; ключники патрулюють, стоять кілька годин, займають місця; сусіди ходять караванами між своїми таборами й хабами (world).
- [x] Ворожі групи не заходять у хаби (world: «hostile groups never enter a hub»).
- [x] Контроль `run_location_control`: захоплення після кількох годин, небезпека +1, зачистка шкодить утримувачам (world, hero: «clearing a scenario on mercenary ground…»).
- [x] Сутички лише на місцях, щокроку, чиста функція, розмір × множник виду, розкид, програвши зменшуються або відступають; пари змінені–ключники, сусіди проти обох; табір обороняється (world: «skirmishes»).
- [x] Сусіди підсилюють свій табір: група, що повернулась, вливається в населення; група без дому приєднується до найближчого табору сусідів.
- [x] Зустріч на місці: автопауза й покроковий вибір дій (див. «Додаткове завдання» нижче), бій через Factory за видом групи й ваги доби; сусіди дають дружню подію; втеча — на попереднє місце (world: «encounters with the player»; encounter; hero: втеча).
- [x] Зони впливу: коло навколо табору й групи, радіус від `pop`/`size` і виду; ключники, що утримують місце, мають ширшу зону; зона рухомої групи рухається (world, `zones.ts`).
- [x] Перетин ребра з колом зони, небезпечні ділянки (world: «segment-circle intersection…»).
- [x] Шанс на дорозі лише в зоні: `p_hour = base × (1 + k × pop/size) × timeOfDay`, межі, `p_step = 1 − (1 − p_hour)^(step/60)` (world, contracts).
- [x] Шанс не залежить від розміру підкроку: формула, статистичний тест для кроків 5-60 хв, рушій із кроком 5 і 20 хв (contracts: «Zone event chance and the step size»).
- [x] Не більше однієї події за прохід, кулдаун джерела `exposureCooldownHours` у `run_exposure_cooldowns` (world: «an event happens only inside a zone, once per passage…»).
- [x] Хаби й підступи безпечні (world: «hubs and their approaches are safe…», «camp zones never cover a hub»).
- [x] Події на дорозі за видом зони з `context = 'road'`: змінені — засідка (Чуття, щоб помітити); ключники — данина (заплатити / Харизма / битися / відступити), засідка, переговори; сусіди — допомога, обмін, підказка, дарунок; чотири ступені успіху; автопауза; після події Travel продовжується або відступ веде на початок ребра (world: «retreating from a road event…»; e2e: `travel_zone_event`).
- [x] Видимість зон: відомі табори показують зону, ділянки доріг підсвічені кольором виду з якісним ризиком; невідомі приховані туманом (world: «fog of war»; знімки карти).
- [x] Туман війни: відвідані, сусідні, де є сусіди; записано в `DECISIONS.md` (world).
- [x] Крапки на карті зі стану: `pop` таборів, групи на місці або на ребрі з інтерполяцією (знімки карти).

## Етап 6. Герой, бій, Factory, плани, сценарії

- [x] Характеристики Сила, Спритність, Статура, Чуття, Харизма; модифікатор `v − 10` (з 03.12.2026, див. «Очки характеристик» нижче; раніше `floor((v − 10) / 2)`); старт 10 + 3 очки, 8–13, максимум 15, числа в конфігу (hero).
- [x] Рівні 1-10, XP за вбитих (від різниці рівнів) і зачистки, поріг 100 × рівень; підвищення = автопауза, HP, +1 до кидків, очко характеристики на рівнях 4 і 8 (раніше +1 на 2/4/6/8/10 при модифікаторі вдвічі меншому) (hero: «levels up at 100 x level XP…»; e2e: `level_up`).
- [x] Слоти відлунків 1 / 2 з 4 рівня / 3 з 8 рівня (hero).
- [x] HP = 12 + (6 + мод Статури) × (рівень − 1) + мод Статури, параметри в `balance.json` (hero).
- [x] КБ = 10 + рівень + min(мод Спритності, ліміт броні) + броня + відлунки + тимчасові ефекти; «Захист» +2 (hero: «AC = …»).
- [x] Броня з `ac_bonus`, `dex_cap`, `str_req` і штрафом до Спритності при нестачі Сили (hero).
- [x] Зброя: кубик, ближня/стрілецька, `potency`, тип набоїв (контент, hero).
- [x] Відлунки з бонусами й мінусами (seed: кожен має мінус; hero).
- [x] Decorator: базовий герой → броня → зброя → відлунки → тимчасові ефекти, кожен шар лише додає (hero: «layers stack in order…»).
- [x] Екіпірування й зняття — дія `Equip` 2 хв (core: «only one action at a time…»).
- [x] Кидки `d20 + мод + рівень + бонус` проти КБ або DC, у відповідь повний розклад (hero: «ranged attack…», e2e: `combat_rolls` перевіряє `total = d20 + parts`).
- [x] Чотири ступені успіху, натуральні 20 і 1 зсувають ступінь (hero: «four degrees…»).
- [x] Атака ближня (Сила) і стрілецька (Спритність); шкода кубик + мод (Сила для ближньої); крит. успіх = подвійна шкода; крит. провал = осічка (hero).
- [x] Ініціатива `d20 + Чуття + рівень` для героя; для ворога `d20 + рівень + 2`, бо Чуття у ворогів немає (hero; рішення в `DECISIONS.md`).
- [x] Дії бою Strategy: атака, ближній бій, приціл +2, захист +2 КБ, предмет, втеча (Спритність проти DC, крит. провал = вільна атака ворога) (hero).
- [x] Ворог атакує `d20 + attack_bonus` проти КБ героя з тими самими ступенями (hero).
- [x] Перевірки у виборах сценаріїв з `check` і чотирма наслідками; рятівні кидки Статури, Спритності й Чуття (hero: «checks roll…», «saving throws…»; contracts: «saving throws in content cover…»).
- [x] DC = 10 + 2 × небезпека + рівень сценарію, формула в конфігу (hero).
- [x] Шаблони ворогів із повним блоком (`kind`, `level`, `hp`, `ac`, `attack_bonus`, `damage_dice`, `saves`, `xp`, ваги дня/ночі) (seed).
- [x] Factory ворогів: рівень за небезпекою, масштабування шаблону, ваги дня/ночі (hero: «enemy factory»).
- [x] Factory сценаріїв і подій: вміст точки на цикл оновлення, вибір подій дороги й дружніх подій (`ScenarioFactory.roll`, `pickEvent`).
- [x] План локації: 4-6 нумерованих місць, назва й приблизна оцінка ризику без вмісту; вихід на карту (seed; world: «the plan shows only an approximate risk…»; знімок плану точки).
- [x] Вибір місця = пошук і перший вибір сценарію; вихід до першого вибору безкоштовний; `POST /runs/:id/spot` (hero: «leaving the plan before the first choice is free…»).
- [x] Стадії через `next_event_id`; вихід посеред сценарію або втеча = без зачистки, з кулдауном і наслідками; повне проходження = зачистка з балами (hero).
- [x] Сценарій фіксований до оновлення: `refresh_at_minutes`, `refresh_hours`, коротший `cleared_refresh_hours` (hero: «…then the point refreshes with a new scenario»).
- [x] Відлунок на аномалії гарантований на фінальній стадії (hero: «an anomaly guarantees an artifact…»).
- [x] Привал: на точці (не в хабі) і в дорозі поза ворожими зонами; коштує їжу й набір; 2/4/8 год; швидше HP; нічний напад від небезпеки, доби, Чуття, укриття й сусідів поруч; перевірка Чуття на раптовість; не скидає кулдауни; `CampMade`/`CampBroken` (core, world: «night raids…», contracts; e2e: `camp`).

## Етап 7. Хаби, смерть, рейтинги

- [x] План двору: Лікар, Торговець, Відпочинок, Вихід; `POST /runs/:id/npc { npcId, action }` (seed, hero: «hubs…»; знімок плану двору).
- [x] Лікар лікує за гроші (30 хв, оплата після лікування) (hero: «the doctor heals…»).
- [x] Торговець купує й продає, різні асортименти й ціни в хабах; Харизма ±15% (hero: «the two hubs have different stock…», «Charisma moves prices…»; e2e: `trade_buy_sell`).
- [x] Відпочинок у хабі — дія `Rest`, безпечний, дешевший за привал (core: «rest in a hub…»).
- [x] Смерть = кінець забігу, запис у рейтинг; одне життя на забіг (core, api, e2e: `death`).
- [x] Чотири рейтинги через `ORDER BY`: дні, `coupons_earned_total` (росте при продажах), вбиті, зачистки з вагою небезпеки; лише логін (api, contracts: «leaderboard…»; e2e: `leaderboard`).
- [x] Стан зберігається після кожної дії й кожного `advance` (`GameService.apply`; api: стан після перезапиту збігається).
- [x] Сервер повертає ключі локалізації, а не готові рядки; мова міняється будь-коли (`engine/view.ts` віддає id і ключі; знімки UK і EN з того самого стану).
- [x] Ендпоїнти: `auth/register`, `auth/login`, `runs`, `runs/current`, `advance`, `clock`, `travel`, `spot`, `choice`, `combat`, `equip`, `levelup`, `npc`, `rest`, `action/cancel`, `leaderboard?type=…` (+ `plan`, `use`, `camp`, `abandon`, `content`); кожна відповідь має повний стан і події; валідація `zod` і помилки кодами (api, e2e).

## Етап 8. Клієнт (КПК)

- [x] Приглушена оливково-сіра палітра, акцент в одній змінній, рамка пристрою, вкладки вгорі з годинником праворуч, світло під активною вкладкою, смужка ресурсів, JetBrains Mono з кирилицею (знімки).
- [x] Керування часом поруч із годинником: ⏸, ×1, ×2, ×4, гарячі клавіші Пробіл і 1-4, «автопауза: причина», прогрес поточної дії (знімки; Пробіл і 4 перевірені в браузері).
- [x] Карта: схема з 12 місцями, зони таборів, крапки груп, що плавно рухаються по ребрах, «ви тут» і маркер гравця в дорозі, фільтри, масштаб, панель «Світ зараз», туман війни (знімки карти).
- [x] Маршрут: попередній маршрут із часом, ділянки в зонах кольором виду з якісним ризиком; під час Travel сповіщення про вхід у зону й вихід із неї (`RoadZoneEntered`/`RoadZoneLeft`; contracts: «entering and leaving»).
- [x] Сповіщення з доменних подій і журнал подій (знімки журналу).
- [x] Вкладка «Герой»: характеристики, рівень, XP, КБ, HP, слоти; шари характеристик (знімок).
- [x] Рюкзак: екіпірування й відлунки з бонусами та мінусами.
- [x] Модальне вікно підвищення рівня з вибором характеристики.
- [x] Бій: розклад кидків (d20, модифікатори, підсумок, ступінь) з анімацією кубика й журналом раундів (знімки бою).
- [x] Плани локацій і дворів: вид зверху, нумеровані місця, панель обраного місця праворуч (знімки).
- [x] Торгівля, рейтинг (4 списки), вхід, смерть, мобільна версія з нижньою навігацією (знімки).
- [x] Показ наслідків дій (+/− ресурсів) (знімок після бою: «+14 талонів +40 XP +5 набоїв»).
- [x] Немає картинок чи елементів з оригінальних ігор (i18n: «nothing in the code or content carries names from other games»; усі іконки згенеровані).
- [x] Макетів для частини екранів немає, зроблено за описом у стилі наявних (див. OPEN_QUESTIONS #11).

### 7а. Іконки

- [x] Власні SVG 64×64, тонкий контур, `currentColor`, свічення, темна підкладка, один `viewBox`, без залежностей; генератор `scripts/gen-icons.ts` (i18n: «icons are self-contained…»).
- [x] Охоплення: зброя, броня, 8 відлунків, предмети, ресурси й статуси, точки карти (i18n: «covers every required category»; `/dev/icons`).
- [x] Колір за рідкістю; мінуси відлунків червоною смужкою (`/dev/icons`).
- [x] `<ItemIcon id rarity size />` із запасною іконкою; `icon_key` у таблицях `weapons`/`items`; контент посилається на ключ.
- [x] Доступність: `aria-label`/`title` через i18n; контраст тексту й іконок ≥ 4.89:1 (розрахунок у `AUDIT.md`).
- [x] Ті самі іконки в рюкзаку, торгівлі, бою, плані локації й на карті.
- [x] Сторінка `/dev/icons` і тест, що кожен `icon_key` має файл (i18n: «every icon_key in the content has a file»).

## Етап 9. Контент, симуляція, тести, документація

- [x] 12 локацій (2 хаби + 10 точок), власні назви, небезпека 1-4, власні координати (seed; `WORLD.md`).
- [x] Для кожної точки план із 4-6 місцями й 2-3 сценарії зі стадіями й розгалуженнями (seed: «every point has 2-3 scenarios…»).
- [x] Хаби з власними асортиментами.
- [x] Вороги: 5 змінених і 4 ключники, рівні 1-7, різні ваги дня/ночі (seed).
- [x] Зброя 8 (ближня й стрілецька, різні кубики й `potency`), броня 5 (легка, середня, важка з `dex_cap` і `str_req`), відлунки 8 з бонусами й мінусами, предмети (seed).
- [x] Дружні події сусідів; події дороги по 3-4 на вид із перевірками, чотирма наслідками й вагами доби (seed: «…road events»).
- [x] Обидві мови повністю (i18n: «both languages have exactly the same keys», «every piece of content has its texts in both languages»).
- [x] Тон похмурий із сухим гумором, без запозичень (i18n: перевірка заборонених назв).
- [x] Тести рушія з розділу 9, 125 перевірок (`npm test`).
- [x] `npm run sim`: N забігів ботами з різними стратегіями (обережний, ризикований, фермер); тривалість життя, смерті за місцями, заробіток, частота зустрічей, стан світу через 7 днів.
- [x] Влучання по ворогу рівня локації 55-65% (duel 62%, боти 60-64%).
- [x] Бій 3-5 раундів у середньому (duel 4.2; боти по всіх боях 2.5-4.2). У ботів бої саме зі «своїм» рівнем довші → OPEN_QUESTIONS #13.
- [x] Голод змушує виходити з хаба (`DECISIONS.md`, баланс).
- [!] «Ферма безпечних точок невигідна»: за грошима так (19 проти 129 талонів на день), але фермер живе найдовше й виграє таблицю днів → [OPEN_QUESTIONS #5](OPEN_QUESTIONS.md).
- [x] Ризик окупається за умови підготовки (обережний бот росте до небезпеки 4 і заробляє найбільше).
- [x] Світ не застигає й не вимирає (sim: 7 днів, 20 світів).
- [x] Підсумок балансу в `DECISIONS.md`.
- [x] Повний забіг скриптом через API (`npm run e2e`, `npm run play:api`) і перевірка клієнта (знімки, `AUDIT.md`).
- [x] `README.md` (запуск за три команди, `.env.example`, структура, скрипти), `PATTERNS.md` (проблема, UML, де в коді, приклад для кожного з семи), `ARCHITECTURE.md` (шари, ER, потік `advance`, стани, модель часу), `WORLD.md`, `DECISIONS.md`, `OPEN_QUESTIONS.md`, `.gitignore` без секретів.

## Розділ 11. Коміти

- [~] Коміт після кожного етапу: етапи 1, 2, 3, 7, 8, 9 окремими комітами, а 4, 5 і 6 одним (модулі не компілюються окремо; `DECISIONS.md`).

## Розділ 12. Фініш

- [x] Чистий клон запускається за README, тести й seed проходять, клієнт і сервер стартують, час іде, пауза й швидкості працюють, групи рухаються (`AUDIT.md`, розділ B).

## Додаткове завдання: поява групи на локації гравця → покроковий режим

Завдання з `agent-task-arrival-encounter.md`. Нова тестова група **encounter** — `server/test/encounter.test.ts`.

- [x] Подія `GroupArrivedAtPlayer` (`unitId`, `kind`, `size`, `locationId`, `arrivedBy`, `noticed`); лише для локації, де стоїть гравець; на дорозі й під туманом її немає (encounter: «under the fog of war or on the road nothing happens»).
- [x] Розрізняється, хто до кого прийшов: група зайшла (`unit`) чи гравець увійшов до групи (`player`) (encounter).
- [x] Режим: новий стан `encounter` (State `EncounterModeState`), автопауза `encounter` за прапорцем `balance.autoPause.encounter`, годинник заблоковано до рішення (encounter, world).
- [x] `run.encounter = { unitId, kind, size, locationId, phase: 'arrival' | 'hiding' | 'noticed', noticed, arrivedBy, cover, round, quietWaits, returnMode, log, lastKey }`; зберігається в `misc_json` без зміни схеми (encounter: «persistence», SQLite і memory).
- [x] Перший огляд групи (кидок пильності зі штрафом «щойно зайшли») вирішує, чи героя вже помітили (encounter).
- [x] Дії як Strategy, окремий клас на дію: `HideStrategy`, `AmbushStrategy`, `WaitStrategy`, `FleeStrategy`, а також `FightStrategy` і `ParleyStrategy` (лише ключники); кожна має d20 із чотирма ступенями й наслідки: сховався / не помітили / помітили / бій із сюрпризом чи без / група пішла / втеча / відкуп (encounter: «strategies», по тесту на кожну стратегію).
- [x] Перехід у бій: сюрприз гравця або ворога, бонус ініціативи, поранений ворог після критичної засідки; бій пов'язаний із групою (перемога зменшує її) (encounter, world).
- [x] Command: `EncounterCommand` валідує запит (режим, дія, доступність, група на місці), виконує стратегію, застосовує наслідок і публікує `EncounterResolved` в EventBus → журнал і відповідь API (encounter: «validates the request and announces…»).
- [x] `buildRunView` віддає лише id, числа й ключі локалізації: стан зустрічі, кидки, список дій із DC і причинами блокування (`noticed`, `cannot_talk`, `need_coupons`) (encounter: «the view gives ids, numbers and keys only…»).
- [x] `POST /runs/:id/encounter { action }` з валідацією `zod` (e2e: віха `group_encounter`).
- [x] Баланс у `balance.json` (`groupEncounter`): базова складність, укриття (і подвійне для «сховатися»), ніч/день, бонус схованки, штраф «помітили», штраф «зайшли відкрито», штраф першого огляду, пильність за видом і розміром групи, погоня, бонус за стрілецьку зброю й ініціативу, мито, кулдаун.
- [x] Сусіди не нападають: без зустрічі, дружня подія з власними діями (encounter: «allies never start a standoff»).
- [x] Детермінізм: той самий стан і той самий вибір дають той самий результат (encounter: «is deterministic»).
- [x] Без автопаузи (`autoPause.encounter = false`) час іде, а герой, що не відповідає, «завмирає» щокроку (encounter: «without the auto-pause»).
- [x] Клієнт: панель зустрічі у вкладці «Журнал» у стилі сцен (`EncounterPanel.tsx`), сповіщення й записи журналу, тексти uk + en (`locales/*/standoff.json`); локалізація всіх ключів, які може видати зустріч (encounter: «localisation of the standoff»).
- [x] Сценарій у браузері (headless Edge, `AUDIT.md`): гравець на Складі → заходить група ключників → «автопауза: зустріч» → вибір дій → у журналі «Ви сховалися», «Вас не помітили» / «Вас помітили», «Зустріч переросла в бій» або «Ключники пішли далі»; помилок у консолі немає.
- [x] Бот симуляції, `e2e` і `play-api` грають через новий режим (sim, e2e 15/15).
- [x] `npm test` (144) і `npm run typecheck` без помилок.
- [x] Три старі тести, що фіксували правило «ворожа група на місці → одразу бій», переписано під нове правило з цього завдання (зустріч → «вийти й битися» → бій), а не послаблено.

## Підсумок

| Позначка | Кількість |
|---|---|
| `[x]` | 159 |
| `[~]` | 1 |
| `[!]` | 3 |
| `[ ]` | 0 |

Наступний пункт: рішення автора щодо `[!]` (OPEN_QUESTIONS #1, #2, #5).

## Вимоги курсу

Завдання з `agent-task-course-requirements.md`. Перевірки після кожного кроку: `cd client && npm run lint && npm run typecheck && npm run build`, `cd server && npm run lint && npm run typecheck && npm test`.

- [x] ESLint: плоский конфіг, `typescript-eslint`, `react-hooks`, `react-refresh`, `no-explicit-any` = error, скрипти `lint`, збірка клієнта запускає лінтер; усі зауваження виправлено без глобальних вимкнень (`npm run lint`: 0 помилок, 0 попереджень).
- [x] React Router 6: маршрути `/`, `/map`, `/place`, `/hero`, `/bag`, `/board`, `/login`, `/new-run`, `/dead`, `/dev/icons`, `*` (404); захищена обгортка з `<Outlet>`; вкладки — `NavLink`; стан вкладки прибрано; ліниві вкладки лишились; `vercel.json` і `_redirects` (знімки: прямі адреси, оновлення сторінки, «назад», 404).
- [x] Context API + `useReducer` для сесії, обґрунтування в `DECISIONS.md` («Вимоги курсу»).
- [x] CSS-модулі: 11 модулів + `base.css`, `styles.css` видалено, `cx()`, явні таблиці для динамічних класів, без `:global`; знімки 20 екранів до/після збігаються (див. `DECISIONS.md`). Взаємодія перевірена в headless Edge: `:focus-visible` з клавіатури, `prefers-reduced-motion` зупиняє анімації, підказка `Tip` відкривається з фокусу, зум плану масштабує, перетягування фону зсуває план, а натискання на місце — ні (`.closest()` із класами модуля). Взаємодія перевірена в headless Edge: `:focus-visible` з клавіатури, `prefers-reduced-motion` зупиняє анімації, підказка `Tip` відкривається з фокусу, зум плану масштабує, перетягування фону зсуває план, натискання на місце — ні (`.closest()` з класами модуля).
- [x] База: Prisma 7 + PostgreSQL (варіант А). `server/prisma/schema.prisma` з усіма таблицями (звірено з колишнім `schema.ts`), міграція `server/prisma/migrations/…_init`, скрипти `db:migrate`, `db:deploy`, `db:seed`; репозиторії на Prisma з тими самими інтерфейсами, in-memory реалізація лишилась; `DATABASE_URL` лише з оточення. `npm test`: без бази 133 пройдено + 13 PostgreSQL-тестів пропущено; з `TEST_DATABASE_URL` (PostgreSQL 17.5, `npx prisma dev`) — 146 з 146. `npm run e2e` 15/15 і в пам'яті, і на PostgreSQL. `db:deploy` і `db:seed` перевірені на тій самій базі. На Neon не перевірялось (акаунт студента).
- [x] JWT + bcrypt: секрет лише з `JWT_SECRET` без запасного значення (сервер без нього не стартує), cost 10, термін 30 днів, middleware на всіх маршрутах гри, хеш не віддається, вхід валідує `zod` (auth).
- [x] Секрети: `.env` поза Git, `.env.example` з усіма змінними без значень (`DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN`, `PORT`, `VITE_API_URL` + необов'язкові `SHADOW_DATABASE_URL`, `TEST_DATABASE_URL`); історія Git перевірена — справжніх секретів немає (`DECISIONS.md`).
- [x] TypeScript strict; `any` немає ніде, включно зі `scripts/` (тепер перевіряються `npm run typecheck`).
- [x] Запити: лише через `client/src/api.ts`, `Authorization`, `VITE_API_URL` із запасним `/api`, помилки показуються гравцеві (рейтинг: текст і повтор).
- [x] Express: `PORT` з оточення, CORS лише для `CORS_ORIGIN`, `helmet`, стиснення brotli/gzip, кеш `/assets` (`http-security.test.ts`; браузерна перевірка того самого origin і окремих адрес клієнта й API).
- [x] Lighthouse на мобільному (Lighthouse 13.6.0 CLI, форм-фактор mobile, стандартне імітоване уповільнення, headless Edge; production-збірка, яку віддає Express зі стисненням brotli, `localhost`; по 3 прогони, медіана). Сторінки гри — після входу, з активним забігом.

  | Сторінка | Performance | Accessibility | Best Practices |
  |---|---|---|---|
  | `/login` | 100 | 100 | 100 |
  | `/` (журнал) | 100 | 100 | 100 |
  | `/map` | 100 (прогони 99–100) | 100 | 100 |
  | `/place` (двір табору) | 100 (прогони 99–100) | 100 | 100 |
  | `/hero` | 100 | 100 | 100 |
  | `/bag` | 100 | 100 | 100 |
  | `/board` | 100 | 100 | 100 |

  До виправлень: `/login` Accessibility 93 (малі кнопки мови, немає `<main>`), журнал і карта 96 (смуги без назви), `/hero` 97 (контраст заблокованих слотів), `/place` Best Practices 96 (пропорції картинки двору). Масштаб 200 % (CSS-ширина 720 px): на жодній сторінці немає горизонтальної прокрутки. Обмеження виміру: локальний сервер без мережевих затримок, крім імітованих Lighthouse; на хостингу (HTTPS, інший сервер) числа можуть бути нижчими — їх варто переміряти на продакшн-адресі в Chrome DevTools.
- [x] Git: 22 коміти (`git rev-list --count HEAD`), історію не переписано; `.gitignore` без `node_modules`, `.env`, `dist`, `*.db`, згенерованого Prisma Client.
- [x] README: опис, скріншоти (`docs/screenshots/`), стек, структура, запуск із `.env` і міграціями, скрипти, тести з PostgreSQL, розділ «Деплой» зі змінними оточення, посилання на `docs/`. Посилання на продакшн — заглушки, їх вписує студент після деплою.
- [~] Деплой: підготовлено `render.yaml` (API), `client/vercel.json` і `client/netlify.toml` (клієнт), інструкцію для Neon; production-режим сервера перевірено локально (`NODE_ENV=production`, міграції, CORS). Саму публікацію виконує студент — потрібні його акаунти; на Vercel/Render/Neon не перевірялось.
- [x] Журнал ШІ: `docs/AI_USAGE.md` з місцем «Що зробив студент сам»; текст записки агент не писав.

## Тестовий користувач і режим розробника

Завдання `agent-task-dev-tester.md`. Тестова група **dev** — `server/test/dev-tools.test.ts`.

- [x] Вмикається лише поза production і з `ENABLE_DEV_TOOLS=true`; логін і пароль з `DEV_TESTER_LOGIN` / `DEV_TESTER_PASSWORD`, у `.env.example` без пароля; пароль — bcrypt (dev: «needs ENABLE_DEV_TOOLS=true…», «is created once with a bcrypt hash»).
- [x] Тестер створюється при старті сервера (і in-memory, і PostgreSQL) та в `npm run db:seed`; повторно не дублюється (dev, також на PostgreSQL).
- [x] Новий забіг тестера: уся зброя й броня по 1, набої 999, витратні предмети, відлунки, набори й здобич по 99, талони 9999, їжа 99, повне HP — через `TesterKitCommand` (dev: «kit…», HTTP «the test user… starts with everything»).
- [x] `/api/dev/runs/:id/stats`, `/give`, `/set`, `/time`, `/kit` і `/dev/status`, валідація zod, межі не перевищуються, кожна зміна — подія `DevAdjusted` у журналі (dev).
- [x] 404 для звичайного гравця, для чужого забігу і коли режим вимкнений (production), навіть без токена (dev: HTTP).
- [x] Сторінка `/dev/tools` з `Panel`, `Btn`, `Bar` (без нового CSS), лише в `npm run dev` з `VITE_ENABLE_DEV_TOOLS=true`; у production-збірці її немає навіть із прапорцем (перевірено пошуком у зібраних файлах). У headless Edge: вхід `tester_1`, новий забіг із набором, +10 Сили, +5 аптечок, талони й рівень, перемотка 90 хв.

## Очки характеристик (agent-task-gameplay-tweaks.md, пункт 2)

Пункт 1 (швидкість) за рішенням студента не виконувався.

- [x] 1 очко = +1 до характеристики **і до її бонусу** (модифікатор = значення − 10); старт 8–13 із поверненням очка при зниженні, 3 вільні очки; рівні 4 і 8 дають по очку в запас; межа 15; вимоги броні й бонуси відлунків перераховано; сила героя та сама (симуляція й поєдинки в `DECISIONS.md`) (hero: «modifier is value - 10», «validates the starting allocation…», «characteristic points…»).
- [x] Сервер: `POST /runs/:id/stat { stat }` з zod, перевірки в рушії (`spendStatPoint`), подія `StatRaised` у журналі; колонка `stat_points` і міграція (розбіжностей зі схемою немає — перевірено `prisma migrate dev --create-only`).
- [x] `RunView`: `hero.statPoints`, `hero.statMax`, `hero.baseStats`; `/content`: `config.hero` з межами.
- [x] Тести: нарахування за рівні, витрата (+1 до бонусу), межі (не нижче нуля, не вище 15, невідома характеристика), відхилений вибір нічого не змінює, після смерті не можна; API — `/stat` (409 без очок, 400 на неправильне тіло).

## Головний промпт (`agent-master-prompt.md`)

- [x] Крок 0, підготовка: чужі незакомічені зміни закомічено як `chore: snapshot` (`efffc73`), крім `agent-task-dev-tester.md` (у ньому пароль тестера відкритим текстом, тому він не в Git). `npm run db:seed` на PostgreSQL 17.5 (`npx prisma dev`): у базі шахта має точки `shaft`, `bones`, `eggs`; сервер віддає `realSecondsPerMinute` = 0.25 і `maxAdvanceMinutes` = 60 (час у базі не зберігається, його читають із `balance.json`). Тест seed вимагав 4–6 точок у кожному місці; тепер 3–6, а склад шахти перевіряється явно. Перевірки: lint і typecheck клієнта й сервера чисті, збірка клієнта проходить, `npm test` 152 + 14 пропущено (з `TEST_DATABASE_URL` 166 з 166), `npm run e2e` 15/15. У клієнта скрипта `test` немає.
- [x] Крок 1 (`agent-task-gameplay-tweaks.md`, очко = +1 до бонусу) уже виконано комітами `ba38cb5`, `344077f`, `d6e27f6`: `modOf = value − 10`, межі 8–13 / 15, очки на рівнях 4 і 8, `POST /runs/:id/stat`, тести «modifier is value - 10», «characteristic points…» зелені. Не переробляв.
- [x] Крок 2 (`agent-task-dev-tester.md`) уже був виконаний комітами `1de8640`, `cc2b91d`, `1009550`; перевірено заново проти поточного тексту завдання. Seed на PostgreSQL 17.5 (`npx prisma dev`) двічі: «created», потім «exists», один рядок, пароль — bcrypt (`$2a$`, 60 символів); з `NODE_ENV=production` seed тестера не створює. Сервер на PostgreSQL з `ENABLE_DEV_TOOLS=true`: вхід тестера, новий забіг із набором (уся зброя й броня по 1, набої 999, решта по 99, талони 9999, їжа 99, повне HP), `/dev/status`, `/stats` (+5 Сили → бонус +5), `/give`, `/set`, `/time` (+90 хв), zod відхиляє `delta: 500` (400), 5 подій `DevAdjusted` у стані; звичайному гравцеві й тестерові на чужому забігу — 404. Той самий сервер з `NODE_ENV=production`: `/dev/*` — 404 навіть без токена, новий забіг тестера звичайний. Знайдено й виправлено: тексти сторінки `/dev/tools` (`dev.json`) потрапляли в production-бандл, хоча сама сторінка ні; тепер вони підключаються лише в `npm run dev` (`87f17c7`, пошук у `client/dist` їх не знаходить). Обмеження ваги в грі немає, тож вимикати нічого. Перевірки: lint і typecheck клієнта й сервера, збірка клієнта, `npm test` 152 + 14 пропущено (з `TEST_DATABASE_URL` 166 з 166), `npm run e2e` 15/15.
- [x] Крок 3 (`agent-task-arrival-encounter.md`) уже був виконаний комітами `f73c357`, `aba0f6d` (розділ «Додаткове завдання» вище); перевірено заново після кроків 1–2. Код відповідає всім 8 вимогам: `GroupArrivedAtPlayer` з туманом війни, режим `encounter` з автопаузою, стан у `misc_json`, по класу на дію (`Hide`, `Ambush`, `Wait`, `Flee` + `Fight`, `Parley`), `EncounterCommand` з подією `EncounterResolved`, у `RunView` лише id, числа й ключі, баланс у `balance.groupEncounter`, сусіди без зустрічі. Зміна модифікатора на кроці 1 зустрічі не зачепила: значення перераховано еквівалентно (`DECISIONS.md`). Тести encounter 20 з 20 (з PostgreSQL разом зі збереженням стану), e2e — віха `group_encounter`. Браузер (headless Edge, `npm run dev`, сервер у пам'яті з `ENABLE_DEV_TOOLS=true`): забіг тестера доведено до зустрічі перемотуванням часу (`/dev/time` зупиняється на автопаузі) → на Оранжереї «автопауза: зустріч», панель із шістьма діями, складністю й причинами блокування («вас уже помітили»), «Час зупинено, доки ви не вирішите» → «Сховатися»: кидок 17 проти 16, «Ви сховалися» в журналі → «Завмерти й чекати»: група помітила (22 проти 18), «Вас помітили» → «Засідка» заблокована → «Вийти й битися»: «автопауза: бій» з ворогом цієї групи; помилок у консолі немає. «Втекти» й «Заговорити» в браузері не натискав, їх покривають тести encounter.
- [x] Окреме завдання перед кроком 4, адреса API: у `npm run dev` клієнт ігнорує `VITE_API_URL` і завжди звертається до `/api`, а проксі Vite пересилає ці запити на локальний сервер з `PORT` із `.env` (за замовчуванням 3000); адресу бере лише production-збірка (`client/src/api.ts`, `client/vite.config.ts`). `.env.example`, `README`, `DECISIONS.md` оновлено, `render.yaml` не змінювався (Render збирає лише API). Перевірено: lint, typecheck і збірка клієнта; збірка з `VITE_API_URL=https://api.example.invalid/api` вшиває цю адресу, а без змінної — `/api`; `npm run dev` із тією самою тестовою адресою й сервером на `PORT=3100` у headless Edge звертається лише до `localhost:5173/api/*` (відповіді 200 з токеном, дійсним тільки на локальному сервері), запитів до інших хостів немає. Сервер: lint, typecheck, `npm test` 152 + 14 пропущено. Локальний `.env` не змінювався: `VITE_API_URL` у ньому вже порожній.
