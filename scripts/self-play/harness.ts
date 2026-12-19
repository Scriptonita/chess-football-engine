// Self-play harness for Chess.Football bots.
//
// Runs full matches headlessly through the SAME turn executor the apps use
// (`runBotTurn`, the internal core of `playBotTurn`) and the same goal transition
// (`resolveGoal`), so a lab result is what a player would see. Profiles are
// instantiated from the engine's own config with an injected seed, one fresh
// instance per side and match: the order in which matches run cannot leak RNG
// state from one match into another.

import { getValidPasses, checkGoal } from '../../src/game-logic'
import { applyPass } from '../../src/game-engine'
import { getInitialBoardState } from '../../src/initial-board'
import { resolveGoal } from '../../src/goal-transition'
import { runBotTurn, type DiscardReason, type TurnEnd } from '../../src/bot-turn-core'
import { createScript } from '../registry'
import type { BoardState, Side } from '../../src/types/game'
import type { BotAction } from '../../src/types/bot'

const opp = (s: Side): Side => (s === 'white' ? 'black' : 'white')

type Play = (b: BoardState, side: Side) => BotAction[]
/** A profile/registry id (instantiated with the side's seed) or a ready bot. */
export type Player = string | { id: string; play: Play }

function resolvePlayer(p: Player, seed: number): { id: string; play: Play } {
  if (typeof p !== 'string') return p
  const bot = createScript(p, seed)
  if (!bot) throw new Error(`Unknown bot id ${p}`)
  return { id: p, play: bot.play }
}

/** True if `side` holds the ball AND has a legal pass that scores right now. */
export function hasImmediateGoal(board: BoardState, side: Side): boolean {
  const holder = board.pieces.find((p) => p.id === board.ball.holderId)
  if (!holder || holder.side !== side) return false
  return getValidPasses(holder, board).some((t) => applyPass(board, t, 0).goalScored)
}

export interface SideMetrics {
  turns: number
  possessionTurns: number
  goals: number
  /** Turns that started with a one-pass goal available (denominator of `missedDirect`). */
  directChances: number
  /** …and ended without this side scoring. */
  missedDirect: number
  /** Actions the bot proposed (excluding end_turn) and how many the executor dropped. */
  proposed: number
  discarded: number
  discardedBy: Partial<Record<DiscardReason, number>>
  /** Actions never read because the turn had already ended (goal or forced end). */
  leftover: number
  /** Actions that changed the board. */
  executed: number
  /** Turns that changed nothing at all (no move, no pass). */
  emptyTurns: number
  /** How each turn ended (executor categories). */
  ends: Record<TurnEnd, number>
  /** Goals the rival scored in the turn right after this side's turn. */
  concededNext: number
  /** Turns ended leaving the rival a one-pass goal. */
  concededOpenShots: number
  lostToInterception: number
  offsides: number
  interceptionsWon: number
  tackles: number
  /** Turns that started without the ball and ended with it. */
  recoveries: number
  /** Turns that returned the pieces and ball to an earlier position of the same turn. */
  cycles: number
  /** Passes that reached a teammate and moved the ball towards the rival king. */
  forwardPasses: number
  completedPasses: number
  kingForcedRelease: number
  /** Milliseconds: `play` alone, and the whole executed turn. */
  playMs: number[]
  turnMs: number[]
}

const END_KEYS: TurnEnd[] = ['goal', 'forced', 'voluntary', 'plan_exhausted', 'exception', 'not_turn']
export const emptyMetrics = (): SideMetrics => ({
  turns: 0, possessionTurns: 0, goals: 0, directChances: 0, missedDirect: 0,
  proposed: 0, discarded: 0, discardedBy: {}, leftover: 0, executed: 0, emptyTurns: 0,
  ends: Object.fromEntries(END_KEYS.map((k) => [k, 0])) as Record<TurnEnd, number>,
  concededNext: 0, concededOpenShots: 0, lostToInterception: 0, offsides: 0,
  interceptionsWon: 0, tackles: 0, recoveries: 0, cycles: 0, forwardPasses: 0,
  completedPasses: 0, kingForcedRelease: 0, playMs: [], turnMs: [],
})

export interface TurnTrace {
  index: number
  side: Side
  start: BoardState
  actions: BotAction[]
  discarded: { index: number; action: BotAction; reason: DiscardReason }[]
  end: TurnEnd
  executed: number
  states: BoardState[]
  goal: Side | null
}

export interface MatchResult {
  white: string
  black: string
  seeds: { white: number; black: number }
  score: { white: number; black: number }
  /** `unfinished` when the turn cap stopped the match: there are no draws in the game. */
  winner: Side | 'unfinished'
  turns: number
  metrics: { white: SideMetrics; black: SideMetrics }
  trace?: TurnTrace[]
}

export interface MatchOptions {
  maxGoals?: number
  maxAP?: number
  /** Technical cap on turns; reaching it leaves the match unfinished. */
  turnCap?: number
  serving?: Side
  seeds?: { white: number; black: number }
  trace?: boolean
}

const posKey = (s: BoardState) =>
  s.pieces.map((p) => `${p.id}@${p.pos.x},${p.pos.y}`).join('|') + `#${s.ball.pos.x},${s.ball.pos.y},${s.ball.holderId ?? '-'}`

