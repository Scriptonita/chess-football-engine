// Paired calibration protocol.
//
//   npx tsx scripts/self-play/paired.ts [--pairs 10] [--crosses all|tiers|championship]
//                                       [--ap 5] [--goals 3] [--cap 200] [--out file.json]
//                                       [--seed-base 0] [--cross idA:idB]
//
// For each cross A–B and pair i: seeds (1000 + 7i) for A and (5000 + 13i) for B, one
// match with A as white and one with A as black, KEEPING each bot's seed when colours
// swap. White serves. A match stopped by the turn cap is unfinished, whoever leads.

import { writeFileSync } from 'node:fs'
import { runMatch, ROSTER_IDS, TIER_IDS, type MatchResult } from './harness.ts'
import { byProfile, summarize } from './report.ts'

const argv = process.argv.slice(2)
const arg = (flag: string, def: string) => { const i = argv.indexOf(flag); return i >= 0 && argv[i + 1] ? argv[i + 1] : def }
const pairs = Number(arg('--pairs', '10'))
const maxAP = Number(arg('--ap', '5'))
const maxGoals = Number(arg('--goals', '3'))
const turnCap = Number(arg('--cap', '200'))
const seedBase = Number(arg('--seed-base', '0'))
const which = arg('--crosses', 'all')
const out = arg('--out', '')
const only = arg('--cross', '')

const adjacent = (ids: readonly string[]) => ids.slice(1).map((b, i) => [ids[i], b] as const)
const crosses: (readonly [string, string])[] = only
  ? [only.split(':') as [string, string]]
  : [
      ...(which === 'championship' ? [] : adjacent(TIER_IDS)),
      ...(which === 'tiers' ? [] : adjacent(ROSTER_IDS)),
    ]

const results: MatchResult[] = []
const table: unknown[] = []
const t0 = Date.now()
for (const [a, b] of crosses) {
  const rec = { a, b, aWins: { white: 0, black: 0 }, bWins: { white: 0, black: 0 }, unfinished: 0, goals: { a: 0, b: 0 }, games: 0 }
  for (let i = 0; i < pairs; i++) {
    const sa = seedBase + 1000 + 7 * i, sb = seedBase + 5000 + 13 * i
    for (const aWhite of [true, false]) {
      const r = aWhite
        ? runMatch(a, b, { seeds: { white: sa, black: sb }, maxAP, maxGoals, turnCap })
        : runMatch(b, a, { seeds: { white: sb, black: sa }, maxAP, maxGoals, turnCap })
      results.push(r)
      rec.games++
      const aSide = aWhite ? 'white' : 'black'
      const bSide = aWhite ? 'black' : 'white'
      rec.goals.a += r.score[aSide]; rec.goals.b += r.score[bSide]
      if (r.winner === 'unfinished') rec.unfinished++
      else if (r.winner === aSide) rec.aWins[aSide]++
      else rec.bWins[bSide]++
    }
  }
  table.push(rec)
  const aw = rec.aWins.white + rec.aWins.black, bw = rec.bWins.white + rec.bWins.black
  console.log(`${a.padEnd(20)} vs ${b.padEnd(20)}  A ${aw} (w${rec.aWins.white}/b${rec.aWins.black})  B ${bw} (w${rec.bWins.white}/b${rec.bWins.black})  unfinished ${rec.unfinished}  goals ${rec.goals.a}-${rec.goals.b}`)
}

const profiles = Object.fromEntries(Object.entries(byProfile(results)).map(([id, m]) => [id, summarize(m)]))
const report = {
  protocol: { pairs, maxAP, maxGoals, turnCap, seedBase, serving: 'white', games: results.length },
  seconds: +((Date.now() - t0) / 1000).toFixed(1),
  node: process.version,
  crosses: table,
  profiles,
}
for (const [id, p] of Object.entries(profiles)) {
  console.log(`${id.padEnd(20)} miss ${p.missedDirect.n}/${p.missedDirect.d}  empty ${p.emptyTurns.n}/${p.emptyTurns.d}  discarded ${p.discarded.n}/${p.discarded.d}  concededNext ${p.concededNext.n}  cycles ${p.cycles.n}  playMs p50 ${p.playMs.p50} p95 ${p.playMs.p95}`)
}
console.log(`${results.length} games in ${report.seconds}s`)
if (out) writeFileSync(out, JSON.stringify(report, null, 2))
