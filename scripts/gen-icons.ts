/**
 * Generates the game's own icon set: 64x64 SVG, thin outline in `currentColor`, soft glow, dark tile.
 * Everything is drawn from the primitives below, so the whole set can be restyled in one place.
 * Run: npm run icons
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../client/src/assets/icons');

/** Style of the whole set. */
const STYLE = {
  size: 64,
  stroke: 2.2,
  tile: '#11140d',
  tileBorder: 'currentColor',
  tileBorderOpacity: 0.28,
  glow: 1.6,
  fillOpacity: 0.14,
};

// ---------- primitives ----------
const p = (d: string, fill = false): string => `<path d="${d}"${fill ? ' class="f"' : ''}/>`;
const c = (cx: number, cy: number, r: number, fill = false): string => `<circle cx="${cx}" cy="${cy}" r="${r}"${fill ? ' class="f"' : ''}/>`;
const r = (x: number, y: number, w: number, h: number, rx = 2, fill = false): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"${fill ? ' class="f"' : ''}/>`;
const l = (x1: number, y1: number, x2: number, y2: number): string => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
const dot = (cx: number, cy: number, rad = 1.6): string => `<circle cx="${cx}" cy="${cy}" r="${rad}" class="d"/>`;

const ICONS: Record<string, string[]> = {
  // ----- weapons -----
  weapon_pistol: [p('M12 24h34v8H34l-2 5h-8l-3 13h-9l3-18h-3z', true), l(40, 24, 40, 20), p('M26 32c0 4 2 5 6 5')],
  weapon_revolver: [p('M10 24h40v6H38l-3 6h-9l-4 14h-9l4-16h-7z', true), c(31, 30, 5), l(48, 24, 48, 20), dot(31, 30)],
  weapon_zipgun: [p('M10 27h30v6H10z', true), p('M40 25h10v10H40z'), p('M16 33l-4 15h8l3-15'), l(22, 27, 22, 22), l(30, 27, 30, 22), l(22, 22, 30, 22)],
  weapon_shotgun: [p('M6 28h40v5H6z', true), p('M6 34h30v4H6z'), p('M46 27l12 3v8l-10 2-4-6z', true), p('M30 38l-2 8h6l2-8')],
  weapon_rifle: [p('M6 28h34v5H6z', true), p('M40 26l14 2 4 10h-8l-3-5h-7z', true), p('M24 33l-3 13h7l3-13'), p('M32 33l2 7h5'), l(14, 28, 14, 23), l(10, 23, 18, 23)],
  weapon_sniper: [p('M4 30h40v4H4z', true), p('M44 28l12 2 4 9h-8l-2-5h-6z', true), r(16, 21, 18, 5, 2), l(20, 26, 20, 30), l(30, 26, 30, 30), p('M26 34l-2 10h6l2-10'), l(8, 34, 5, 44)],
  weapon_knife: [p('M10 46l30-30c6-4 12-4 14-2-2 8-8 14-14 18L22 50z', true), l(18, 42, 26, 50), p('M10 46l-2 8 8-2')],
  weapon_hatchet: [l(16, 52, 44, 14), p('M36 12c8-2 16 2 18 10-6 2-12 0-16-4z', true), p('M34 20l8 6')],

  // ----- armor -----
  armor_jacket: [p('M22 10l-12 8 4 12 6-3v27h24V27l6 3 4-12-12-8c-2 4-18 4-20 0z', true), l(32, 14, 32, 54), l(26, 34, 30, 34)],
  armor_vest: [p('M20 10v8l-6 6v30h36V24l-6-6v-8h-6c0 6-12 6-12 0z', true), r(20, 32, 10, 8, 1), r(34, 32, 10, 8, 1), l(14, 46, 50, 46)],
  armor_coverall: [p('M24 8h16l8 8-4 8-4-3v12l3 23h-9l-2-16-2 16h-9l3-23V21l-4 3-4-8z', true), l(32, 12, 32, 34), r(34, 22, 5, 5, 1)],
  armor_plated: [p('M18 10h28l6 10v20c0 8-10 14-20 16-10-2-20-8-20-16V20z', true), p('M32 10v46'), p('M12 26h40'), p('M14 40h36')],
  armor_suit: [c(32, 16, 9, true), p('M26 15h12v5H26z'), p('M18 30c4-4 24-4 28 0l4 14-6 2-2-6v16H22V40l-2 6-6-2z', true), c(32, 38, 3), l(32, 41, 32, 48)],
  armor_helmet: [p('M12 36c0-14 8-24 20-24s20 10 20 24v6H12z', true), p('M12 36h40'), p('M24 42v8h16v-8'), l(32, 12, 32, 36)],
  armor_boots: [p('M18 8h14v26l14 8c4 2 6 6 6 12H18z', true), l(18, 46, 52, 46), l(22, 16, 28, 16), l(22, 24, 28, 24)],
  armor_gloves: [p('M20 56V34l-6-10c-2-4 3-6 5-3l5 8V12c0-4 6-4 6 0v-2c0-4 6-4 6 0v2c0-4 6-4 6 0v4c0-4 6-4 6 0v26c0 6-4 14-10 14z', true), l(22, 48, 44, 48)],

  // ----- artifacts ("echoes") -----
  artifact_ember: [p('M32 8c4 10 14 14 14 26a14 14 0 1 1-28 0c0-6 4-9 6-14 2 4 4 5 5 5 1-6 1-11 3-17z', true), p('M32 34c3 4 6 6 6 11a6 6 0 1 1-12 0c0-4 3-6 6-11z')],
  artifact_glass: [p('M32 6l18 14-6 26-12 12-12-12-6-26z', true), p('M14 20h36'), p('M32 6l-6 14 6 38 6-38z'), dot(40, 30)],
  artifact_moth: [p('M32 20c-6-10-20-12-24-6 0 10 8 16 20 16-8 2-14 8-12 16 8 2 14-6 16-14 2 8 8 16 16 14 2-8-4-14-12-16 12 0 20-6 20-16-4-6-18-4-24 6z', true), l(32, 16, 32, 50), l(32, 16, 28, 8), l(32, 16, 36, 8)],
  artifact_coin: [c(32, 32, 20, true), p('M20 22l10 6-4 8 12 8'), c(32, 32, 13), p('M46 18l6-6'), p('M50 22l4-2')],
  artifact_knot: [p('M18 24c0-10 28-10 28 0s-28 8-28 18 28 8 28 0', false), p('M18 42c0 8 28 8 28 0'), c(32, 32, 24), dot(32, 33, 2.4)],
  artifact_root: [p('M32 8v20'), p('M32 28c-2 8-12 8-16 18'), p('M32 28c2 8 12 8 16 18'), p('M32 28c-1 10-2 16-6 28'), p('M32 28c2 10 4 14 10 24'), c(32, 12, 5, true), p('M22 8c4 0 6 2 10 4 4-2 6-4 10-4')],
  artifact_hush: [c(32, 32, 6, true), c(32, 32, 13), p('M12 32a20 20 0 0 1 8-16'), p('M52 32a20 20 0 0 1-8 16'), p('M44 16a20 20 0 0 1 8 10'), p('M20 48a20 20 0 0 1-8-10'), l(18, 18, 46, 46)],
  artifact_hearth: [p('M10 30L32 10l22 20v24H10z', true), p('M32 28c3 5 7 8 7 14a7 7 0 1 1-14 0c0-4 2-6 3-9 1 2 2 3 3 3 0-3 0-5 1-8z'), l(44, 14, 44, 22)],

  // ----- items -----
  item_food: [r(16, 18, 32, 34, 3, true), p('M16 26h32'), p('M16 44h32'), p('M24 18v-6h16v6'), p('M26 32h12v6H26z')],
  item_water: [p('M26 6h12v8l6 8v30c0 3-2 5-5 5H25c-3 0-5-2-5-5V22l6-8z', true), p('M20 34c6-3 8 3 12 0s6-3 12 0'), l(26, 14, 38, 14)],
  item_medkit: [r(10, 20, 44, 32, 4, true), p('M24 20v-6h16v6'), p('M32 28v16'), p('M24 36h16')],
  item_bandage: [p('M12 36l24-24 16 16-24 24z', true), p('M24 24l16 16'), dot(30, 34), dot(34, 30), dot(26, 30), dot(38, 34)],
  item_ammo: [p('M14 54V26c0-8 3-14 5-16 2 2 5 8 5 16v28z', true), p('M27 54V26c0-8 3-14 5-16 2 2 5 8 5 16v28z', true), p('M40 54V26c0-8 3-14 5-16 2 2 5 8 5 16v28z', true), l(12, 46, 52, 46)],
  item_campkit: [p('M6 50L32 12l26 38z', true), p('M32 12v38'), p('M32 50l-8-14'), p('M32 50l8-14'), l(2, 50, 62, 50)],
  item_lantern: [p('M24 22h16l4 26H20z', true), p('M22 48h20v6H22z'), p('M26 22v-4h12v4'), p('M24 18c0-10 16-10 16 0'), p('M32 30c2 3 4 4 4 8a4 4 0 0 1-8 0c0-3 2-5 4-8z')],
  item_detector: [r(18, 22, 28, 34, 4, true), r(23, 27, 18, 10, 1), p('M26 32l3-3 3 5 3-4 3 2'), l(40, 22, 48, 8), c(48, 8, 2), dot(26, 46), dot(32, 46), dot(38, 46)],
  item_key: [c(20, 32, 10, true), c(20, 32, 3), p('M30 32h26'), p('M46 32v8'), p('M54 32v10')],
  item_docs: [p('M16 8h22l10 10v38H16z', true), p('M38 8v10h10'), l(22, 28, 42, 28), l(22, 36, 42, 36), l(22, 44, 34, 44)],
  item_coupons: [p('M8 20h48v8a5 5 0 0 0 0 10v8H8v-8a5 5 0 0 0 0-10z', true), p('M24 20v26'), p('M32 28l8 10'), c(33, 29, 1.5), c(39, 37, 1.5)],
  item_scrap: [p('M10 44l8-22 14 6 6-14 16 10-8 14 6 12-22 4z', true), p('M18 22l14 26'), p('M38 14l-6 34')],
  item_tools: [p('M12 52l22-22'), p('M34 30c-4-8 0-16 10-18l-4 8 6 6 8-4c-2 10-10 14-18 10', true), p('M40 44l12 10'), p('M14 14l8 4 2 8 16 18-4 4-18-16-8-2z')],
  item_relay: [r(12, 22, 40, 24, 3, true), l(20, 46, 20, 54), l(32, 46, 32, 54), l(44, 46, 44, 54), p('M20 34c4-8 8 8 12 0s8 8 12 0'), l(22, 22, 22, 14), l(42, 22, 42, 14)],
  item_gland: [p('M32 10c10 6 16 16 12 28s-18 18-26 12-8-18-2-28 10-14 16-12z', true), p('M28 22c4 4 6 10 4 16'), p('M38 26c2 4 2 8 0 12'), dot(24, 40, 2)],
  item_hide: [p('M14 10l8 4h20l8-4-2 12 6 8-6 6 2 18-10-4-8 6-8-6-10 4 2-18-6-6 6-8z', true), l(32, 20, 32, 44), l(24, 30, 40, 30)],

  // ----- resources and statuses -----
  status_hp: [p('M32 54C12 40 8 30 8 22a12 12 0 0 1 24-4 12 12 0 0 1 24 4c0 8-4 18-24 32z', true), p('M16 32h10l4-8 6 16 4-8h8')],
  status_hunger: [p('M20 8v16c0 4 3 6 6 6v26'), l(26, 8, 26, 24), l(32, 8, 32, 24), p('M32 24c0 4-3 6-6 6'), p('M44 8c-6 4-8 12-8 20h8v28'), l(44, 8, 44, 28)],
  status_ac: [p('M32 6l22 8v16c0 14-10 22-22 28C20 52 10 44 10 30V14z', true), p('M32 16v32'), p('M20 28h24')],
  status_level: [p('M32 8l7 15 17 2-12 12 3 17-15-8-15 8 3-17L8 25l17-2z', true)],
  status_xp: [p('M10 46l12-14 8 8 10-18 14 24z', true), l(8, 54, 56, 54), dot(40, 22, 2.2)],
  status_time: [c(32, 32, 22, true), p('M32 18v14l10 6'), dot(32, 32, 2)],
  status_pause: [r(18, 14, 9, 36, 2, true), r(37, 14, 9, 36, 2, true)],
  status_speed1: [p('M22 14l24 18-24 18z', true)],
  status_speed2: [p('M10 14l22 18-22 18z', true), p('M34 14l22 18-22 18z', true)],
  status_speed4: [p('M6 16l16 16L6 48z', true), p('M24 16l16 16-16 16z', true), p('M42 16l16 16-16 16z', true)],
  stat_str: [p('M14 40c0-10 6-14 12-14l4-12h8v10l8 4c4 2 6 8 4 14l-4 10H22z', true), p('M26 26c4 2 8 2 12-2')],
  stat_dex: [p('M10 50c14-2 20-10 24-20s10-16 22-18'), p('M44 10l12 2-4 12'), p('M14 28l8 4'), p('M20 16l6 8'), c(18, 46, 3, true)],
  stat_con: [p('M32 8c12 4 18 6 20 8v16c0 12-8 20-20 26-12-6-20-14-20-26V16c2-2 8-4 20-8z', true), p('M32 22v20'), p('M22 32h20')],
  stat_per: [p('M4 32c8-12 18-18 28-18s20 6 28 18c-8 12-18 18-28 18S12 44 4 32z', true), c(32, 32, 8), dot(32, 32, 3)],
  stat_cha: [p('M10 12h44v28H30l-12 12V40h-8z', true), l(20, 22, 44, 22), l(20, 30, 36, 30)],

  // ----- map points -----
  map_hub: [p('M8 32L32 10l24 22'), p('M14 28v26h36V28', true), p('M27 54V40h10v14'), l(44, 14, 44, 22)],
  map_anomaly: [c(32, 32, 4, true), p('M32 14a18 18 0 0 1 18 18'), p('M50 32a18 18 0 0 1-18 18'), p('M32 50a18 18 0 0 1-18-18'), p('M14 32a18 18 0 0 1 10-16'), p('M32 22a10 10 0 0 1 10 10'), p('M22 32a10 10 0 0 0 10 10'), p('M32 4v6'), p('M32 54v6')],
  map_depot: [p('M6 26l26-14 26 14v28H6z', true), r(18, 34, 28, 20, 1), l(18, 41, 46, 41), l(18, 48, 46, 48)],
  map_ruins: [p('M8 54V22l8-4v10l8-2V12l10 6v18l8-6v24', true), l(4, 54, 60, 54), p('M46 54V34l10 4v16'), l(14, 36, 18, 36), l(28, 28, 28, 34)],
  map_mutants: [p('M12 30c0-12 9-20 20-20s20 8 20 20c0 8-4 12-8 14v8H20v-8c-4-2-8-6-8-14z', true), c(24, 30, 4), c(40, 30, 4), p('M28 44v8'), p('M36 44v8'), p('M12 14l8 6'), p('M52 14l-8 6')],
  map_mercs: [p('M32 8l20 8v14c0 12-8 20-20 26-12-6-20-14-20-26V16z', true), c(32, 26, 5), p('M32 31v12'), p('M27 37h10'), p('M28 43h8')],
  map_allies: [c(22, 22, 6, true), c(42, 22, 6, true), p('M10 50c0-10 6-16 12-16s8 4 10 8c2-4 4-8 10-8s12 6 12 16z', true)],
  map_camp: [p('M8 48L30 14l22 34z', true), p('M30 14l4-6'), p('M30 48l-6-12'), p('M30 48l6-12'), p('M50 30c2 3 4 4 4 7a4 4 0 0 1-8 0c0-3 2-4 4-7z'), l(4, 48, 60, 48)],
  map_exit: [p('M10 8h26v48H10z', true), p('M28 32h28'), p('M46 22l10 10-10 10'), dot(30, 32, 2)],
  map_player: [c(32, 24, 12, true), dot(32, 24, 4), p('M32 36v20'), p('M24 50l8 8 8-8')],

  // ----- enemies -----
  enemy_mutant: [p('M10 26c2-12 12-18 22-18s20 6 22 18l-6 4 4 10-10 2-4 12H24l-4-12-10-2 4-10z', true), p('M22 28l8 4'), p('M42 28l-8 4'), p('M26 44l3-4 3 4 3-4 3 4')],
  enemy_merc: [p('M14 26c0-10 8-18 18-18s18 8 18 18v4H14z', true), p('M10 30h44'), p('M18 30v10c0 8 6 14 14 14s14-6 14-14V30', true), r(22, 34, 20, 6, 2), p('M28 48h8')],

  // ----- fallback -----
  default: [r(14, 14, 36, 36, 4, true), p('M26 26c0-8 12-8 12 0 0 5-6 5-6 10'), dot(32, 43, 2)],
};

