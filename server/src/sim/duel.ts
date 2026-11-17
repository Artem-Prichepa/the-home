/**
 * Duel bench: a hero of level L with gear typical for that level fights enemies of (about) the same level,
 * shooting every turn. Measures the two combat targets of the brief without any bot decisions:
 * hit rate 55-65% and 3-5 rounds per fight.
 * Usage: npm run sim:duel -w server [-- fightsPerLevel]
 */
import { loadContentFromFiles } from '../content/loader';
import { combatAction, startCombat } from '../engine/combat/combat';
import { EnemyFactory } from '../engine/combat/enemyFactory';
import { createCtx } from '../engine/events';
import { GameEngine } from '../engine/game';
import { Rng } from '../engine/rng';
import type { Kind } from '../engine/types';

const fightsPerLevel = Number(process.argv[2] ?? 400);
const content = loadContentFromFiles();
const engine = new GameEngine(content);
const factory = new EnemyFactory(content);

/** Weapon, armor and ammo a player can normally afford by this level. */
const GEAR: Record<number, [string, string, string]> = {
  1: ['pistol_worn', 'jacket', 'ammo_light'],
  2: ['revolver', 'jacket', 'ammo_light'],
  3: ['shotgun', 'vest', 'ammo_shell'],
  4: ['shotgun', 'vest', 'ammo_shell'],
  5: ['rifle_auto', 'coverall', 'ammo_rifle'],
  6: ['rifle_auto', 'coverall', 'ammo_rifle'],
  7: ['rifle_long', 'coverall', 'ammo_rifle'],
};

const rng = new Rng(2026);
let allRounds = 0;
let allFights = 0;
let allHits = 0;
let allAttacks = 0;
console.log('level | fights | rounds | hit %');
for (let level = 1; level <= 7; level++) {
  let rounds = 0;
  let fights = 0;
  let hits = 0;
  let attacks = 0;
  for (let i = 0; i < fightsPerLevel; i++) {
    const run = engine.createRun(1, i, { dex: 4, con: 2 });
    run.hero.level = level;
    run.hero.stats.dex = 14 + Math.floor(level / 4);
    run.hero.stats.str = 12; // enough for the vest, as a player wearing it would have
    const [weapon, armor, ammo] = GEAR[level];
    run.equipment.weapon = weapon;
    run.equipment.armor = armor;
    run.inventory[ammo] = 99;
    run.hero.hp = 999; // we measure the length of the fight, not survival
    const ctx = createCtx(run, content);
    const kind: Kind = i % 2 ? 'mutants' : 'mercs';
    const danger = Math.min(4, Math.ceil(level / 2) + (level >= 4 ? 1 : 0));
    let enemy = factory.create({ kind, danger, night: i % 3 === 0 }, rng);
    for (let t = 0; t < 50 && Math.abs(enemy.level - level) > 1; t++) enemy = factory.create({ kind, danger, night: i % 3 === 0 }, rng);
    if (Math.abs(enemy.level - level) > 1) continue;
    startCombat(ctx, rng, enemy, { origin: 'camp', returnMode: 'plan' });
    let last = 0;
    while (run.combat) {
      last = run.combat.round;
      const seen = run.combat.log.length;
      combatAction(ctx, rng, 'attack');
      const fresh = run.combat ? run.combat.log.slice(seen) : (run.lastOutcome?.log ?? []).slice(-1);
      for (const r of fresh) {
        if (r.who !== 'player' || r.type !== 'attack') continue;
        attacks++;
        if (r.degree === 'success' || r.degree === 'crit_success') hits++;
      }
    }
    rounds += last;
    fights++;
  }
  allRounds += rounds;
  allFights += fights;
  allHits += hits;
  allAttacks += attacks;
  console.log(`${String(level).padStart(5)} | ${String(fights).padStart(6)} | ${(rounds / fights).toFixed(1).padStart(6)} | ${((100 * hits) / attacks).toFixed(0).padStart(4)}%`);
}
console.log(`  all | ${String(allFights).padStart(6)} | ${(allRounds / allFights).toFixed(1).padStart(6)} | ${((100 * allHits) / allAttacks).toFixed(0).padStart(4)}%`);
console.log('Targets: 3-5 rounds, 55-65% hits.');
