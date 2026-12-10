# Промти 5: перегенерація меблів зверху, стіни/двері/вікна, додаткові аркуші

Статус: 09.12.2026. Продовження `art-prompts-4-ui-interior-artifacts.md`. Генератор: ChatGPT (зображення). Генерувати по 3-4 варіанти, брати найрівніший. PNG класти в `D:\Micro ASS\vs _code_study\term\StalkerLike`. Промти англійською, коментарі українською. Правила обробки й імен: `art-pipeline.md`.

**Фон:** лишаємо суцільний `#FF00FF`, як і раніше (вирізаю я). Якщо ChatGPT справді віддає чистий прозорий PNG, можна й так, тоді в назві файлу додай `-alpha`, і я пропущу вирізання.

## 0. Головне правило «суворо зверху» (додавати до кожного промту цього файлу)
Проблема минулих аркушів: ChatGPT малював меблі спереду («ікона» шафи). Тому в кожен промт додаємо блок:
```
CRITICAL VIEW RULE: this is a blueprint-style orthographic TOP view, as if a camera hangs exactly above every object looking straight down. Draw ONLY the top surface of each object (its roof / lid / tabletop) as a flat shape seen from above. Do NOT draw the front face, do NOT draw legs, do NOT draw doors or drawers facing the viewer, no perspective, no 3/4 view, no isometric view. Tall furniture (wardrobes, fridges, cabinets, shelves, washing machines) looks like a plain rectangle: a flat top panel with only a very thin darker edge strip along ONE long side to hint where the doors are, a few scratches, dust and wear. Beds, sofas and tables show their surface from above, with the pillow/cushions/chairs seen from above too.
```
Для відкритих версій (`-open`):
```
OPEN versions: the same top view of the same object, but with its door/lid/drawer opened and seen from above: the door is a thin rectangle swung out from the hinge edge; a drawer is a rectangle pulled out of the long edge; a lid is a thin rectangle lifted and tilted away, the dark inside of the object visible as a darker area. Keep the object in exactly the same position and size inside its cell as the closed version.
```

## A. Перегенерація меблів (аркуші в тій самій парній схемі «закрито / відкрито»)
Префікс (як у блоку B з `art-prompts-4`, плюс правило з розділу 0):
```
Hand-painted 2D game asset sheet, strict top-down orthographic view (see CRITICAL VIEW RULE below), interior of an abandoned Soviet-era apartment in a grim post-apocalyptic exclusion zone, dark olive / charcoal / rust palette with faded wallpaper browns and muted toxic-green accents, worn dusty textures, visible grain, thin dark outlines, light from the top left with a short soft shadow to the bottom right, every object fully separate with wide gaps between them, on a flat solid magenta #FF00FF background, no text, no letters, no labels, no people, no grid, no border, consistent scale across the sheet (one square cell is one metre). [CRITICAL VIEW RULE + OPEN versions block here]. Each pair is placed side by side: closed on the left, open on the right. Objects:
```
**`props-regen-1-tall.png`** (потрібно перемалювати, бо були з фасаду): шафа-гардероб 2x1 (closed + open); холодильник 1x1 (closed + open); пральна машина 1x1 (одна версія, лише верх з круглим люком збоку тонкою смужкою); кухонна тумба 1x1 (closed + open); навісна шафа 1x1 (closed + open); шафа в коридорі 1x1 (closed + open); книжкова шафа 2x1 (closed + open); комод 2x1 (closed + open drawers pulled out); картотека 1x1 (closed + open drawer); шафа з медикаментами 1x1 (closed + open); шафка в ванній 1x1 (closed + open); тумба з радіо 1x1 (closed + open); стінка-сервант 3x1 (closed + open); металевий стелаж 2x1 (closed + open); взуттєва шафа 1x1 (closed + open); тумба з телевізором 2x1 (одна версія).

**`props-regen-2-low.png`** (низькі речі, перевірити, що теж зверху, якщо ні, перемалювати): нічна тумбочка 1x1 (closed + open); трюмо 1x1; валіза 1x1 (closed + open lid); скриня з іграшками 1x1 (closed + open lid); ящик з консервами 1x1 (closed + open); ящик з патронами 1x1 (closed + open); скринька з інструментами 1x1 (closed + open); стос коробок 1x1 (closed + open); сейф 1x1 (closed + open door); кошик для білизни 1x1 (closed + open lid).

**Правило на стику:** якщо після перегенерації стара версія кращого вигляду, просто лишаємо стару; заміна по одному файлу, ім'я не змінюється.

