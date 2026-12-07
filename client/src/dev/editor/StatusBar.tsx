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
  /** Errors of the map (checked as you edit): saving is refused while there are any. */
  issues: MapIssue[];
  /** Warnings of the map: they never block saving. */
  warnings: MapIssue[];
  /** A click on a problem in the list: show it on the map. */
  onIssue: (issue: MapIssue) => void;
}

/** A red (errors) or yellow (warnings) badge with a count; a click opens the list. */
function ProblemList({ kind, list, onIssue }: { kind: 'error' | 'warning'; list: MapIssue[]; onIssue: (issue: MapIssue) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  const warning = kind === 'warning';
  return (
    <span className={s.issuesSlot}>
      <button type="button" className={warning ? s.warnBadge : s.issuesBadge} aria-expanded={open} onClick={() => setOpen(!open)}>
        ⚠ {t(warning ? 'dev.editor.status.warnings' : 'dev.editor.status.issues', { n: list.length })}
      </button>
      {open && (
        <ul className={warning ? s.warnList : s.issuesList}>
          {warning && <li className={s.listNote}>{t('dev.editor.warningsNote')}</li>}
          {list.map((issue, i) => (
            <li key={i}>
              <button type="button" className={s.issueButton} onClick={() => onIssue(issue)}>
                <code>{issue.path || '—'}</code>: {t(`dev.editor.issue.${issue.code}`, { ...issue.params, defaultValue: issue.code })}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

/** The bottom line: the cell under the pointer, the tool, what is picked, the last message, errors and warnings. */
export function StatusBar({ hover, ground, info, tool, picked, selection, message, issues, warnings, onIssue }: StatusBarProps) {
  const { t } = useTranslation();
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
      <ProblemList kind="error" list={issues} onIssue={onIssue} />
      <ProblemList kind="warning" list={warnings} onIssue={onIssue} />
    </footer>
  );
}
