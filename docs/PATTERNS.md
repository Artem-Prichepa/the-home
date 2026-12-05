# Патерни проєктування

У грі сім патернів. Кожен розв'язує конкретну проблему, яка без нього призвела б до дублювання або до умовних операторів по всьому коду. Шляхи вказано від кореня репозиторію.

| Патерн | Що робить у грі | Де в коді |
|---|---|---|
| Repository | Доступ до даних через інтерфейси; Prisma + PostgreSQL і in-memory | `server/src/repo/` |
| State | Стан забігу, стан точки, стан годинника | `server/src/engine/run/states.ts`, `scenes/points.ts`, `clock.ts` |
| Strategy | Дії бою; ріст табору; рух групи; шанс події в зоні; поведінка ворогів у бою на сітці | `combat/combat.ts`, `world/campStrategies.ts`, `world/unitStrategies.ts`, `world/zones.ts`, `battle/ai.ts` |
| Factory | Ворог із шаблону; вміст точки й сценарій | `combat/enemyFactory.ts`, `scenes/points.ts` |
| Command | Тривалі дії гравця; дії в бою на сітці | `actions/commands.ts`, `battle/commands.ts` |
| Observer | EventBus доменних подій | `events.ts` |
| Decorator | Ефективні характеристики героя шарами | `hero/stats.ts` |

(Шляхи без префікса відносно `server/src/engine/`.)

---

## 1. Repository

**Проблема.** Рушій і HTTP-шар не повинні знати, де лежать дані. Тестам і симулятору потрібне сховище без бази, серверу потрібен PostgreSQL. Агрегат забігу розкладено по дев'яти таблицях, і збирати його вручну в кожному обробнику було б і довго, і небезпечно.

**Рішення.** Інтерфейси `UserRepository`, `CatalogRepository`, `RunRepository`, `LeaderboardRepository` (`server/src/repo/interfaces.ts`). Дві реалізації: `repo/prisma/` (Prisma Client + PostgreSQL, транзакції) і `repo/memory/` (Map + `structuredClone`). Методи асинхронні, бо база асинхронна; рушій їх не бачить. `RunRepository.save` записує весь агрегат (`runs` + `run_items`, `run_points`, `run_camps`, `run_units`, `run_location_control`, `run_actions`, `run_events`, `run_exposure_cooldowns`) однією транзакцією.

**Чому саме він.** Однаковий контрактний тест (`server/test/contracts.test.ts`, `describe.each`) і ті самі API-тести проходять з обома реалізаціями (з PostgreSQL — коли задано `TEST_DATABASE_URL`), а агрегат після запису й читання не змінюється. Перехід із SQLite на PostgreSQL не змінив логіки рушія.

**Де викликається.**
- `server/src/index.ts`: `createServer(createPrismaRepositories(db), …)` — справжній сервер (без `DATABASE_URL` у розробці — `createMemoryRepositories()`); тести й `npm run e2e` підставляють `createMemoryRepositories()` або Prisma з тимчасовою схемою PostgreSQL.
- `server/src/server.ts`: `repos.catalog.loadAll()` — контент для рушія.
- `server/src/http/game.ts`, клас `GameService`: `load()` → `repos.runs.findById`, `apply()` → `repos.runs.save`, `create()` → `findActiveByUser` / `create`, `current()` → `findLatestByUser`, `leaderboard()` → `repos.leaderboard.top`.
- `server/src/http/auth.ts`, клас `AuthService`: `users.findByLogin`, `users.create`, `users.findById`.

**Приклад** (`GameService.apply`, весь шлях однієї дії гравця):

```ts
apply(userId, runId, op) {
  const result = op(this.engine, this.load(userId, runId)); // load → repos.runs.findById + перевірка власника
  this.repos.runs.save(result.run);                          // одна транзакція: runs + усі run_*
  return this.view(result.run, result.events, result.applied);
}
```

```mermaid
classDiagram
  class RunRepository {
    <<interface>>
    +create(state) RunState
    +findById(id) RunState
    +findActiveByUser(userId) RunState
    +findLatestByUser(userId) RunState
    +save(state)
  }
  class LeaderboardRepository {
    <<interface>>
    +top(type, limit) LeaderboardEntry[]
  }
  class UserRepository {
    <<interface>>
  }
  class CatalogRepository {
    <<interface>>
    +loadAll() RawContent
  }
  RunRepository <|.. PrismaRunRepository
  RunRepository <|.. MemoryRunRepository
  LeaderboardRepository <|.. PrismaLeaderboardRepository
  LeaderboardRepository <|.. MemoryLeaderboardRepository
  UserRepository <|.. PrismaUserRepository
  UserRepository <|.. MemoryUserRepository
  CatalogRepository <|.. PrismaCatalogRepository
  CatalogRepository <|.. MemoryCatalogRepository
  GameService --> RunRepository
  GameService --> LeaderboardRepository
  AuthService --> UserRepository
```

