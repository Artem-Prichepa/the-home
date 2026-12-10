# Підлокації: дані (крок 1)

Що відкривається після входу в локацію. Карта Зони й перехід у локацію не змінюються. Локація в режимі `plan` працює як досі (план із точками), у режимі `map` складається з карт бою, з'єднаних порталами. Цей крок описує лише дані, валідацію й тести; рух, туман війни, кидки, обшук і генерація здобичі будуть у наступних кроках.

## Локація

`server/content/locations.json`, необов'язкові поля (тип `LocationDef` у `server/src/engine/types.ts`):

| Поле | Значення |
|---|---|
| `mode` | `"plan"` (за замовчуванням, підставляє завантажувач) або `"map"` |
| `maps` | id карт локації з `server/content/battlemaps/` |
| `startMap`, `startEntry` | карта й вхід, де з'являється герой |

Для `map`: `maps` непорожній і без повторів, `startMap` є серед `maps`, `startEntry` задано (`validateContent`). Що `startEntry` справді є на стартовій карті й що всі карти досяжні, перевіряє граф локації (нижче), бо для цього потрібні файли карт. Для `plan` ці поля ігноруються. Усі наявні локації — `plan`, у самому `locations.json` поля `mode` немає.

У БД: колонки `mode` (enum `LocationMode`, за замовчуванням `plan`), `maps_json`, `start_map`, `start_entry` таблиці `locations` (міграція `20261206120000_location_mode`). `GET /api/content` віддає `mode` кожної локації; клієнт його поки не читає.

## Формат карти v2

`version: 2`. Карти `version: 1` читаються й валідуються як раніше, файли не мігрують; при першому збереженні (`normalizeBattleMap`) карта стає v2 з порожніми новими списками. Каталоги (`objects.json`, `containers.json`) мають свою версію `1`.

```json
"entries": [{ "id": "south-door", "x": 3, "y": 14 }],
"portals": [{ "id": "to-floor-2", "x": 10, "y": 2, "w": 1, "h": 1, "to": { "map": "admin-2", "entry": "stairs-down" }, "label": "Нагору", "lock": { "dc": 15, "methods": ["lockpick"] } }],
"containers": [{ "id": "c1", "type": "wardrobe", "x": 5, "y": 6, "rot": 0, "lock": { "dc": 15, "methods": ["lockpick", "force"] } }]
```

- Порядок ключів у файлі: `version, id, name, tags, width, height, ground, objects, entries, portals, containers, cells, zones, sprites, textures`; по одному елементу списку на рядок.
- `objects[].lock` — лише на об'єкті з `openable` (двері, вікно, ворота).
- `zones.enemySpawn[]`: необов'язкові `behavior` (`sleep` | `patrol` | `guard`) і `alertRadius` (ціле, у клітинках).
- `sprites` містять обидва стани кожного контейнера (`<id>` і `<id>-open`), як і для дверей.
- Контейнери входять у похідну сітку (прохідність, огляд, укриття), коли передано їхній каталог; ядро бою на сітці його поки не передає.

### Помилки (блокують збереження)

| Код | Коли |
|---|---|
| `schema` | формат (типи, межі чисел, невідома поведінка, `alertRadius` 0) |
| `out_of_bounds` | контейнер, портал (увесь прямокутник) чи вхід за межами карти |
| `unknown_container` | `type` немає в `containers.json` |
| `duplicate_id` | повтор id у межах одного списку (`entries`, `portals`, `containers`) або повтор `uid` об'єкта (крок 3) |
| `overlap` | контейнер чи портал на непрохідному об'єкті (і на зачинених дверях) чи на іншому контейнері |
| `portal_blocked` | портал на клітинці, яку перевизначення зробило непрохідною |
| `invalid_lock` | замок порушує правила, `params.reason`: `dc`, `no_methods`, `unknown_method`, `duplicate_method`, `key_without_id`, `key_id_without_key`, `key_id` |
| `not_lockable` | замок на об'єкті, який не відчиняється |

### Попередження (не блокують)

| Код | Коли |
|---|---|
| `portal_target_missing` | портал веде на карту (`reason: map`) чи вхід (`reason: entry`), яких немає на диску; перевіряється, коли відомий список карт (dev-API, `BattleMapStore`) |
| `no_entries` | на карті є портали чи контейнери, а входів немає (звичайній бойовій карті входи не потрібні) |
| `entry_blocked` | вхід на клітинці, де не можна стояти |
| `portal_unreachable` | з жодного входу не дійти до жодної клітинки порталу |
| `container_unreachable` | з жодного входу не дійти до контейнера чи сусідньої з ним клітинки (обшукують поруч) |
| `enemy_no_group` | як і раніше: ворог без групи |

## Замки

Тип `Lock` (`server/src/battlemap/core.ts`): `{ "dc": number, "methods": LockMethod[], "keyId"?: string }`.

