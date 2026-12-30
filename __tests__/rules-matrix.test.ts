// Clause-by-clause check of the canonical rules (chess.football/rules/es.md).
//
// Each describe is one section of the spec. Each clause id (R2.4, R9a.3…) has a
// positive case (what the rule allows) and a negative case (what it forbids or what
// stays unchanged); the rules matrix in chess-football-docs/_bmad-output/test-artifacts/
// maps the ids to the spec and to the other surfaces, and says why a side is missing.
// A case titled "observed:" pins current behaviour that the matrix records as a
// discrepancy: green there means "unchanged", not "compliant", so a rules decision
// shows up as a failing test. Positive pass cases go through legalPass, which first
// checks the destination is one getValidPasses offers (applyPass doesn't validate it).

import { describe, it, expect } from 'vitest'
import { applyEndTurn, applyMove, applyPass } from '../src/game-engine'
import { getValidMoves, getValidPasses, isInOwnArea, checkGoal, hasPassedThisTurn } from '../src/game-logic'
import { getInitialBoardState } from '../src/initial-board'
import { resolveGoal } from '../src/goal-transition'
import { runBotTurn } from '../src/bot-turn-core'
import type { BoardState, Piece, Position } from '../src/types/game'
import { mkBoard, mkPiece, pos } from './helpers'

const has = (list: Position[], p: Position) => list.some(q => q.x === p.x && q.y === p.y)
const byId = (s: BoardState, id: string): Piece => s.pieces.find(p => p.id === id)!
const holding = (piece: Piece, extra: Piece[] = [], over: Partial<BoardState> = {}) =>
    mkBoard({ pieces: [piece, ...extra], ball: { pos: piece.pos, holderId: piece.id }, ...over })
const legalPass = (s: BoardState, to: Position) => {
    expect(has(getValidPasses(byId(s, s.ball.holderId!), s), to), `pass to ${to.x},${to.y} is offered`).toBe(true)
    return applyPass(s, to)
}

describe('§1 · action points', () => {
    it('R1.1 + a kickoff carries the configured AP, 1 to 5', () => {
        for (const ap of [1, 2, 3, 4, 5]) {
            const b = getInitialBoardState('white', { white: 0, black: 0 }, ap)
            expect(b.actionPoints).toBe(ap)
            expect(b.maxActionPoints).toBe(ap)
        }
    })

    it('R1.1 − observed: the engine does not bound AP; apps validate the setting', () => {
        expect(getInitialBoardState('white', { white: 0, black: 0 }, 9).actionPoints).toBe(9)
    })
})

describe('§2 · board and areas', () => {
    it('R2.1 + the board is 9 × 12: a rook on A3 reaches I3, A1 and A12', () => {
        const r = mkPiece('rook', 'white', 0, 2)
        const m = getValidMoves(r, mkBoard({ pieces: [r] }))
        expect(has(m, pos(8, 2))).toBe(true)
        expect(has(m, pos(0, 0))).toBe(true)
        expect(has(m, pos(0, 11))).toBe(true)
    })

    it('R2.1 − no destination leaves the board', () => {
        const q = mkPiece('queen', 'white', 8, 11)
        const m = getValidMoves(q, mkBoard({ pieces: [q] }))
        expect(m.every(p => p.x >= 0 && p.x < 9 && p.y >= 0 && p.y < 12)).toBe(true)
    })

    it('R2.2 + white area is C–G × 1–2 and black area C–G × 11–12', () => {
        for (const p of [pos(2, 0), pos(6, 1)]) expect(isInOwnArea(p, 'white')).toBe(true)
        for (const p of [pos(2, 10), pos(6, 11)]) expect(isInOwnArea(p, 'black')).toBe(true)
    })

    it('R2.2 − B1, H2 and C3 are outside the white area', () => {
        for (const p of [pos(1, 0), pos(7, 1), pos(2, 2)]) expect(isInOwnArea(p, 'white')).toBe(false)
    })

    it('R2.3 + the king moves inside its area', () => {
        const k = mkPiece('king', 'white', 4, 1)
        expect(has(getValidMoves(k, mkBoard({ pieces: [k] })), pos(3, 1))).toBe(true)
    })

    it('R2.3 − the king cannot leave its area, not even carrying the ball', () => {
        const k = mkPiece('king', 'white', 4, 1)
        expect(has(getValidMoves(k, holding(k)), pos(4, 2))).toBe(false)
    })

    it('R2.4 + a rook stops in front of its own area', () => {
        const r = mkPiece('rook', 'white', 4, 5)
        expect(has(getValidMoves(r, mkBoard({ pieces: [r] })), pos(4, 2))).toBe(true)
    })

    it('R2.4 − no piece but the king enters its own area', () => {
        for (const type of ['queen', 'rook', 'bishop', 'knight'] as const) {
            const p = mkPiece(type, 'white', 4, 3)
            const m = getValidMoves(p, mkBoard({ pieces: [p] }))
            expect(m.some(d => isInOwnArea(d, 'white')), type).toBe(false)
        }
    })

    it('R2.4 − observed (D8): a linear piece crosses its own area without stopping in it', () => {
        const r = mkPiece('rook', 'white', 1, 0)        // B1, outside the area
        const m = getValidMoves(r, mkBoard({ pieces: [r] }))
        expect(has(m, pos(7, 0))).toBe(true)            // H1, past C1–G1
        expect(m.some(d => isInOwnArea(d, 'white'))).toBe(false)
    })

    it('R2.5 + rival pieces enter the other area freely', () => {
        const r = mkPiece('rook', 'white', 4, 8)
        expect(has(getValidMoves(r, mkBoard({ pieces: [r] })), pos(4, 10))).toBe(true)
    })

    it('R2.5 − the same square is closed to the area owner', () => {
        const r = mkPiece('rook', 'black', 4, 8)
        expect(has(getValidMoves(r, mkBoard({ pieces: [r], turn: 'black' })), pos(4, 10))).toBe(false)
    })

    it('R2.6 + only a pass reaches the rival king: that is a goal', () => {
        const q = mkPiece('queen', 'white', 4, 6)
        const k = mkPiece('king', 'black', 4, 10)
        expect(legalPass(holding(q, [k]), pos(4, 10)).goalScored).toBe(true)
    })

    it('R2.6 − no piece steps on the rival king, even when it holds the ball', () => {
        const q = mkPiece('queen', 'white', 4, 6)
        const k = mkPiece('king', 'black', 4, 10)
        const s = mkBoard({ pieces: [q, k], ball: { pos: k.pos, holderId: k.id } })
        expect(has(getValidMoves(q, s), pos(4, 10))).toBe(false)
    })
})

