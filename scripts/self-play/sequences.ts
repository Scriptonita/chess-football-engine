// Picks one attack, one defence and one transition turn per profile from traced
// matches, with the top alternatives the search saw. Output is for the written report.
//   npx tsx scripts/self-play/sequences.ts [--out file.json]
import { writeFileSync } from 'node:fs'
import { runMatch, type TurnTrace } from './harness.ts'
import { __internals } from '../../src/bot-engine.ts'
import { applyEndTurn } from '../../src/game-engine.ts'
import type { BoardState, Side } from '../../src/types/game.ts'
import type { BotAction } from '../../src/types/bot.ts'

const { PROFILE_IDS, immediateGoal, countGoalThreats, searchPlans, profileSettings } = __internals
const argv = process.argv.slice(2)
const out = (() => { const i = argv.indexOf('--out'); return i >= 0 ? argv[i + 1] : '' })()
const opp = (s: Side): Side => (s === 'white' ? 'black' : 'white')
const sqName = (p: { x: number; y: number }) => String.fromCharCode(65 + p.x) + (p.y + 1)

const OPPONENT: Record<string, string> = {
  'starter-rookie': 'tier-beginner', 'tier-beginner': 'tier-intermediate', 'tier-intermediate': 'tier-advanced',
  'tier-advanced': 'tier-intermediate', 'tier-expert': 'tier-advanced', 'tier-legendary': 'tier-expert',
  'striker-direct': 'midfield-possession', 'midfield-possession': 'striker-direct',
  'defender-positional': 'midfield-possession', 'champion-boss': 'defender-positional',
}

function describe(a: BotAction, b: BoardState): string {
  if (a.type === 'end_turn') return 'fin de turno'
  const p = b.pieces.find((q) => q.id === a.pieceId)
  const from = p ? sqName(p.pos) : '?'
  return `${a.type === 'move' ? 'mueve' : 'pasa'} ${p?.type ?? '?'} ${from}→${sqName(a.to!)}`
}
function narrate(actions: BotAction[], states: BoardState[], start: BoardState): string[] {
  const lines: string[] = []
  let b = start
  for (let i = 0; i < actions.length && i < states.length; i++) { lines.push(describe(actions[i], b)); b = states[i] }
  return lines
}
const threats = (b: BoardState, you: Side) => (immediateGoal(b, you) ? 10 : 0) + countGoalThreats(b, you, 3)

function summary(id: string, t: TurnTrace) {
  const s = t.start
  const holder = s.pieces.find((p) => p.id === s.ball.holderId)
  const alt = profileSettings(id)!
  const plans = searchPlans(s, t.side, alt.config, alt.bias).sort((a, b) => b.score - a.score).slice(0, 4)
  const last = t.states[t.states.length - 1]
  return {
    turn: t.index, side: t.side, ap: s.actionPoints, score: s.score,
    ballAtStart: holder ? `${holder.side} ${holder.type} ${sqName(holder.pos)}` : `suelto ${sqName(s.ball.pos)}`,
    rivalThreatsIfIdle: threats(applyEndTurn(s, 0), opp(t.side)),
    played: narrate(t.actions, t.states, s), end: t.end, goal: t.goal,
    rivalThreatsAfter: t.goal ? null : threats(last, opp(t.side)),
    alternatives: plans.map((p) => ({ value: p.score - p.bonus, actions: p.actions.map((a) => a.type === 'end_turn' ? 'fin' : `${a.type} ${sqName(a.to!)}`) })),
  }
}

const result: Record<string, Record<string, unknown>> = {}
for (const id of PROFILE_IDS) {
  const picks: Record<string, unknown> = {}
  for (let g = 0; g < 4 && Object.keys(picks).length < 3; g++) {
    const white = g % 2 === 0
    const r = runMatch(white ? id : OPPONENT[id], white ? OPPONENT[id] : id,
      { seeds: { white: 1000 + 7 * g, black: 5000 + 13 * g }, trace: true, turnCap: 120 })
    const mine = r.trace!.filter((t) => t.side === (white ? 'white' : 'black'))
    const attack = mine.find((t) => t.goal && t.executed >= 2) ?? mine.find((t) => t.goal)
    const defence = mine.find((t) => {
      const before = threats(applyEndTurn(t.start, 0), opp(t.side))
      return before > 0 && !t.goal && threats(t.states[t.states.length - 1], opp(t.side)) < before
    })
    const transition = mine.find((t) => {
      const h0 = t.start.pieces.find((p) => p.id === t.start.ball.holderId)
      const last = t.states[t.states.length - 1]
      const h1 = last.pieces.find((p) => p.id === last.ball.holderId)
      return h0?.side !== t.side && h1?.side === t.side && !immediateGoal(last, opp(t.side))
    })
    if (attack && !picks.attack) picks.attack = { match: `${r.white} vs ${r.black} seeds ${JSON.stringify(r.seeds)}`, ...summary(id, attack) }
    if (defence && !picks.defence) picks.defence = { match: `${r.white} vs ${r.black} seeds ${JSON.stringify(r.seeds)}`, ...summary(id, defence) }
    if (transition && !picks.transition) picks.transition = { match: `${r.white} vs ${r.black} seeds ${JSON.stringify(r.seeds)}`, ...summary(id, transition) }
  }
  result[id] = picks
  console.log(id, Object.keys(picks).join(', '))
}
if (out) writeFileSync(out, JSON.stringify(result, null, 2))
