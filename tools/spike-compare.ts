// Spike comparison: what the rule script (tools/auto-content.ts, unmodified) makes for the same six templates,
// next to what the model made. The rule script writes src/data/items.json in its cwd, so it runs in a
// throwaway copy: the six templates' shipped colourways are pruned there, the script regenerates them, and the
// copy is deleted afterwards. Nothing in this worktree's src/data is touched.
//
//   node tools/spike-compare.ts --model .qwen-runs/<tag>/entries.json [--seed 7] [--out <path>]
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { safetyScan, SPIKE_TEMPLATES, variety } from './spike-town.ts';
import type { Item } from '../schemas/item.ts';

type IdTemplate = { id: string; template: string };

/** Drop the batch templates' colourways so the rule script rebuilds exactly them. */
export function pruneForTemplates<T extends IdTemplate>(items: readonly T[], templates: readonly string[]): T[] {
  return items.filter((i) => !templates.includes(i.template));
}

/** What the rule run made for the batch templates (every item of those templates in its output). */
export function ruleMadeFor<T extends IdTemplate>(result: readonly T[], templates: readonly string[]): T[] {
  return result.filter((i) => templates.includes(i.template));
}

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const save = (file: string, list: unknown) => writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);

/** A throwaway checkout of just what tools/auto-content.ts items needs (it reads and writes src/data in its cwd). */
function makeScratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ara-spike-'));
  mkdirSync(join(dir, 'tools'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  cpSync('tools/auto-content.ts', join(dir, 'tools/auto-content.ts'));
  cpSync('tools/kinds.ts', join(dir, 'tools/kinds.ts'));
  cpSync('schemas', join(dir, 'schemas'), { recursive: true });
  cpSync('src/data', join(dir, 'src/data'), { recursive: true });
  cpSync('package.json', join(dir, 'package.json'));
  symlinkSync(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'), 'dir');
  return dir;
}

const runRules = (dir: string, seed: number): string => execFileSync(process.execPath, ['tools/auto-content.ts', 'items', '--seed', String(seed)], { cwd: dir, encoding: 'utf8' });

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const opt = (name: string, fallback: string) => (argv.includes(name) ? (argv[argv.indexOf(name) + 1] ?? fallback) : fallback);
  const modelFile = opt('--model', '');
  if (!modelFile || !existsSync(modelFile)) {
    console.error('usage: node tools/spike-compare.ts --model .qwen-runs/<tag>/entries.json [--seed 7] [--out <path>]');
    return 1;
  }
  const seed = Number(opt('--seed', '7'));
  const model = read(modelFile) as Item[];
  const shipped = read('src/data/items.json') as Item[];
  const shippedIds = new Set(shipped.map((s) => s.id));
  const scratch = makeScratch();
  try {
    // Prune the six templates' shipped colourways so the rule script rebuilds exactly them.
    const baseline = pruneForTemplates(shipped, SPIKE_TEMPLATES);
    save(join(scratch, 'src/data/items.json'), baseline);
    const log = runRules(scratch, seed);
    const result = read(join(scratch, 'src/data/items.json')) as Item[];
    const rules = ruleMadeFor(result, SPIKE_TEMPLATES);
    // Templates the rule script filled beyond the six (any template that shipped without a single colourway).
    const extra = result.filter((r) => !SPIKE_TEMPLATES.includes(r.template) && !shippedIds.has(r.id));
    // Determinism: same pruned baseline, run again, same output for the six.
    save(join(scratch, 'src/data/items.json'), baseline);
    runRules(scratch, seed);
    const second = ruleMadeFor(read(join(scratch, 'src/data/items.json')) as Item[], SPIKE_TEMPLATES);
    const deterministic = JSON.stringify(rules) === JSON.stringify(second);

    const ruleIds = new Set(rules.map((r) => r.id));
    const collisions = model.filter((m) => ruleIds.has(m.id)).map((m) => m.id);
    const alreadyShipped = model.filter((m) => shippedIds.has(m.id)).map((m) => m.id);
    const report = {
      model: { file: modelFile, count: model.length, variety: variety(model), safety: safetyScan(model), entries: model },
      rules: { seed, log: log.trim(), count: rules.length, extraRegenerated: extra.length, deterministic, variety: variety(rules), safety: safetyScan(rules), entries: rules },
      collisions,
      modelIdsAlreadyShipped: alreadyShipped,
    };
    const out = opt('--out', join(dirname(modelFile), 'compare.json'));
    save(out, report);
    console.log(`model: ${model.length} entries — ${report.model.variety.uniqueNames} names, ${report.model.variety.uniquePalettes} palettes, ${report.model.variety.uniqueMainColors} main colours, ${report.model.variety.distinctTags} distinct tags; safety ${report.model.safety.hard.length} hard / ${report.model.safety.soft.length} soft`);
    console.log(`rules: ${rules.length} entries for the six (seed ${seed}${deterministic ? ', deterministic across runs' : ', NOT deterministic'}), ${extra.length} beyond the six`);
    console.log(`       ${log.trim()}`);
    console.log(`       ${report.rules.variety.uniqueNames} names, ${report.rules.variety.uniquePalettes} palettes, ${report.rules.variety.uniqueMainColors} main colours, ${report.rules.variety.distinctTags} distinct tags; safety ${report.rules.safety.hard.length} hard / ${report.rules.safety.soft.length} soft`);
    console.log(`collisions (same id from both): ${collisions.length ? collisions.join(', ') : 'none'}; model ids already shipped: ${alreadyShipped.length ? alreadyShipped.join(', ') : 'none'}`);
    console.log(`wrote ${out}`);
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((code) => process.exit(code))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}