describe('§3 · pieces', () => {
    it('R3.1 + kickoff squares match the spec table, mirrored for black', () => {
        const b = getInitialBoardState('white')
        const at = (side: string, type: string) => b.pieces.filter(p => p.side === side && p.type === type).map(p => p.pos)
        expect(at('white', 'king')).toEqual([pos(4, 1)])                  // E2
        expect(at('white', 'queen')).toEqual([pos(4, 5)])                 // E6
        expect(at('white', 'rook')).toEqual([pos(0, 1), pos(8, 1)])       // A2, I2
        expect(at('white', 'bishop')).toEqual([pos(3, 2), pos(6, 4)])     // D3, G5
        expect(at('white', 'knight')).toEqual([pos(2, 4), pos(5, 2)])     // C5, F3
        const layout = (side: string) => b.pieces.filter(p => p.side === side)
            .map(p => `${p.type}@${p.pos.x},${side === 'black' ? 11 - p.pos.y : p.pos.y}`).sort()
        expect(layout('black')).toEqual(layout('white'))
    })

    it('R3.1 − eight pieces a side, exactly one king each', () => {
        const b = getInitialBoardState('black')
        for (const side of ['white', 'black'] as const) {
            expect(b.pieces.filter(p => p.side === side)).toHaveLength(8)
            expect(b.pieces.filter(p => p.side === side && p.type === 'king')).toHaveLength(1)
        }
    })

    it('R3.2 + each piece follows its pattern (bishop diagonal, knight L)', () => {
        const bi = mkPiece('bishop', 'white', 4, 5)
        const n = mkPiece('knight', 'white', 4, 5)
        expect(has(getValidMoves(bi, mkBoard({ pieces: [bi] })), pos(7, 8))).toBe(true)
        expect(has(getValidMoves(n, mkBoard({ pieces: [n] })), pos(5, 7))).toBe(true)
    })

    it('R3.2 − a bishop does not move straight and a knight does not move diagonally', () => {
        const bi = mkPiece('bishop', 'white', 4, 5)
        const n = mkPiece('knight', 'white', 4, 5)
        expect(has(getValidMoves(bi, mkBoard({ pieces: [bi] })), pos(4, 7))).toBe(false)
        expect(has(getValidMoves(n, mkBoard({ pieces: [n] })), pos(5, 6))).toBe(false)
    })

    it('R3.3 + the knight jumps over pieces', () => {
        const n = mkPiece('knight', 'white', 4, 5)
        const walls = [mkPiece('rook', 'white', 4, 6), mkPiece('rook', 'white', 5, 5), mkPiece('rook', 'black', 4, 7)]
        expect(has(getValidMoves(n, mkBoard({ pieces: [n, ...walls] })), pos(5, 7))).toBe(true)
    })

    it('R3.3 − linear pieces are blocked by any piece in their way', () => {
        const r = mkPiece('rook', 'white', 4, 5)
        const wall = mkPiece('bishop', 'black', 4, 7)
        const m = getValidMoves(r, mkBoard({ pieces: [r, wall] }))
        expect(has(m, pos(4, 6))).toBe(true)
        expect(has(m, pos(4, 8))).toBe(false)
    })

    it('R3.4 + a piece stops on the square before its teammate', () => {
        const r = mkPiece('rook', 'white', 4, 5)
        const mate = mkPiece('bishop', 'white', 4, 7)
        expect(has(getValidMoves(r, mkBoard({ pieces: [r, mate] })), pos(4, 6))).toBe(true)
    })

    it('R3.4 − no piece moves onto a square of its own side, not even its ball carrier', () => {
        const r = mkPiece('rook', 'white', 4, 5)
        const mate = mkPiece('bishop', 'white', 4, 7)
        expect(has(getValidMoves(r, mkBoard({ pieces: [r, mate] })), pos(4, 7))).toBe(false)
        // With the ball the square would look like a tackle; only the side check stops it.
        expect(has(getValidMoves(r, holding(mate, [r])), pos(4, 7))).toBe(false)
    })

    it('R3.5 + a rival square is reachable only when that rival holds the ball (tackle)', () => {
        const r = mkPiece('rook', 'white', 4, 5)
        const carrier = mkPiece('bishop', 'black', 4, 7)
        const s = mkBoard({ pieces: [r, carrier], ball: { pos: carrier.pos, holderId: carrier.id } })
        expect(has(getValidMoves(r, s), pos(4, 7))).toBe(true)
    })

    it('R3.5 − a rival without the ball blocks like any piece', () => {
        const r = mkPiece('rook', 'white', 4, 5)
        const rival = mkPiece('bishop', 'black', 4, 7)
        expect(has(getValidMoves(r, mkBoard({ pieces: [r, rival] })), pos(4, 7))).toBe(false)
    })
})

