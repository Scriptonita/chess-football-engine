// Diagnostic: checks BOT-08 hypotheses over real lab positions. Prints counts only.
//   npx tsx scripts/self-play/hypotheses.ts
import { runMatch } from './harness.ts'
import { __internals, TIERS, type TierName } from '../../src/bot-engine.ts'
import { getValidMoves, getValidPasses } from '../../src/game-logic.ts'
import { applyMove, applyPass, applyEndTurn } from '../../src/game-engine.ts'
import type { BoardState, Side } from '../../src/types/game.ts'

const { searchPlans, immediateGoal } = __internals
const opp = (s: Side): Side => (s === 'white' ? 'black' : 'white')

const positions: BoardState[] = []
for (const [w, b, sw, sb] of [
  ['tier-intermediate', 'tier-advanced', 1, 2], ['tier-advanced', 'tier-beginner', 3, 4],
  ['tier-beginner', 'tier-intermediate', 5, 6], ['tier-advanced', 'tier-advanced', 7, 8],
  ['striker-direct', 'tier-advanced', 9, 10],
] as const) {
  const r = runMatch(w, b, { seeds: { white: sw, black: sb }, maxGoals: 3, turnCap: 120, trace: true })
  for (const t of r.trace!) positions.push(t.start)
}

// H1: stateKey collisions with different keeper/king flags among 1–2 action sequences.
const key = (s: BoardState) => {
  let k = s.turn === 'white' ? 'w' : 'b'
  for (const p of s.pieces) k += `|${p.pos.x},${p.pos.y}${p.hasMovedThisTurn ? 'm' : ''}`
  return `${k}#${s.ball.pos.x},${s.ball.pos.y},${s.ball.holderId ?? '-'}#${s.actionPoints}`
}
function children(s: BoardState): BoardState[] {
  const out: BoardState[] = []
  const h = s.pieces.find((p) => p.id === s.ball.holderId)
  if (h && h.side === s.turn) for (const t of getValidPasses(h, s)) out.push(applyPass(s, t, 0).boardState)
  for (const p of s.pieces) if (p.side === s.turn && !p.hasMovedThisTurn) for (const t of getValidMoves(p, s)) out.push(applyMove(s, p.id, t, 0).boardState)
  return out
}
let collisions = 0, h1Positions = 0
for (const s of positions.slice(0, 120)) {
  const seen = new Map<string, string>()
  let hit = false
  const visit = (st: BoardState) => {
    for (const end of [st, st.turn === s.turn ? applyEndTurn(st, 0) : st]) {
      const k = key(end), f = `${end.keeperBlockedId ?? ''}/${end.kingMustRelease ?? ''}`
      const prev = seen.get(k)
      if (prev !== undefined && prev !== f) {
        collisions++; hit = true
        if (collisions === 1) console.log(JSON.stringify({ example: { key: k, flags: [prev, f], lastMove: end.lastMove?.type, ap: end.actionPoints, turnStartAp: s.actionPoints } }))
      }
      seen.set(k, f)
    }
  }
  for (const c1 of children(s)) { visit(c1); if (c1.turn === s.turn) for (const c2 of children(c1)) visit(c2) }
  if (hit) h1Positions++
}
console.log(JSON.stringify({ h1: { positions: Math.min(120, positions.length), collisions, positionsWithCollision: h1Positions } }))

// H2: a non-conceding plan exists (exhaustive 1 action + end) but the tier's search offers none.
const h2: Record<string, { threatened: number; prunedDefence: number }> = {}
for (const tier of Object.keys(TIERS) as TierName[]) {
  const cfg = TIERS[tier]
  const rec = h2[tier] = { threatened: 0, prunedDefence: 0 }
  for (const s of positions) {
    const side = s.turn, you = opp(side)
    if (!immediateGoal(applyEndTurn(s, 0), you)) continue
    rec.threatened++
    const exhaustiveSafe = children(s).some((c) => {
      const after = c.turn === side ? applyEndTurn(c, 0) : c
      return !immediateGoal(after, you)
    })
    const planSafe = searchPlans(s, side, cfg, {}).some((p) => p.scored || !immediateGoal(p.after, you))
    if (exhaustiveSafe && !planSafe) rec.prunedDefence++
  }
}
console.log(JSON.stringify({ h2 }))

const { countGoalThreats } = __internals
const h2b: Record<string, { threatened: number; prunedDefence: number }> = {}
for (const tier of ['advanced', 'expert', 'legendary'] as TierName[]) {
  const cfg = TIERS[tier]
  const rec = h2b[tier] = { threatened: 0, prunedDefence: 0 }
  for (const s of positions) {
    const side = s.turn, you = opp(side)
    const threats = (b: BoardState) => (immediateGoal(b, you) ? 10 : 0) + countGoalThreats(b, you, 3)
    if (threats(applyEndTurn(s, 0)) === 0) continue
    rec.threatened++
    const exhaustiveSafe = children(s).some((c) => threats(c.turn === side ? applyEndTurn(c, 0) : c) === 0)
    const planSafe = searchPlans(s, side, cfg, {}).some((p) => p.scored || threats(p.after) === 0)
    if (exhaustiveSafe && !planSafe) rec.prunedDefence++
  }
}
console.log(JSON.stringify({ h2b }))

// H3: plans ending with a loose ball — evaluate's Chebyshev race vs who can really grab it.
let loose = 0, mismatch = 0
const cheby = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
for (const s0 of positions) {
  const side = s0.turn, you = opp(side)
  for (const c of children(s0)) {
    const st = c.turn === side ? applyEndTurn(c, 0) : c
    if (st.ball.holderId) continue
    loose++
    const minD = (sd: Side) => Math.min(...st.pieces.filter((p) => p.side === sd && p.type !== 'king').map((p) => cheby(p.pos, st.ball.pos)))
    const rivalGrabs = __internals.opponentCanGrabLoose(st, you)
    if (minD(side) <= minD(you) && rivalGrabs) mismatch++
  }
}
console.log(JSON.stringify({ h3: { looseAfterOwnTurn: loose, weLookCloserButRivalGrabsNext: mismatch } }))
