// History events back into the board states they went through: what a client that only
// received them needs to show the turn instead of its result.

import { getValidMoves, getValidPasses } from './game-logic'
import { applyEndTurn, applyMove, applyPass } from './game-engine'
import type { BoardState, MoveHistoryEntry, Position } from './types/game'

export interface ReplayedHistory {
    /** The board after each action, in order. Empty when nothing happened. */
    states: BoardState[]
    /** True when the last state is a bare end of turn, in which nothing moves. */
    closedByEndTurn: boolean
}

// The history keeps 60 entries, so no honest replay skips more turns than that. The
// events come from another player's client: a forged turn number must not loop for ever.
const MAX_SILENT_TURNS = 60

const samePos = (a: Position, b: Position) => a.x === b.x && a.y === b.y

/** The same event, whenever it was recorded. */
const sameEvent = (a: MoveHistoryEntry, b: MoveHistoryEntry) =>
    a.type === b.type && a.turnNumber === b.turnNumber && a.pieceSide === b.pieceSide && a.pieceType === b.pieceType
    && samePos(a.to, b.to) && !!a.from && !!b.from && samePos(a.from, b.from)

/** The state an event leaves, or null if this board could not have produced it. */
function applyEvent(state: BoardState, event: MoveHistoryEntry): BoardState | null {
    const { from, to, at } = event
    if (event.pieceSide !== state.turn || !from) return null
    const piece = state.pieces.find(p => samePos(p.pos, from) && p.side === event.pieceSide && p.type === event.pieceType)
    if (!piece) return null

    let candidates: BoardState[]
    if (event.type === 'move' || event.type === 'tackle') {
        if (piece.hasMovedThisTurn || !getValidMoves(piece, state).some(p => samePos(p, to))) return null
        candidates = [applyMove(state, piece.id, to, at).boardState]
    } else {
        // A pass that was cut, or that scored, records where the ball stopped, not where
        // it was aimed. Every aim that stops it there leaves the same board.
        if (state.ball.holderId !== piece.id) return null
        candidates = getValidPasses(piece, state).map(aim => applyPass(state, aim, at).boardState)
    }
    // An action that ends the turn offside records that event after its own.
    const before = state.moveHistory.at(-1)
    return candidates.find(next => next.moveHistory.slice(-2).some(entry => entry !== before && sameEvent(entry, event))) ?? null
}

/**
 * Plays `events`, the history entries that followed `board`, and returns the state each
 * action left; the event times are kept. `turnNumber` is the turn of the board they lead
 * to: ending a turn records no event, so the ones that ended without it are ended here.
 *
 * Null when the events cannot have happened on this board: it is not the one they
 * started from, some are missing, or they are not legal. A result is not proof of the
 * opposite: compare its last state with the authority's (`sameBoardState`).
 *
 * A goal ends the replay. The kickoff starts a new history, on a board of its own.
 */
export function replayHistory(board: BoardState, events: readonly MoveHistoryEntry[], turnNumber: number): ReplayedHistory | null {
    const states: BoardState[] = []
    let state = board
    let silentTurns = 0
    let closedByEndTurn = false
    const endTurnsUntil = (turn: number, at?: number) => {
        while (state.turnNumber < turn) {
            if (++silentTurns > MAX_SILENT_TURNS) return false
            state = applyEndTurn(state, at)
            states.push(state)
            closedByEndTurn = true
        }
        return state.turnNumber === turn
    }

    for (const event of events) {
        if (event.type === 'offside') {
            // Recorded as the turn ends: by the last action, already played, or by ending
            // the turn, which is what is left to do.
            const recorded = () => { const last = state.moveHistory.at(-1); return !!last && sameEvent(last, event) }
            if (recorded()) continue
            if (!endTurnsUntil(event.turnNumber + 1, event.at) || !recorded()) return null
            continue
        }
        if (!endTurnsUntil(event.turnNumber)) return null
        const next = applyEvent(state, event)
        if (!next) return null
        state = next
        states.push(state)
        closedByEndTurn = false
    }
    return endTurnsUntil(turnNumber) ? { states, closedByEndTurn } : null
}
