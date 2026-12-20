// Internal turn executor shared by `playBotTurn` and the self-play lab.
//
// Not re-exported from the package entry: the npm contract stays `playBotTurn`.
// The lab needs to know WHY an action was not applied (an illegal proposal is an
// engine bug, leftovers after a forced end are not), so the reasons live here
// and `playBotTurn` simply drops them.

import { getValidMoves, getValidPasses, checkGoal, hasPassedThisTurn } from './game-logic'
import { applyMove, applyPass, applyEndTurn } from './game-engine'
import type { BoardState, Position, Side } from './types/game'
import type { BotAction, BotScript } from './types/bot'

export type DiscardReason =
    | 'missing_target'
    | 'not_own_piece'
    | 'already_moved'
    | 'not_ball_holder'
    | 'already_passed'
    | 'illegal_destination'

/**
 * How the turn ended.
 * - `goal`: a pass scored.
 * - `forced`: the turn changed hands during an action (last AP, interception,
 *   forced king release, offside at the last AP).
 * - `voluntary`: the plan said `end_turn`.
 * - `plan_exhausted`: the plan ran out with AP left and was closed for it.
 * - `exception`: `play` threw; the turn was closed with no action.
 * - `not_turn`: it was not `side`'s turn; nothing was played.
 */
export type TurnEnd = 'goal' | 'forced' | 'voluntary' | 'plan_exhausted' | 'exception' | 'not_turn'

export interface DetailedBotTurn {
    states: BoardState[]
    closedByEndTurn: boolean
    goalScored: Side | null
    actions: BotAction[]
    discarded: { index: number; action: BotAction; reason: DiscardReason }[]
    /** Actions left unread because the turn had already ended (goal or forced end). */
    leftover: number
    end: TurnEnd
}

const samePos = (a: Position, b: Position) => a.x === b.x && a.y === b.y

export function runBotTurn(
    bot: Pick<BotScript, 'play'>,
    board: BoardState,
    side: Side,
    clock: () => number = Date.now,
): DetailedBotTurn {
    const result: DetailedBotTurn = {
        states: [], closedByEndTurn: false, goalScored: null,
        actions: [], discarded: [], leftover: 0, end: 'not_turn',
    }
    // Without this, correctness depended on every bot checking the turn itself:
    // a scripted bot would have played one action with the rival's action points.
    if (board.turn !== side) return result

    let threw = false
    try {
        result.actions = bot.play(board, side)
    } catch {
        threw = true
    }

    let state = board
    let end: TurnEnd | null = null
    const actions = result.actions
    for (let i = 0; i < actions.length; i++) {
        const action = actions[i]
        if (action.type === 'end_turn') { end = 'voluntary'; break }

        const to = action.to
        const discard = (reason: DiscardReason) => result.discarded.push({ index: i, action, reason })
        if (!to) { discard('missing_target'); continue }

        if (action.type === 'move') {
            const piece = state.pieces.find((p) => p.id === action.pieceId)
            if (!piece || piece.side !== side) { discard('not_own_piece'); continue }
            if (piece.hasMovedThisTurn) { discard('already_moved'); continue }
            if (!getValidMoves(piece, state).some((m) => samePos(m, to))) { discard('illegal_destination'); continue }
            state = applyMove(state, piece.id, to, clock()).boardState
            result.states.push(state)
        } else {
            const holder = state.pieces.find((p) => p.id === state.ball.holderId && p.side === side)
            if (!holder || (action.pieceId && action.pieceId !== holder.id)) { discard('not_ball_holder'); continue }
            if (hasPassedThisTurn(holder, state)) { discard('already_passed'); continue }
            if (!getValidPasses(holder, state).some((m) => samePos(m, to))) { discard('illegal_destination'); continue }
            const r = applyPass(state, to, clock())
            state = r.boardState
            result.states.push(state)
            if (r.goalScored) {
                result.goalScored = checkGoal(state)
                end = 'goal'
                result.leftover = actions.length - i - 1
                break
            }
        }

        if (state.turn !== side) {
            end = 'forced'
            result.leftover = actions.length - i - 1
            break
        }
    }

    if (!result.goalScored && state.turn === side) {
        state = applyEndTurn(state, clock())
        result.states.push(state)
        result.closedByEndTurn = true
    }
    result.end = threw ? 'exception' : end ?? 'plan_exhausted'
    return result
}