- `dc` — ціле від 5 до 40 (`LOCK_DC`).
- `methods` — непорожній, без повторів, з `lockpick | knife | force | hands | key`.
- `key` потребує `keyId` (id предмета), `keyId` без `key` — помилка.
- Замок може бути на дверях/вікні (об'єкт з `openable`), порталі й контейнері; тип контейнера має `lockDefault`, який редактор підставлятиме новому контейнеру. Зламаний замок лише змінює стан, об'єкти не руйнуються.

Способи (механіка — наступний крок, тут лише відповідність):

| Спосіб | `method` | Перевірка | Складність | Наслідки |
|---|---|---|---|---|
| Відмичка | `lockpick` | Спритність | `dc` замка | тихо |
| Ніж | `knife` | Спритність | вища, ніж для відмички | ніж може зламатися |
| Сила (приклад, лом) | `force` | Сила | `dc` замка | гучно, ризик пошкодити вміст |
| Руки | `hands` | Сила | найвища | при провалі шкода героєві |
| Ключ | `key` | без кидка | — | потрібен предмет `keyId` |

Ступені успіху (PF2e):

| Ступінь | Результат |
|---|---|
| Критичний успіх | відчинено швидко й тихо |
| Успіх | відчинено |
| Провал | не вийшло, можна повторити за час |
| Критичний провал | шум, інструмент ламається, цей спосіб для цього замка закритий |

## Каталог контейнерів

`server/content/battlemaps/containers.json` (`ContainerDef`), id `containers` зарезервовано для карт:

`id`, `label`, `folder?`, `footprint {w,h}` (лише 1x1, 2x1, 1x2, поворот дозволений; інше — `container_size`), `rarity` (`common | uncommon | rare | epic | legendary`), `capacity` (множник кількості здобичі, 0 < x ≤ 10), `lootTable` (ключ у `loot-tables.json`, інакше `unknown_loot_table`), `sprite` і `openSprite` (`/art/battle/objects/<id>.webp`, `<id>-open.webp`), `blocksLos`, `passable` (false за замовчуванням), `cover`, `lockDefault?`.

Заглушки: `box-small` (1x1), `nightstand` (1x1), `wardrobe` (2x1, замок), `crate-supplies` (2x1, замок), `corpse` (1x2, прохідний), `safe` (1x1, рідкісний, замок). Арту поки немає.

## Таблиці здобичі

`server/content/loot-tables.json` (`LootTables`, `server/src/battlemap/loot.ts`), лише схема; генерація — наступний крок.

```json
{ "version": 1, "tables": { "household": { "rolls": { "min": 0, "max": 2 }, "weights": { "food": 5, "junk": 6 }, "rarity": { "min": "common", "max": "uncommon" } } } }
```

- `rolls` — цілі 0..10, `min ≤ max` (`loot_rolls`).
- `weights` — цілі ваги категорій `ammo, food, medkit, weapon, armor, artifact, junk`; відсутня категорія має вагу 0; хоча б одна вага більша за 0 (`loot_weights`).
- `rarity` — межі рідкості предметів, `min ≤ max` (`loot_rarity`).

## Граф локації

`checkLocationGraph` (`server/src/battlemap/graph.ts`) — чиста функція для `maps` однієї локації. Вузли — карти, ребра — портали з дійсною ціллю. Звіт: `missingMaps` (немає файлу, файл зламаний чи з помилками), `startEntryMissing`, `unreachableMaps` (від `startMap` не дійти), `missingTargets` (портал веде за межі локації — `outside`, на карту без файлу — `map`, на вхід, якого немає, — `entry`).

## Dev-API

Ті самі прапорці, що й для редактора (лише loopback, `ENABLE_DEV_TOOLS=true`, 404 у production):

- `GET /api/dev/battlemaps/containers` — каталог контейнерів.
- `GET /api/dev/battlemaps/graph/:locationId` — `{ locationId, mode, graph }`; для `plan` `graph: null`, невідома локація — 404.
- `GET /api/dev/battlemaps/:id` і `PUT` тепер валідують з каталогом контейнерів і списком карт у теці (цілі порталів).

# Підлокації: стан карт у забігу (крок 2)

Лише сервер: рушій, БД, API. Клієнт не змінювався; усі справжні локації лишаються `plan`. Рух по клітинках, час, туман війни, обшук і відмикання — наступний крок.

## Вихід у Зону

Портал з `to.map = "$zone"` (`ZONE_EXIT`, `server/src/battlemap/core.ts`) виводить із локації на карту Зони; `to.entry` тоді не використовується (за домовленістю `"zone"`). `$` не буває в id карти, тож це значення ні з чим не сплутати. Валідатор не шукає для нього файл (`portal_target_missing` не буває), граф локації не вважає його ні ребром, ні зламаною ціллю.

## Стан карти (`MapRunState`)

`server/src/engine/explore/state.ts`. Створюється при першому відвідуванні карти; зберігається лише відхилення від файлу карти.

| Поле | Значення |
|---|---|
| `mapId` | id карти |
| `objects` | `{ "<індекс у map.objects>": { open, unlocked? } }` — лише двері / вікна / ворота, що стоять не так, як на карті |
| `portals` | `{ "<id>": { unlocked? } }` — відімкнені портали (відмикання — наступний крок) |
| `containers` | `{ "<id>": { searched?: "quick" \| "normal", taken?: string[], opened?, unlocked? } }` — заготовка |
| `enemies` | `{ "<номер групи>": { alive, position?, alerted? } }` — заготовка |
| `explored` | досліджені клітинки: бітова множина в base64 (`encodeExplored`), `''` — нічого |
| `player` | `{ x, y }` — де герой на цій карті (останнє місце, коли він на іншій) |
| `cleared`, `visited` | карту зачищено; карту відвідано (при створенні `true`) |

Позиція героя в локації — `RunState.exploration = { locationId, mapId } | null`; стани карт — `RunState.mapStates` (за id карти).

**`explored`:** біт `y * width + x`, молодший біт першим у кожному байті, завершальні нульові байти відкинуто, base64. Карта 48x48 — не більше 384 символів.

## Вхід, портали, двері

Чисті функції `server/src/engine/explore/explore.ts`; рушій (`GameEngine.usePortal`, `GameEngine.toggleObject`) лише обгортає їх в операцію.

- **Вхід у локацію** (`enterLocation`): кінець подорожі (`TravelCommand.complete`) або відкриття локації з карти Зони (`enterPlan`). Локація `map` ставить героя на `startEntry` карти `startMap` і створює її стан (якщо ще немає); якщо герой уже в цій локації (повернувся з бою чи сцени), лишається де був. Локація `plan` нічого не змінює. Подія `MapEntered`.
- **Кінець візиту:** портал на `$zone` (герой на карті Зони, `mode: "map"`, подія `ExplorationLeft`), закриття плану (`leavePlan`) або вихід у дорогу. Стани карт лишаються: наступний візит починається зі стартового входу, але відчинені двері відчинені.
- **Портал** (`usePortal`): герой на порталі або на сусідній клітинці (включно з діагоналлю, `REACH = 1`); замкнений портал без `unlocked` — `locked`; ціль — карта цієї локації з таким входом, інакше `target_missing`. Стан поточної карти лишається в забігу, цільова отримує стан при першому відвідуванні, герой стає на вхід.
- **Двері** (`toggleObject`): лише об'єкт з `openable`, герой на сусідній клітинці (на самому об'єкті — `occupied`), зачинений замкнений об'єкт без `unlocked` — `locked`. Часу не забирає (у бою на сітці те саме — команда `openObject`, вона коштує дію). Подія `ObjectToggled`.

