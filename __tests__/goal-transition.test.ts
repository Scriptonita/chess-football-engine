import { describe, expect, it } from 'vitest'
import { applyPass, playBotTurn, resolveGoal } from '../src'
import type { BoardState, Side } from '../src'
import { mkBoard, mkPiece } from './helpers'

const prepareShot = (scorer: Side, goalCount: number, maxActionPoints = 4) => {
    const defender = scorer === 'white' ? 'black' : 'white'
    const striker = mkPiece('rook', scorer, 4, 5)
    const king = mkPiece('king', defender, 4, defender === 'black' ? 10 : 1)
    const board = mkBoard({
        pieces: [striker, king],
        ball: { pos: striker.pos, holderId: striker.id },
        score: { white: 0, black: 0, [scorer]: goalCount, [defender]: 1 },
        turn: scorer,
        maxActionPoints,
    })
    return { board, defender, king }
}

describe('resolveGoal', () => {
    it.each(['white', 'black'] as const)('awards the goal to %s and gives the opponent the configured kickoff', scorer => {
        const { board, defender, king } = prepareShot(scorer, 0)
        const shot = applyPass(board, king.pos).boardState
        const result = resolveGoal(shot, 3)!

        expect(result).toMatchObject({ version: 1, scorer, sourceScore: shot.score, status: 'kickoff' })
        expect(result.boardState.score).toEqual({ white: 1, black: 1 })
        expect(result.boardState.turn).toBe(defender)
        expect(result.boardState.actionPoints).toBe(4)
        expect(result.boardState.ball.holderId).toBe(`${defender}_queen_4_${defender === 'white' ? 5 : 6}`)
        expect(resolveGoal(result.boardState, 3)).toBeNull()
        expect(shot.score[scorer]).toBe(0)
    })

    it.each(Array.from({ length: 10 }, (_, index) => index + 1))('finishes at target %i and cannot award that goal again', target => {
        const { board, defender, king } = prepareShot('black', target - 1)
        board.score[defender] = 0
        const shot = applyPass(board, king.pos).boardState
        const result = resolveGoal(shot, target)!

        expect(result.status).toBe('finished')
        expect(result.boardState).toEqual({ ...shot, score: { white: 0, black: target } })
        expect(resolveGoal(JSON.parse(JSON.stringify(result.boardState)) as BoardState, target)).toBeNull()
    })

    it('can resolve a bot goal and continue an old board without a saved AP setting', () => {
        const { board, king } = prepareShot('black', 0)
        delete board.maxActionPoints
        const turn = playBotTurn({ play: () => [{ type: 'pass', to: king.pos }] }, board, 'black')
        expect(turn.goalScored).toBe('black')
        const shot = JSON.parse(JSON.stringify(turn.states[0])) as BoardState

        const result = resolveGoal(shot, 5, { fallbackMaxActionPoints: 3 })!
        expect(result.boardState).toMatchObject({ score: { white: 1, black: 1 }, turn: 'white', actionPoints: 3, maxActionPoints: 3 })
        expect(resolveGoal(shot, 5, { fallbackMaxActionPoints: 3 })).toEqual(result)
    })

    it('leaves interceptions and other actions unresolved', () => {
        const { board, defender, king } = prepareShot('white', 0)
        board.pieces.push(mkPiece('bishop', defender, 4, 8))
        expect(resolveGoal(board, 3)).toBeNull()
        expect(resolveGoal(applyPass(board, king.pos).boardState, 3)).toBeNull()
    })

    it.each([0, 11, 1.5, Number.NaN])('rejects invalid goal target %s', target => {
        const { board, king } = prepareShot('black', 0)
        expect(() => resolveGoal(applyPass(board, king.pos).boardState, target)).toThrow(RangeError)
    })
})
