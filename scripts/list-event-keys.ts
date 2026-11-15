/** Dev helper: prints every event with its choices and outcome keys (what the locale files must cover). */
import { loadRawContent } from '../server/src/content/loader';
for (const e of loadRawContent().events) {
  console.log(`${e.id}: ` + e.choices.map((c) => `${c.id}[${Object.keys(c.outcomes).map((k) => k.replace('crit_success', 'CS').replace('crit_failure', 'CF').replace('success', 'S').replace('failure', 'F').replace('default', 'D')).join(',')}]`).join(' '));
}
