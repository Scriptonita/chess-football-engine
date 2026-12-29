import { describe, it, expect } from 'vitest'
import { applyMove, applyPass, applyEndTurn } from '../src/game-engine'
import { getValidPasses, hasPassedThisTurn } from '../src/game-logic'
import { getInitialBoardState } from '../src/initial-board'
import { resolveGoal } from '../src/goal-transition'
import { playBotTurn } from '../src/bot-turn'
import { runBotTurn } from '../src/bot-turn-core'
import type { BoardState, Piece, Position, Side } from '../src/types/game'
import type { BotAction } from '../src/types/bot'
import { mkBoard, mkPiece, pos } from './helpers'

const byId = (s: BoardState, id: string): Piece => s.pieces.find(p => p.id === id)!
const has = (list: Position[], p: Position) => list.some(q => q.x === p.x && q.y === p.y)
const clock = () => 1_000

/**
 * Reproduction from the P0 report: white kickoff, 5 AP, white queen on F6, the white
 * knight from C5 moved to E4 and the black queen on E6 holding the ball.
 */
function p0Setup(): BoardState {
    const base = getInitialBoardState('white')
    const pieces = base.pieces.map(p => {
        if (p.id === 'white_queen_4_5') return { ...p, pos: pos(5, 5) }
        if (p.id === 'white_knight_2_4') return { ...p, pos: pos(4, 3) }
        if (p.id === 'black_queen_4_6') return { ...p, pos: pos(4, 5) }
        return p
    })
    return { ...base, pieces, ball: { pos: pos(4, 5), holderId: 'black_queen_4_6' } }
}

/** Steps 1-4 of the reproduction: tackle, queen passes, knight carries, knight passes back. */
function p0BeforeShot(): BoardState {
    let s = p0Setup()
    s = applyMove(s, 'white_queen_4_5', pos(4, 5), 1).boardState       // F6 → E6, tackle
    s = applyPass(s, pos(4, 3), 2).boardState                           // E6 → E4 (knight)
    s = applyMove(s, 'white_knight_2_4', pos(2, 4), 3).boardState       // E4 → C5, carrying
    s = applyPass(s, pos(4, 5), 4).boardState                           // C5 → E6 (queen)
    return s
}

describe('one pass per piece per turn — P0 reproduction', () => {
    it('reaches the shooting position with the queen holding the ball and 1 AP', () => {
        const s = p0BeforeShot()
        expect(s.turn).toBe('white')
        expect(s.actionPoints).toBe(1)
        expect(s.ball.holderId).toBe('white_queen_4_5')
    })

    it('offers the queen no pass or shot once she has passed this turn', () => {
        const s = p0BeforeShot()
        const queen = byId(s, 'white_queen_4_5')
        expect(hasPassedThisTurn(queen, s)).toBe(true)
        expect(getValidPasses(queen, s)).toEqual([])
        expect(has(getValidPasses(queen, s), pos(4, 10))).toBe(false)
    })

    it('does not let a bot plan the second shot: the board does not change', () => {
        const s = p0BeforeShot()
        const shot: BotAction[] = [{ type: 'pass', pieceId: 'white_queen_4_5', to: pos(4, 10) }]
        const turn = playBotTurn({ play: () => shot }, s, 'white', clock)
        // The illegal shot is dropped; the only state is the closing end-turn.
        expect(turn.goalScored).toBeNull()
        expect(turn.closedByEndTurn).toBe(true)
        expect(turn.states).toHaveLength(1)
        const last = turn.states[0]
        expect(last.score).toEqual(s.score)
        expect(last.ball).toEqual(s.ball)
        expect(last.moveHistory).toEqual(s.moveHistory)
    })

    it('reports the dropped shot as already_passed', () => {
        const s = p0BeforeShot()
        const shot: BotAction[] = [{ type: 'pass', pieceId: 'white_queen_4_5', to: pos(4, 10) }]
        const turn = runBotTurn({ play: () => shot }, s, 'white', clock)
        expect(turn.discarded.map(d => d.reason)).toEqual(['already_passed'])
    })

    it('lets the queen shoot directly right after winning the ball', () => {
        let s = p0Setup()
        s = applyMove(s, 'white_queen_4_5', pos(4, 5), 1).boardState
        const queen = byId(s, 'white_queen_4_5')
        expect(hasPassedThisTurn(queen, s)).toBe(false)
        expect(has(getValidPasses(queen, s), pos(4, 10))).toBe(true)
        const r = applyPass(s, pos(4, 10), 2)
        expect(r.goalScored).toBe(true)
    })
})

