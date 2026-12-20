// Expansion of a bot's action plan into the board states of its turn.
//
// `BotScript.play` only returns intentions. Turning them into states — with the
// legality gate, the forced-turn-end cut and the closing end-turn — used to be
// re-implemented by every app, and the copies drifted. This is the single
// implementation: apps replay `states` and never apply bot actions themselves.

import { runBotTurn } from './bot-turn-core'
import type { BoardState, Side } from './types/game'
import type { BotScript } from './types/bot'

export interface BotTurn {
    /**
     * Board after each applied action, in order. The last state always has the
     * turn handed over (or holds the goal that ends the turn). Empty only when it
     * was not `side`'s turn to begin with: there is no turn to play.
     */
    states: BoardState[]
    /**
     * True when the last state is a bare end-of-turn (no piece or ball moved in it).
     * Replays can apply it without giving it a display step of its own.
     */
    closedByEndTurn: boolean
    /** Side that scored during this turn, or null. */
    goalScored: Side | null
}

/**
 * Runs `bot` for one turn as `side` on `board` and returns every resulting state.
 * Inject `clock` for reproducible event times with the same bot actions.
 *
 * - `applyMove` / `applyPass` do not validate destinations, so every action is gated
 *   by the same rules a human is bound to; illegal actions are dropped, not applied.
 * - Stops as soon as the turn changes hands (last action point, interception,
 *   forced king release) or a goal is scored.
 * - If the turn is still the bot's once the plan is exhausted, it is ended — so a
 *   bot that returns nothing, only illegal actions, or throws still yields the turn.
 */
export function playBotTurn(
    bot: Pick<BotScript, 'play'>,
    board: BoardState,
    side: Side,
    clock: () => number = Date.now,
): BotTurn {
    const { states, closedByEndTurn, goalScored } = runBotTurn(bot, board, side, clock)
    return { states, closedByEndTurn, goalScored }
}
