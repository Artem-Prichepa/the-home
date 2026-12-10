import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, STATS, type ClassCard, type ClassesResponse } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { Btn } from '../components/ui';
import { useErrorText, useLocalText } from '../format';
import { useGame } from '../gameContext';
import { cx } from '../cx';
import s from './ClassPicker.module.css';
import ui from '../components/ui.module.css';

/** Id of the "own character" card: it leads to the manual allocation, it is not a class of classes.json. */
const CUSTOM = 'custom';

/** The portrait of a class; while the file is missing (or fails) a placeholder with the first letter is shown. */
function Portrait({ src, letter, custom }: { src?: string; letter: string; custom?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) return <img className={s.portrait} src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
  return (
    <span className={cx(s.portrait, s.placeholder)} aria-hidden="true">
      {custom ? <ItemIcon id="map_player" size={44} /> : letter}
    </span>
  );
}

/**
 * Class choice at the start of a run: a grid of cards (the nickname under the portrait, the class name on a second line)
 * and a panel with the description; on a phone the panel is a bottom sheet. The last card is the own, nameless character.
 * `onFailed` is called when the classes cannot be loaded, so that the player still gets the manual allocation.
 */
export function ClassPicker({ force, onCustom, onFailed }: { force: boolean; onCustom: () => void; onFailed: () => void }) {
  const { t } = useTranslation();
  const { startRun, items } = useGame();
  const local = useLocalText();
  const errorText = useErrorText();
  const [data, setData] = useState<ClassesResponse | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<ClassesResponse>('GET', '/classes', undefined, { signal: controller.signal })
      .then((res) => {
        if (res.classes.length === 0) onFailed();
        else setData(res);
      })
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.code === 'aborted') return;
        onFailed();
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once
  }, []);

  if (!data) return <p className={ui.dim} role="status">{t('classes.loading')}</p>;

  const chosen: ClassCard | undefined = data.classes.find((c) => c.id === selected);
  const customChosen = selected === CUSTOM;
  const close = () => {
    setSelected(null);
    setError(null);
  };
  const pick = (id: string) => {
    setSelected(id);
    setError(null);
  };
  const choose = async (id: string) => {
    setBusy(true);
    setError(await startRun(null, force, id));
    setBusy(false);
  };
  const mod = (v: number) => (v - data.custom.baseStat >= 0 ? `+${v - data.custom.baseStat}` : `${v - data.custom.baseStat}`);

  return (
    <div className={cx(s.layout, selected !== null && s.withDetail)}>
      <div>
        <p className={ui.dim}>{t('classes.intro')}</p>
        <div className={s.grid} role="list">
          {data.classes.map((c) => {
            const nickname = local(c.nickname);
            const label = local(c.label);
            return (
              <button key={c.id} type="button" role="listitem" className={cx(s.card, selected === c.id && s.on)} aria-pressed={selected === c.id} onClick={() => pick(c.id)}>
                <Portrait src={c.portrait} letter={(nickname || label).charAt(0)} />
                <b className={s.nick}>{nickname || label}</b>
                {nickname && <span className={cx(ui.dim, s.role)}>{label}</span>}
              </button>
            );
          })}
          <button type="button" role="listitem" className={cx(s.card, customChosen && s.on)} aria-pressed={customChosen} onClick={() => pick(CUSTOM)}>
            <Portrait src="/art/classes/custom.webp" letter="?" custom />
            <b className={s.nick}>{t('classes.customTitle')}</b>
          </button>
        </div>
        {selected === null && <p className={cx(ui.dim, ui.small, s.pickHint)}>{t('classes.pick')}</p>}
      </div>

      {selected !== null && <div className={s.backdrop} onClick={close} aria-hidden="true" />}
      {selected !== null && (
        <aside className={s.detail} aria-label={t('classes.title')}>
          <button type="button" className={s.close} onClick={close} aria-label={t('classes.close')}>
            ×
          </button>
          {customChosen && (
            <>
              <h2 className={s.detailTitle}>{t('classes.customTitle')}</h2>
              <p className={ui.dim}>{t('classes.customRole')}</p>
              <p>{t('classes.customDesc', { n: data.custom.freePoints })}</p>
              <Btn primary onClick={onCustom}>
                {t('classes.customDo')}
              </Btn>
            </>
          )}
          {chosen && (
            <>
              <h2 className={s.detailTitle}>{local(chosen.nickname) || local(chosen.label)}</h2>
              {chosen.nickname && <p className={ui.dim}>{local(chosen.label)}</p>}
              {chosen.tagline && <p className={s.tagline}>{local(chosen.tagline)}</p>}
              <p>{local(chosen.summary) || local(chosen.description)}</p>

              {chosen.strengths && chosen.strengths.length > 0 && (
                <>
                  <span className={ui.label}>{t('classes.strengths')}</span>
                  <ul className={cx(s.list, s.good)}>
                    {chosen.strengths.map((x, i) => (
                      <li key={i}>{local(x)}</li>
                    ))}
                  </ul>
                </>
              )}
              {chosen.weaknesses && chosen.weaknesses.length > 0 && (
                <>
                  <span className={ui.label}>{t('classes.weaknesses')}</span>
                  <ul className={cx(s.list, s.bad)}>
                    {chosen.weaknesses.map((x, i) => (
                      <li key={i}>{local(x)}</li>
                    ))}
                  </ul>
                </>
              )}

              <span className={ui.label}>{t('classes.stats')}</span>
              <div className={s.stats}>
                {STATS.map((st) => (
                  <div key={st} className={s.stat} title={t(`stat.${st}.name`)}>
                    <ItemIcon id={`stat_${st}`} size={22} />
                    <span className={cx(ui.dim, ui.small)}>{t(`stat.${st}.name`)}</span>
                    <b>{chosen.stats[st]}</b>
                    <span className={ui.statMod}>{mod(chosen.stats[st])}</span>
                  </div>
                ))}
              </div>

              {chosen.startItems.length > 0 && (
                <>
                  <span className={ui.label}>{t('classes.items')}</span>
                  <div className={s.items}>
                    {chosen.startItems.map((it) => (
                      <span key={it.id} className={s.item}>
                        <ItemIcon id={items.get(it.id)?.icon ?? 'default'} rarity={items.get(it.id)?.rarity} size={26} />
                        {t(`items.${it.id}.name`)}
                        {it.qty > 1 ? ` ×${it.qty}` : ''}
                      </span>
                    ))}
                  </div>
                </>
              )}

              {error && <p className={ui.error}>{errorText(error)}</p>}
              <Btn primary disabled={busy} onClick={() => void choose(chosen.id)}>
                {t('classes.choose')}
              </Btn>
            </>
          )}
        </aside>
      )}
    </div>
  );
}