describe('§4 · turn structure', () => {
    it('R4.1 + the serving side has the turn and its queen holds the ball', () => {
        for (const side of ['white', 'black'] as const) {
            const b = getInitialBoardState(side)
            expect(b.turn).toBe(side)
            const holder = byId(b, b.ball.holderId!)
            expect([holder.type, holder.side]).toEqual(['queen', side])
        }
    })

    it('R4.1 − the other side neither has the turn nor the ball', () => {
        const b = getInitialBoardState('white')
        expect(b.turn).not.toBe('black')
        expect(byId(b, b.ball.holderId!).side).toBe('white')
        expect(b.pieces.filter(p => p.side === 'black').some(p => p.id === b.ball.holderId)).toBe(false)
    })

    it('R4.2 + every action costs 1 AP and the turn passes at 0', () => {
        const r = mkPiece('rook', 'white', 0, 5)
        let s = mkBoard({ pieces: [r], actionPoints: 2, maxActionPoints: 2 })
        s = applyMove(s, r.id, pos(0, 6)).boardState
        expect([s.turn, s.actionPoints]).toEqual(['white', 1])
        const r2 = mkPiece('rook', 'white', 8, 5)
        s = applyMove({ ...s, pieces: [...s.pieces, r2] }, r2.id, pos(8, 6)).boardState
        expect([s.turn, s.actionPoints]).toEqual(['black', 2])
    })

    it('R4.2 + a pass costs 1 AP too', () => {
        const q = mkPiece('queen', 'white', 4, 5)
        expect(legalPass(holding(q, [], { actionPoints: 3 }), pos(4, 8)).boardState.actionPoints).toBe(2)
    })

    it('R4.2 − with AP left the turn does not pass', () => {
        const r = mkPiece('rook', 'white', 0, 5)
        const s = applyMove(mkBoard({ pieces: [r], actionPoints: 2, maxActionPoints: 2 }), r.id, pos(0, 6)).boardState
        expect(s.turn).toBe('white')
    })

    it('R4.3 + a piece is marked as moved after its move', () => {
        const r = mkPiece('rook', 'white', 0, 5)
        const s = applyMove(mkBoard({ pieces: [r] }), r.id, pos(0, 7)).boardState
        expect(byId(s, r.id).hasMovedThisTurn).toBe(true)
    })

    it('R4.3 − a second move by the same piece is refused (bot turn gate)', () => {
        const r = mkPiece('rook', 'white', 0, 5)
        const s = mkBoard({ pieces: [r] })
        const t = runBotTurn({ play: () => [
            { type: 'move', pieceId: r.id, to: pos(0, 7) },
            { type: 'move', pieceId: r.id, to: pos(0, 9) },
        ] }, s, 'white', () => 1)
        expect(t.discarded.map(d => d.reason)).toEqual(['already_moved'])
    })

    it('R4.3 − observed: getValidMoves still lists moves for a piece that already moved', () => {
        const r = mkPiece('rook', 'white', 0, 5, true)
        expect(getValidMoves(r, mkBoard({ pieces: [r] })).length).toBeGreaterThan(0)
    })

    it('R4.4 + a carrier moves with the ball (conducting)', () => {
        const q = mkPiece('queen', 'white', 4, 5)
        const s = applyMove(holding(q), q.id, pos(4, 8)).boardState
        expect(s.ball).toEqual({ pos: pos(4, 8), holderId: q.id })
    })

    it('R4.4 − a piece without the ball leaves it with its holder', () => {
        const q = mkPiece('queen', 'white', 4, 5)
        const r = mkPiece('rook', 'white', 0, 5)
        const s = applyMove(holding(q, [r]), r.id, pos(0, 8)).boardState
        expect(s.ball).toEqual({ pos: pos(4, 5), holderId: q.id })
    })

    it('R4.5 + R4.5 − one pass per piece per turn (full battery in pass-once-per-turn.test.ts)', () => {
        const q = mkPiece('queen', 'white', 1, 5)
        const mate = mkPiece('rook', 'white', 1, 8)
        let s = applyPass(holding(q, [mate]), mate.pos).boardState
        s = applyPass(s, byId(s, q.id).pos).boardState
        expect(s.ball.holderId).toBe(q.id)
        expect(getValidPasses(byId(s, q.id), s)).toEqual([])
    })

    it('R4.6 + ending the turn hands it over with full AP and fresh allowances', () => {
        const r = mkPiece('rook', 'white', 0, 5, true)
        const s = applyEndTurn(mkBoard({ pieces: [{ ...r, passUsedOnTurn: 1 }], actionPoints: 3, maxActionPoints: 5 }))
        expect([s.turn, s.actionPoints, byId(s, r.id).hasMovedThisTurn]).toEqual(['black', 5, false])
        expect(hasPassedThisTurn(byId(s, r.id), s)).toBe(false)
    })

    it('R4.6 − within the turn, used allowances stay used', () => {
        const q = mkPiece('queen', 'white', 4, 5)
        let s = legalPass(holding(q, [], { actionPoints: 5 }), pos(4, 8)).boardState
        s = applyMove(s, q.id, pos(4, 6)).boardState
        expect([s.turn, byId(s, q.id).hasMovedThisTurn, hasPassedThisTurn(byId(s, q.id), s)]).toEqual(['white', true, true])
    })

    it('R4.7 + an interception ends the turn at once', () => {
        const r = mkPiece('rook', 'white', 0, 5)
        const rival = mkPiece('bishop', 'black', 0, 7)
        const out = applyPass(holding(r, [rival], { actionPoints: 5 }), pos(0, 9))
        expect([out.forcedTurnEnd, out.boardState.turn, out.boardState.ball.holderId]).toEqual([true, 'black', rival.id])
    })

    it('R4.7 + a goal ends the turn at once', () => {
        const q = mkPiece('queen', 'white', 4, 6)
        const k = mkPiece('king', 'black', 4, 10)
        const out = legalPass(holding(q, [k], { actionPoints: 5 }), pos(4, 10))
        expect([out.goalScored, out.forcedTurnEnd]).toEqual([true, true])
    })

    it('R4.7 − an ordinary pass keeps the turn', () => {
        const r = mkPiece('rook', 'white', 0, 5)
        const out = applyPass(holding(r, [], { actionPoints: 5 }), pos(0, 9))
        expect([out.forcedTurnEnd, out.boardState.turn]).toEqual([false, 'white'])
    })
})

