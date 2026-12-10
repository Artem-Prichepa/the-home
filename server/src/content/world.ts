/**
 * The shared world of new runs (engine/worldSeed): server/content/world.json, overridden by WORLD_SEED and
 * WORLD_SEASON. A new season = a new seed and a new label: runs already going keep the world they were made in.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CONTENT_DIR } from '../config';
import { LEGACY_SEASON, worldSeedOf, type WorldConfig } from '../engine/worldSeed';

const SEASON_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const season = z
  .string()
  .regex(SEASON_RE)
  .refine((s) => s !== LEGACY_SEASON, `"${LEGACY_SEASON}" is the label of runs made before the shared world`);
const seed = z.union([z.number().int(), z.string().trim().min(1).max(200)]);

export const worldFileSchema = z.object({ version: z.literal(1), seed, season }).strict();

/** The world of new runs: the file, then the environment (an empty variable means "not set"). */
export function loadWorldConfig(dir: string = CONTENT_DIR, env: NodeJS.ProcessEnv = process.env): WorldConfig {
  const parsed = worldFileSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8')));
  if (!parsed.success) throw new Error(`world.json: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  const seedValue = env.WORLD_SEED?.trim() || parsed.data.seed;
  const seasonValue = env.WORLD_SEASON?.trim() || parsed.data.season;
  const checked = season.safeParse(seasonValue);
  if (!checked.success) throw new Error(`WORLD_SEASON must be 1-32 of a-z 0-9 _ - and not "${LEGACY_SEASON}", got "${seasonValue}"`);
  return { seed: worldSeedOf(seedValue), season: checked.data };
}
