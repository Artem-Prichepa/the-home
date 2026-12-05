import { useTranslation } from 'react-i18next';
import type { BattleCatalog } from '../../../../server/src/battlemap/core';
import { cx } from '../../cx';
import { Thumb } from './Thumb';
import { useTip } from './tooltip';
import s from './Editor.module.css';

interface TexturesTabProps {
  catalog: BattleCatalog;
  texture: string;
  onPick: (id: string) => void;
}

/** The picked texture large and tiled 3x3 (to see the seams), then all textures; a click picks one for brush and fill. */
export function TexturesTab({ catalog, texture, onPick }: TexturesTabProps) {
  const { t } = useTranslation();
  const tip = useTip();
  const current = catalog.textures.find((x) => x.id === texture);

  return (
    <div className={s.texturesTab}>
      {current && (
        <div className={s.texturePreview}>
          <div className={s.textureBig}>
            <Thumb src={current.sprite} id={current.id} cover />
          </div>
          <div className={s.textureTiled} style={{ backgroundImage: `url(${current.sprite})` }} role="img" aria-label={t('dev.editor.tiled')} />
          <div className={s.textureInfo}>
            <b>{current.id}</b>
            <span className={s.dim}>{current.difficult ? t('dev.editor.difficult') : t('dev.editor.normalGround')}</span>
            <span className={s.dim}>{t('dev.editor.tiled')}</span>
          </div>
        </div>
      )}
      <div className={cx(s.thumbGrid, s.thumbGridSmall)}>
        {catalog.textures.map((tx) => (
          <button
            key={tx.id}
            type="button"
            className={cx(s.thumb, texture === tx.id && s.thumbOn)}
            aria-pressed={texture === tx.id}
            aria-label={tx.id}
            onClick={() => onPick(tx.id)}
            {...tip(() => (
              <>
                <b>{tx.id}</b>
                {tx.difficult && <div>{t('dev.editor.difficult')}</div>}
              </>
            ))}
          >
            <Thumb src={tx.sprite} id={tx.id} cover />
            <span className={s.thumbLabel}>
              {tx.id}
              {tx.difficult ? ' ~' : ''}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
