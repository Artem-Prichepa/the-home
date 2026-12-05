import { useTranslation } from 'react-i18next';
import { cx } from '../cx';
import s from './ItemIcon.module.css';

const files = import.meta.glob<string>('../assets/icons/*.svg', { query: '?raw', import: 'default', eager: true });

/** icon key -> raw SVG markup (inlined so that `currentColor` follows the CSS colour). */
export const ICONS: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, svg]) => [path.slice(path.lastIndexOf('/') + 1, -4), svg]),
);

/** Painted icons (client/public/art/icons) that replace the inline line icon for the same key. */
const RASTER: Record<string, string> = {
  item_ammo: 'ammo',
  item_coupons: 'coupon',
  item_bandage: 'bandage',
  item_food: 'food',
  item_medkit: 'medkit',
  item_water: 'water',
  item_campkit: 'tent',
  armor_vest: 'armor',
  weapon_pistol: 'pistol',
  weapon_knife: 'knife',
  weapon_hatchet: 'hatchet',
  weapon_revolver: 'revolver',
  weapon_shotgun: 'shotgun',
  weapon_rifle: 'rifle',
  weapon_sniper: 'sniper',
  weapon_zipgun: 'zipgun',
  armor_helmet: 'helmet',
  armor_jacket: 'jacket',
  armor_gloves: 'gloves',
  armor_boots: 'boots',
  armor_coverall: 'coverall',
  armor_plated: 'plated',
  armor_suit: 'suit',
  item_lantern: 'lantern',
  item_detector: 'detector',
  item_key: 'key',
  item_docs: 'docs',
  item_scrap: 'scrap',
  item_tools: 'tools',
  artifact_coin: 'coin',
  artifact_ember: 'ember',
  artifact_glass: 'glass',
  artifact_hearth: 'hearth',
  artifact_hush: 'hush',
  artifact_knot: 'knot',
  artifact_moth: 'moth',
  artifact_root: 'root',
};

export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'] as const;
export type Rarity = (typeof RARITIES)[number];

const rarityClass: Record<Rarity, string | undefined> = {
  common: undefined,
  uncommon: s.rarityUncommon,
  rare: s.rarityRare,
  epic: s.rarityEpic,
  legendary: s.rarityLegendary,
};

interface Props {
  /** Icon key from the content (`icon_key`). Unknown keys fall back to the default icon. */
  id: string;
  rarity?: Rarity | string;
  size?: number;
  /** Accessible label; when omitted the icon is decorative. */
  label?: string;
  /** Marks artifacts that carry a downside with a red stripe. */
  malus?: boolean;
  /** `danger` paints the icon red regardless of rarity (an enemy, a threat). */
  tone?: 'danger';
  /** Extra class from the parent (its own size or position for the icon). */
  className?: string;
}

export function ItemIcon({ id, rarity = 'common', size = 40, label, malus, tone, className }: Props) {
  const { t } = useTranslation();
  const cls = (raster: boolean) =>
    cx(s.icon, raster && s.iconRaster, rarityClass[rarity as Rarity], malus && s.iconMalus, tone === 'danger' && s.toneDanger, className);
  const svg = ICONS[id] ?? ICONS.default;
  const raster = RASTER[id];
  const title = label ?? undefined;
  if (raster) {
    return (
      <span
        className={cls(true)}
        style={{ width: size, height: size }}
        role={title ? 'img' : undefined}
        aria-label={title}
        aria-hidden={title ? undefined : true}
        title={title ? `${title}${rarity !== 'common' ? ` · ${t(`rarity.${rarity}`)}` : ''}` : undefined}
      >
        <img src={`/art/icons/${raster}.webp`} alt="" width={size} height={size} loading="lazy" draggable={false} />
      </span>
    );
  }
  return (
    <span
      className={cls(false)}
      style={{ width: size, height: size }}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      title={title ? `${title}${rarity !== 'common' ? ` · ${t(`rarity.${rarity}`)}` : ''}` : undefined}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