export function runMatch(white: Player, black: Player, opts: MatchOptions = {}): MatchResult {
  const maxGoals = opts.maxGoals ?? 3
  const maxAP = opts.maxAP ?? 5
  const turnCap = opts.turnCap ?? 200
  const seeds = opts.seeds ?? { white: 0x1234, black: 0x1234 }
  const players: Record<Side, { id: string; play: Play }> = {
    white: resolvePlayer(white, seeds.white),
    black: resolvePlayer(black, seeds.black),
  }
  const m: Record<Side, SideMetrics> = { white: emptyMetrics(), black: emptyMetrics() }
  const trace: TurnTrace[] = []

  let board = getInitialBoardState(opts.serving ?? 'white', { white: 0, black: 0 }, maxAP)
  let turnCount = 0
  let finished = false

  while (!finished && turnCount < turnCap) {
    const side = board.turn
    const o = opp(side)
    const mm = m[side]
    mm.turns++
    const holderPre = board.pieces.find((p) => p.id === board.ball.holderId)
    if (holderPre?.side === side) mm.possessionTurns++
    if (board.kingMustRelease === side) mm.kingForcedRelease++
    const chance = hasImmediateGoal(board, side)
    if (chance) mm.directChances++
    const preTN = board.turnNumber

    let playMs = 0
    const timed: Play = (b, s) => {
      const t = performance.now()
      try { return players[side].play(b, s) } finally { playMs = performance.now() - t }
    }
    const t0 = performance.now()
    const r = runBotTurn({ play: timed }, board, side, () => turnCount)
    mm.turnMs.push(performance.now() - t0)
    mm.playMs.push(playMs)
    turnCount++

    const proposed = r.actions.filter((a) => a.type !== 'end_turn').length
    const executed = r.states.length - Number(r.closedByEndTurn)
    mm.proposed += proposed
    mm.discarded += r.discarded.length
    for (const d of r.discarded) mm.discardedBy[d.reason] = (mm.discardedBy[d.reason] ?? 0) + 1
    mm.leftover += r.leftover
    mm.executed += executed
    mm.ends[r.end]++
    if (executed === 0) mm.emptyTurns++

    const after = r.states[r.states.length - 1]
    // This turn's own history entries (turnNumber only advances at turn end, and a
    // kickoff board starts a fresh history), never a lastMove left over from before.
    const entries = after.moveHistory.filter((e) => e.turnNumber === preTN)
    for (const e of entries) {
      if (e.type === 'tackle' && e.pieceSide === side) mm.tackles++
      if (e.type === 'interception' && e.pieceSide === side) { mm.lostToInterception++; m[o].interceptionsWon++ }
      if (e.type === 'offside' && e.pieceSide === side) mm.offsides++
    }
    let prev = board
    const seen = new Set([posKey(board)])
    for (const st of r.states) {
      const lm = st.lastMove
      if (lm && lm !== prev.lastMove && lm.type === 'pass' && st.ball.holderId) {
        const receiver = st.pieces.find((p) => p.id === st.ball.holderId)
        if (receiver?.side === side) {
          mm.completedPasses++
          const towards = side === 'white' ? 1 : -1
          if ((st.ball.pos.y - prev.ball.pos.y) * towards > 0) mm.forwardPasses++
        }
      }
      const k = posKey(st)
      if (st !== after || !r.closedByEndTurn) { if (seen.has(k) && st.turn === side) mm.cycles++; seen.add(k) }
      prev = st
    }
    const holderPost = after.pieces.find((p) => p.id === after.ball.holderId)
    if (holderPre?.side !== side && holderPost?.side === side && !r.goalScored) mm.recoveries++

    if (opts.trace) {
      trace.push({ index: turnCount - 1, side, start: board, actions: r.actions, discarded: r.discarded,
        end: r.end, executed, states: r.states, goal: r.goalScored })
    }

    const scorer = checkGoal(after)
    if (scorer) {
      if (scorer !== side) throw new Error('Own goal is impossible: the executor diverged from the rules')
      mm.goals++
      // Turns strictly alternate (the side that concedes serves), so the rival's
      // previous turn is the one that allowed this goal.
      if (turnCount >= 2) m[o].concededNext++
      const t = resolveGoal(after, maxGoals)
      if (!t) throw new Error('resolveGoal refused a fresh goal')
      board = t.boardState
      if (t.status === 'finished') finished = true
    } else {
      if (chance) mm.missedDirect++
      if (after.turn === o && hasImmediateGoal(after, o)) mm.concededOpenShots++
      board = after
    }
  }

  const score = board.score
  return {
    white: players.white.id,
    black: players.black.id,
    seeds,
    score,
    winner: finished ? (score.white > score.black ? 'white' : 'black') : 'unfinished',
    turns: turnCount,
    metrics: m,
    trace: opts.trace ? trace : undefined,
  }
}
/** Championship profiles, bracket order (same ids the apps route by). */
export const ROSTER_IDS = ['striker-direct', 'midfield-possession', 'defender-positional', 'champion-boss'] as const
/** Difficulty tiers as the webapp resolves them, easiest first. */
export const TIER_IDS = ['tier-beginner', 'tier-intermediate', 'tier-advanced', 'tier-expert', 'tier-legendary'] as const
/** Kept for the older runners: the four championship rungs. */
export const ALL_SCRIPTS = ROSTER_IDS
