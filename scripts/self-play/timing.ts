// Decision cost per profile on a FIXED set of positions, so two engine versions are
// timed on the same boards.
//   npx tsx scripts/self-play/timing.ts --generate positions.json   # once
//   npx tsx scripts/self-play/timing.ts --positions positions.json [--out file.json]
//
// `play` and `playBotTurn` are timed separately (the latter replays the captured plan,
// so it measures the executor alone). Monotonic clock, warm-up first, no animation waits.
import { readFileSync, writeFileSync } from 'node:fs'
import { runMatch } from './harness.ts'
import { __internals } from '../../src/bot-engine.ts'
import { playBotTurn } from '../../src/bot-turn.ts'
import { percentile } from './report.ts'
import type { BoardState } from '../../src/types/game.ts'

const argv = process.argv.slice(2)
const arg = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : '' }

if (arg('--generate')) {
  const positions: BoardState[] = []
  for (let g = 0; positions.length < 120; g++) {
    const r = runMatch('tier-advanced', 'tier-intermediate', { seeds: { white: 77 + g, black: 99 + g }, trace: true, turnCap: 80 })
    for (const t of r.trace!) if (positions.length < 120) positions.push(t.start)
  }
  writeFileSync(arg('--generate'), JSON.stringify(positions))
  console.log(`${positions.length} positions written`)
  process.exit(0)
}

const positions: BoardState[] = JSON.parse(readFileSync(arg('--positions'), 'utf8'))
const report: Record<string, { play: { p50: number; p95: number }; executor: { p50: number; p95: number }; n: number }> = {}
for (const id of __internals.PROFILE_IDS) {
  for (let w = 0; w < 10; w++) __internals.instantiateProfile(id, w)!.play(positions[w], positions[w].turn)
  const play: number[] = [], exec: number[] = []
  positions.forEach((b, i) => {
    const bot = __internals.instantiateProfile(id, i)!
    let t = performance.now()
    const actions = bot.play(b, b.turn)
    play.push(performance.now() - t)
    t = performance.now()
    playBotTurn({ play: () => actions }, b, b.turn, () => 1)
    exec.push(performance.now() - t)
  })
  const r2 = (x: number) => +x.toFixed(2)
  report[id] = {
    play: { p50: r2(percentile(play, 50)), p95: r2(percentile(play, 95)) },
    executor: { p50: r2(percentile(exec, 50)), p95: r2(percentile(exec, 95)) },
    n: positions.length,
  }
  console.log(`${id.padEnd(20)} play p50 ${report[id].play.p50}ms p95 ${report[id].play.p95}ms  executor p50 ${report[id].executor.p50}ms p95 ${report[id].executor.p95}ms`)
}
if (arg('--out')) writeFileSync(arg('--out'), JSON.stringify({ node: process.version, report }, null, 2))
