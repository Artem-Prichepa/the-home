# Промти для арту «The Home»: частина 2 (іконки, персонажі, інтер'єри, індикатори)

Додавайте **STYLE** на початок кожного промту. Для єдиного стилю давайте генератору як референс готові картинки з `client/public/art/` (Midjourney: `--sref`, Leonardo/Scenario/Ideogram: Image Guidance / Style Reference).

```
STYLE: grim post-apocalyptic exclusion zone, hand-painted 2D game art, dark olive / charcoal / rust palette with muted amber (#e0a03c) and toxic green (#3fc39a) accents, thin cream-colored outline (#c8c7b0), subtle grain and scratches, flat shading, no gradients, no text, no letters, no watermark, no people unless stated.
```

## Загальні правила
- **Один предмет = одна картинка** на **однотонному темному фоні** (#0c0e09), по центру, з відступами ~15%. Фон потім прибираєте (Photopea, remove.bg).
- **Аркуші 4x4** добре дають єдиний стиль, але кожну комірку потім нарізають. Просіть «equal square cells, same padding».
- Розмір: іконки 512x512 (у грі зменшаться до 22–64 px), тому **силует має читатися навіть у 32 px**: товсті лінії, мало дрібних деталей.
- Для кожної категорії **залишайте однакову палітру й товщину лінії**, інакше набір виглядатиме розрізнено.

---

## 1. Іконки зброї (вид збоку, лише предмет)

Шаблон:
```
STYLE. Single game item icon: [ЗБРОЯ], side view, centered, plain dark background (#0c0e09), thick cream outline, worn metal, visible wear and rust, 512x512.
```
Підставляйте:
- **Ніж (knife):** `combat knife with a black blade, taped handle`
- **Сокира (hatchet):** `small wood-handled hatchet with a chipped blade`
- **Пістолет (pistol):** `old semi-automatic pistol with scratched slide`
- **Револьвер (revolver):** `heavy revolver with a worn wooden grip`
- **Обріз / дробовик (shotgun):** `sawed-off double-barrel shotgun, taped stock`
- **Гвинтівка (rifle):** `battered assault rifle with a folding stock and tape on the magazine`
- **Снайперська (sniper):** `bolt-action sniper rifle with a scope, camouflage wraps`
- **Саморобна (zipgun):** `improvised pipe gun made of tubing and a wooden handle, duct tape`

**Аркуш (усе одразу):**
```
STYLE. Icon sheet, 4x2 grid, equal rounded-square dark cells with thin cream border, consistent outline weight: combat knife, hatchet, pistol, revolver, sawed-off shotgun, assault rifle, sniper rifle, improvised pipe gun. Side view, one item per cell, centered.
```

## 2. Броня й одяг
```
STYLE. Icon sheet, 4x2 grid, equal rounded-square dark cells, front view of each item, consistent outline weight: tactical helmet with gas mask, canvas jacket, leather gloves, combat boots, bulletproof vest with pouches, coverall, plated armor with metal plates, full protective suit.
```

## 3. Артефакти (світяться, аномальні)
Шаблон:
```
STYLE. Single glowing anomaly artifact icon: [ОПИС], floating on a plain dark background, soft green or amber glow halo, crisp outline, strange natural-meets-industrial shape, 512x512.
```
- **Монета (coin):** `a warped coin-like disc with concentric rings and a green glow`
- **Жарина (ember):** `a cracked black stone with orange glowing veins`
- **Скло (glass):** `a shard of green translucent glass with swirling inner light`
- **Вогнище (hearth):** `a small rounded rock with a warm flickering flame core`
- **Тиша (hush):** `a smooth gray sphere wrapped in pale mist, muted glow`
- **Вузол (knot):** `a tangled knot of metal wire pulsing blue-green`
- **Мотиль (moth):** `a moth-shaped crystal with delicate translucent wings`
- **Корінь (root):** `a twisted root fused with metal, tiny green sparks`

## 4. Мутанти (іконка-портрет і повна фігура)

Іконка (обличчя, у квадраті):
```
STYLE. Enemy portrait icon, head and shoulders, centered in a rounded square dark frame with thin cream border, red-tinted glow in the eyes: [МУТАНТ].
```
Повна фігура (картка ворога, 1024x1024, плоский вид спереду):
```
STYLE. Enemy character sheet, full body, flat front view, centered, plain dark background: [МУТАНТ].
```
Підставляйте:
- `blind mutated dog with patchy fur, milky eyes, exposed ribs`
- `bloated flesh mutant with tumorous skin and tiny head`
- `pale bloodsucker with tentacle mouth growths and torn rags`
- `scarred wolf-chimera with extra glowing eyes and spiked spine`
- `translucent shadow humanoid with white eyes and trailing smoke`
- `swarm of oversized hairless rats with red eyes`
- `huge armored brute with bone plates and a rusted chain fused to its arm`

## 5. Персонажі (портрети 512x512, плечі й голова)
```
STYLE. Character portrait, head and shoulders, three-quarter view, rounded square frame with thin cream border, dim rim light: [ПЕРСОНАЖ].
```
- **Гравець-сталкер:** `lean stalker in a hooded jacket, scarf over the lower face, tired but determined eyes`
- **Лікарка:** `camp medic woman with short hair, stained white coat over camo, calm expression`
- **Крамар (торговець):** `bearded trader with round glasses, fur collar, lantern light on the face`
- **Охоронець:** `guard with a helmet and reflective vest, serious stare`
- **Найманець:** `mercenary with a half-covered face, patched dark gear, cold eyes`
- **Командир найманців:** `mercenary officer with a scar, red armband, radio on the shoulder`
- **Мародер:** `ragged scavenger with mismatched goggles and a hungry grin`
- **Новачок:** `young stalker, oversized helmet, nervous smile`

## 6. Інтер'єри приміщень (вид зверху, 16:10, 1586x992)
```
STYLE. Top-down cutaway of an abandoned room: [ПРИМІЩЕННЯ], cracked floor, dim cold light from a broken window, clear empty floor in the middle, 4–6 distinct objects placed along the walls and clearly separated, a door at the bottom edge. No people, no text.
```
Підставляйте:
- `generator room: diesel generator, metal cabinet, workbench with tools, pipes along the wall`
- `clinic ward: two rusty beds, medical cabinet, overturned gurney, bloodstained sheets`
- `control room: desk with dead monitors, shelves with binders, radio set`
- `storage cellar: wooden crates, metal shelves, barrels, a hanging bulb`
- `kitchen: iron stove, wooden table, rusty fridge, hanging pots`
- `barracks: bunk beds, footlockers, a table with cards, a small stove`
- `workshop: lathe, workbench, tool wall, car parts on the floor`
- `tower cabin: round room, control panel, broken windows, a ladder hatch`
- `guard post: desk, locker, weapon rack, a map on the wall`

---

## 7. Індикатори (порожня шкала + окрема смужка, що її заповнює)

Генератори погано роблять точні смужки, які потім міняють довжину. Тому краще **генерувати окремо три частини**, а в грі я збираю їх у CSS (заповнення міняється шириною). Усе просіть **на однотонному фоні**, потім прибирайте фон.

### 7.1 Порожня рамка шкали (тільки каркас, внутрішність темна й порожня)
```
STYLE. UI element: empty horizontal progress bar frame, rounded rectangle, thin cream metal border with small rivets at the ends, completely empty dark inner groove with a subtle inner shadow, no fill, no icon, no text, flat front view, aspect ratio 8:1, plain solid dark background, 1024x128.
```

### 7.2 Смужка-заповнення (окрема, без рамки)
Робіть **кілька кольорів**, кожен окремим файлом:
```
STYLE. UI element: horizontal progress bar fill strip only, no frame, no background, slightly glossy [COLOR] with fine horizontal scratches and a faint highlight on the top edge, flat front view, aspect ratio 8:1, can be stretched horizontally, plain solid dark background, 1024x96.
```
Підставляйте `COLOR`:
- `toxic green` (здоров'я)
- `amber orange` (їжа)
- `cool blue` (вода)
- `dirty yellow-orange` (радіація)
- `dark red` (небезпека, критично мало)
- `pale cream` (вантаж, нейтральне)

### 7.3 Сегментована шкала (як на макеті КПК: короткі блоки)
```
STYLE. UI element: set of segmented bar pieces on a plain dark background: [1] ten empty dark rectangular segments in a row inside a thin metal frame, [2] the same ten segments fully filled in [COLOR] with slight highlight, [3] the same ten segments half filled. Identical positions and sizes so they can be overlaid, flat front view, 1024x128 each.
```

### 7.4 Кінцівки та значок (для кожного індикатора)
```
STYLE. UI icon set, 5 icons in a row, equal size, single color cream with a [COLOR] accent, thick lines, readable at 24 px: heartbeat line, food fork and knife, water drop, radiation trefoil, weight kettlebell.
```

### 7.5 Повний індикатор готовий для порівняння (референс, не для коду)
```
STYLE. UI mockup, three rows of HUD gauges, each: small icon at left, frame, fill at 30% / 60% / 90% in green, amber and red respectively, flat front view, no text.
```

### Куди класти й як я їх підключу
- `client/public/art/ui/bar-frame.webp`
- `client/public/art/ui/bar-fill-green.webp`, `bar-fill-amber.webp`, `bar-fill-blue.webp`, `bar-fill-orange.webp`, `bar-fill-red.webp`, `bar-fill-cream.webp`
- (необов'язково) `bar-segments-empty.webp`, `bar-segments-full-green.webp`

Скажіть, що згенерували, і я зроблю компонент `Bar`: рамка зверху, заповнення нижче, ширина заповнення = значення, анімація зміни й червоніння при низькому значенні.

---

## 8. Додатково: мікрокартинки подій (16:9, 1280x720)
```
STYLE, cinematic dim lighting, three-quarter top-down angle. [ПОДІЯ]
```
- `a stalker crouching behind a rusted car watching a mutant pack pass`
- `ambush on a forest road: two mercenaries with rifles behind sandbags`
- `three stalkers around a night campfire sharing canned food`
- `a stalker bandaging a wounded companion in a ruined room`
- `a locked metal cabinet being forced open with a crowbar, sparks and dust`
- `a stalker throwing a bolt into a pulsing green anomaly`
- `a trader handing coupons across a market counter`
- `radiation storm approaching over the treeline, orange sky`
- `a blind dog sniffing the ground near a dark doorway`

## 9. Підсумкові поради
- Генеруйте **по 4 варіанти**, обирайте один і далі просіть «same style as the reference».
- Для тла просіть «plain flat dark background», потім прибирайте його й експортуйте у PNG/WebP з прозорістю.
- Ніколи не просіть «with text» чи «with numbers» на індикаторах: текст я додаю в коді.
- Назви файлів латиницею, наприклад `icons/weapons/pistol.webp`, `enemies/blind-dog.webp`, `characters/trader.webp`.