describe('§5 · the ball', () => {
    it('R5.1 + a linear piece picks up a loose ball on its path', () => {
        const r = mkPiece('rook', 'white', 0, 3)
        const s = applyMove(mkBoard({ pieces: [r], ball: { pos: pos(0, 5), holderId: null } }), r.id, pos(0, 8)).boardState
        expect(s.ball).toEqual({ pos: pos(0, 8), holderId: r.id })
    })

    it('R5.1 − a knight does not pick up a ball it jumps over', () => {
        const n = mkPiece('knight', 'white', 4, 4)
        // E6 and F6 are both on the L; F6 is also on getPath's diagonal walk, so a knight
        // treated as linear would pick it up there.
        for (const ballAt of [pos(4, 5), pos(5, 5)]) {
            const s = applyMove(mkBoard({ pieces: [n], ball: { pos: ballAt, holderId: null } }), n.id, pos(5, 6)).boardState
            expect(s.ball.holderId, `${ballAt.x},${ballAt.y}`).toBeNull()
        }
    })

    it('R5.2 + any piece, the knight included, picks up the ball on its destination', () => {
        const n = mkPiece('knight', 'white', 4, 4)
        const s = applyMove(mkBoard({ pieces: [n], ball: { pos: pos(5, 6), holderId: null } }), n.id, pos(5, 6)).boardState
        expect(s.ball.holderId).toBe(n.id)
    })

    it('R5.2 − a ball off the path and off the destination stays loose', () => {
        const r = mkPiece('rook', 'white', 0, 3)
        const s = applyMove(mkBoard({ pieces: [r], ball: { pos: pos(1, 5), holderId: null } }), r.id, pos(0, 8)).boardState
        expect(s.ball).toEqual({ pos: pos(1, 5), holderId: null })
    })

    it('R5.3 + a tackle wins the ball and pushes the carrier right, then left, up, down', () => {
        const q = mkPiece('queen', 'white', 4, 3)
        const carrier = mkPiece('bishop', 'black', 4, 5)
        const s0 = mkBoard({ pieces: [q, carrier], ball: { pos: carrier.pos, holderId: carrier.id } })
        const right = applyMove(s0, q.id, pos(4, 5)).boardState
        expect(right.ball.holderId).toBe(q.id)
        expect(byId(right, carrier.id).pos).toEqual(pos(5, 5))
        const blockR = mkPiece('rook', 'black', 5, 5)
        const left = applyMove({ ...s0, pieces: [...s0.pieces, blockR] }, q.id, pos(4, 5)).boardState
        expect(byId(left, carrier.id).pos).toEqual(pos(3, 5))
        const blockL = mkPiece('rook', 'black', 3, 5)
        const up = applyMove({ ...s0, pieces: [...s0.pieces, blockR, blockL] }, q.id, pos(4, 5)).boardState
        expect(byId(up, carrier.id).pos).toEqual(pos(4, 6))
        // Queen from E3: E4 (down) is the square it crosses, free once it lands.
        const blockU = mkPiece('rook', 'black', 4, 6)
        const down = applyMove({ ...s0, pieces: [...s0.pieces, blockR, blockL, blockU] }, q.id, pos(4, 5)).boardState
        expect(byId(down, carrier.id).pos).toEqual(pos(4, 4))
    })

    it('R5.3 + the square the tackler just left counts as free', () => {
        const q = mkPiece('queen', 'white', 4, 4)
        const carrier = mkPiece('bishop', 'black', 4, 5)
        const walls = [mkPiece('rook', 'black', 5, 5), mkPiece('rook', 'black', 3, 5), mkPiece('rook', 'black', 4, 6)]
        const s = mkBoard({ pieces: [q, carrier, ...walls], ball: { pos: carrier.pos, holderId: carrier.id } })
        expect(has(getValidMoves(q, s), pos(4, 5))).toBe(true)
        expect(byId(applyMove(s, q.id, pos(4, 5)).boardState, carrier.id).pos).toEqual(pos(4, 4))
    })

    it('R5.3 − no tackle when the carrier has nowhere to go', () => {
        const n = mkPiece('knight', 'white', 2, 4)
        const carrier = mkPiece('bishop', 'black', 4, 5)
        const walls = [mkPiece('rook', 'black', 5, 5), mkPiece('rook', 'black', 3, 5), mkPiece('rook', 'black', 4, 6), mkPiece('rook', 'black', 4, 4)]
        const s = mkBoard({ pieces: [n, carrier, ...walls], ball: { pos: carrier.pos, holderId: carrier.id } })
        expect(has(getValidMoves(n, s), pos(4, 5))).toBe(false)
    })

    it('R5.4 − no tackle when the only free square is in the carrier\'s own area', () => {
        // White knight with the ball on D3; E3, C3 and D4 taken, D2 is in its area.
        const carrier = mkPiece('knight', 'white', 3, 2)
        const walls = [mkPiece('rook', 'white', 4, 2), mkPiece('rook', 'white', 2, 2), mkPiece('bishop', 'white', 3, 3)]
        const q = mkPiece('queen', 'black', 6, 5)
        const s = mkBoard({ pieces: [carrier, ...walls, q], ball: { pos: carrier.pos, holderId: carrier.id }, turn: 'black' })
        expect(has(getValidMoves(q, s), pos(3, 2))).toBe(false)
        // Any other square freed makes it legal again, and that is where the carrier goes.
        for (const wall of walls) {
            const freed = { ...s, pieces: s.pieces.filter(p => p.id !== wall.id) }
            expect(has(getValidMoves(q, freed), pos(3, 2)), wall.type).toBe(true)
            expect(byId(applyMove(freed, q.id, pos(3, 2)).boardState, carrier.id).pos).toEqual(wall.pos)
        }
    })

    it('R5.4 − no tackle on a black carrier either, when only its own area is free', () => {
        // D10 with E10, C10 and D9 taken: only D11, in the black area, is left.
        const carrier = mkPiece('knight', 'black', 3, 9)
        const walls = [mkPiece('rook', 'black', 4, 9), mkPiece('rook', 'black', 2, 9), mkPiece('bishop', 'black', 3, 8)]
        const q = mkPiece('queen', 'white', 6, 6)
        const s = mkBoard({ pieces: [carrier, ...walls, q], ball: { pos: carrier.pos, holderId: carrier.id } })
        expect(has(getValidMoves(q, s), pos(3, 9))).toBe(false)
    })

    it('R5.4 − the square the tackler has just left is not free either when it is in the carrier\'s own area', () => {
        const carrier = mkPiece('knight', 'black', 3, 9)
        const walls = [mkPiece('rook', 'black', 4, 9), mkPiece('rook', 'black', 2, 9), mkPiece('bishop', 'black', 3, 8)]
        const q = mkPiece('queen', 'white', 3, 10)                  // D11, in the black area
        const s = mkBoard({ pieces: [carrier, ...walls, q], ball: { pos: carrier.pos, holderId: carrier.id } })
        expect(has(getValidMoves(q, s), pos(3, 9))).toBe(false)
        // Mirror: white carrier on D3, black queen coming from D2.
        const white = mkPiece('knight', 'white', 3, 2)
        const whiteWalls = [mkPiece('rook', 'white', 4, 2), mkPiece('rook', 'white', 2, 2), mkPiece('bishop', 'white', 3, 3)]
        const bq = mkPiece('queen', 'black', 3, 1)
        const m = mkBoard({ pieces: [white, ...whiteWalls, bq], ball: { pos: white.pos, holderId: white.id }, turn: 'black' })
        expect(has(getValidMoves(bq, m), pos(3, 2))).toBe(false)
    })

    it('R5.4 + a black carrier with E10 and C10 taken skips its own area and goes down', () => {
        // "Up" is row + 1 for both sides, so for black it points at its own area.
        const carrier = mkPiece('knight', 'black', 3, 9)            // D10
        const walls = [mkPiece('rook', 'black', 4, 9), mkPiece('rook', 'black', 2, 9)]
        const q = mkPiece('queen', 'white', 3, 5)
        const s = mkBoard({ pieces: [carrier, ...walls, q], ball: { pos: carrier.pos, holderId: carrier.id } })
        expect(has(getValidMoves(q, s), pos(3, 9))).toBe(true)
        expect(byId(applyMove(s, q.id, pos(3, 9)).boardState, carrier.id).pos).toEqual(pos(3, 8))
    })

    it('R5.4 + the rival area is no obstacle: a carrier can be pushed into it', () => {
        const carrier = mkPiece('knight', 'white', 3, 9)            // D10, next to the black area
        const walls = [mkPiece('rook', 'black', 4, 9), mkPiece('rook', 'black', 2, 9)]
        const q = mkPiece('queen', 'black', 3, 5)
        const s = mkBoard({ pieces: [carrier, ...walls, q], ball: { pos: carrier.pos, holderId: carrier.id }, turn: 'black' })
        expect(has(getValidMoves(q, s), pos(3, 9))).toBe(true)
        expect(byId(applyMove(s, q.id, pos(3, 9)).boardState, carrier.id).pos).toEqual(pos(3, 10))
    })

    it('R5.4 + every tackle offered leaves the carrier on a free square outside its own area, and none is missing', () => {
        // Every square a carrier can stand on, both sides, with every set of taken neighbours.
        const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
        let offered = 0
        for (const side of ['white', 'black'] as const) for (let x = 0; x < 9; x++) for (let y = 0; y < 12; y++) {
            if (isInOwnArea(pos(x, y), side)) continue
            const inside = sides.map(([dx, dy]) => pos(x + dx, y + dy)).filter(n => n.x >= 0 && n.x < 9 && n.y >= 0 && n.y < 12)
            const jump = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]].map(([dx, dy]) => pos(x + dx, y + dy))
                .find(n => n.x >= 0 && n.x < 9 && n.y >= 0 && n.y < 12)!
            for (let taken = 0; taken < 1 << inside.length; taken++) {
                const carrier = mkPiece('bishop', side, x, y)
                const tackler = mkPiece('knight', side === 'white' ? 'black' : 'white', jump.x, jump.y)
                const walls = inside.filter((_, i) => taken & (1 << i)).map(n => mkPiece('rook', side, n.x, n.y))
                const s = mkBoard({ pieces: [carrier, tackler, ...walls], ball: { pos: carrier.pos, holderId: carrier.id }, turn: tackler.side })
                const open = inside.filter((n, i) => !(taken & (1 << i)) && !isInOwnArea(n, side))
                // A tackler never enters its own area, whatever the carrier has around.
                const legal = open.length > 0 && !isInOwnArea(carrier.pos, tackler.side)
                expect(has(getValidMoves(tackler, s), carrier.pos), `${side} ${x},${y} ${taken}`).toBe(legal)
                if (!legal) continue
                offered++
                expect(byId(applyMove(s, tackler.id, carrier.pos).boardState, carrier.id).pos).toEqual(open[0])
            }
        }
        expect(offered).toBe(2142)
    })

    it('R5.4 − observed (D10): applyMove does not gate a tackle with no free square; callers use getValidMoves', () => {
        const n = mkPiece('knight', 'white', 2, 4)
        const carrier = mkPiece('bishop', 'black', 4, 5)
        const walls = [mkPiece('rook', 'black', 5, 5), mkPiece('rook', 'black', 3, 5), mkPiece('rook', 'black', 4, 6), mkPiece('rook', 'black', 4, 4)]
        const s = mkBoard({ pieces: [n, carrier, ...walls], ball: { pos: carrier.pos, holderId: carrier.id } })
        const after = applyMove(s, n.id, pos(4, 5)).boardState
        expect(byId(after, carrier.id).pos).toEqual(byId(after, n.id).pos)
    })

    it('R5.5 + the king conducts the ball inside its area', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const s = applyMove(holding(k), k.id, pos(5, 1)).boardState
        expect(s.ball).toEqual({ pos: pos(5, 1), holderId: k.id })
    })

    it('R5.6 + a pass flies over own pieces and the passer stays put', () => {
        const r = mkPiece('rook', 'white', 0, 3)
        const mate = mkPiece('bishop', 'white', 0, 5)
        const out = legalPass(holding(r, [mate]), pos(0, 8))
        expect(out.boardState.ball).toEqual({ pos: pos(0, 8), holderId: null })
        expect(byId(out.boardState, r.id).pos).toEqual(pos(0, 3))
    })

    it('R5.6 − pass destinations follow the piece pattern only', () => {
        const r = mkPiece('rook', 'white', 0, 3)
        expect(has(getValidPasses(r, holding(r)), pos(1, 4))).toBe(false)
    })

    it('R5.7 + the closest rival on a linear pass intercepts', () => {
        const r = mkPiece('rook', 'white', 0, 3)
        const near = mkPiece('bishop', 'black', 0, 5)
        const far = mkPiece('knight', 'black', 0, 7)
        expect(legalPass(holding(r, [near, far]), pos(0, 9)).boardState.ball.holderId).toBe(near.id)
    })

    it('R5.7 − a knight pass cannot be intercepted', () => {
        const n = mkPiece('knight', 'white', 4, 4)
        const around = [mkPiece('rook', 'black', 4, 5), mkPiece('rook', 'black', 5, 5)]
        const out = legalPass(holding(n, around), pos(5, 6))
        expect([out.forcedTurnEnd, out.boardState.ball]).toEqual([false, { pos: pos(5, 6), holderId: null }])
    })

    it('R5.7 − observed (D9): a knight pass onto a rival (not the king) is taken by that rival', () => {
        const n = mkPiece('knight', 'white', 4, 4)
        const rival = mkPiece('rook', 'black', 5, 6)
        const out = legalPass(holding(n, [rival]), pos(5, 6))
        expect([out.forcedTurnEnd, out.boardState.ball.holderId]).toEqual([true, rival.id])
    })

    it('R5.8 + ending the turn with the ball in the rival area is offside: the rival king gets it', () => {
        const r = mkPiece('rook', 'white', 4, 10)
        const k = mkPiece('king', 'black', 6, 11)
        const s = applyEndTurn(holding(r, [k]))
        expect(s.ball).toEqual({ pos: pos(6, 11), holderId: k.id })
        expect(s.lastMove?.type).toBe('offside')
    })

    it('R5.8 + running out of AP inside the rival area is offside too', () => {
        const r = mkPiece('rook', 'white', 4, 7)
        const k = mkPiece('king', 'black', 6, 11)
        const s = applyMove(holding(r, [k], { actionPoints: 1 }), r.id, pos(4, 10)).boardState
        expect([s.turn, s.ball.holderId, s.lastMove?.type]).toEqual(['black', k.id, 'offside'])
    })

    it('R5.8 − no offside just outside the area', () => {
        // The king exemption can't be reached in play (a king never leaves its own
        // area), so it has no case here; the matrix says so.
        for (const at of [pos(4, 9), pos(1, 10), pos(7, 11)]) {
            const r = mkPiece('rook', 'white', at.x, at.y)
            const k = mkPiece('king', 'black', 4, 11)
            const s = applyEndTurn(holding(r, [k]))
            expect([s.ball.holderId, s.lastMove?.type], `${at.x},${at.y}`).toEqual([r.id, undefined])
        }
    })
})