describe('one pass per piece per turn — battery', () => {
    function threeCarriers(side: Side) {
        const rival: Side = side === 'white' ? 'black' : 'white'
        const a = mkPiece('queen', side, 1, 5)
        const b = mkPiece('rook', side, 1, 8)
        const c = mkPiece('bishop', side, 4, 8)
        const king = mkPiece('king', rival, 4, side === 'white' ? 10 : 1)
        const ownKing = mkPiece('king', side, 4, side === 'white' ? 1 : 10)
        const s = mkBoard({
            pieces: [a, b, c, king, ownKing],
            ball: { pos: a.pos, holderId: a.id },
            turn: side,
            turnNumber: 7,
        })
        return { s, a, b, c }
    }

    for (const side of ['white', 'black'] as const) {
        describe(side, () => {
            it('pass then pass: the receiver passes back, the first passer cannot pass again', () => {
                const { s, a, b } = threeCarriers(side)
                let st = applyPass(s, b.pos).boardState
                expect(st.ball.holderId).toBe(b.id)
                expect(hasPassedThisTurn(byId(st, a.id), st)).toBe(true)
                expect(hasPassedThisTurn(byId(st, b.id), st)).toBe(false)
                st = applyPass(st, byId(st, a.id).pos).boardState
                expect(st.ball.holderId).toBe(a.id)
                expect(getValidPasses(byId(st, a.id), st)).toEqual([])
                expect(getValidPasses(byId(st, b.id), st)).toEqual([])
            })

            it('pass then move: the passer can still move once', () => {
                const { s, a } = threeCarriers(side)
                const st = applyPass(s, pos(1, 3)).boardState
                expect(byId(st, a.id).hasMovedThisTurn).toBe(false)
                const moved = applyMove(st, a.id, pos(2, 5)).boardState
                expect(byId(moved, a.id).hasMovedThisTurn).toBe(true)
                expect(hasPassedThisTurn(byId(moved, a.id), moved)).toBe(true)
            })

            it('move then pass: carrying the ball does not use the pass', () => {
                const { s, a } = threeCarriers(side)
                const st = applyMove(s, a.id, pos(2, 5)).boardState
                expect(hasPassedThisTurn(byId(st, a.id), st)).toBe(false)
                expect(getValidPasses(byId(st, a.id), st).length).toBeGreaterThan(0)
            })

            it('receiving the ball again does not restore the pass', () => {
                const { s, a, b, c } = threeCarriers(side)
                let st = applyPass(s, b.pos).boardState          // a → b
                st = applyPass(st, c.pos).boardState             // b → c (different line)
                expect(st.ball.holderId).toBe(c.id)
                // c passes back to a: a holds the ball again but already passed.
                st = applyPass(st, byId(st, a.id).pos).boardState
                expect(st.ball.holderId).toBe(a.id)
                expect(getValidPasses(byId(st, a.id), st)).toEqual([])
                expect(byId(st, a.id).hasMovedThisTurn).toBe(false)
            })

            it('picking up a loose ball does not restore the pass', () => {
                const { s, a } = threeCarriers(side)
                let st = applyPass(s, pos(1, 3)).boardState     // pass to an empty square
                expect(st.ball.holderId).toBeNull()
                st = applyMove(st, a.id, pos(1, 3)).boardState  // a runs onto it
                expect(st.ball.holderId).toBe(a.id)
                expect(getValidPasses(byId(st, a.id), st)).toEqual([])
                // The move is spent too: winning the ball back gives neither allowance back.
                expect(byId(st, a.id).hasMovedThisTurn).toBe(true)
            })

            it('several players: each piece keeps its own allowance', () => {
                const { s, a, b, c } = threeCarriers(side)
                let st = applyPass(s, b.pos).boardState
                st = applyPass(st, c.pos).boardState
                expect(hasPassedThisTurn(byId(st, a.id), st)).toBe(true)
                expect(hasPassedThisTurn(byId(st, b.id), st)).toBe(true)
                expect(hasPassedThisTurn(byId(st, c.id), st)).toBe(false)
                expect(getValidPasses(byId(st, c.id), st).length).toBeGreaterThan(0)
            })

            it('the allowance resets when the turn changes hands', () => {
                const { s, a } = threeCarriers(side)
                let st = applyPass(s, pos(1, 3)).boardState
                st = applyEndTurn(st)          // rival's turn
                st = applyEndTurn(st)          // our turn again
                const piece = byId(st, a.id)
                expect(piece.passUsedOnTurn).toBeUndefined()
                expect(hasPassedThisTurn(piece, st)).toBe(false)
            })
        })
    }

    it('winning the ball back with a tackle does not restore the pass', () => {
        const q = mkPiece('queen', 'white', 1, 5)
        const thief = mkPiece('knight', 'black', 3, 7)
        let s = mkBoard({ pieces: [q, thief], ball: { pos: q.pos, holderId: q.id } })
        s = applyPass(s, pos(1, 3)).boardState
        // A rival cannot win the ball during our turn without ending it, so place it
        // with the knight directly: what matters is that the queen wins it back.
        s = { ...s, ball: { pos: thief.pos, holderId: thief.id } }
        s = applyMove(s, q.id, pos(3, 7)).boardState
        expect(s.ball.holderId).toBe(q.id)
        expect(s.lastMove?.type).toBe('tackle')
        expect(getValidPasses(byId(s, q.id), s)).toEqual([])
    })

    it('knight and king passes use the allowance too', () => {
        const n = mkPiece('knight', 'white', 2, 4)
        const k = mkPiece('king', 'white', 4, 1)
        const r = mkPiece('rook', 'white', 4, 2)
        let s = mkBoard({ pieces: [n, k, r], ball: { pos: n.pos, holderId: n.id } })
        s = applyPass(s, pos(4, 5)).boardState
        expect(hasPassedThisTurn(byId(s, n.id), s)).toBe(true)
        s = { ...s, ball: { pos: k.pos, holderId: k.id } }
        const after = applyPass(s, r.pos)
        expect(after.rejected).toBeUndefined()
        expect(after.boardState.keeperBlockedId).toBe(k.id)
        expect(hasPassedThisTurn(byId(after.boardState, k.id), after.boardState)).toBe(true)
    })

    it('kickoff pieces after a goal start with both allowances: the board is rebuilt', () => {
        const shooter = mkPiece('queen', 'white', 4, 5)
        const king = mkPiece('king', 'black', 4, 10)
        const s = mkBoard({ pieces: [shooter, king], ball: { pos: shooter.pos, holderId: shooter.id }, maxActionPoints: 5 })
        const scored = applyPass(s, pos(4, 10)).boardState
        const t = resolveGoal(scored, 3)!
        expect(t.status).toBe('kickoff')
        const kickoffQueen = t.boardState.pieces.find(p => p.id === t.boardState.ball.holderId)!
        expect(hasPassedThisTurn(kickoffQueen, t.boardState)).toBe(false)
        expect(getValidPasses(kickoffQueen, t.boardState).length).toBeGreaterThan(0)
    })

    it('an interception ends the turn and the interceptor can pass on its own turn', () => {
        const passer = mkPiece('rook', 'white', 0, 5)
        const rival = mkPiece('bishop', 'black', 0, 7)
        const s = mkBoard({ pieces: [passer, rival], ball: { pos: passer.pos, holderId: passer.id } })
        const r = applyPass(s, pos(0, 9))
        expect(r.forcedTurnEnd).toBe(true)
        const st = r.boardState
        expect(st.turn).toBe('black')
        expect(getValidPasses(byId(st, rival.id), st).length).toBeGreaterThan(0)
    })
})

