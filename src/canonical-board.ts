// The one equality of boards: what the turn player, the match ledger and the
// reconciliation with a server copy compare (Story 8.5).

import { hasPassedThisTurn } from './game-logic'
import type { BoardState } from './types/game'

/**
 * Canonical projection of a board, as a string: two boards are the same position
 * when their projections are equal.
 *
 * `JSON.stringify` on the engine's objects depends on key insertion order, so two
 * clients could disagree over identical states. This pins the shape and the order,
 * and sorts the pieces by id.
 *
 * `moveHistory` is left out on purpose: it is the ledger, and its event times change
 * when a turn is replayed; the projection describes the position.
 *
 * Piece row: `[id, type, side, x, y, moved]`, plus a trailing `'passed'` while the
 * piece has used its pass in the current turn (0.8.2 and later). A board with no
 * current pass projects exactly as before that release; only boards taken mid-turn
 * after a pass differ.
 *
 * Moved here from the webapp (`lib/match-moves.ts`) unchanged, so the hash of every
 * stored board stays the same.
 */
export function canonicalBoardState(state: BoardState): string {
    const pieces = [...state.pieces]
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        // A pass record only counts in its own turn. Appending it only then keeps
        // the projection of every other board identical to older clients'.
        .map(p => {
            const row: (string | number)[] = [p.id, p.type, p.side, p.pos.x, p.pos.y, p.hasMovedThisTurn ? 1 : 0]
            if (hasPassedThisTurn(p, state)) row.push('passed')
            return row
        })

    return JSON.stringify([
        pieces,
        [state.ball.pos.x, state.ball.pos.y, state.ball.holderId ?? null],
        [state.score?.white ?? 0, state.score?.black ?? 0],
        state.turn,
        state.actionPoints,
        state.maxActionPoints ?? null,
        state.turnNumber ?? null,
        state.kingMustRelease ?? null,
    ])
}

/** Whether two boards are the same position (`canonicalBoardState` equality). */
export function sameBoardState(a: BoardState, b: BoardState): boolean {
    return canonicalBoardState(a) === canonicalBoardState(b)
}
