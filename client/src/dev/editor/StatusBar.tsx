import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CellInfo, Point } from '../../../../server/src/battlemap/core';
import type { Tool } from '../../../../server/src/battlemap/editor/actions';
import type { MapIssue } from '../../../../server/src/battlemap/validate';
import { cx } from '../../cx';
import s from './Editor.module.css';

export interface StatusMessage {
  ok: boolean;
  text: string;
}

interface StatusBarProps {
  hover: Point | null;
  /** Texture id of the cell under the pointer. */
  ground: string | null;
  info: CellInfo | null;
  tool: Tool;
  /** What the active tool puts down: an object label, a texture id, an enemy group. */
  picked: string;
  /** The selected object, if any. */
  selection: string | null;
  message: StatusMessage | null;
  issues: MapIssue[];
}

/** The bottom line: the cell under the pointer, the tool, what is picked, the last message and save problems. */
export function StatusBar({ hover, ground, info, tool, picked, selection, message, issues }: StatusBarProps) {
  const { t } = useTranslation();
  const [showIssues, setShowIssues] = useState(false);
  const yesNo = (v: boolean) => (v ? t('dev.editor.yes') : t('dev.editor.no'));

  return (
    <footer className={s.statusbar}>
      <span className={s.statusCell}>{hover ? `${hover.x}, ${hover.y}` : '—'}</span>
      {hover && info && (
        <span className={s.statusPart}>
          {ground} · {t('dev.editor.overlay.passable')}: {yesNo(info.passable)} · {t('dev.editor.overlay.cover')}: {t(`dev.editor.coverValue.${info.cover}`)} ·{' '}
          {t('dev.editor.overlay.los')}: {yesNo(!info.blocksLos)}
          {info.difficult ? ` · ${t('dev.editor.difficult')}` : ''}
          {info.hazard ? ` · ${info.hazard}` : ''}
        </span>
      )}
      <span className={s.statusPart}>
        {t('dev.editor.status.tool')}: <b>{t(`dev.editor.tool.${tool}`)}</b>
        {picked && ` · ${picked}`}
      </span>
      {selection && (
        <span className={s.statusPart}>
          {t('dev.editor.status.selected')}: {selection}
        </span>
      )}
      <span className={s.statusFill} />
      {message && (
        <span className={cx(s.statusPart, message.ok ? s.good : s.bad)} role={message.ok ? 'status' : 'alert'}>
          {message.text}
        </span>
      )}
      {issues.length > 0 && (
        <span className={s.issuesSlot}>
          <button type="button" className={s.issuesBadge} aria-expanded={showIssues} onClick={() => setShowIssues(!showIssues)}>
            ⚠ {t('dev.editor.status.issues', { n: issues.length })}
          </button>
          {showIssues && (
            <ul className={s.issuesList}>
              {issues.map((issue, i) => (
                <li key={i}>
                  <code>{issue.path || '—'}</code>: {t(`dev.editor.issue.${issue.code}`, { ...issue.params, defaultValue: issue.code })}
                </li>
              ))}
            </ul>
          )}
        </span>
      )}
    </footer>
  );
}