---

## 2. State

**Проблема.** Одна й та сама команда означає різне залежно від ситуації: «подорож» на карті будує маршрут, у дорозі продовжує рух, у бою заборонена. Без патерну кожен метод рушія починався б з довгого `switch (run.mode)`.

**Рішення.** Три машини станів:

- **Режим забігу** (`run/states.ts`): абстрактний `ModeState` реалізує всі операції гравця як відмову з кодом `action_not_allowed` і параметрами `{ mode, action }`. Підкласи `MapState`, `TravelState`, `PlanState`, `SceneModeState`, `CombatModeState`, `EncounterModeState` (покрокова зустріч із групою: лише її дії й лікування), `DeadState` перевизначають лише дозволене. Фасад `GameEngine` кожну дію гравця передає в `modeStateFor(ctx)`.
- **Стан точки** (`scenes/points.ts`): `fresh` → `in_progress` → `recovering` → `fresh`. Кожен стан по-своєму відповідає на `beginSearch`, `leave`, `tick`.
- **Стан годинника** (`clock.ts`): `running`, `paused`, `blocked` (автопауза). `blocked` не дає ні просунути час, ні зняти паузу.

**Чому саме він.** Правила «що можна в якому режимі» зібрані в одному файлі й читаються як таблиця. Тест `run mode state machine` перевіряє заборонені дії в кожному режимі.

**Де викликається.**
- `server/src/engine/game.ts`, `GameEngine.play()`: кожна дія гравця йде через `modeStateFor(ctx, rng)` → `ops.travel(...)`, `ops.choice(...)` тощо.
- `GameEngine.advance()` і `GameEngine.setClock()`: `clockStateOf(run).assertCanAdvance(run)`, `clockStateOf(run).setPaused(run, paused)`.
- `server/src/engine/actions/commands.ts`: `pointBehavior(point).leave(...)` у `TravelCommand.start`, `pointBehavior(point).beginSearch(...)` у `SearchCommand.start`; `scenes/points.ts`, `tickPoints()` → `pointBehavior(point).tick(...)` на кожному кроці світу.

**Приклад** (дозволена й заборонена дія в режимі `combat`):

```ts
class CombatModeState extends ModeState {
  readonly mode = 'combat';
  override combat(action: string, itemId?: string): void {
    combatAction(this.ctx, this.rng(), action, itemId);
  }
}
// engine.travel(runInCombat, 'tower')
//   → ModeState.travel() → GameError('action_not_allowed', { mode: 'combat', action: 'travel' })
```

```mermaid
stateDiagram-v2
  [*] --> plan: новий забіг (двір Поріг)
  plan --> map: вийти на карту
  map --> plan: відкрити план
  map --> travel: travel
  travel --> plan: прибуття
  travel --> travel: зупинка / розворот / привал
  travel --> scene: подія в зоні на дорозі
  plan --> scene: пошук місця завершено
  plan --> encounter: ворожа група на місці
  encounter --> encounter: сховався / не помітили / помітили
  encounter --> combat: засідка, бій або провал
  encounter --> plan: група пішла / відкуп
  encounter --> travel: втеча на дорогу
  scene --> scene: next_event_id
  scene --> combat: варіант із боєм
  scene --> plan: кінець або вихід
  scene --> travel: кінець події в дорозі
  combat --> scene: перемога, сцена триває
  combat --> plan: перемога / втеча
  combat --> travel: перемога в дорозі
  plan --> dead
  travel --> dead
  scene --> dead
  combat --> dead
  dead --> [*]
```

```mermaid
stateDiagram-v2
  direction LR
  fresh --> in_progress: пошук місця
  in_progress --> recovering: зачистка (cleared) або вихід
  recovering --> fresh: refresh_at_minutes, новий сценарій
  fresh --> fresh: refresh_hours без гравця, новий сценарій
```

---

## 3. Strategy

**Проблема.** Є чотири сімейства поведінки, що відрізняються за видом або дією, але викликаються однаково: дії в бою; ріст табору; рух групи; шанс події в зоні. З `if (kind === ...)` усередині циклу світу код швидко став би нечитабельним, а додати новий вид означало б правити все підряд.