describe('passUsedOnTurn — compatibility with saved and foreign states', () => {
    it('a piece without the field has its pass available (old saves load as before)', () => {
        const q = mkPiece('queen', 'white', 4, 5)
        const s = mkBoard({ pieces: [q], ball: { pos: q.pos, holderId: q.id } })
        expect('passUsedOnTurn' in q).toBe(false)
        expect(hasPassedThisTurn(q, s)).toBe(false)
        expect(getValidPasses(q, s).length).toBeGreaterThan(0)
    })

    it('a stale turn number counts as unused (state copied by a 0.8.1 applyEndTurn)', () => {
        // 0.8.1 copies unknown fields when it resets flags: the old turn number survives
        // into the next turn of the same side, two turns later.
        const q: Piece = { ...mkPiece('queen', 'white', 4, 5), passUsedOnTurn: 7 }
        const s = mkBoard({ pieces: [q], ball: { pos: q.pos, holderId: q.id }, turnNumber: 9 })
        expect(hasPassedThisTurn(q, s)).toBe(false)
        expect(getValidPasses(q, s).length).toBeGreaterThan(0)
    })

    it('survives a round trip through the 0.8.1 end of turn, which copies unknown fields', () => {
        // 0.8.1 reset: `{ ...p, hasMovedThisTurn: false }` — passUsedOnTurn survives.
        const legacyEndTurn = (s: BoardState): BoardState => ({
            ...s,
            turn: s.turn === 'white' ? 'black' : 'white',
            actionPoints: s.maxActionPoints ?? 5,
            turnNumber: (s.turnNumber ?? 1) + 1,
            pieces: s.pieces.map(p => ({ ...p, hasMovedThisTurn: false })),
        })
        const q = mkPiece('queen', 'white', 1, 5)
        let s = mkBoard({ pieces: [q], ball: { pos: q.pos, holderId: q.id }, turnNumber: 3 })
        s = applyPass(s, pos(1, 3)).boardState
        s = { ...s, ball: { pos: byId(s, q.id).pos, holderId: q.id } }
        s = legacyEndTurn(legacyEndTurn(s))
        const piece = byId(s, q.id)
        expect(piece.passUsedOnTurn).toBe(3)
        expect(s.turn).toBe('white')
        expect(hasPassedThisTurn(piece, s)).toBe(false)
        expect(getValidPasses(piece, s).length).toBeGreaterThan(0)
    })

    it('applyPass leaves the board untouched when the holder has already passed', () => {
        const s = p0BeforeShot()
        const r = applyPass(s, pos(4, 10), 99)
        expect(r.goalScored).toBe(false)
        expect(r.forcedTurnEnd).toBe(false)
        expect(r.rejected).toBe('already_passed')
        expect(r.boardState).toBe(s)
    })

    it('applyPass refuses a pass when nobody holds the ball', () => {
        const q = mkPiece('queen', 'white', 4, 5)
        const s = mkBoard({ pieces: [q], ball: { pos: pos(0, 0), holderId: null } })
        const r = applyPass(s, pos(4, 8))
        expect(r.rejected).toBe('no_holder')
        expect(r.boardState).toBe(s)
    })

    it('a board without turnNumber reads the field against turn 1, like the rest of the engine', () => {
        const q: Piece = { ...mkPiece('queen', 'white', 4, 5), passUsedOnTurn: 1 }
        const s = { ...mkBoard({ pieces: [q], ball: { pos: q.pos, holderId: q.id } }) } as BoardState
        delete (s as Partial<BoardState>).turnNumber
        expect(hasPassedThisTurn(q, s)).toBe(true)
    })

    it('records the pass with the current turn number on the passer only', () => {
        const q = mkPiece('queen', 'white', 1, 5)
        const r = mkPiece('rook', 'white', 1, 8)
        const s = mkBoard({ pieces: [q, r], ball: { pos: q.pos, holderId: q.id }, turnNumber: 12 })
        const st = applyPass(s, r.pos).boardState
        expect(byId(st, q.id).passUsedOnTurn).toBe(12)
        expect(byId(st, r.id).passUsedOnTurn).toBeUndefined()
        expect(byId(st, r.id).pos).toEqual(pos(1, 8))
    })
})
