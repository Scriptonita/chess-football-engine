import { checkGoal } from './game-logic'
import { getInitialBoardState } from './initial-board'
import type { BoardState, Side } from './types/game'

export interface GoalTransition {
    version: 1
    scorer: Side
    /** Match-scoped score precondition. Persist the transition only if this score is still current. */
    sourceScore: BoardState['score']
    status: 'kickoff' | 'finished'
    boardState: BoardState
}

/**
 * Score the pending goal in a board saved before its score was incremented.
 * The returned board has either a fresh kickoff or the winning goal and its final
 * score. Passing either board back to this function leaves it unchanged.
 *
 * Callers handling retries must commit against the input match revision or its
 * score precondition. Computing a result with an old snapshot does not commit it.
 * Old pending goals use the same format as new ones and need no state migration.
 */
export function resolveGoal(
    boardState: BoardState,
    targetGoals: number,
    { fallbackMaxActionPoints = 5 }: { fallbackMaxActionPoints?: number } = {},
): GoalTransition | null {
    if (!Number.isInteger(targetGoals) || targetGoals < 1 || targetGoals > 10) {
        throw new RangeError('The goal target must be an integer from 1 to 10')
    }

    const scorer = checkGoal(boardState)
    if (!scorer) return null

    const sourceScore = {
        white: boardState.score?.white ?? 0,
        black: boardState.score?.black ?? 0,
    }
    if (sourceScore.white >= targetGoals || sourceScore.black >= targetGoals) return null

    const score = { ...sourceScore, [scorer]: sourceScore[scorer] + 1 }
    if (score[scorer] === targetGoals) {
        return { version: 1, scorer, sourceScore, status: 'finished', boardState: { ...boardState, score } }
    }

    const servingSide = scorer === 'white' ? 'black' : 'white'
    const kickoff = getInitialBoardState(servingSide, score, boardState.maxActionPoints ?? fallbackMaxActionPoints)
    return { version: 1, scorer, sourceScore, status: 'kickoff', boardState: kickoff }
}
