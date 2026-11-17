# Патерни проєктування

У грі сім патернів. Кожен розв'язує конкретну проблему, яка без нього призвела б до дублювання або до умовних операторів по всьому коду. Шляхи вказано від кореня репозиторію.

| Патерн | Що робить у грі | Де в коді |
|---|---|---|
| Repository | Доступ до даних через інтерфейси; SQLite і in-memory | `server/src/repo/` |
| State | Стан забігу, стан точки, стан годинника | `server/src/engine/run/states.ts`, `scenes/points.ts`, `clock.ts` |
| Strategy | Дії бою; ріст табору; рух групи; шанс події в зоні | `combat/combat.ts`, `world/campStrategies.ts`, `world/unitStrategies.ts`, `world/zones.ts` |
| Factory | Ворог із шаблону; вміст точки й сценарій | `combat/enemyFactory.ts`, `scenes/points.ts` |
| Command | Тривалі дії гравця | `actions/commands.ts` |
| Observer | EventBus доменних подій | `events.ts` |
| Decorator | Ефективні характеристики героя шарами | `hero/stats.ts` |

(Шляхи без префікса відносно `server/src/engine/`.)

---

## 1. Repository

**Проблема.** Рушій і HTTP-шар не повинні знати, де лежать дані. Тестам і симулятору потрібна швидка база без файлів, серверу потрібна SQLite. Агрегат забігу розкладено по дев'яти таблицях, і збирати його вручну в кожному обробнику було б і довго, і небезпечно.

**Рішення.** Інтерфейси `UserRepository`, `CatalogRepository`, `RunRepository`, `LeaderboardRepository` (`server/src/repo/interfaces.ts`). Дві реалізації: `repo/sqlite/` (`better-sqlite3`, транзакції) і `repo/memory/` (Map + `structuredClone`). `RunRepository.save` записує весь агрегат (`runs` + `run_items`, `run_points`, `run_camps`, `run_units`, `run_location_control`, `run_actions`, `run_events`, `run_exposure_cooldowns`) однією транзакцією.

**Чому саме він.** Ті самі API-тести (`server/test/api.test.ts`) проходять з обома реалізаціями (`describe.each`), а тест рушія перевіряє, що агрегат після запису й читання з SQLite не змінюється.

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
  RunRepository <|.. SqliteRunRepository
  RunRepository <|.. MemoryRunRepository
  LeaderboardRepository <|.. SqliteLeaderboardRepository
  LeaderboardRepository <|.. MemoryLeaderboardRepository
  UserRepository <|.. SqliteUserRepository
  UserRepository <|.. MemoryUserRepository
  CatalogRepository <|.. SqliteCatalogRepository
  CatalogRepository <|.. MemoryCatalogRepository
  GameService --> RunRepository
  GameService --> LeaderboardRepository
  AuthService --> UserRepository
```

---

## 2. State

**Проблема.** Одна й та сама команда означає різне залежно від ситуації: «подорож» на карті будує маршрут, у дорозі продовжує рух, у бою заборонена. Без патерну кожен метод рушія починався б з довгого `switch (run.mode)`.

**Рішення.** Три машини станів:

- **Режим забігу** (`run/states.ts`): абстрактний `ModeState` реалізує всі операції гравця як відмову з кодом `action_not_allowed` і параметрами `{ mode, action }`. Підкласи `MapState`, `TravelState`, `PlanState`, `SceneModeState`, `CombatModeState`, `DeadState` перевизначають лише дозволене. Фасад `GameEngine` кожну дію гравця передає в `modeStateFor(ctx)`.
- **Стан точки** (`scenes/points.ts`): `fresh` → `in_progress` → `recovering` → `fresh`. Кожен стан по-своєму відповідає на `beginSearch`, `leave`, `tick`.
- **Стан годинника** (`clock.ts`): `running`, `paused`, `blocked` (автопауза). `blocked` не дає ні просунути час, ні зняти паузу.

**Чому саме він.** Правила «що можна в якому режимі» зібрані в одному файлі й читаються як таблиця. Тест `run mode state machine` перевіряє заборонені дії в кожному режимі.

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
  plan --> combat: ворожа група на місці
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

**Чому саме він.** Кожну стратегію тестовано окремо (ріст уночі й удень, мисливський цикл, захоплення, ступені успіху атак), а клієнт отримує список дій бою з причинами недоступності прямо від стратегій.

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

**Чому саме він.** Цикл `advance` знає лише `tickAction(ctx, 1)`; нова тривала дія додається одним класом. Тести перевіряють `start/tick/complete/interrupt` для подорожі, відпочинку, привалу, лікаря, торгівлі й екіпірування.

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

**Рішення.** `EventBus` (`events.ts`) з `subscribe(type, listener)` і `publish(event)`. Рушій лише публікує доменні події (`UnitSpawned`, `UnitArrived`, `SkirmishResolved`, `CampCollapsed`, `CampFounded`, `LocationControlChanged`, `PlayerEncounter`, `RoadZoneEntered`, `RoadEncounter`, `ScenarioRefreshed`, `DayNightChanged`, `HungerWarning`, `ThreatNear`, `ActionCompleted`, `ActionInterrupted`, `PlayerDied` та службові `EnemyKilled`, `PointCleared`, `CouponsEarned`, `LevelUpReady` тощо). Підписники підключаються в `createCtx`:

- **журнал:** зберігає останні 60 видимих подій у `run_events`;
- **відповідь API:** збирає видимі події операції (з урахуванням туману війни) для сповіщень клієнта;
- **лічильники рейтингу:** вбиті, зачистки з вагою, зароблені талони;
- **реакції годинника:** `ThreatNear` вмикає автосповільнення або автопаузу за прапорцями конфігу.

**Чому саме він.** Додати нового слухача (наприклад, досягнення) можна без зміни рушія; тест перевіряє, що `ThreatNear` один раз зменшує швидкість до ×1.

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