describe('§6 · goals', () => {
    it('R6.1 + a linear pass aimed past the king stops on it: goal', () => {
        const r = mkPiece('rook', 'white', 4, 5)
        const k = mkPiece('king', 'black', 4, 10)
        const out = legalPass(holding(r, [k]), pos(4, 11))
        expect(out.goalScored).toBe(true)
        expect(out.boardState.ball).toEqual({ pos: pos(4, 10), holderId: null })
        expect(checkGoal(out.boardState)).toBe('white')
    })

    it('R6.1 − a rival before the king intercepts: no goal', () => {
        const r = mkPiece('rook', 'white', 4, 5)
        const k = mkPiece('king', 'black', 4, 10)
        const wall = mkPiece('bishop', 'black', 4, 8)
        expect(applyPass(holding(r, [k, wall]), pos(4, 11)).goalScored).toBe(false)
    })

    it('R6.2 + a knight scores only on the exact king square', () => {
        const n = mkPiece('knight', 'white', 3, 8)
        const k = mkPiece('king', 'black', 4, 10)
        expect(legalPass(holding(n, [k]), pos(4, 10)).goalScored).toBe(true)
    })

    it('R6.2 − a knight pass next to the king is not a goal', () => {
        const n = mkPiece('knight', 'white', 3, 8)
        const k = mkPiece('king', 'black', 4, 10)
        expect(applyPass(holding(n, [k]), pos(5, 9)).goalScored).toBe(false)
    })
})

