import { describe, expect, it } from 'vitest'
import { applyEndTurn, applyMove, applyPass, playBotTurn, squareName } from '../src'
import type { BoardState, BotAction } from '../src'
import { mkBoard, mkPiece, pos } from './helpers'

const replay = (board: BoardState) => {
    const rook = board.pieces[0]
    const moved = applyMove(board, rook.id, pos(4, 8), 11).boardState
    const passed = applyPass(moved, pos(4, 9), 12).boardState
    return applyEndTurn(passed, 13)
}

describe('recorded action time', () => {
    it('replays a rehydrated board with the same state and notation', () => {
        const rook = mkPiece('rook', 'white', 4, 7)
        const board = mkBoard({ pieces: [rook], ball: { pos: rook.pos, holderId: rook.id } })
        const result = replay(board)
        const rehydrated = JSON.parse(JSON.stringify(board)) as BoardState

        expect(replay(rehydrated)).toEqual(result)
        expect(result.turn).toBe('black')
        expect(result.moveHistory.map(({ at, to }) => [at, squareName(to)])).toEqual([[11, 'E9'], [12, 'E10']])
        expect(result.lastMove?.at).toBe(12)
        expect(result.lastMove?.type).toBe('pass')
    })

    it('gives the action and resulting automatic offside the same timestamp', () => {
        const rook = mkPiece('rook', 'white', 4, 9)
        const king = mkPiece('king', 'black', 2, 10)
        const receiver = mkPiece('queen', 'white', 4, 10)
        const board = mkBoard({ pieces: [rook, king, receiver], actionPoints: 1, ball: { pos: rook.pos, holderId: rook.id } })
        const byPass = applyPass(board, receiver.pos, 23).boardState
        const byMove = applyMove({ ...board, pieces: [rook, king] }, rook.id, receiver.pos, 24).boardState

        expect(byPass.moveHistory.map(({ type, at }) => [type, at])).toEqual([['pass', 23], ['offside', 23]])
        expect(byMove.moveHistory.map(({ type, at }) => [type, at])).toEqual([['move', 24], ['offside', 24]])
        expect(byPass.lastMove?.at).toBe(23)
        expect(byMove.lastMove?.at).toBe(24)
    })

    it('applies the clock to each state of a scripted bot turn and its manual offside', () => {
        const rook = mkPiece('rook', 'white', 4, 9)
        const king = mkPiece('king', 'black', 2, 10)
        const board = mkBoard({ pieces: [rook, king], ball: { pos: rook.pos, holderId: rook.id } })
        const bot = { play: (): BotAction[] => [{ type: 'move', pieceId: rook.id, to: pos(4, 10) }] }
        const play = () => {
            let time = 30
            return playBotTurn(bot, board, 'white', () => ++time)
        }
        const turn = play()

        expect(play()).toEqual(turn)
        expect(turn.states.map(({ lastMove }) => [lastMove?.type, lastMove?.at])).toEqual([['move', 31], ['offside', 32]])
        expect(turn.closedByEndTurn).toBe(true)
        expect(turn.states[1].ball.holderId).toBe(king.id)
    })
})
