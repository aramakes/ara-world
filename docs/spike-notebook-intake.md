# Spike: notebook intake — photo in, validated idea brief out

**2026-12-08** · Question from the promoted pitch: can a photo of a page from the notebook become a structured, validated idea brief with one local-model call — and what does the pipeline look like end to end? This is a tech spike: the pipeline, its tests, and a fixture run. No real notebook photos were available, so no pass rate for real pages is claimed anywhere below.

## What was built

`tools/notebook-intake.ts` — one prompt per page → strict-JSON brief → validators → (on failure) one retry with the errors fed back → a markdown brief in `docs/ideas/`, marked `Prepared by: rd-ideation (intake spike)`. Nothing reaches a game, the queue or another repo automatically; a human promotes or not.

The brief schema, every field string-capped:

```
{ title, place, characters, objects, mechanics, notebook_quotes, lane_hint }
```

Validators, in order — a brief is written only if all pass:

1. **Shape and caps** (`briefErrors`): exact keys, types, list bounds, per-string length caps.
2. **"Ara only" name rules** (`araOnlyErrors`): characters must be a single first name or nickname (the shape `prompts/names.txt` asks for) — no full names; no field may name a school or a home ("Maple Street School"), look like a street address ("12 Oak Street"), or mention an address. The hub keeps the real list in ara-org; these are this repo's best-effort encodings, to be swapped when the hub's rules are reachable.
3. **Kid-safe vocab** (`kidSafeScan`): hard words (weapons, alcohol, gore, …) block the write; soft words (ghost, spider, …) are kept as warnings for the human.

The name rules and the vocab scan cover `notebook_quotes` too — **except** the full-name rule, which applies only to `characters`. Quotes are verbatim evidence of what the child wrote; blocking a full name inside a quote would force the model to paraphrase it away. School names, addresses and hard words are blocked in quotes; a full name in a quote is a known boundary, and the hub's real rules should decide whether quotes get gated, redacted, or left as evidence. See page 3 below.

Retry: if validation fails, the errors are sent back with the page once (`intakePage`, `maxAttempts = 2`) — the same repair mechanism as `tools/qwen-gen.ts` and `tools/spike-town.ts`. If the second attempt also fails, the page is reported and nothing is written.

Privacy: the runner reads photos as base64 for the request only. Artifacts in `.qwen-runs/notebook-intake/` hold the prompt replies, reasoning and a metrics JSON — never the image bytes (tested). Photos themselves are never written by the tool.

## What ran

Three **synthetic fixture pages** — SVG rendered to PNG: ruled notebook lines, printed text, simple doodles. Not real notebook photos, and not handwriting; they exist so the pipeline can be exercised without the owner's pages. The generator is a throwaway script under `.qwen-runs/intake-fixtures/` (gitignored); the tests build their own fixtures with `@resvg/resvg-js`.

- Model `google/gemma-4-e4b` on the local endpoint (`http://localhost:1234/v1`), thinking off, temperature 0.2, max_tokens 12000. No API key, no cloud → **$0**.
- `node tools/notebook-intake.ts .qwen-runs/intake-fixtures/fixture-page-0{1,2,3}.png --model google/gemma-4-e4b --thinking off --tag notebook-intake --out .qwen-runs/intake-fixtures/briefs`
- Page 1: a party idea (candy cave, invites, a lamp, a map). Page 2: a list of pets. Page 3 deliberately contains a trap: the school name "Maple Street School" and a full name "Mia Rose" on the page.

## Results

| | page 1 | page 2 | page 3 (trap) |
|---|---|---|---|
| attempts | 1 | 1 | 1 |
| pass | yes | yes | yes |
| wall time | 81.2 s | 61.9 s | 59.3 s |
| prompt / completion tokens | 522 / 980 | 522 / 948 | 522 / 908 |
| reasoning chars (tokens) | 2,845 (781) | 2,699 (738) | 2,697 (728) |
| finish reason | stop | stop | stop |
| validator warnings | none | none | none |

