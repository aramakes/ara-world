# Spike: does the town fill itself?

**2026-12-08** · Question from the content-pipeline pitch (`2026-12-05-world-content-pipeline.md`, ara-org docs): can the local model generate content, in one batch, that passes the game's own validators — at what pace, for what cost? Context: decision 0009 (ara-brain-evo-x2, local Qwen4-35B-A3B).

## What ran

One batch: 6 shipped templates × 5 colourways = 30 items, through the game's own item prompt (`prompts/item.txt`, filled by `tools/spike-town.ts`). Nothing was merged into `src/data`; every artifact is in `.qwen-runs/` (gitignored).

- Model `unsloth/Qwen4-35B-A3B-GGUF:UD-Q8_K_XL` on the local llama.cpp box (Tailscale `LLM_URL`), seed 7, temperature 0.7. No API key, no cloud fallback in the client → **$0**.
- `node --env-file=.env.llm tools/spike-town.ts --thinking off --tag town-off`
- `node --env-file=.env.llm tools/spike-town.ts --thinking on --tag town-on`
- `node tools/spike-compare.ts --model .qwen-runs/town-on/entries.json`
- The prompt: `.qwen-runs/town-on/prompt.txt` — 86 KB, 26,104 tokens, mostly `{{existing}}`: all 3,676 shipped item ids, so the model does not reuse ids.

## Results

| | thinking off | thinking on | rules (baseline) |
|---|---|---|---|
| attempts | 2 (one repair) | 1 | — |
| pass rate | 30/30 (100%) | 30/30 (100%) | 34/34 (100%) |
| wall time | 240 s | 379 s | < 1 s |
| seconds per 100 items | 799 | 1,264 | ~0 |
| completion tokens | 5,631 | 8,423 (15,389 reasoning chars) | 0 |
| distinct palettes | 28 / 30 | 29 / 30 | 8 / 34 |
| distinct names | 30 | 30 | 34 (formulaic) |
| distinct tags | 19 | 32 | 19 |
| safety scan (hard/soft) | 0 / 0 | 0 / 0 | 0 / 0 |
| truncation | none | none | — |

Implied decode ≈ 21–22 tok/s both ways. The rules baseline is `tools/auto-content.ts items --seed 7`, unmodified, run in a throwaway copy with the six templates' shipped colourways pruned so it rebuilds exactly them; run twice it produced identical output (items generation consumes no randomness — the seed is recorded but has no effect for items). 0 rejected.

## What the model got wrong, and right

- **Thinking off** broke two rules systematically: `ages` on food, toys and decor ("only for wearables"), and the category name `decor` used as a tag — 30 problems across 25 of 30 entries. The repair round (same mechanism as `tools/qwen-gen.ts`) fixed all of them in one pass; the model re-answered only the 25 that failed.
- **Thinking on** passed first try, including the subtle rules: hats carry `ages` (kid/teen), food carries `bites`, non-wearables carry neither. Reasoning bought instruction-following at ~1.6× the off run's total wall time (379 s vs 240 s) and ~1.5× its completion tokens (8,423 vs 5,631) — but with no repair round.
- Colourway quality: the model invents per-template colourways with fitting tags — "Granny Green Apple" (farm, garden), "Holly Apple" (christmas), "Honey Crisp Apple" (fancy, vip). The rule script stamps the same 8 family palettes (Strawberry/Mint/Lemon/…) onto every template: 34 items, 8 distinct palettes.
- Convergence: the model independently picked 3–5 of the rule script's obvious colourway ids (`teddy_bear_toy_strawberry`, `round_sofa_mint`, …). Harmless for the spike (nothing shipped); if both pipelines ever fed the same file, those ids would collide and one set would have to win.

## What this spike did not test

- **Art.** Only `items` were generated; an item never carries SVG. Whether the model can draw a passing `template` (the `template` kind behind `checkSvg`) is a separate spike — the pitch's art question stays open.
- **Scale.** One batch of 30. The prompt is already 26k tokens and grows with the data file (the existing-ids list); at 10× the items file, prefill alone would be ~100k tokens. Trimming `{{existing}}` to same-template ids would shrink it a lot, and the validator's repair round would still catch global collisions — an option, not a change made.
- **Long runs / contention.** Both runs were single-flight on a healthy two-slot box: no reload waits, no HTTP 5xx, no truncation at max_tokens 24,000 (`finish_reason: stop` both times). `chatFull` flags `finish_reason: length` and records reasoning chars, so a reasoning-budget blowout would be visible, not silent.

## Cost and pace (for the owner's decision)

$0 per batch; roughly 4–6.5 minutes of box time per 30 items on this box — thinking-on is the cleaner batch, thinking-off is faster but needs a repair round. A nightly 10-template × 5 batch (50 items) would be ~8–13 minutes of box time at the thinking-on pace. Nothing was scaled; these are the numbers a decision rests on.

## Skipped

The optional hub-copy add-on (`tools/hub-copy.ts`) lives in the ara-games repo, not this one — out of scope here.

## Files

- `tools/spike-town.ts` — generate → validate → repair → measure; pure functions exported, tested in `tools/spike-town.test.ts`.
- `tools/spike-compare.ts` — rules baseline in a throwaway copy, model-vs-rules comparison; tested in `tools/spike-compare.test.ts`.
- `tools/llm.ts` — added `chatFull` (keeps the whole reply: reasoning, finish reason, usage, timings); `chat`/`chatOnce` behaviour unchanged.
- Artifacts: `.qwen-runs/town-off/` and `.qwen-runs/town-on/` (prompt, attempts, reasoning, entries, metrics, compare) — gitignored.
- `npm run check` green: tsc, 116 tests (including the two new spike files), data validation.