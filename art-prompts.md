# Промти для арту «The Home»

Усі промти англійською (генератори її розуміють найкраще). Додавайте **STYLE** на початок кожного. Для єдиного стилю використовуйте вже готові картинки з `client/public/art/` як референс (Midjourney: `--sref`, Leonardo/Scenario: Image Guidance).

```
STYLE: grim post-apocalyptic exclusion zone, hand-painted 2D game art, top-down view (for locations) or flat front view (for characters), dark olive / charcoal / rust palette with muted amber and toxic-green accents, worn textures, visible grain, thin dark outlines, no text, no letters, no watermark, no UI.
```

## 1. Локації (вид зверху, 16:10, 1586x992)

Правила для всіх: чітка композиція, багато вільної землі, 3–6 основних будівель/об'єктів, не захаращувати. Об'єкти для взаємодії мають стояти окремо й читатися.

**Руїни (ruins):**
```
STYLE. Top-down map of ruined multi-storey apartment blocks and a collapsed factory yard: broken concrete walls, rubble piles, overgrown weeds, a few rusty cars, cracked asphalt paths between buildings. Three to five distinct ruined buildings with open roofs, readable layout, 16:10.
```

**Склад / база (depot):**
```
STYLE. Top-down abandoned military depot: two long warehouses with corrugated roofs, shipping containers in rows, a guard tower in a corner, fuel tanks, concrete loading yard, chain-link fence with a broken gate. 16:10.
```

**Аномалія (anomaly):**
```
STYLE. Top-down forest clearing with a glowing anomaly field: concentric dashed rings of green light on the ground, twisted dead trees around it, floating dust particles, a few scattered bones and a crashed drone at the edge. Eerie but readable, 16:10.
```

**Лігво мутантів (lair):**
```
STYLE. Top-down overgrown cave mouth and burrow area: tangled roots, bone piles, claw marks in the mud, a dark opening in a rock wall, rotten carcasses, thick fog at the edges. 16:10.
```

**Дика місцевість (wild):**
```
STYLE. Top-down dense pine forest with a faint path, a small stream, mossy stones, a fallen tree, a hunter's lean-to shelter and a dead campfire. 16:10.
```

**Вежа / радіовежа:**
```
STYLE. Top-down old radio tower compound: steel lattice tower base, a small concrete control building with a flat roof, antenna cables, rusty fence, generator shed. 16:10.
```

**Блокпост на дорозі:**
```
STYLE. Top-down roadside checkpoint: a barrier gate, sandbag nests, a burnt-out truck, concrete blocks, a guard booth, cracked asphalt road crossing the picture. 16:10.
```

## 2. Інтер'єри (для екрана «Піти до місця», 16:10)

```
STYLE. Top-down cutaway of an abandoned room: [ROOM], cracked [concrete / wooden] floor, dim cold light from a broken window, clear empty floor in the middle, 4-6 interactive objects placed along the walls and clearly separated, a door at the bottom edge. No people.
```
Замість `[ROOM]` підставляйте: `generator room with a diesel generator, metal cabinet, workbench` · `clinic ward with beds, medical cabinet, overturned gurney` · `control room with dead monitors and a desk` · `storage cellar with crates, shelves, barrels` · `kitchen with stove, table, rusty fridge`.

## 3. Мутанти (вид спереду, прозорий або однотонний фон, 1024x1024)

Формат кожного: `STYLE (flat front view, character sheet, centered, plain dark background). [опис]`.

- **Сліпий пес:** `emaciated mutated dog with patchy fur, blind milky eyes, exposed ribs, drooling, hunched posture.`
- **Плоть (flesh):** `bloated humanoid mutant with swollen tumorous skin, tiny head, thick arms dragging on the ground.`
- **Кровосос:** `thin humanoid with tentacle-like mouth growths, torn rags, pale gray skin, crouching.`
- **Хімера-вовк:** `large wolf with extra glowing green eyes, spiked back ridges, scarred muzzle.`
- **Тінь:** `translucent dark humanoid silhouette with glowing white eyes, smoke trailing from limbs.`
- **Зграя щурів:** `swarm of oversized mutated rats on the ground, red eyes, bald patches.`
- **Бугай (бос):** `huge armored mutant with bone plates, one oversized arm, chains and rusted metal fused to skin.`

## 4. Найманці (ворожі люди)

- **Звичайний найманець:** `hostile mercenary in patched dark combat gear, gas mask pushed up, rifle, backpack, tired stance.`
- **Снайпер:** `camouflaged mercenary sniper with ghillie wrap, long rifle, prone pose.`
- **Командир:** `mercenary officer with plate carrier, red armband, pistol, radio on shoulder.`
- **Мародер:** `ragged scavenger with a crowbar and a sack, mismatched armor, nervous look.`

## 5. Союзники

- **Сталкер-новачок:** `young stalker in jacket and helmet, flashlight, old rifle, friendly posture.`
- **Торговець:** `bearded trader behind a market stall, bags of goods, lantern, coupon box.`
- **Лікар:** `camp medic in a stained white coat over camo, medkit bag, calm face.`
- **Охоронець табору:** `camp guard with a shotgun and a reflective vest, standing at attention.`

## 6. Мікромоменти (події, ілюстрації для сцен, 16:9, 1280x720)

Один кадр = одна подія з журналу.
```
STYLE, top-down or three-quarter angle, cinematic dim lighting. [ПОДІЯ]
```
- `a stalker crouching behind a rusted car watching a mutant pack pass at a distance`
- `ambush on a forest road: two mercenaries with rifles behind sandbags, a lone traveler in the middle`
- `friendly campfire at night: three stalkers around a fire sharing canned food`
- `a stalker bandaging a wounded companion in a ruined room`
- `a locked metal cabinet being opened with a crowbar, sparks and dust`
- `green anomaly pulsing near a stalker who throws a bolt into it`
- `trader handing coupons across a counter`
- `radiation storm approaching over the treeline, orange sky`
- `a blind dog sniffing the ground near a dark doorway`

## 7. Іконки ворогів і бою (набір 4x4, як уже є для предметів)

```
STYLE. Icon sheet, 4x4 grid, each icon in a rounded square dark cell with thin cream border, consistent outline weight, limited palette with one amber and one green accent: mutant dog head, flesh mutant, bloodsucker, shadow, rat swarm, mercenary with rifle, sniper scope, officer star, scavenger sack, medic cross, trader coin, guard shield, explosion, bullet hole, blood drop, dice d20. Vector style, crisp edges.
```

## 8. Текстури (без швів, 1024x1024)

```
Seamless tileable texture, STYLE, top-down, low contrast so UI can sit on top: [cobblestone road / mud with footprints / swamp water with reeds / snow dirt / cracked asphalt / rusty metal plates / burnt grass / sand]
```

## Поради
- Генеруйте **по 4 варіанти**, обирайте найкращий і просіть «в тому ж стилі».
- Для компонентів із прозорим фоном просіть «plain flat dark background» і прибирайте фон у Photoshop/Photopea/remove.bg.
- Фони локацій складайте з **вільною серединою**: гра накладає на них точки, підписи й іконки.
- Зберігайте у `client/public/art/...` з коротких назв латиницею (наприклад, `locations/ruins.webp`, `enemies/blind-dog.webp`) і скажіть мені, я підключу.
