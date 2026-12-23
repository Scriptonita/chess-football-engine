import { describe, expect, it } from 'vitest'
import {
    applyEndTurn, applyMove, applyPass, checkGoal, getInitialBoardState, getValidMoves, getValidPasses, replayHistory,
    resolveGoal, sameBoardState,
} from '../src'
import type { BoardState, MoveHistoryEntry } from '../src'
import { mkBoard, mkPiece, pos } from './helpers'

/** What another client has: the stored board, back from JSON. */
const stored = (board: BoardState) => JSON.parse(JSON.stringify(board)) as BoardState
const added = (from: BoardState, to: BoardState) => stored(to).moveHistory.slice(from.moveHistory.length)

/** Every state of a line of play, checked against the replay of its events alone. */
function expectReplay(from: BoardState, played: BoardState[], closedByEndTurn: boolean) {
    const last = played[played.length - 1]
    const replayed = replayHistory(stored(from), added(from, last), last.turnNumber)!
    expect(replayed).not.toBeNull()
    expect(replayed.states).toHaveLength(played.length)
    replayed.states.forEach((state, i) => expect(sameBoardState(state, played[i])).toBe(true))
    expect(replayed.closedByEndTurn).toBe(closedByEndTurn)
    return replayed
}

describe('replayHistory', () => {
    it('gives back every state of whole matches played at random, whatever happens in them', () => {
        const seen = new Set<string>()
        let random = 7
        const next = (n: number) => Math.floor((random = (random * 48271) % 2147483647) / 2147483647 * n)
        const pick = <T,>(from: T[]) => from[next(from.length)]
        // Pieces anywhere, so tackles, shots and offsides are at hand from the first turn.
        const scattered = () => {
            const board = getInitialBoardState('white')
            const squares = Array.from({ length: 108 }, (_, i) => pos(i % 9, Math.floor(i / 9)))
            const pieces = board.pieces.map(p => ({ ...p, pos: squares.splice(next(squares.length), 1)[0] }))
            const holder = pieces.find(p => p.id === board.ball.holderId)!
            return { ...board, pieces, ball: { pos: holder.pos, holderId: holder.id } }
        }
        let clock = 0
        for (let match = 0; match < 40; match++) {
            let board = scattered()
            for (let turn = 0; turn < 40; turn++) {
                const played: BoardState[] = []
                let state = board
                while (state.turn === board.turn && !checkGoal(state)) {
                    const at = ++clock
                    const holder = state.pieces.find(p => p.id === state.ball.holderId && p.side === state.turn)
                    const passes = holder ? getValidPasses(holder, state) : []
                    const movers = state.pieces.filter(p => p.side === state.turn && !p.hasMovedThisTurn && getValidMoves(p, state).length > 0)
                    const action = pick(['move', 'move', 'pass', 'pass', 'end'])
                    const rival = state.pieces.find(p => p.id === state.ball.holderId && p.side !== state.turn)
                    const tacklers = rival ? movers.filter(p => getValidMoves(p, state).some(to => to.x === rival.pos.x && to.y === rival.pos.y)) : []
                    if (tacklers.length) state = applyMove(state, pick(tacklers).id, rival!.pos, at).boardState
                    else if (action === 'pass' && passes.length) state = applyPass(state, pick(passes), at).boardState
                    else if (action === 'move' && movers.length) {
                        const piece = pick(movers)
                        state = applyMove(state, piece.id, pick(getValidMoves(piece, state)), at).boardState
                    } else state = applyEndTurn(state, at)
                    played.push(state)
                }
                // Past 60 entries the oldest go: what is new is counted by its turn.
                const events = stored(state).moveHistory.filter(e => e.turnNumber === board.turnNumber)
                const replayed = replayHistory(stored(board), events, state.turnNumber)!
                expect(replayed).not.toBeNull()
                expect(replayed.states).toHaveLength(played.length)
                replayed.states.forEach((after, i) => { if (!sameBoardState(after, played[i])) throw new Error(`match ${match}, turn ${turn}, action ${i}`) })
                // The times too: the last state is the stored board, history included.
                expect(replayed.states[replayed.states.length - 1].moveHistory).toEqual(stored(state).moveHistory)
                events.forEach(e => seen.add(e.type))
                board = checkGoal(state) ? { ...scattered(), score: resolveGoal(state, 10)?.boardState.score ?? state.score } : state
            }
        }
        expect([...seen].sort()).toEqual(['goal', 'interception', 'move', 'offside', 'pass', 'tackle'])
    })

    it('ends the turns that ended without an event, first, between and last', () => {
        const start = getInitialBoardState('white')
        const knight = (board: BoardState, side: 'white' | 'black') => board.pieces.find(p => p.side === side && p.type === 'knight')!
        const step = (board: BoardState, side: 'white' | 'black', at: number) => {
            const piece = knight(board, side)
            return applyMove(board, piece.id, getValidMoves(piece, board)[0], at).boardState
        }
        const a = applyEndTurn(start)
        const b = step(a, 'black', 1)
        const c = applyEndTurn(b)
        const d = applyEndTurn(c)
        const e = step(d, 'black', 2)
        const f = applyEndTurn(e)
        expectReplay(start, [a, b, c, d, e, f], true)
        expectReplay(start, [a, b], false)
        expectReplay(start, [a], true)
    })

    it('has nothing to show between a board and itself', () => {
        const board = getInitialBoardState('white')
        expect(replayHistory(board, [], 1)).toEqual({ states: [], closedByEndTurn: false })
    })

    it('counts an offside once: brought by the last action, or by ending the turn', () => {
        const rook = mkPiece('rook', 'white', 4, 9)
        const king = mkPiece('king', 'black', 2, 10)
        const board = mkBoard({ pieces: [rook, king], ball: { pos: rook.pos, holderId: rook.id } })

        const moved = applyMove(board, rook.id, pos(4, 10), 5).boardState
        const ended = applyEndTurn(moved, 6)
        expect(ended.lastMove?.type).toBe('offside')
        expectReplay(board, [moved, ended], true)

        const lastPoint = { ...board, actionPoints: 1 }
        const forced = applyMove(lastPoint, rook.id, pos(4, 10), 5).boardState
        expect(forced.moveHistory.map(e => e.type)).toEqual(['move', 'offside'])
        expectReplay(lastPoint, [forced], false)
    })

    it('replays a cut pass from where the ball stopped, whatever it was aimed at', () => {
        const rook = mkPiece('rook', 'white', 4, 2)
        const cutter = mkPiece('knight', 'black', 4, 5)
        const board = mkBoard({ pieces: [rook, cutter], ball: { pos: rook.pos, holderId: rook.id } })
        for (const aim of [pos(4, 5), pos(4, 9)]) {
            const cut = applyPass(board, aim, 7).boardState
            expect(cut.lastMove).toMatchObject({ type: 'interception', to: pos(4, 5) })
            expectReplay(board, [cut], false)
        }
    })

    describe('refuses', () => {
        const start = getInitialBoardState('white')
        const knight = start.pieces.find(p => p.side === 'white' && p.type === 'knight')!
        const to = getValidMoves(knight, start)[0]
        const moved = applyMove(start, knight.id, to, 1).boardState
        const event = moved.moveHistory[0]
        const refused = (board: BoardState, events: MoveHistoryEntry[], turn = 1) => expect(replayHistory(board, events, turn)).toBeNull()

        it('events that did not start on this board', () => {
            refused(moved, [event])
            refused(start, [{ ...event, from: pos(0, 5) }])
            refused(applyEndTurn(start), [event], 2)
        })

        it('an illegal, impossible or mislabelled one', () => {
            refused(start, [{ ...event, to: pos(8, 11) }])
            refused(start, [{ ...event, type: 'tackle' }])
            refused(start, [{ ...event, type: 'pass' }])
            refused(start, [{ ...event, pieceType: 'king' }])
            refused(start, [{ ...event, from: undefined }])
            refused(start, [{ ...event, type: 'offside' }], 2)
        })

        it('a second move of the same piece in a turn', () => {
            const back = { ...event, from: to, to: getValidMoves({ ...knight, pos: to }, { ...moved, pieces: moved.pieces.map(p => ({ ...p, hasMovedThisTurn: false })) })[0], at: 2 }
            refused(start, [event, back])
        })

        it('a turn the events do not reach, or one too far to be true', () => {
            refused(applyEndTurn(start), [], 1)
            refused(start, [], 1e9)
            refused(start, [{ ...event, turnNumber: 1e9 }], 1e9)
        })
    })
})