**Рішення.**

- `CombatActionStrategy` (`combat/combat.ts`): `AttackStrategy`, `MeleeStrategy`, `AimStrategy`, `DefendStrategy`, `ItemStrategy`, `FleeStrategy`. Кожна має `unavailable(turn)` (причина, чому зараз не можна) і `execute(turn)`. Цикл бою не знає, що робить дія.
- `CampGrowthStrategy` (`world/campStrategies.ts`): змінені швидко ростуть уночі, ключники стабільно, сусіди повільно вдень.
- `UnitStrategy` (`world/unitStrategies.ts`): змінені полюють уночі й повертаються на світанку, ключники патрулюють і захоплюють, сусіди водять каравани.
- `RoadChanceStrategy` (`world/zones.ts`): годинна ставка події в зоні за видом.
- `EncounterActionStrategy` (`encounter/encounter.ts`): дії покрокової зустрічі з групою — `HideStrategy`, `AmbushStrategy`, `WaitStrategy`, `FleeStrategy`, `FightStrategy`, `ParleyStrategy`. Кожна має `unavailable` (причина блокування для клієнта), `check` (стат і DC для клієнта) і `execute` (кидок d20 і наслідок без зміни стану).
- `EnemyBehavior` (`battle/ai.ts`): поведінка ворога в бою на сітці — `RushBehavior`, `KeepDistanceBehavior`, `SeekCoverBehavior`; яку саме, задає поле `tactics.behavior` ворога в `enemies.json`. `decide()` лише пропонує наступну команду, а її перевіряють ті самі правила, що й команду гравця.

**Чому саме він.** Кожну стратегію тестовано окремо (ріст уночі й удень, мисливський цикл, захоплення, ступені успіху атак), а клієнт отримує список дій бою з причинами недоступності прямо від стратегій.

**Де викликається.**
- `combat/combat.ts`: `combatAction()` → `combatStrategies[actionId]`; `availableCombatActions()` (для `view.ts`) → `combatStrategies[id].unavailable(turn)`.
- `world/world.ts`: `hourly()` → `growthStrategies[camp.kind].grow(...)`; `decideUnits()` → `unitStrategies[unit.kind].decide(unit, ctx, rng)`.
- `world/zones.ts`: `hourlyChance()` → `roadChanceStrategies[zone.kind].hourly(...)`; викликається з `world/encounters.ts` (`checkRoad`) і з `view.ts` (якісний ризик доріг).

**Приклад** (цикл бою не знає, що робить дія):

```ts
const strategy = combatStrategies[actionId as CombatActionId];
const reason = strategy.unavailable(turn);          // 'no_ammo', 'already_aiming', …
if (reason) throw new GameError('combat_action_unavailable', { action: actionId, reason });
const result = strategy.execute(turn);              // 'continue' | 'fled' | 'free_attack'
```

```mermaid
classDiagram
  class CombatActionStrategy {
    <<interface>>
    +id
    +unavailable(turn) string
    +execute(turn) TurnResult
  }
  CombatActionStrategy <|.. AttackStrategy
  CombatActionStrategy <|.. MeleeStrategy
  CombatActionStrategy <|.. AimStrategy
  CombatActionStrategy <|.. DefendStrategy
  CombatActionStrategy <|.. ItemStrategy
  CombatActionStrategy <|.. FleeStrategy
  class UnitStrategy {
    <<interface>>
    +decide(unit, ctx, rng)
  }
  UnitStrategy <|.. MutantStrategy
  UnitStrategy <|.. MercStrategy
  UnitStrategy <|.. AllyStrategy
  class CampGrowthStrategy {
    <<interface>>
    +grow(input) number
  }
  CampGrowthStrategy <|.. MutantGrowth
  CampGrowthStrategy <|.. MercGrowth
  CampGrowthStrategy <|.. AllyGrowth
  class RoadChanceStrategy {
    <<interface>>
    +hourly(zone, hour, balance) number
  }
  RoadChanceStrategy <|.. MutantRoadChance
  RoadChanceStrategy <|.. MercRoadChance
  RoadChanceStrategy <|.. AllyRoadChance
  combatAction ..> CombatActionStrategy
  worldStep ..> UnitStrategy
  worldStep ..> CampGrowthStrategy
  checkRoad ..> RoadChanceStrategy
```

---

## 4. Factory