Події дослідження не пишуться в журнал і не показуються клієнтом як сповіщення.

## Збереження

Таблиця `run_map_states (run_id, map_id, state_json)`, первинний ключ `(run_id, map_id)`, зовнішній ключ на `runs` з `ON DELETE CASCADE` (міграція `20261207120000_run_map_states`). `RunState.exploration` лежить у `misc_json` поряд зі `encounter`. Під час читання кожен рядок перевіряє zod (`parseMapRunState`): невідомі поля й зламані записи (`objects`, `containers`, …) відкидаються, рядок без правильного `mapId` / `player` або з іншим `mapId` — цілком (карта почнеться заново). Забіги, збережені до міграції, читаються з `exploration: null` і порожніми `mapStates`.

## Карти локацій на сервері

Сервер на старті читає з `server/content/battlemaps/` карти всіх `map`-локацій каталогу (`loadExplorationLibrary`) і кладе їх у `Content.exploration` разом із каталогом об'єктів. Локація, карти якої відсутні, мають помилки чи не утворюють правильний граф, працює як `plan`, а сервер пише попередження в лог. Поки всі локації `plan`, жоден файл не читається.

## API

Авторизація й помилки як в інших ендпоінтах (`{ error: { code, params } }`).

| Запит | Відповідь |
|---|---|
| `GET /api/runs/:id/exploration` | `{ exploration: { locationId, mapId, state, entries, portals, breadcrumbs } }`; `portals[]` мають `locked`, `breadcrumbs` — `[{ kind: "location", id }, { kind: "map", id, name }]` |
| `POST /api/runs/:id/exploration/portal` `{ portalId }` | `{ run, events, exploration }` (`exploration: null` після виходу в Зону) |
| `POST /api/runs/:id/exploration/toggle` `{ objectRef }` | `{ run, events, exploration }`; `objectRef` — індекс об'єкта в `map.objects` |