describe('§7–8 · after a goal and end of match', () => {
    const scored = (target: number, score = { white: 0, black: 0 }) => {
        const q = mkPiece('queen', 'white', 4, 5)
        const k = mkPiece('king', 'black', 4, 10)
        const s = applyPass(holding(q, [k], { score, maxActionPoints: 3 }), pos(4, 10)).boardState
        return resolveGoal(s, target)!
    }

    it('R7.1 + the score goes up, the board resets and the conceding side serves first', () => {
        const t = scored(3)
        expect(t.status).toBe('kickoff')
        expect(t.boardState.score).toEqual({ white: 1, black: 0 })
        expect(t.boardState.turn).toBe('black')
        expect(byId(t.boardState, t.boardState.ball.holderId!).type).toBe('queen')
        expect(t.boardState.actionPoints).toBe(3)
        const kickoff = getInitialBoardState('black', { white: 1, black: 0 }, 3)
        const layout = (b: BoardState) => b.pieces.map(p => `${p.side}:${p.type}@${p.pos.x},${p.pos.y}`).sort()
        expect(layout(t.boardState)).toEqual(layout(kickoff))
        expect(byId(t.boardState, t.boardState.ball.holderId!).side).toBe('black')
    })

    it('R7.1 − the scoring side does not serve next', () => {
        const t = scored(3)
        expect(t.boardState.turn).not.toBe('white')
        expect(byId(t.boardState, t.boardState.ball.holderId!).side).not.toBe('white')
    })

    it('R8.1 + reaching the target ends the match with that side as winner', () => {
        const t = scored(3, { white: 2, black: 1 })
        expect([t.status, t.scorer, t.boardState.score]).toEqual(['finished', 'white', { white: 3, black: 1 }])
    })

    it('R8.1 − below the target the match goes on', () => {
        expect(scored(3, { white: 1, black: 2 }).status).toBe('kickoff')
    })

    it('R8.1 − the target must be 1 to 10', () => {
        expect(() => scored(0)).toThrow(RangeError)
        expect(() => scored(11)).toThrow(RangeError)
    })
})