**Проблема.** Ворога потрібно створювати з багатьох місць (зустріч на місці, подія на дорозі, варіант сценарію, напад на привал) за однаковими правилами: вид, час доби, небезпека місця. Так само вміст точки (який сценарій, що в кожному місці, яка оцінка ризику) треба генерувати однаково при старті забігу й при кожному оновленні.

**Рішення.**

- `EnemyFactory.create({ kind, danger, night, enemyId? }, rng)` обирає цільовий рівень за небезпекою, шаблон за вагами дня/ночі серед тих, що масштабуються до цього рівня (±2), і масштабує HP, КБ, атаку, шкоду й DC втечі. `localKind` вирішує, хто живе на місці, коли сценарій каже «місцевий».
- `ScenarioFactory.roll(locationId, rng, now, previousScenarioId)` створює `PointState`: новий сценарій (не той самий, що минулого разу), дрібні події для інших місць за вагами й наближену оцінку ризику з шумом.

**Чому саме він.** Код, що запускає бій, не знає про шаблони й масштабування. Тести перевіряють межі рівнів, масштабування й ваги дня/ночі (нічниця не трапляється вдень).

**Де викликається.**
- `EnemyFactory.create`: `world/encounters.ts` (`checkLocation` — ворожа група на місці гравця, `checkCampAttack` — напад на привал), `scenes/scenes.ts` (`choose` — варіант сценарію з боєм), `sim/duel.ts`.
- `ScenarioFactory.roll`: `GameEngine.createRun` (усі точки нового забігу) і `scenes/points.ts` (`reroll` під час оновлення точки).
- `ScenarioFactory.pickEvent`: `world/encounters.ts` — подія на дорозі за видом зони й дружня подія сусідів.

**Приклад** (зустріч на місці):

```ts
const enemy = new EnemyFactory(content).create(
  { kind: hostile.kind, danger: effectiveDanger(run, content, run.locationId), night: isNight(run.elapsedMinutes, content.balance) },
  rng,
); // → { templateId: 'lock_breaker', level: 5, hp: 16, ac: 16, attackBonus: 9, fleeDc: 16, … }
startCombat(ctx, rng, enemy, { origin: 'unit', unitId: hostile.id, returnMode: run.mode });
```

```mermaid
classDiagram
  class EnemyFactory {
    +targetLevel(danger, rng) number
    +create(request, rng) CombatEnemy
  }
  class ScenarioFactory {
    +roll(locationId, rng, now, previous) PointState
  }
  class EnemyDef
  class CombatEnemy
  EnemyFactory ..> EnemyDef: шаблони
  EnemyFactory ..> CombatEnemy: створює
  ScenarioFactory ..> PointState: створює
  encounters ..> EnemyFactory
  scenes ..> EnemyFactory
  pointBehavior ..> ScenarioFactory: оновлення точки
  GameEngine ..> ScenarioFactory: новий забіг
```

---

## 5. Command

**Проблема.** Дії гравця тривають у часі (подорож години, пошук десятки хвилин), поки світ живе. Дію треба зберегти в базу між запитами, просувати разом із годинником, завершити або перервати (зустріччю, нападом, рішенням гравця). Кожна дія завершується по-різному.

**Рішення.** Абстрактний `Command` з `start`, `tick(minutes)`, `complete`, `interrupt(reason)`. Серіалізована частина (`ActionState`: тип, минуло, тривалість, дані) зберігається в `run_actions`; `commandFor(state)` відновлює об'єкт команди за типом. Команди: `TravelCommand` (рух по ребрах, проміжні вузли, розворот), `SearchCommand` (відкриває сцену), `RestCommand`, `CampCommand` (привал, події `CampMade`/`CampBroken`), `HealCommand`, `TradeCommand`, `EquipCommand`. `startCommand` гарантує, що одночасно йде одна дія.

Бій на сітці (`battle/commands.ts`) має власні миттєві команди `move`, `attack`, `useItem`, `openObject`, `endTurn`: `parseCommand` (фабрика з того, що надіслав клієнт) створює об'єкт `BattleCommand` з `validate()` (перевіряє правила й повертає вартість у діях, нічого не змінюючи) і `execute()`; інвокер `act()` перевіряє чергу й залишок дій, тож відхилена команда нічого не змінює. Ті самі команди виконують і поведінки ворогів.

