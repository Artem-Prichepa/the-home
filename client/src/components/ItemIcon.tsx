import { useTranslation } from 'react-i18next';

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
};

export const RARITIES =['common', 'uncommon', 'rare', 'epic', 'legendary'] as const;
export type Rarity = (typeof RARITIES)[number];

interface Props {
  /** Icon key from the content (`icon_key`). Unknown keys fall back to the default icon. */
  id: string;
  rarity?: Rarity | string;
  size?: number;
  /** Accessible label; when omitted the icon is decorative. */
  label?: string;
  /** Marks artifacts that carry a downside with a red stripe. */
  malus?: boolean;
  className?: string;
}

export function ItemIcon({ id, rarity = 'common', size = 40, label, malus, className }: Props) {
  const { t } = useTranslation();
  const svg = ICONS[id] ?? ICONS.default;
  const raster = RASTER[id];
  const title = label ?? undefined;
  if (raster) {
    return (
      <span
        className={`icon icon-raster rarity-${rarity}${malus ? ' icon-malus' : ''}${className ? ` ${className}` : ''}`}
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
      className={`icon rarity-${rarity}${malus ? ' icon-malus' : ''}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      title={title ? `${title}${rarity !== 'common' ? ` · ${t(`rarity.${rarity}`)}` : ''}` : undefined}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
