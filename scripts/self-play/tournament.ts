// Round-robin of the championship profiles + quality report.
//
//   npx tsx scripts/self-play/tournament.ts            # 4 profiles, 3 goals
//   npx tsx scripts/self-play/tournament.ts --goals 5 --ap 3
//
// Each ordered pair plays once as white and once as black. Quality numbers are
// reported with their denominators (see report.ts).

import { runMatch, ROSTER_IDS, type MatchResult } from './harness.ts'
import { byProfile, summarize } from './report.ts'

const argv = process.argv.slice(2)
const argNum = (flag: string, def: number) => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : def
}
const maxGoals = argNum('--goals', 3)
const maxAP = argNum('--ap', 5)
const pad = (s: string | number, n: number) => String(s).padStart(n)
const short = (id: string) => id.split('-')[0]

const results: MatchResult[] = []
const record: Record<string, { w: number; u: number; l: number }> = {}
for (const s of ROSTER_IDS) record[s] = { w: 0, u: 0, l: 0 }
for (const a of ROSTER_IDS) {
  for (const b of ROSTER_IDS) {
    if (a === b) continue
    const r = runMatch(a, b, { maxGoals, maxAP, seeds: { white: 0x1234, black: 0x1234 } })
    results.push(r)
    if (r.winner === 'unfinished') { record[a].u++; record[b].u++ }
    else { const win = r.winner === 'white' ? a : b; record[win].w++; record[win === a ? b : a].l++ }
  }
}

console.log(`\n  CHAMPIONSHIP ROUND-ROBIN  (first to ${maxGoals}, ${maxAP} AP, home+away)\n`)
console.log('  Results  (row plays WHITE vs column BLACK)\n')
process.stdout.write('  ' + pad('', 10))
for (const b of ROSTER_IDS) process.stdout.write(pad(short(b), 12))
process.stdout.write('\n')
for (const a of ROSTER_IDS) {
  process.stdout.write('  ' + pad(short(a), 10))
  for (const b of ROSTER_IDS) {
    if (a === b) { process.stdout.write(pad('·', 12)); continue }
    const r = results.find((x) => x.white === a && x.black === b)!
    process.stdout.write(pad(`${r.score.white}-${r.score.black}${r.winner === 'unfinished' ? '*' : ''}`, 12))
  }
  process.stdout.write('\n')
}
console.log('\n  Standings (W/U/L)\n')
for (const s of [...ROSTER_IDS].sort((x, y) => record[y].w - record[x].w)) {
  console.log('  ' + pad(short(s), 10) + pad(record[s].w, 4) + pad(record[s].u, 4) + pad(record[s].l, 4))
}
console.log('\n  Quality  (count/denominator)\n')
for (const [id, m] of Object.entries(byProfile(results))) {
  const q = summarize(m)
  console.log(`  ${pad(short(id), 10)}  missDirect ${q.missedDirect.n}/${q.missedDirect.d}  empty ${q.emptyTurns.n}/${q.emptyTurns.d}` +
    `  discarded ${q.discarded.n}/${q.discarded.d}  concededNext ${q.concededNext.n}/${q.concededNext.d}` +
    `  lostInt ${q.lostToInterception.n}  offside ${q.offsides.n}  tackles ${q.tackles}  cycles ${q.cycles.n}`)
}
console.log('\n  * unfinished at the turn cap\n')
