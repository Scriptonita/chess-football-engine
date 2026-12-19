// Difficulty-ladder overview (quick look; the paired protocol lives in paired.ts).
//   npx tsx scripts/self-play/ladder.ts            # tiers vs tiers + vs championship
//   npx tsx scripts/self-play/ladder.ts --games 12
//
// Each pairing plays `games` matches alternating colours. Seeds follow the paired
// protocol (1000 + 7i / 5000 + 13i) and each bot KEEPS its seed when colours swap.
// A match stopped by the turn cap counts as unfinished, never as a win.

import { runMatch, ROSTER_IDS, TIER_IDS } from './harness.ts'

const argv = process.argv.slice(2)
const games = (() => { const i = argv.indexOf('--games'); return i >= 0 ? Number(argv[i + 1]) : 8 })()
const maxGoals = 3, maxAP = 5, turnCap = 200
const pad = (s: string | number, n: number) => String(s).padStart(n)
const short = (id: string) => id.replace('tier-', '')

function series(a: string, b: string) {
  let w = 0, u = 0, l = 0
  for (let g = 0; g < games; g++) {
    const i = Math.floor(g / 2)
    const sa = 1000 + 7 * i, sb = 5000 + 13 * i
    const aWhite = g % 2 === 0
    const r = aWhite
      ? runMatch(a, b, { maxGoals, maxAP, turnCap, seeds: { white: sa, black: sb } })
      : runMatch(b, a, { maxGoals, maxAP, turnCap, seeds: { white: sb, black: sa } })
    const aSide = aWhite ? 'white' : 'black'
    if (r.winner === 'unfinished') u++
    else if (r.winner === aSide) w++
    else l++
  }
  return { w, u, l }
}

console.log(`\n  DIFFICULTY LADDER  (${games} games/pairing, first to ${maxGoals}, cap ${turnCap}t)\n`)
console.log('  Tier vs tier  (row win% as the row tier, W/U/L)\n')
process.stdout.write('  ' + pad('', 13))
for (const b of TIER_IDS) process.stdout.write(pad(short(b), 14))
process.stdout.write('\n')
for (const a of TIER_IDS) {
  process.stdout.write('  ' + pad(short(a), 13))
  for (const b of TIER_IDS) {
    if (a === b) { process.stdout.write(pad('·', 14)); continue }
    const { w, u, l } = series(a, b)
    process.stdout.write(pad(`${Math.round((w / games) * 100)}% (${w}/${u}/${l})`, 14))
  }
  process.stdout.write('\n')
}

console.log('\n  Tier vs championship profiles  (win% for the tier)\n')
process.stdout.write('  ' + pad('', 13))
for (const s of ROSTER_IDS) process.stdout.write(pad(s.split('-')[0], 13))
process.stdout.write('\n')
for (const a of TIER_IDS) {
  process.stdout.write('  ' + pad(short(a), 13))
  for (const opp of ROSTER_IDS) {
    const { w } = series(a, opp)
    process.stdout.write(pad(`${Math.round((w / games) * 100)}%`, 13))
  }
  process.stdout.write('\n')
}
console.log('\n  Legend: win% (W/U/L), U = unfinished at the turn cap. A healthy ladder rises\n  along each row vs lower tiers; expert should dominate, beginner should not.\n')