Помилки: `not_in_exploration` (409: `plan`-локація, карта Зони, дорога), `portal_not_found` (404), `object_not_found` (404), `too_far` (409), `locked` (409), `target_missing` (409), `not_openable` (409), `occupied` (409); інший режим (сцена, бій, зустріч) — `action_not_allowed`, триває дія — `action_in_progress`.

`RunView` отримав необов'язкове поле `exploration: { mapId }` — лише коли герой досліджує `map`-локацію.

## Тестові карти

`test-yard` (двір: вхід `gate`, вихід у Зону `exit`, контейнер `yard-box`, двері будівлі й за ними портал `to-hall`), `test-hall-1` (коридор, кімната за звичайними дверима, кімната за замкненими, ящик, сходи `stairs-up`, повернення `to-yard`), `test-hall-2` (кімната, сходи `stairs-down`, замкнений люк на дах у Зону, вікно, тумбочка, сплячий ворог). Тег `test`, валідні без попереджень. Тестова локація — `greenhouse` у режимі `map` лише в пам'яті тестів (`server/test/explore-fixture.ts`); `locations.json` не змінювався.

# Підлокації: рух, час, туман війни, вороги на карті (крок 3)

Лише сервер. Клієнт, `MapTab`, `PlaceTab`, `locations.json` не змінювались; усі справжні локації `plan`. Нових міграцій немає: усе нове лежить у JSON стану карти.

## Зміни формату карти

- **`objects[].uid`** — необов'язкове стабільне ім'я об'єкта (`^[a-z0-9-]+$`, унікальне в межах карти, повтор — `duplicate_id` з шляхом `objects.<i>.uid`). При збереженні (`normalizeBattleMap` → `assignObjectUids`) об'єкт без `uid` отримує `<id>-<n>` з найменшим вільним `n`; наявні не змінюються. У файлі ключ іде одразу після `id`. Карти v1 (`depot-1`) не мігрують: `uid` з'являться при першому збереженні.
- **`cells[].blocksLos`** — необов'язкове: перевизначення клітинки, що закриває огляд (стіна). Без нього клітинка закриває огляд лише якщо так роблять об'єкти на ній, як і досі; бій на наявних картах не змінився. Стіни тестових карт тепер мають `blocksLos: true`, у дворі з'явилась смуга болота (`mud`, важка місцевість).

## Стан карти

- `objects` ключуються за `uid` об'єкта; для карти без `uid` — за індексом, як у кроці 2 (`objectKey`). `toggle` приймає `objectRef` — `uid` (рядок) або індекс (число).
- `enemies`: `{ "<група>": { group, enemies: [{ type, x, y, alive }], behavior, alertRadius, alerted } }` (група 0 — спавни без групи).
- `explored` тепер заповнюється: при вході на карту, після кожного кроку й після `toggle`.

## Параметри (`server/content/balance.json`, розділ `exploration`)

| Поле | Значення | Що це |
|---|---|---|
| `minutesPerCell` | 1 | хвилин гри на клітинку (діагональ теж) |
| `difficultMultiplier` | 2 | множник для важкої місцевості (`difficult`) |
| `visionRadius` | 8 | радіус огляду в клітинках (відстань бою: діагоналі по черзі 1 і 2) |
| `defaultBehavior` | `guard` | поведінка групи, у спавнів якої її не задано |
| `defaultAlertRadius` | 5 | радіус тривоги групи за замовчуванням |

Ліміт одного запиту руху — наявний `time.maxAdvanceMinutes` (60).

## Огляд і туман

`server/src/engine/explore/vision.ts`. Клітинка невідома (не в `explored`), досліджена (в `explored`, зараз поза оглядом) або видима. Видимі клітинки — у радіусі огляду й з лінією огляду бою (`hasLineOfSight`: Брезенгейм в обидва боки, `blocksLos` клітинок між кінцями, діагональний крок між двома кутами закритий) по «живій» сітці: двері й вікна в стані забігу (відчинені не закривають, якщо так у каталозі `openBlocksLos`), контейнери за каталогом, стіни за `blocksLos`. Стіну чи зачинені двері видно, що за ними — ні.

## Рух

`server/src/engine/explore/move.ts`, `GameEngine.move`.