describe('§9 · king rules', () => {
    it('R9a.1 + a king that ends its turn with the ball must release it next turn', () => {
        const k = mkPiece('king', 'white', 4, 1)
        expect(applyEndTurn(holding(k)).kingMustRelease).toBe('white')
    })

    it('R9a.1 − a king that ends its turn without the ball gets no warning', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const r = mkPiece('rook', 'white', 0, 5)
        expect(applyEndTurn(holding(r, [k])).kingMustRelease).toBeUndefined()
    })

    it('R9a.2 + if it still holds it at the end of that turn, the ball is dropped next to it', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const s = applyEndTurn(holding(k, [], { kingMustRelease: 'white' }))
        expect(s.ball.holderId).toBeNull()
        expect(Math.max(Math.abs(s.ball.pos.x - 4), Math.abs(s.ball.pos.y - 1))).toBe(1)
        expect(s.pieces.some(p => p.pos.x === s.ball.pos.x && p.pos.y === s.ball.pos.y)).toBe(false)
        expect(s.keeperBlockedId).toBe(k.id)
        expect(s.kingMustRelease).toBeUndefined()
    })

    it('R9a.2 − a warned king that ends the turn without the ball drops nothing and the warning goes', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const r = mkPiece('rook', 'white', 0, 5)
        const s = applyEndTurn(holding(r, [k], { kingMustRelease: 'white' }))
        expect([s.ball.holderId, s.kingMustRelease, s.keeperBlockedId]).toEqual([r.id, undefined, undefined])
    })

    it('R9a.2 − observed (D3): a king that already passed and picks up the ball again keeps it and is warned', () => {
        // The E2 king passes to the empty F2 and steps onto the loose ball there.
        const k = mkPiece('king', 'white', 4, 1)
        let s = legalPass(holding(k, [], { actionPoints: 5 }), pos(5, 1)).boardState
        expect(s.ball).toEqual({ pos: pos(5, 1), holderId: null })
        s = applyMove(s, k.id, pos(5, 1)).boardState
        expect(s.ball.holderId).toBe(k.id)
        expect(getValidPasses(byId(s, k.id), s)).toEqual([])
        expect(applyPass(s, pos(5, 2)).rejected).toBe('already_passed')
        const next = applyEndTurn(s)
        expect([next.ball.holderId, next.kingMustRelease]).toEqual([k.id, 'white'])
        // Allowances reset with the turn, so on its next turn the king can pass in time.
        expect(getValidPasses(byId(next, k.id), next).length).toBeGreaterThan(0)
    })

    it('R9a.3 + the drop tries orthogonal squares before diagonals', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const walls = [mkPiece('rook', 'white', 4, 2), mkPiece('rook', 'white', 4, 0), mkPiece('rook', 'white', 5, 1)]
        const s = applyEndTurn(holding(k, walls, { kingMustRelease: 'white' }))
        expect(s.ball.pos).toEqual(pos(3, 1))               // D2, the last free orthogonal
    })

    it('R9a.3 − with every orthogonal taken, the ball goes to a diagonal', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const walls = [pos(4, 2), pos(4, 0), pos(5, 1), pos(3, 1)].map(p => mkPiece('rook', 'white', p.x, p.y))
        const s = applyEndTurn(holding(k, walls, { kingMustRelease: 'white' }))
        expect(Math.abs(s.ball.pos.x - 4)).toBe(1)
        expect(Math.abs(s.ball.pos.y - 1)).toBe(1)
        expect(s.ball.holderId).toBeNull()
    })

    it('R9a.3 − observed (D11): fully surrounded, the ball is left loose on the king square', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const around = [[3, 0], [4, 0], [5, 0], [3, 1], [5, 1], [3, 2], [4, 2], [5, 2]]
            .map(([x, y]) => mkPiece('rook', 'white', x, y))
        const s = applyEndTurn(holding(k, around, { kingMustRelease: 'white' }))
        expect(s.ball).toEqual({ pos: pos(4, 1), holderId: null })
    })

    it('R9a.4 + with the warning on, the move that leaves 1 AP ends the turn and drops the ball', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const r = mkPiece('rook', 'white', 0, 5)
        const s = applyMove(holding(k, [r], { kingMustRelease: 'white', actionPoints: 2 }), r.id, pos(0, 6)).boardState
        expect(s.turn).toBe('black')
        expect(s.ball.holderId).toBeNull()
    })

    it('R9a.4 − without the warning, the move that leaves 1 AP keeps the turn', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const r = mkPiece('rook', 'white', 0, 5)
        const s = applyMove(holding(k, [r], { actionPoints: 2 }), r.id, pos(0, 6)).boardState
        expect([s.turn, s.actionPoints, s.ball.holderId]).toEqual(['white', 1, k.id])
    })

    it('R9a.5 + a king that passes in time clears the warning', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const s = legalPass(holding(k, [], { kingMustRelease: 'white' }), pos(4, 2)).boardState
        expect(s.kingMustRelease).toBeUndefined()
    })

    it('R9b.1 + without the block, a teammate can pass to its king', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const mate = mkPiece('rook', 'white', 4, 4)
        const s = holding(mate, [k])
        expect(has(getValidPasses(mate, s), pos(4, 1))).toBe(true)
    })

    it('R9b.1 − after the king passes, teammates cannot pass back to it', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const mate = mkPiece('rook', 'white', 4, 2)
        let s = applyPass(holding(k, [mate]), mate.pos).boardState
        s = { ...s, pieces: s.pieces.map(p => p.id === mate.id ? { ...p, pos: pos(4, 4) } : p), ball: { pos: pos(4, 4), holderId: mate.id } }
        expect(has(getValidPasses(byId(s, mate.id), s), pos(4, 1))).toBe(false)
    })

    it('R9b.2 + a rival touch lifts the block: interception', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const r = mkPiece('rook', 'white', 0, 5)
        const rival = mkPiece('bishop', 'black', 0, 7)
        const s = legalPass(holding(r, [k, rival], { keeperBlockedId: k.id }), pos(0, 9)).boardState
        expect(s.keeperBlockedId).toBeUndefined()
    })

    it('R9b.2 + a rival touch lifts the block: tackle', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const carrier = mkPiece('rook', 'white', 4, 6)
        const q = mkPiece('queen', 'black', 4, 8)
        const s0 = mkBoard({ pieces: [k, carrier, q], ball: { pos: carrier.pos, holderId: carrier.id }, turn: 'black', keeperBlockedId: k.id })
        expect(has(getValidMoves(q, s0), carrier.pos)).toBe(true)
        expect(applyMove(s0, q.id, carrier.pos).boardState.keeperBlockedId).toBeUndefined()
    })

    it('R9b.2 + a goal ends the block: the kickoff board has none', () => {
        // applyPass keeps the id on the goal board (the touched piece is the blocked
        // king itself); the restart is what clears it (D5).
        const k = mkPiece('king', 'white', 4, 1)
        const q = mkPiece('queen', 'black', 4, 5)
        const s0 = holding(q, [k], { turn: 'black', keeperBlockedId: k.id })
        const out = legalPass(s0, pos(4, 1))
        expect(out.goalScored).toBe(true)
        expect(resolveGoal(out.boardState, 3)!.boardState.keeperBlockedId).toBeUndefined()
    })

    it('R9b.2 + observed (D5): a rival picking up the loose ball and offside lift it too', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const br = mkPiece('rook', 'black', 0, 3)
        const loose = mkBoard({ pieces: [k, br], ball: { pos: pos(0, 5), holderId: null }, turn: 'black', keeperBlockedId: k.id })
        expect(applyMove(loose, br.id, pos(0, 8)).boardState.keeperBlockedId).toBeUndefined()
        const wr = mkPiece('rook', 'white', 4, 10)
        const bk = mkPiece('king', 'black', 6, 11)
        expect(applyEndTurn(holding(wr, [k, bk], { keeperBlockedId: k.id })).keeperBlockedId).toBeUndefined()
    })

    it('R9b.2 − an own touch keeps the block', () => {
        const k = mkPiece('king', 'white', 4, 1)
        const r = mkPiece('rook', 'white', 0, 5)
        const mate = mkPiece('bishop', 'white', 0, 7)
        const s = applyPass(holding(r, [k, mate], { keeperBlockedId: k.id }), mate.pos).boardState
        expect(s.keeperBlockedId).toBe(k.id)
    })
})