function render(body: string[]): string {
  const s = STYLE;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s.size} ${s.size}" fill="none">`,
    `<defs><filter id="pda-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${s.glow}" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`,
    `<style>.f{fill:currentColor;fill-opacity:${s.fillOpacity}}.d{fill:currentColor;stroke:none}</style>`,
    `<rect x="1" y="1" width="${s.size - 2}" height="${s.size - 2}" rx="7" fill="${s.tile}" stroke="${s.tileBorder}" stroke-opacity="${s.tileBorderOpacity}"/>`,
    `<g stroke="currentColor" stroke-width="${s.stroke}" stroke-linecap="round" stroke-linejoin="round" filter="url(#pda-glow)">`,
    ...body,
    '</g></svg>',
  ].join('');
}

fs.mkdirSync(OUT, { recursive: true });
for (const file of fs.readdirSync(OUT)) if (file.endsWith('.svg')) fs.unlinkSync(path.join(OUT, file));
const keys = Object.keys(ICONS).sort();
for (const key of keys) fs.writeFileSync(path.join(OUT, `${key}.svg`), render(ICONS[key]) + '\n');
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(keys, null, 2) + '\n');
// The browser tab icon: the hub icon in the accent colour (a favicon cannot inherit currentColor).
const FAVICON = path.resolve(OUT, '../../../public/favicon.svg');
fs.mkdirSync(path.dirname(FAVICON), { recursive: true });
fs.writeFileSync(FAVICON, render(ICONS.map_hub).replaceAll('currentColor', '#dcdbc4') + '\n');
console.log(`Generated ${keys.length} icons in ${OUT}`);
