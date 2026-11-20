import { useTranslation } from 'react-i18next';
import { ICONS, ItemIcon, RARITIES } from '../components/ItemIcon';
import { LangSwitch } from '../components/Shell';
import { cx } from '../cx';
import s from './IconsPage.module.css';
import ui from '../components/ui.module.css';

const GROUPS = ['weapon', 'armor', 'artifact', 'item', 'status', 'stat', 'map', 'enemy', 'default'];

/** /dev/icons: every icon of the set, grouped by category and shown in every rarity colour. */
export function IconsPage() {
  const { t } = useTranslation();
  const keys = Object.keys(ICONS).sort();
  return (
    <main className={cx(ui.device, s.iconsPage)}>
      <header className={ui.modalHead}>
        <h1>
          {t('app.title')} · {t('icons.title', { n: keys.length })}
        </h1>
        <LangSwitch />
        <a className={ui.link} href="/">
          {t('common.back')}
        </a>
      </header>
      {GROUPS.map((group) => {
        const list = keys.filter((k) => (group === 'default' ? k === 'default' : k.startsWith(`${group}_`)));
        if (!list.length) return null;
        return (
          <section key={group} className={ui.panel}>
            <h2 className={ui.panelTitle}>
              {t(`icons.group.${group}`)} · {list.length}
            </h2>
            <div className={s.iconsGrid}>
              {list.map((key) => (
                <figure key={key}>
                  <div className={s.iconsRow}>
                    {RARITIES.map((rarity) => (
                      <ItemIcon key={rarity} id={key} rarity={rarity} size={44} label={`${key} (${t(`rarity.${rarity}`)})`} malus={group === 'artifact' && rarity === 'common'} />
                    ))}
                  </div>
                  <figcaption>{key}</figcaption>
                </figure>
              ))}
            </div>
          </section>
        );
      })}
    </main>
  );
}