- **Ціль** — досліджена клітинка, на якій можна стояти й на якій немає видимого ворога (інакше `target_unknown_or_blocked`). Шлях шукає сервер (Дейкстра бою, `costMap` з діагоналями) по справжній живій карті: зачинені двері й тверді об'єкти непрохідні, відчинені й портали прохідні, контейнери — за `passable`; невідомі клітинки на шляху не заважають; оминаються лише видимі вороги. Кут діагоналлю не зрізається. Шляху немає — `no_path`. Ціль — та сама клітинка: `arrived`, 0 хв.
- **Крок за кроком:** кожна клітинка спершу витрачає час (`minutesPerCell` × `difficultMultiplier` на важкій), потім герой переходить, оглядається, `explored` поповнюється.
- **Зупинки** (`stop`): `arrived`; `portal` (став на клітинку порталу; перехід — окрема команда); `enemy_spotted` (у видимому з'явився ворог, якого на старті руху видно не було; `spotted: true`, бій не починається); `blocked` (наступну клітинку не можна зайняти: шлях застарів, наприклад, на ньому зачинили двері, або там ворог); `time_cap` (наступний крок перевищив би `maxAdvanceMinutes`; клієнт може надіслати рух ще раз); `interrupted` (світ зупинив годинник: сцена, зустріч із групою, бій, смерть — герой лишається там, де був перед цим кроком).
- **Час** іде через `advanceCore`, той самий, що для подорожі й обшуку: голод, регенерація, день/ніч, крок живого світу й перевірки зустрічей на локації. Ручна пауза гравця рух не зупиняє (рух — дія гравця), автопауза — зупиняє.
- Відповідь: `{ run, events, exploration, move: { from, to, path, minutes, stop, spotted } }`; `path` — пройдені клітинки без стартової.

## Вороги на карті

`server/src/engine/explore/enemies.ts`. При першому відвідуванні карти кожна група `zones.enemySpawn` отримує по ворогу на кожен свій спавн. Хто вони — той самий код, що для бою на карті Зони: `localKind` (хто тримає локацію чи живе на ній) і `EnemyFactory` (шаблон за денною/нічною вагою біля рівня небезпеки локації). Кидки — з окремого `Rng` від сіду забігу й id карти, тож склад той самий при тому самому сіді й не зсуває випадковість світу. `behavior` і `alertRadius` — з першого спавну групи, де вони задані, інакше з `balance.exploration`. Вороги не рухаються й не нападають.

Клієнт бачить ворогів лише на видимих клітинках (`exploration.enemies`); у тумані й на дослідженій, але поза оглядом клітинці — ні. `exploration.state` віддається без `enemies`.

## Вихід із локації

«Закрити план» у `map`-локації — `exit_via_portal` (409): вийти можна лише порталом `$zone`. Подорож із плану й так недоступна (`action_not_allowed`), тож обійти портал не можна. `plan`-локації — без змін.

## API (доповнення)

| Запит | Відповідь |
|---|---|
| `POST /api/runs/:id/exploration/move` `{ x, y }` | `{ run, events, exploration, move }` |
| `GET /api/runs/:id/exploration` | додатково `player`, `visible` (маска у форматі `explored`), `explored`, `enemies` (лише видимі: `{ group, index, type, x, y, behavior, alerted }`) |
| `POST …/exploration/toggle` `{ objectRef }` | `objectRef` — `uid` або індекс; у відповіді вже новий огляд |

Нові помилки: `target_unknown_or_blocked`, `no_path`, `exit_via_portal`.

# Підлокації: обшук контейнерів, здобич, замки, шум (крок 4)

Лише сервер (`server/src/engine/explore/`: `loot.ts`, `containers.ts`, `locks.ts`, `noise.ts`, `seed.ts`), дані й API; клієнт, `MapTab`, `PlaceTab`, `locations.json` не змінювались, справжні локації лишаються `plan`. Нових міграцій немає: усе лежить у JSON стану карти (`run_map_states.state_json`).

## Стан карти (доповнення)

- Замок (спільний для дверей, порталів і контейнерів): `{ unlocked?, unlockedBy?: метод, closed?: метод[] }`. `objects[key]` = `{ open, ...замок }`, `portals[id]` = замок, `containers[id]` = `{ searched?: 'quick' | 'normal', items?: [{ itemId, qty, rarity, found }], opened?, ...замок }`. Поле `taken` із кроку 2 прибрано (взяте просто зникає з `items`).
- `enemies[група].enemies[i]` отримали `alerted?` і `heard?: { x, y }` (звідки прийшов останній почутий шум). Прапор групи `alerted` (помітила героя) лишається для наступного кроку.

## Здобич

`generateLoot(container, table, rng, pool, settings)` (`loot.ts`), чиста функція. Таблиці — `server/content/loot-tables.json` (без змін: усі три вже беруть лише наявні категорії, артефакти — лише в `valuables`). Пул — наявні предмети контенту за категоріями: `ammo` ← тип `ammo`, `food` ← `food`, `medkit` ← `consumable`, `weapon`, `armor`, `artifact`, `junk` ← `loot` і `kit`; трофеї з мутантів (`gland`, `hide`) виключені (`loot.exclude`).

- Кидків: ціле в `rolls`, × `capacity` контейнера, округлення випадкове (0.5 × 3 = 1 або 2).
- Кожен кидок: категорія за вагами таблиці; рідкість у межах таблиці — найнижча має вагу 1, кожна наступна в `rarityFalloff × capacity` разів менше (більший контейнер частіше дає кращі речі); якщо в категорії немає предмета цієї рідкості, береться найближча в межах (за рівності — нижча); категорія без жодного предмета в межах нічого не дає.
- Кількість: `loot.qty[категорія]` або `loot.qty.other`; однакові предмети зливаються в один рядок.
- Генератор контейнера — окремий: сід забігу + `loot:<mapId>/<containerId>` (FNV-1a, `seed.ts`). Вміст генерується при першому обшуку (або коли `force` його пошкоджує) і далі лише читається.

## Обшук

`searchContainer` / `GameEngine.search` (`containers.ts`). Герой поряд (≤ 1 клітинка до будь-якої клітинки контейнера), контейнер незамкнений (`locked` з `methods`), не вичерпаний.

| Режим | Час | Шум | Що знаходить |
|---|---|---|---|
| `quick` | `search.quick.minutes` × розмір × рідкість | радіус `quick.noiseRadius` | кожен рядок із шансом `findFraction` (окремий генератор `search:<mapId>/<id>`); повторний `quick` — `already_searched` |
| `normal` | `search.normal.minutes` × розмір × рідкість | 0 | усе, зокрема пропущене швидким; після нього — `already_searched` |

Розмір — `sizeMultiplier` за кількістю клітинок (1 або 2), рідкість — `rarityMultiplier` контейнера; хвилини округлюються, мінімум 1. Час іде через `advanceCore` (як рух); довший за `maxAdvanceMinutes` обшук — `time_cap`; якщо світ перервав (сцена, бій, смерть), стан контейнера не змінюється (`interrupted: true`).

`takeItems` / `GameEngine.take`: рядок за `index` (місце в `items`, як його дає вигляд) або всі знайдені; через `addItem` (їжа — у лічильник їжі); часу не займає. Незнайдений чи відсутній рядок — `item_not_found` (404). Обмежень рюкзака в грі немає, тож `inventory_full` поки не виникає.

## Замки

`unlock` / `GameEngine.unlock` (`locks.ts`), однаково для контейнера, дверей (за `uid` або індексом) і порталу.

| Спосіб | Кидок | Потрібно | Складність | Провал | Критичний провал |
|---|---|---|---|---|---|
| `key` | немає | предмет `keyId` (лишається) | — | — | — |
| `lockpick` | Спр | `lock.tools.lockpick` (`tools`) у рюкзаку | dc | час, шум | відмичка ламається, спосіб закрито |
| `knife` | Спр | `knife` у рюкзаку чи в руці | dc + `knifeDcBonus` | ніж ламається з шансом | ніж ламається, спосіб закрито |
| `force` | Сил | — | dc + `methodModifiers.force` | вміст пошкоджено з шансом | вміст пошкоджено, спосіб закрито |
| `hands` | Сил | — | dc + `handsDcBonus` | шкода `handsDamage.failure` | шкода `handsDamage.crit_failure`, спосіб закрито |

- Кидок той самий, що в сценах і бою (`rollCheck`): d20 + модифікатор характеристики + рівень (+ штраф Спритності від броні) проти dc замка + `dcByRarity` (лише контейнери). Ступені PF2e з `dice.ts`: ≥ dc+10 — крит. успіх, ≥ dc — успіх, ≤ dc−10 — крит. провал, натуральні 20/1 зсувають на крок. У `roll.note` — `lock:<спосіб>`.
- Крит. успіх: час × `critSuccess.timeFactor`, шум × `critSuccess.noiseFactor`; успіх: час `times[спосіб]`, шум `noiseByMethod`; провал і крит. провал: шум не менший за `noiseByDegree`. Пошкодження вмісту знищує один випадковий рядок (знайдений чи ні) і нічого не розкриває.
- Помилки: `container_not_found` / `object_not_found` / `portal_not_found`, `not_locked` (замка немає або він відімкнений), `method_not_allowed`, `method_closed`, `too_far`, `no_tool`. `toggle` і `portal` на замкненому відповідають `locked` зі списком `methods`, якими ще можна спробувати.
- Смерть від `hands` — `deathCause: "lock:hands"`.

## Шум і тривога

`emitNoise(state, source, radius, visible, width)` (`noise.ts`): живий ворог карти поза оглядом героя на відстані Чебишова ≤ `radius` від джерела стає `alerted` і запам'ятовує `heard`. Стіни й двері шум не глушать. Видимих ворогів шум не позначає (помічати героя — наступний крок). Джерело — клітинка героя. Вороги не рухаються й не атакують. У вигляді `alerted` є лише для видимих ворогів; прихованих тривога не розкриває.

## Параметри (`balance.json`, `exploration`)

| Поле | Значення |
|---|---|
| `search.quick` | `minutes` 2, `noiseRadius` 6, `findFraction` 0.6 |
| `search.normal` | `minutes` 6, `noiseRadius` 0, `findFraction` 1 |
| `search.sizeMultiplier` | 1 клітинка ×1, 2 клітинки ×1.5 |
| `search.rarityMultiplier` | common 1, uncommon 1.25, rare 1.5, epic 2, legendary 2.5 |
| `loot` | `rarityFalloff` 0.3, `qty.ammo` 3–8, `qty.other` 1–1, `exclude` `gland`, `hide` |
| `lock.dcByRarity` | common 0, uncommon 1, rare 2, epic 3, legendary 4 |
| `lock.methodModifiers` | force +2, решта 0 |
| `lock.knifeDcBonus` / `handsDcBonus` | 4 / 8 |
| `lock.stats` | lockpick, knife — `dex`; force, hands — `str` |
| `lock.tools` | lockpick → `tools`, knife → `knife` |
| `lock.breakChance` | lockpick: провал 0, крит. 1; knife: провал 0.25, крит. 1 |
| `lock.contentsDamageChance` | провал 0.25, крит. 1 |
| `lock.handsDamage` | провал `1d3`, крит. `1d6` |
| `lock.times` (хв) | lockpick 4, knife 5, force 2, hands 3, key 1 |
| `lock.critSuccess` | `timeFactor` 0.5, `noiseFactor` 0 |
| `lock.noiseByMethod` | force 8, hands 4, решта 0 |
| `lock.noiseByDegree` | провал 2, крит. провал 5 |

## API (доповнення)

| Запит | Відповідь |
|---|---|
| `POST /api/runs/:id/exploration/search` `{ containerId, mode: "quick" \| "normal" }` | `{ run, events, exploration, search: { containerId, mode, minutes, found, noise, interrupted } }` |
| `POST …/exploration/take` `{ containerId, index }` або `{ containerId, all: true }` | `{ …, take: { containerId, taken: [{ itemId, qty, rarity }] } }` |
| `POST …/exploration/unlock` `{ target: { type: "container" \| "door" \| "portal", id }, method }` | `{ …, unlock: { target, method, roll, degree, unlocked, minutes, noise, broke, damage, contentsDamaged, closed, interrupted } }` |
| `GET …/exploration` | додатково `containers` (видимі: `{ id, type, x, y, w, h, rot, locked, methods, closed, searched, exhausted, items }`, у `items` лише знайдені рядки з `index`), `locks` (двері із замком: `{ objectRef, locked, methods }`), `portals[].methods`; `state` віддається без `containers` |

Події `ContainerSearched`, `ItemsTaken`, `LockAttempted` не пишуться в журнал.

## Тестові карти (доповнення)

`test-hall-1`: верхня кімната — сейф `hall1-safe` (4,1), замок dc 16 з усіма способами й ключем `key_tag`, і ящик припасів `hall1-crate` (10,1) без замка; нижня кімната за стіною й замкненими дверима — вороги групи 1 (4,8, `guard`) і групи 2 (12,8, `sleep`), з верхньої кімнати й коридору їх не видно.

## Редактор, крок 5

Усе в `/dev/editor` (лише `npm run dev` з прапорцями й лише з цієї машини). Клавіші — `docs/EDITOR_KEYS.md`.

- **Вхід (`I`):** клік ставить вхід з id `entry-<n>`, клік по входу виділяє й тягне. Id редагується в панелі (погані й повторені id підсвічено).
- **Портал (`P`):** розмір у панелі (1–8 × 1–8), клік ставить. Червоний привид — місце зайняте (суцільний об'єкт, контейнер) або поза картою. У панелі: id, підпис, x/y/w/h, ціль (`$zone`, ця карта, будь-яка карта з диска), вхід на цілі (зі списку входів тієї карти; відсутній позначено), замок.
- **Контейнер (`C`):** тип — у вкладці «Контейнери» (папки, мініатюри, підказка: розмір, рідкість, місткість, таблиця здобичі). R повертає (2×1 ↔ 1×2). Id `c<n>`, замок типу за замовчуванням.
- **Замок** (двері, вікна, ворота, портали, контейнери): dc, способи (відмичка, ніж, сила, руки, ключ), id ключа для способу «ключ», «Прибрати замок». Помилка показується одразу.
- **Вороги (`N`):** у панелі — група, поведінка (`sleep`, `patrol`, `guard` або типово) і радіус тривоги, однакові для всіх позначок групи; список груп із кількістю позначок.
- **Клітинки (`W`):** пензель або прямокутник; прохідність, огляд, укриття, важка місцевість, небезпека; заготовки «Стіна» й «Очистити». Перевизначені клітинки видно пунктиром і позначками; непрохідні затемнено завжди.
- **Виділення (`V`):** будь-яка частина; `Shift+D` дублює, `R` повертає об'єкт або контейнер, `Del` видаляє. Панель властивостей показує `uid` об'єкта (лише читання), «відчинено на старті», замок.
- **Перевірка:** помилки (червоні) і попередження (жовті) оновлюються під час роботи; клік по рядку списку веде до клітинки. Помилки не дають зберегти.
- **Граф локації (`Alt+G`):** локація з `locations.json` або вибрані карти зі стартом. Зелена рамка — старт, жовта — недосяжна, червона — немає файлу чи ціль поза локацією, синя — Зона; червона пунктирна стрілка — портал у нікуди. Клік по карті відкриває її (спитавши про незбережене).

## Вороги й бій, крок 6

Лише сервер. Справжні локації лишаються `plan`, тож усе це видно тільки на тестових картах (`test-hall-1`, `test-hall-2`).

**Дії ворогів** (`server/src/engine/explore/ai.ts`, `tickEnemies`). Після кожної хвилини, яку забрали рух, обшук чи замок, діють усі живі вороги карти, а після дверей і порталу вони лише дивляться.

| Режим (`mode`) | Що робить |
|---|---|
| `sleep` | Стоїть. Прокидається від шуму або коли герой у межах `alertRadius` у полі зору й не за повним укриттям. |
| `idle` | Стоїть (`guard`, або патруль без маршруту). |
| `patrol` | Іде маршрутом `patrol` позначки групи по колу, 1 клітинка за `minutesPerStep`. |
| `investigate` | Іде до `heard` найкоротшим шляхом, відчиняючи незамкнені двері. Замкнені його зупиняють. |
| `search` | Шукає на місці `searchMinutes` хвилин, потім `idle`, вже не насторожений. |

Несплячий ворог, що бачить героя (`enemies.visionRadius`, лінія зору) або стоїть поруч, починає бій. Рух і обшук тоді перериваються (`interrupted`).

**Бій з карти** (`server/src/engine/explore/combat.ts`). Це наявне ядро бою на сітці на тій самій карті:

- двері — як у забігу, контейнери й трупи — перешкоди;
- герой стоїть на своїй клітинці, вороги — на своїх;
- учасники — ініціатор і живі вороги в межах `combat.joinRadius` від героя;
- тригери: `spotted` (помітив), `noise` (прийшов на шум), `engage` (атакував герой).

Поки триває бій, `run.mode` = `combat`, годинник стоїть, бій лежить у `MapRunState.pendingCombat`, а дослідження заморожене.

**Кінець бою:**

- Перемога: убиті вороги зникають, на їхньому місці лежать трупи `corpse-<n>` (контейнер `corpse`, вміст із його таблиці здобичі). Окремої здобичі за вбивство немає, XP — як завжди.
- Втеча через `zones.exit`: герой переходить на найближчу клітинку, де жоден ворог не ближче за `combat.escapeRadius`.
- Уцілілі вороги насторожені й ідуть туди, де був герой.
- Поразка — смерть забігу.
- Двері, контейнери й туман зберігаються.

### API (доповнення)

| Запит | Відповідь |
|---|---|
| `POST /api/runs/:id/exploration/engage` `{ enemyUid }` | Починає бій з видимим ворогом. Відповідь: `{ run, events, exploration: null, combat, combatStarted: true }`. Помилки: `enemy_not_found` (404), `enemy_not_visible` (409), `in_combat`. |
| `POST …/exploration/move`, `search`, `unlock`, `toggle`, `portal` | Якщо дія почала бій, у відповіді `exploration: null`, `combat`, `combatStarted: true`. |
| `GET …/exploration` під час бою | `{ exploration: null, combat }` |
| Будь-яка дія `POST …/exploration/*` під час бою | `in_combat` (409) |
| `POST /api/runs/:id/combat` `{ action, itemId?, x?, y?, target?, melee?, object?, open? }` | Під час бою з карти дії ядра (`move` {x,y}, `attack` {target, melee?}, `useItem` {itemId, target?}, `openObject` {object, open}, `endTurn`). Кінець бою повертається на карту автоматично. |

`combat` (і `run.battle`) має поля `{ mapId, trigger, round, turn, actionsLeft, status, loaded, open, combatants, log }`. У `combatants` лише ті, кого герой бачить. У `enemies` вигляду дослідження кожен ворог має `uid` (`g<група>-<індекс>`). Події `ExplorationCombatStarted` і `ExplorationCombatEnded` у журнал не пишуться.

### Параметри (`balance.json`, `exploration`)

| Поле | Значення |
|---|---|
| `enemies` | `visionRadius` 6, `minutesPerStep` 1, `searchMinutes` 5 |
| `combat` | `joinRadius` 8, `escapeRadius` 6, `corpseType` `corpse` |

Формат карти: `zones.enemySpawn[].patrol` — необов'язковий маршрут патруля, 1–16 точок.