Окремо, для миттєвих рішень, є `EncounterCommand` (`encounter/encounter.ts`): класична команда-запит з `validate()` (режим, відома дія, доступність, група ще на місці) і `execute()` (стратегія → наслідок → подія `EncounterResolved`). Вона не наслідує `Command` тривалих дій, бо не триває в часі; викликається з `EncounterModeState.encounter()`.

**Чому саме він.** Цикл `advance` знає лише `tickAction(ctx, 1)`; нова тривала дія додається одним класом. Тести перевіряють `start/tick/complete/interrupt` для подорожі, відпочинку, привалу, пошуку, лікаря, торгівлі й екіпірування (`contracts.test.ts`, `engine-core.test.ts`).

**Де викликається.**
- Старт: `run/states.ts` (`MapState.travel`, `TravelState.travel`/`camp`, `PlanState.searchSpot`/`camp`, `ModeState.doEquip`) і `run/npc.ts` (лікар, відпочинок, торгівля) → `startCommand(ctx, XCommand.create(...))`.
- Хід часу: `advance.ts`, `advanceCore()` → `tickAction(ctx, 1)` щохвилини.
- Переривання: `ModeState.doCancel` (кнопки «зупинитися / повернути / скасувати»), `interruptAction` у `world/encounters.ts` (зустріч, напад на привал), `retreatOnRoad` після відступу з події на дорозі.
- Збереження: `ActionState` пишеться в `run_actions` у `PrismaRunRepository.save`; `commandFor(state)` відновлює об'єкт.

**Приклад** (привал і його переривання нападом):

```ts
startCommand(ctx, CampCommand.create(ctx, 4));  // start: −1 їжа, −1 набір, подія CampMade
tickAction(ctx, 1);                             // tick: +4 HP/год через накопичувач
commandFor(run.action!).interrupt(ctx, 'attack'); // CampBroken + ActionInterrupted, run.action = null
```

```mermaid
classDiagram
  class Command {
    <<abstract>>
    +state: ActionState
    +start(ctx)
    +tick(ctx, minutes)
    +complete(ctx)
    +interrupt(ctx, reason)
  }
  Command <|-- TravelCommand
  Command <|-- SearchCommand
  Command <|-- RestCommand
  Command <|-- CampCommand
  Command <|-- HealCommand
  Command <|-- TradeCommand
  Command <|-- EquipCommand
  class ActionState {
    type
    elapsed
    duration
    startedAt
    payload
  }
  Command o-- ActionState
  advanceCore ..> Command: tickAction
  ModeState ..> Command: startCommand
```

---

## 6. Observer

**Проблема.** Одна подія в рушії (наприклад, «гравця вбито» або «ворожа група поруч») має кілька незалежних наслідків: запис у журнал, сповіщення в клієнт, лічильник рейтингу, зміна швидкості годинника. Якщо рушій викликатиме все це напряму, він залежатиме від журналу, рейтингу й клієнта.

**Рішення.** `EventBus` (`events.ts`) з `subscribe(type, listener)` і `publish(event)`. Рушій лише публікує доменні події (`UnitSpawned`, `UnitArrived`, `SkirmishResolved`, `CampCollapsed`, `CampFounded`, `LocationControlChanged`, `PlayerEncounter`, `RoadZoneEntered`, `RoadZoneLeft`, `RoadEncounter`, `ScenarioRefreshed`, `DayNightChanged`, `HungerWarning`, `ThreatNear`, `ActionCompleted`, `ActionInterrupted`, `PlayerDied` та службові `EnemyKilled`, `PointCleared`, `CouponsEarned`, `LevelUpReady` тощо). Підписники підключаються в `createCtx`:

- **журнал:** зберігає останні 60 видимих подій у `run_events`;
- **відповідь API:** збирає видимі події операції (з урахуванням туману війни) для сповіщень клієнта;
- **лічильники рейтингу:** вбиті, зачистки з вагою, зароблені талони;
- **реакції годинника:** `ThreatNear` вмикає автосповільнення або автопаузу за прапорцями конфігу.

Покрокова зустріч публікує `GroupArrivedAtPlayer` (лише для локації гравця, тож туман війни не порушується) і `EncounterResolved` після кожного рішення; обидві йдуть у журнал і в сповіщення клієнта тим самим шляхом.

**Чому саме він.** Додати нового слухача (наприклад, досягнення) можна без зміни рушія; тест перевіряє, що `ThreatNear` один раз зменшує швидкість до ×1.

