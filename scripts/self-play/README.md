# Self-play bot lab

A headless lab for **measuring and tuning** the Chess.Football bot engine. It plays
full bot-vs-bot games and reports how each profile plays, with denominators.

> Dev-only: not shipped in the published package (`files: ["dist"]`). The shipped
> opponents are the tiers, `STARTER_BOT` and `CHAMPIONSHIP_ROSTER` in
> `src/bot-engine.ts`; the lab imports the engine source directly.

## What makes a lab result trustworthy

- **Same executor as the apps.** Every turn runs through `runBotTurn`
  (`src/bot-turn-core.ts`), the internal core of `playBotTurn`, which also reports why
  an action was dropped. Goals go through `resolveGoal` (the conceding side serves; the
  winning goal does not reset the board).
- **Same profiles as the apps.** Bots are built with
  `__internals.instantiateProfile(id, seed)` from the engine's own config, eval biases
  included. Ids: `starter-rookie`, the roster ids, `tier-<name>` (as the webapp
  resolves them) and the historical `engine-*` aliases in `../registry.ts`.
- **Fresh instances.** One new instance per side and match, so the order in which
  matches run cannot change any of them.
- **No draws.** A match stopped by the technical turn cap is *unfinished*, whoever leads.

## Files

| File | Purpose |
|---|---|
| `harness.ts` | `runMatch(white, black, { seeds, maxAP, maxGoals, turnCap, serving, trace })` |
| `paired.ts` | Calibration protocol: adjacent tier crosses + championship crosses, pairs of matches with seeds `1000 + 7i` / `5000 + 13i`, each bot keeps its seed when colours swap; `--cross idA:idB` runs a single cross |
| `report.ts` | Aggregation and per-profile summary with denominators and p50/p95 timings |
| `timing.ts` | `play` and executor cost on a fixed set of positions shared across versions |
| `preferences.ts` | Preference positions compared by level |
| `sequences.ts` | One attack, one defence and one transition turn per profile, with scored alternatives |
| `hypotheses.ts` | Checks search hypotheses (state key collisions, pruning, loose-ball race) on real positions |
| `tournament.ts`, `ladder.ts`, `benchmark.ts` | Quick overviews; use `paired.ts` to decide |

## Run

```bash
npx tsx scripts/self-play/paired.ts --pairs 10 --out paired.json   # ~17 min on an M2 Pro
npx tsx scripts/self-play/paired.ts --pairs 2                      # quick iteration
npx tsx scripts/self-play/paired.ts --crosses championship --seed-base 100000
npx tsx scripts/self-play/timing.ts --generate positions.json      # once
npx tsx scripts/self-play/timing.ts --positions positions.json
npx tsx scripts/self-play/preferences.ts --seeds 20
npx tsx scripts/self-play/sequences.ts --out sequences.json
npm run selfplay:tournament
```

## Reading the metrics

| Metric | Denominator | Healthy |
|---|---|---|
| `missedDirect` | turns that started with a one-pass goal | 0 for every profile |
| `discarded` | actions proposed | 0: any drop is an engine bug |
| `emptyTurns` | turns | Low; waiting is fine only when it is competitive |
| `ends` | turns | `exception` must be 0 |
| `concededNext` | turns | Lower for stronger profiles |
| `recoveries` | turns without the ball | Higher for stronger profiles |
| `cycles` | turns | 0: a turn that returns to an earlier position |

Compare against a reference series run with the **same lab version and seeds**. Twenty
matches per cross do not prove how hard a bot feels to a person.

## Tuning loop

Run a paired series → read the metrics → trace one turn (`runMatch(..., { trace: true })`
or `sequences.ts`) → change one family of parameters (mistake selection first, then
evaluation, then depth and breadth) → re-run against the frozen reference.