## B. Стіни, двері, вікна, сходи (раніше був збоку, перемалювати)
Це **найважливіший** аркуш: з нього збираються будівлі. Стіни малюємо як **товсту смугу на всю клітинку (1x1)**, щоб завжди одна клітинка = одна стіна, без напівклітинок (так простіше для логіки й редактора).
```
Hand-painted 2D game asset sheet, strict top-down orthographic view. CRITICAL VIEW RULE: blueprint-style straight-down camera, we see only the top of the walls as flat shapes; no side faces of walls, no perspective, no 3/4 view, no height. Interior walls of an abandoned Soviet-era apartment building in a grim post-apocalyptic exclusion zone, dark olive / charcoal / rust palette with faded plaster greys and muted toxic-green accents, cracked plaster, visible grain, thin dark outlines, light from the top left with a very short soft shadow to the bottom right, every tile is exactly one square cell with a clear gap between tiles, on a flat solid magenta #FF00FF background, no text, no letters, no labels, no people, no grid lines, no border. Tiles, each one metre square:
```
Список плиток (ряди зліва направо):
1. **Стіна:** straight horizontal segment (wall top fills the middle 60% of the cell height, plaster with a thin darker core, the top and bottom 20% of the cell are empty magenta); straight vertical segment (the same, rotated); corner (4 variants: top-left, top-right, bottom-left, bottom-right); T-junction (4 variants); cross junction; end cap (4 variants); damaged straight segment with a hole (horizontal and vertical); pillar 1x1 (a solid square concrete column).
2. **Дверний отвір без дверей:** wall segment with a gap in the middle, only the door frame ends visible (horizontal and vertical).
3. **Міжкімнатні двері:** wooden door closed (a thin leaf filling the gap with a handle) and the same door open (the leaf swung perpendicular, seen as a thin rectangle on one side) — horizontal and vertical.
4. **Вхідні металеві двері:** heavy steel door closed and open, horizontal and vertical.
5. **Вікно:** wall segment with a window (a glass strip in the wall: thin pale line with a frame), closed and "open" (two shutters swung out), horizontal and vertical; plus one broken window (glass shards, no glass).
6. **Сходи вгору 2x1, сходи вниз 2x1** (seen from above: parallel treads, an arrow-less perspective-free stack of steps, handrail along one side); **люк у підлозі 1x1** closed (round hatch with a ring) and open (dark hole, lid tilted).
7. **Зовнішні стіни** (товсті): thick concrete outer wall straight, corner, end cap (same grid as interior, but the wall top fills 80% of the cell, darker and rougher).

Файли: `walls-1-interior.png` (пункти 1, 2, 7), `walls-2-doors-windows.png` (3, 4, 5, 6). Для обробки: порядок плиток у PNG фіксується цим списком; id: `wall-h`, `wall-v`, `wall-corner-tl` тощо; двері `door-wood-h` / `door-wood-h-open` тощо.

## C. Додаткові аркуші
Префікс і правило зверху ті самі, що в блоці A (з відповідною темою замість «apartment»). `[C]` = контейнер, потрібні `<id>` і `<id>-open`.

**`props-7-hospital-school.png`** (тема: abandoned hospital and school): лікарняне ліжко 1x2 (rumpled sheet, rails); ширма на коліщатках 2x1; шафа з ліками 1x1 [C]; каталка 2x1 (empty and with a sheet); крісло для медогляду 1x1; парта 2x1; шкільна дошка-підставка 2x1 (з крейдою, без літер); шафа з підручниками 1x1 [C]; глобус на підставці 1x1; рукомийник 1x1; склянка-шафа з лабораторним склом 1x1 [C]; стіл зі скальпелями й лотком 2x1.

**`props-8-industrial.png`** (тема: abandoned factory and workshop): токарний верстат 2x1; шафа-роздягальня 1x1 [C] (3 варіанти кольорів); стелаж зі складом 2x1 [C]; піддон із мішками цементу 2x1; бочка з хімікатами 1x1 (2 варіанти); генератор 2x1; електрощит 1x1 [C]; конвеєрна стрічка 3x1; кран-балка (лише верх) 2x1; контейнер з інструментом 1x1 [C]; корито з мастилом 2x1; заготовки труб 2x1.

**`props-9-camp-bodies.png`** (тема: stalker camp and remains; без гіперреалістичних подробиць, прийнятно для 12+): спальник на землі 1x2 (closed) і розкритий; наплічник 1x1 [C]; похідний ящик 1x1 [C]; багаття з казанком 1x1 (cold and burning); похідний столик 1x1; тіло в обладунку (укладено горілиць, лише силует і обмундирування) 1x2 [C, зі штрихом «обшукане»]; тіло сталкера на боці 1x2 [C]; скелет тварини 2x1; навіс із брезенту 2x2; радіоприймач на ящику 1x1; намет 2x2 (closed і відкритий).

**`props-10-tech-lab.png`** (тема: scientific lab and bunker): термінал-комп'ютер 1x1 [C]; стійка з серверами 1x1 [C]; лабораторний стіл 2x1; центрифуга 1x1; бак для зразків 1x1; консоль керування 2x1; радіостанція 1x1 [C]; шафа з документами 1x1 [C]; металевий сейф-комірка у стіні 1x1 [C]; куля-аномалія в клітці 1x1 (лише декор).

**`containers-rare.png`** (контейнери вищих рідкостей, візуально відрізняються від звичайних, `[C]` усі): armored strongbox 1x1; ornate wooden chest with brass corners 2x1; military hard case 2x1 with latches; steel locker 1x1 with a heavy lock plate; old vault door-box (small wall safe) 1x1; leather briefcase 1x1 with brass lock.
Рекомендація: рідкість контейнера визначаю в каталозі, але візуально для epic/legendary використовуй саме ці.

## Порядок генерації (за користю)
1. **`walls-1-interior`** і **`walls-2-doors-windows`** (без них нічого не збирається в будівлі).
2. **`props-regen-1-tall`** і **`props-regen-2-low`**.
3. `props-9-camp-bodies`, `props-8-industrial`, `containers-rare`.
4. `props-7-hospital-school`, `props-10-tech-lab`.
5. Текстури (24 плитки, з `art-prompts-4` D) і артефакти (E), які ще не надіслані.

Обробка (Claude): `art/battle/objects/interior/<id>.webp` для побутових, `art/battle/objects/<id>.webp` для зовнішніх; стіни `art/battle/objects/walls/`.
