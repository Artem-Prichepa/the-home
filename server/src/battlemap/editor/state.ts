/**
 * The document state of the battle map editor: the undo history of the open map and the last saved state, so the
 * title can show `*` for unsaved changes. A pure reducer: the client keeps it in `useReducer`, tests call it directly.
 */
import type { BattleMap } from '../core';
import { record, redo, startHistory, undo, type History } from '../history';

export interface EditorState {
  history: History<BattleMap> | null;
  /** The state last saved or opened; `null` for a new map that has no file yet. */
  saved: BattleMap | null;
  /** Inside a brush stroke or a drag that already made a change: further changes join the same undo step. */
  strokeDirty: boolean;
}

export type EditorAction =
  /** `unsaved`: a new map that has no file yet. */
  | { type: 'open'; map: BattleMap; unsaved?: boolean }
  | { type: 'edit'; fn: (map: BattleMap) => BattleMap; stroke?: boolean }
  | { type: 'endStroke' }
  | { type: 'undo' }
  | { type: 'redo' }
  /** The server answered a save with the stored form of the map. */
  | { type: 'saved'; map: BattleMap };

export const initialEditorState: EditorState = { history: null, saved: null, strokeDirty: false };

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const h = state.history;
  switch (action.type) {
    case 'open':
      return { history: startHistory(action.map), saved: action.unsaved ? null : action.map, strokeDirty: false };
    case 'edit': {
      if (!h) return state;
      const next = action.fn(h.present);
      if (next === h.present) return state;
      return { ...state, history: record(h, next, !!action.stroke && state.strokeDirty), strokeDirty: !!action.stroke };
    }
    case 'endStroke':
      return state.strokeDirty ? { ...state, strokeDirty: false } : state;
    case 'undo':
      return h ? { ...state, history: undo(h), strokeDirty: false } : state;
    case 'redo':
      return h ? { ...state, history: redo(h), strokeDirty: false } : state;
    case 'saved':
      // The server adds `sprites` and `textures`: the saved form replaces the present state without an undo step.
      return h ? { ...state, history: { ...h, present: action.map }, saved: action.map } : state;
  }
}

/** The open map differs from its file (or has none yet): the title shows `*` and leaving asks first. */
export const isDirty = (state: EditorState): boolean => !!state.history && state.history.present !== state.saved;

/** The open map has a file on disk (it was opened or saved at least once). */
export const isOnDisk = (state: EditorState): boolean => !!state.saved;
