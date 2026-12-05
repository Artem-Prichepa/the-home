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
| `duplicate_id` | повтор id у межах одного списку (`entries`, `portals`, `containers`) |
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