**Де викликається.**
- `events.ts`, `createCtx()`: створює `EventBus` і підключає чотирьох підписників (`attachCounters`, `attachClockReactions`, `attachJournal` разом зі збором для відповіді API).
- `GameEngine.op()` і `buildRunView()` створюють контекст через `createCtx`; усі модулі рушія публікують події через `ctx.emit(...)` (наприклад, `world/world.ts` — `UnitSpawned`, `CampCollapsed`; `combat/combat.ts` — `EnemyKilled`; `advance.ts` — `HungerWarning`).
- `GameService.apply()` повертає `ctx.collected` клієнту як `events`; клієнт (`client/src/game.tsx`) робить із них сповіщення.

**Приклад** (лічильник рейтингу живе в підписнику, а не в бою):

```ts
ctx.bus.subscribe('EnemyKilled', () => { ctx.run.kills += 1; });    // events.ts
// combat/combat.ts, victory():
ctx.emit('EnemyKilled', { enemy: enemy.templateId, kind: enemy.kind, level: enemy.level });
```

```mermaid
sequenceDiagram
  participant W as Світ / рушій
  participant B as EventBus
  participant J as Журнал
  participant R as Відповідь API
  participant C as Лічильники рейтингу
  participant K as Реакції годинника
  W->>B: publish(ThreatNear)
  B->>K: speed = 1
  B->>J: run.journal.push
  B->>R: collected.push
  W->>B: publish(EnemyKilled)
  B->>C: kills += 1
  B->>R: collected.push
```

---

## 7. Decorator

**Проблема.** Характеристики героя складаються з основи, броні (бонус КБ, ліміт Спритності, штраф за брак Сили), зброї (влучність), відлунків (бонуси й мінуси) і тимчасових ефектів бою (захист +2 КБ, втрата рівноваги). Якщо рахувати все в одній функції, кожне нове джерело бонусу ламає її, а пояснити гравцю, звідки взялось число, неможливо.

**Рішення.** `StatSource` з методами `get(key)`, `dexCap()`, `describe()`. `BaseHero` — основа. `StatLayer` — абстрактний декоратор, що делегує внутрішньому джерелу й додає свої модифікатори. Шари: `ArmorLayer` (ще й звужує `dexCap`), `WeaponLayer`, `ArtifactLayer` (бонус + мінус), `TempEffectLayer`. `buildStatSource` обгортає героя в порядку основа → броня → зброя → відлунки → ефекти. `heroSheet` з цього рахує модифікатори, макс. HP, КБ і все інше.

**Чому саме він.** Шари лише додають, основа не змінюється (тест це перевіряє). `describe()` віддає список шарів, і вкладка «Герой» показує гравцю, з чого складається кожне число. Мінус відлунка «голод +50%» через той самий механізм прискорює голод у циклі часу.

**Де викликається.**
- `hero/stats.ts`, `heroSheet()` → `buildStatSource(run, content, temp)`.
- `heroSheet` використовують: `combat/combat.ts` (КБ героя з тимчасовими шарами «Захист» і «Втрата рівноваги», модифікатори атаки), `scenes/scenes.ts` (`choose` — модифікатор перевірки й опір вивихам), `advance.ts` (`hungerPct`, `regenPerHour`), `run/prices.ts` (Харизма в цінах), `actions/commands.ts` (макс. HP при відпочинку), `view.ts` (вкладка «Герой» з шарами).

**Приклад** (КБ із шарами, як у тесті `hero-combat.test.ts`):

```ts
run.hero.stats.dex = 14;               // мод +4 (модифікатор = значення − 10)
run.equipment.armor = 'plated';        // КБ +3, ліміт Спритності +2
run.equipment.artifact1 = 'echo_knot'; // КБ +2, Чуття −1
run.hero.level = 5;
heroSheet(run, content).ac;                                       // 10 + 5 + min(4, 2) + 3 + 2 = 22
heroSheet(run, content, [{ id: 'defend', mods: { ac: 2 } }]).ac;  // 24 (TempEffectLayer)
```

```mermaid
classDiagram
  class StatSource {
    <<interface>>
    +get(key) number
    +dexCap() number
    +describe() LayerInfo[]
  }
  class BaseHero
  class StatLayer {
    <<abstract>>
    #inner: StatSource
  }
  StatSource <|.. BaseHero
  StatSource <|.. StatLayer
  StatLayer o--> StatSource: inner
  StatLayer <|-- ArmorLayer
  StatLayer <|-- WeaponLayer
  StatLayer <|-- ArtifactLayer
  StatLayer <|-- TempEffectLayer
  heroSheet ..> StatSource
```
