import { useState } from 'react';
import { placeholderColor } from '../../battle/sprites';
import s from './Editor.module.css';

/**
 * A picture on a checkerboard (to see transparency), loaded lazily. Without a file it is a coloured rectangle
 * with the id, the same placeholder BattleMapView draws on the map; `aspect` (w / h) keeps an object's shape.
 */
export function Thumb({ src, id, aspect = 1, cover = false }: { src: string; id: string; aspect?: number; cover?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null);
  const w = aspect >= 1 ? 100 : aspect * 100;
  const h = aspect >= 1 ? 100 / aspect : 100;
  return (
    <span className={s.thumbBox}>
      {failed === src ? (
        <span className={s.thumbPlaceholder} style={{ width: `${w}%`, height: `${h}%`, background: placeholderColor(id, cover ? 18 : 34) }}>
          {id}
        </span>
      ) : (
        <img
          src={src}
          alt=""
          loading="lazy"
          draggable={false}
          className={cover ? s.thumbCover : s.thumbImg}
          style={cover ? undefined : { width: `${w}%`, height: `${h}%` }}
          onError={() => setFailed(src)}
        />
      )}
    </span>
  );
}
