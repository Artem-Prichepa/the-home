/**
 * `npm run maps:autowall -- <id> [--dry-run] [--dir <folder>]`: one battle map moves to auto-tiled walls
 * (see ../battlemap/autowall.ts). The result is validated like a save from the editor (catalogs, portal targets);
 * with errors nothing is written. `--dry-run` only reports what would change and whether it would pass, so the file
 * is not touched. `--dir` works on another folder of maps (tests; default server/content/battlemaps).
 */
import { pathToFileURL } from 'node:url';
import { autowallMap } from '../battlemap/autowall';
import { BATTLEMAPS_DIR, BattleMapStore } from '../battlemap/store';
import { validateBattleMap, type MapIssue } from '../battlemap/validate';

const USAGE = 'usage: npm run maps:autowall -- <map id> [--dry-run] [--dir <folder>]';

const issueText = (i: MapIssue) => `${i.code} at ${i.path || '(map)'}${i.params ? ` ${JSON.stringify(i.params)}` : ''}`;

/** Runs the command; returns the exit code (0 done, 1 the map does not pass, 2 wrong arguments or no such map). */
export async function autowallCommand(argv: readonly string[], log: (line: string) => void = console.log): Promise<number> {
  let dir = BATTLEMAPS_DIR;
  let dryRun = false;
  const ids: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--dir' && argv[i + 1]) dir = argv[++i];
    else if (arg.startsWith('-')) {
      log(USAGE);
      return 2;
    } else ids.push(arg);
  }
  if (ids.length !== 1) {
    log(USAGE);
    return 2;
  }
  const store = new BattleMapStore(dir);
  let input: unknown;
  try {
    input = await store.read(ids[0]);
  } catch (e) {
    log(`${ids[0]}: ${(e as Error).message}`);
    return 2;
  }
  const catalog = await store.catalog();
  const before = validateBattleMap(input, catalog, { containers: await store.containers() });
  if (!before.ok) {
    log(`${ids[0]}: the map does not pass as it is, fix it first:`);
    for (const i of before.issues) log(`  ${issueText(i)}`);
    return 1;
  }
  const result = autowallMap(before.map, catalog);
  const what = `${result.replaced} old wall pieces → ${result.walls} auto-tiled wall cells${result.styles.length ? ` (${result.styles.join(', ')})` : ''}`;
  const check = dryRun ? await store.validate(result.map) : await store.save(result.map, catalog);
  const issues = check.issues;
  for (const w of check.warnings) log(`  warning: ${issueText(w)}`);
  if (issues.length) {
    log(`${ids[0]}: ${what}; the result does not pass, nothing written:`);
    for (const i of issues) log(`  ${issueText(i)}`);
    return 1;
  }
  log(`${ids[0]}: ${what}; valid${dryRun ? ' (dry run, nothing written)' : `, saved to ${store.fileOf(ids[0])}`}`);
  return 0;
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  autowallCommand(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
