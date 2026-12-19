import { expect } from 'vitest'
import { getValidMoves, getValidPasses } from '../src/game-logic'
import { applyMove, applyPass, applyEndTurn } from '../src/game-engine'
import { playBotTurn, type BotTurn } from '../src/bot-turn'
import { getInitialBoardState } from '../src/initial-board'
import type { BoardState, Position, Side } from '../src/types/game'
import type { BotAction, BotScript } from '../src/types/bot'

/** Fixed event time so replays of the same actions produce identical states. */
export const CLOCK = () => 1

/** Rules notation → engine coordinates: A1 → (0,0), I12 → (8,11). */
export function sq(name: string): Position {
    const m = /^([A-Ia-i])(\d{1,2})$/.exec(name)
    if (!m) throw new Error(`Bad square ${name}`)
    const pos = { x: m[1].toUpperCase().charCodeAt(0) - 65, y: Number(m[2]) - 1 }
    if (pos.y < 0 || pos.y > 11) throw new Error(`Bad square ${name}`)
    return pos
}

export function squareName(p: Position): string {
    return String.fromCharCode(65 + p.x) + (p.y + 1)
}

const at = (s: BoardState, p: Position) => s.pieces.find((q) => q.pos.x === p.x && q.pos.y === p.y)

/** Legal move of the piece standing on `from`. Fails the test if the rules forbid it. */
export function mv(s: BoardState, from: string, to: string): BoardState {
    const piece = at(s, sq(from))
    if (!piece) throw new Error(`No piece on ${from}`)
    expect(piece.side, `${from} belongs to the side to move`).toBe(s.turn)
    expect(piece.hasMovedThisTurn, `${from} has not moved yet`).toBe(false)
    const dest = sq(to)
    expect(getValidMoves(piece, s), `${from}-${to} is legal`).toContainEqual(dest)
    return applyMove(s, piece.id, dest, CLOCK()).boardState
}

/** Legal pass by the current holder. Fails the test if the rules forbid it. */
export function ps(s: BoardState, to: string): BoardState {
    const holder = s.pieces.find((p) => p.id === s.ball.holderId)
    if (!holder) throw new Error('Nobody holds the ball')
    expect(holder.side).toBe(s.turn)
    const dest = sq(to)
    expect(getValidPasses(holder, s), `pass to ${to} is legal`).toContainEqual(dest)
    return applyPass(s, dest, CLOCK()).boardState
}

export const end = (s: BoardState) => applyEndTurn(s, CLOCK())

/** Ends the turn of `side` unless its last action point already did. */
export const endOf = (side: Side) => (s: BoardState) => (s.turn === side ? end(s) : s)

const swapSide = (side: Side): Side => (side === 'white' ? 'black' : 'white')
const swapId = (id: string) =>
    id.startsWith('white_') ? 'black_' + id.slice(6) : id.startsWith('black_') ? 'white_' + id.slice(6) : id
const flip = (p: Position): Position => ({ x: p.x, y: 11 - p.y })

/**
 * Colour-mirrored copy: sides swapped, y → 11 − y, x kept, ids, ball, flags and score
 * remapped. Tackle displacement priority is not symmetric, so callers must check both
 * outcomes legally rather than expect identical continuations.
 */
export function mirror(s: BoardState): BoardState {
    return {
        ...s,
        pieces: s.pieces.map((p) => ({ ...p, id: swapId(p.id), side: swapSide(p.side), pos: flip(p.pos) })),
        ball: { pos: flip(s.ball.pos), holderId: s.ball.holderId ? swapId(s.ball.holderId) : null },
        score: { white: s.score.black, black: s.score.white },
        turn: swapSide(s.turn),
        kingMustRelease: s.kingMustRelease ? swapSide(s.kingMustRelease) : undefined,
        keeperBlockedId: s.keeperBlockedId ? swapId(s.keeperBlockedId) : undefined,
        lastMove: s.lastMove
            ? { ...s.lastMove, playerId: swapId(s.lastMove.playerId), to: flip(s.lastMove.to), from: s.lastMove.from && flip(s.lastMove.from) }
            : undefined,
        moveHistory: s.moveHistory.map((e) => ({
            ...e, pieceSide: swapSide(e.pieceSide), to: flip(e.to), from: e.from && flip(e.from),
        })),
    }
}

export interface CapturedTurn extends BotTurn {
    actions: BotAction[]
    /** Actions actually applied (states minus the silent closing end-turn). */
    executed: number
    scored: boolean
}

/**
 * Calls `bot.play` exactly once and replays those actions through `playBotTurn`.
 * A second `play` call would advance the bot's internal move counter and change
 * its random stream, so the captured plan is what the real turn would have used.
 */
export function captureTurn(bot: Pick<BotScript, 'play'>, s: BoardState): CapturedTurn {
    const actions = bot.play(s, s.turn)
    const turn = playBotTurn({ play: () => actions }, s, s.turn, CLOCK)
    return {
        ...turn,
        actions,
        executed: turn.states.length - Number(turn.closedByEndTurn),
        scored: turn.goalScored === s.turn,
    }
}

// ── Diagnosis positions (revision-bots-2026-12-13) ─────────────────────────────


export const start = (serving: Side = 'white', ap = 5) =>
    getInitialBoardState(serving, { white: 0, black: 0 }, ap)

/** White queen on E6 with the ball, black king on E11, E-file clear. White to move. */
export function directShot(ap = 5): BoardState {
    return endOf('black')(mv(end(start('white', ap)), 'E7', 'D7'))
}

/** After white A2–B2 and end: black can tackle E7xE6 and shoot down to E2. */
export function tackleThenShot(ap = 5): BoardState {
    return endOf('white')(mv(start('white', ap), 'A2', 'B2'))
}

/** White passed E6–I2 and moved A2–B2: 3 AP left, the B2 rook cannot move again. */
export function partialTurn(): BoardState {
    return mv(ps(start('white'), 'I2'), 'A2', 'B2')
}
