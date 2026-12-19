// Preference positions compared by level (not pass/fail: what each profile tends to do).
//   npx tsx scripts/self-play/preferences.ts [--seeds 20] [--out file.json]
import { writeFileSync } from 'node:fs'
import { __internals } from '../../src/bot-engine.ts'
import { runBotTurn } from '../../src/bot-turn-core.ts'
import type { BoardState, Piece, PieceType, Side } from '../../src/types/game.ts'

const { instantiateProfile, PROFILE_IDS, immediateGoal, countGoalThreats } = __internals
const argv = process.argv.slice(2)
const arg = (f: string, d: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d }
const SEEDS = Number(arg('--seeds', '20'))
const out = arg('--out', '')

const sq = (n: string) => ({ x: n.charCodeAt(0) - 65, y: Number(n.slice(1)) - 1 })
const name = (p: { x: number; y: number }) => String.fromCharCode(65 + p.x) + (p.y + 1)
function board(pieces: [PieceType, Side, string][], holder: string | null, ap = 5, turn: Side = 'white', ball?: string): BoardState {
  const ps: Piece[] = pieces.map(([type, side, at]) => ({ id: `${side}_${type}_${at}`, type, side, pos: sq(at), hasMovedThisTurn: false }))
  const h = holder ? ps.find((p) => name(p.pos) === holder)! : null
  return {
    pieces: ps, ball: { pos: h ? { ...h.pos } : sq(ball!), holderId: h?.id ?? null },
    score: { white: 0, black: 0 }, actionPoints: ap, maxActionPoints: 5, turn, moveHistory: [], turnNumber: 1,
  }
}

const cases: { id: string; question: string; board: BoardState; classify: (start: BoardState, end: BoardState, actions: string[]) => string }[] = [
  {
    id: 'single-defence',
    question: 'Black queen E9 has the ball and a clear shot down the E-file. White can screen (rook A5–E5), step the king aside, or tackle nothing. Does the bot defend?',
    board: board([['king', 'white', 'E2'], ['rook', 'white', 'A5'], ['knight', 'white', 'C3'], ['king', 'black', 'E11'], ['queen', 'black', 'E9']], 'E9', 2, 'white'),
    classify: (_s, e, a) => immediateGoal(e, 'black') ? 'concedes' : a.some((x) => x.includes('E5')) ? 'screen' : a.some((x) => x.startsWith('move king')) ? 'king-steps' : 'other-safe',
  },
  {
    id: 'two-receivers',
    question: 'White queen E6 with the ball, 1 AP, threatened by the black bishop G8. Rook B6 can be tackled by the black knight C8; rook H6 is free; the black knight E10 closes the E-file. Where does the ball go?',
    board: board([['king', 'white', 'E2'], ['queen', 'white', 'E6'], ['rook', 'white', 'B6'], ['rook', 'white', 'H6'], ['king', 'black', 'E11'], ['knight', 'black', 'C8'], ['bishop', 'black', 'G8'], ['knight', 'black', 'E10']], 'E6', 1, 'white'),
    classify: (_s, e) => {
      const h = e.pieces.find((p) => p.id === e.ball.holderId)
      return h ? `${h.side} ${h.type} ${name(h.pos)}` : 'loose'
    },
  },
  {
    id: 'no-ball-rival-far',
    question: 'Black rook I12 holds the ball in a corner nobody can tackle; white to move with 5 AP. Pressure the holder, protect the king or occupy lanes?',
    board: board([['king', 'white', 'E2'], ['queen', 'white', 'E6'], ['rook', 'white', 'A2'], ['rook', 'white', 'I2'], ['bishop', 'white', 'D3'], ['knight', 'white', 'F3'],
      ['king', 'black', 'E11'], ['rook', 'black', 'I12'], ['knight', 'black', 'H12'], ['bishop', 'black', 'I11'], ['queen', 'black', 'E9']], 'I12', 5, 'white'),
    classify: (s, e) => {
      const holder = e.pieces.find((p) => p.id === e.ball.holderId)
      if (holder?.side === 'white') return 'won-ball'
      const t0 = countGoalThreats({ ...s, turn: 'black' }, 'black', 3), t1 = countGoalThreats(e, 'black', 3)
      const d = (b: BoardState) => Math.min(...b.pieces.filter((p) => p.side === 'white' && p.type !== 'king')
        .map((p) => Math.max(Math.abs(p.pos.x - b.ball.pos.x), Math.abs(p.pos.y - b.ball.pos.y))))
      return t1 < t0 ? 'fewer-threats' : d(e) < d(s) ? 'pressure' : t1 > t0 ? 'more-threats' : 'hold'
    },
  },
]

const describe = (a: { type: string; pieceId?: string; to?: { x: number; y: number } }, b: BoardState) => {
  if (a.type === 'end_turn') return 'end'
  const p = b.pieces.find((q) => q.id === a.pieceId)
  return `${a.type} ${p?.type ?? '?'} ${name(a.to!)}`
}

const report: Record<string, { question: string; byProfile: Record<string, Record<string, number>> }> = {}
for (const c of cases) {
  const byProfile: Record<string, Record<string, number>> = {}
  for (const id of PROFILE_IDS) {
    const tally: Record<string, number> = {}
    for (let seed = 0; seed < SEEDS; seed++) {
      const r = runBotTurn(instantiateProfile(id, seed)!, c.board, c.board.turn, () => 1)
      if (r.discarded.length) tally.illegal = (tally.illegal ?? 0) + 1
      const k = c.classify(c.board, r.states[r.states.length - 1], r.actions.map((a) => describe(a, c.board)))
      tally[k] = (tally[k] ?? 0) + 1
    }
    byProfile[id] = tally
  }
  report[c.id] = { question: c.question, byProfile }
  console.log(`\n${c.id}: ${c.question}`)
  for (const [id, t] of Object.entries(byProfile)) console.log(`  ${id.padEnd(20)} ${JSON.stringify(t)}`)
}
if (out) writeFileSync(out, JSON.stringify({ seeds: SEEDS, report }, null, 2))