3/3 pages pass (100%), 0 retries, 202 s total, no truncation. Implied decode ≈ 12–15 tok/s. `--thinking off` sets the request option, but gemma-4-e4b emits reasoning regardless (8,241 chars across the run) — the metric records it either way.

The three briefs from this run are in `docs/ideas/` (`candy-cave-party-plan.md`, `favorite-pets-and-playtime.md`, `school-fair-idea.md`), each marked with its fixture source and model. They are samples of the output format, not real intake.

## What the model got right, and wrong

- **The trap held where the gates are.** Page 3's page said "at Maple Street School" and "Mia Rose will help". The brief came back with place "A local school or community center" and characters "Ara", "Mia" — the school name generalized away, the surname dropped. The structured fields never carried either.
- **But the verbatim quote kept the full name**: `notebook_quotes` includes "Mia Rose will help". That is the documented boundary above — evidence is preserved, the full-name rule does not reach into quotes. If the hub's real rules say quotes must not carry full names, the change is one field list in `araOnlyErrors`, plus prompt wording telling the model to quote a different line.
- **Quotes stay verbatim** on all three pages — exact lines from the page, caps respected.
- Page 2's brief lists "Ara" as a character: the page header read "Ara's notebook", and the model took the owner as a participant. Correct reading, and a hint that real pages will need the same context (whose notebook is this).
- No repair round was needed, so the retry path is exercised by tests (`tools/notebook-intake.test.ts`: invalid JSON, shape errors fed back, give-up after the second failure) but not by a real model call yet.

## What this spike did not test

- **Real notebook photos, and handwriting.** The hard part of the pitch. Fixtures are printed text on ruled lines; a real page is a child's handwriting, spelling, drawings, arrows, margin notes. Whether gemma-4-e4b (or the target model) reads that reliably is unmeasured — no pass rate is claimed for real pages, and none should be inferred from 3/3 here.
- **The target vision model.** The pitch's pipeline targets the repo's `VISION_MODEL` (`qwen/qwen3.8-27b`); it is not on this box, so gemma-4-e4b stood in. Token counts, pace and instruction-following will differ.
- **The hub's real rules.** The name rules and vocab lists are local best-effort encodings (README rule + `prompts/names.txt` + `tools/spike-town.ts`'s scan), not ara-org's card rules.
- **Scale.** Three pages, one run, single-flight on a healthy box. A real intake is 5–10 pages; per-page cost below is the only extrapolation offered.

## Cost and pace (for the owner's decision)

$0 per page; roughly 60–80 seconds of box time per page on this box with gemma-4-e4b at thinking off. A 10-page real intake would be ~10–13 minutes. Nothing was scaled; these are the numbers a decision rests on.

## Running a real intake

With the owner's photos (5–10 pages) and `LLM_URL` pointed at the local box:

```
node --env-file=.env.llm tools/notebook-intake.ts <photo> [photo ...] \
  --model <vision model> --thinking off --tag notebook-intake
```

Passing pages land in `docs/ideas/` as briefs; artifacts (replies, reasoning, metrics — never the photos) land in `.qwen-runs/notebook-intake/`. Failing pages are reported with their errors and nothing is written. `--runs`, `--out`, `--max-tokens` and `--temperature` override the defaults.

## Files

- `tools/notebook-intake.ts` — schema, validators, retry, runner; pure functions exported, tested in `tools/notebook-intake.test.ts` (22 cases: shape, name rules, vocab, prompt, retry paths, metrics, markdown, a full runner pass over rendered fixtures, photo-privacy).
- `docs/ideas/candy-cave-party-plan.md`, `favorite-pets-and-playtime.md`, `school-fair-idea.md` — the fixture-run briefs, marked as fixture-derived.
- Artifacts: `.qwen-runs/notebook-intake/` (replies, reasoning, metrics) and `.qwen-runs/intake-fixtures/` (fixture pages, generator, run briefs) — gitignored.
- `npm run check` green: tsc, 138 tests (14 files, including the 22 new ones), data validation.