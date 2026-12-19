// Validates the EXPERT tier against the four championship profiles, home + away.
//   npx tsx scripts/self-play/benchmark.ts
import { runMatch, ROSTER_IDS } from './harness.ts'

const maxGoals = 3, maxAP = 5, turnCap = 200
let w = 0, u = 0, l = 0
const t0 = Date.now()
console.log(`\n  EXPERT tier  vs  championship profiles   (first to ${maxGoals}, ${maxAP} AP, cap ${turnCap}t)\n`)
for (const opp of ROSTER_IDS) {
  const seeds = { tier: 0, opp: 0x1234 }
  const a = runMatch('tier-expert', opp, { maxGoals, maxAP, turnCap, seeds: { white: seeds.tier, black: seeds.opp } })
  const b = runMatch(opp, 'tier-expert', { maxGoals, maxAP, turnCap, seeds: { white: seeds.opp, black: seeds.tier } })
  const res = (r: typeof a, side: 'white' | 'black') => r.winner === 'unfinished' ? 'U' : r.winner === side ? 'W' : 'L'
  for (const x of [res(a, 'white'), res(b, 'black')]) { if (x === 'W') w++; else if (x === 'U') u++; else l++ }
  console.log(
    `  vs ${opp.padEnd(20)}  ` +
    `white: ${a.score.white}-${a.score.black} ${(a.turns + 't').padStart(5)} ${res(a, 'white')}   ` +
    `black: ${b.score.white}-${b.score.black} ${(b.turns + 't').padStart(5)} ${res(b, 'black')}`)
}
console.log(`\n  Expert record:  ${w}W  ${l}L  ${u} unfinished   (of 8 games)   [${((Date.now() - t0) / 1000).toFixed(1)}s]\n`)
