import { useTranslation } from 'react-i18next';
import { ICONS, ItemIcon, RARITIES } from '../components/ItemIcon';
import { LangSwitch } from '../components/Shell';

const GROUPS = ['weapon', 'armor', 'artifact', 'item', 'status', 'stat', 'map', 'enemy', 'default'];

/** /dev/icons: every icon of the set, grouped by category and shown in every rarity colour. */
export function IconsPage() {
  const { t } = useTranslation();
  const keys = Object.keys(ICONS).sort();
  return (
    <div className="device icons-page">
      <header className="modal-head">
        <h1>
          {t('app.title')} · {t('icons.title', { n: keys.length })}
        </h1>
        <LangSwitch />
        <a className="link" href="/">
          {t('common.back')}
        </a>
      </header>
      {GROUPS.map((group) => {
        const list = keys.filter((k) => (group === 'default' ? k === 'default' : k.startsWith(`${group}_`)));
        if (!list.length) return null;
        return (
          <section key={group} className="panel">
            <h2 className="panel-title">
              {t(`icons.group.${group}`)} · {list.length}
            </h2>
            <div className="icons-grid">
              {list.map((key) => (
                <figure key={key}>
                  <div className="icons-row">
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
    </div>
  );
}
