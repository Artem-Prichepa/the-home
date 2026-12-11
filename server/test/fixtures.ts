import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Maps kept only for the tests. `depot-1.json` is the first version 1 sample ("Склад 1", 24x16, no entries,
 * portals or containers): the content map of that id became a version 2 map (`agent-task-walls-1.md`), and the
 * tests that need a version 1 file, or the old battle field with its fixed seeds, read this copy.
 */
export const FIXTURE_MAPS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'battlemaps');
