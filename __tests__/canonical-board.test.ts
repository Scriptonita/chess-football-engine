import { describe, it, expect } from 'vitest'
import { canonicalBoardState, sameBoardState } from '../src/canonical-board'
import { getInitialBoardState } from '../src/initial-board'
import { applyMove } from '../src/game-engine'
import { getValidMoves } from '../src/game-logic'
import type { BoardState, MoveHistoryEntry } from '../src/types/game'

// Moved from the webapp's lib/match-moves.ts (Story 8.5): the canonical equality of
// boards that the turn player, the match ledger and reconciliation share.
const entry = (over: Partial<MoveHistoryEntry> = {}): MoveHistoryEntry => ({
  type: 'move',
  pieceType: 'rook',
  pieceSide: 'white',
  from: { x: 0, y: 0 },
  to: { x: 0, y: 1 },
  at: 1,
  turnNumber: 1,
  ...over,
} as MoveHistoryEntry)

const withHistory = (history: MoveHistoryEntry[]): BoardState =>
  ({ ...getInitialBoardState('white'), moveHistory: history }) as BoardState

describe('canonicalBoardState', () => {
  it('does not depend on the key order of the engine objects', () => {
    const a = getInitialBoardState('white')
    // Same state, keys rebuilt in a different order.
    const b = JSON.parse(JSON.stringify({ turn: a.turn, ball: a.ball, pieces: a.pieces, score: a.score, actionPoints: a.actionPoints, maxActionPoints: a.maxActionPoints, turnNumber: a.turnNumber }))
    expect(canonicalBoardState(b as BoardState)).toBe(canonicalBoardState(a))
  })

  it('does not depend on the order pieces happen to be stored in', () => {
    const a = getInitialBoardState('white')
    const shuffled = { ...a, pieces: [...a.pieces].reverse() } as BoardState
    expect(canonicalBoardState(shuffled)).toBe(canonicalBoardState(a))
  })

  it('excludes the move history — the hash describes the position, not the ledger', () => {
    const a = getInitialBoardState('white')
    const b = withHistory([entry()])
    expect(canonicalBoardState(b)).toBe(canonicalBoardState(a))
  })

  it('ignores a pass record that is not current, so older clients hash the same board alike', () => {
    const a = { ...getInitialBoardState('white'), turnNumber: 5 } as BoardState
    const stale = { ...a, pieces: a.pieces.map((p, i) => i === 0 ? { ...p, passUsedOnTurn: 3 } : p) } as BoardState
    expect(canonicalBoardState(stale)).toBe(canonicalBoardState(a))
  })

  it('includes a current pass record: a piece that already passed is a different position', () => {
    const a = { ...getInitialBoardState('white'), turnNumber: 5 } as BoardState
    const passed = { ...a, pieces: a.pieces.map((p, i) => i === 0 ? { ...p, passUsedOnTurn: 5 } : p) } as BoardState
    expect(canonicalBoardState(passed)).not.toBe(canonicalBoardState(a))
  })

  it('puts the pass marker on the row of the piece that passed, and tells two passers apart', () => {
    const a = { ...getInitialBoardState('white'), turnNumber: 5 } as BoardState
    const mark = (id: string, b: BoardState) => ({ ...b, pieces: b.pieces.map(p => p.id === id ? { ...p, passUsedOnTurn: 5 } : p) }) as BoardState
    const q = 'white_queen_4_5', r = 'white_rook_0_1'
    const rows = JSON.parse(canonicalBoardState(mark(q, a)))[0] as unknown[][]
    expect(rows.find(row => row[0] === q)).toContain('passed')
    expect(rows.filter(row => row.includes('passed'))).toHaveLength(1)
    expect(canonicalBoardState(mark(q, a))).not.toBe(canonicalBoardState(mark(r, a)))
  })

  it('reads a pass record without turnNumber against turn 1, like the engine', () => {
    const a = getInitialBoardState('white') as Partial<BoardState>
    delete a.turnNumber
    const passed = { ...a, pieces: a.pieces!.map((p, i) => i === 0 ? { ...p, passUsedOnTurn: 1 } : p) } as BoardState
    expect(canonicalBoardState(passed)).not.toBe(canonicalBoardState(a as BoardState))
  })

  it('keeps the hash of a board without passes unchanged from the previous format', () => {
    const a = getInitialBoardState('white')
    const legacy = JSON.stringify([
      [...a.pieces].sort((x, y) => (x.id < y.id ? -1 : 1)).map(p => [p.id, p.type, p.side, p.pos.x, p.pos.y, p.hasMovedThisTurn ? 1 : 0]),
      [a.ball.pos.x, a.ball.pos.y, a.ball.holderId ?? null],
      [a.score.white, a.score.black],
      a.turn, a.actionPoints, a.maxActionPoints ?? null, a.turnNumber ?? null, a.kingMustRelease ?? null,
    ])
    expect(canonicalBoardState(a)).toBe(legacy)
  })

  it('changes when a piece moves', () => {
    const a = getInitialBoardState('white')
    const moved = { ...a, pieces: a.pieces.map((p, i) => i === 0 ? { ...p, pos: { x: 8, y: 8 } } : p) } as BoardState
    expect(canonicalBoardState(moved)).not.toBe(canonicalBoardState(a))
  })
})

describe('sameBoardState', () => {
  it('says two boards are the same position whatever their history times', () => {
    const a = getInitialBoardState('white')
    const rook = a.pieces.find(p => p.side === 'white' && p.type === 'rook')!
    const to = getValidMoves(rook, a)[0]!
    const first = applyMove(a, rook.id, to, 1).boardState
    const replayed = applyMove(a, rook.id, to, 99).boardState
    expect(first.moveHistory[0].at).not.toBe(replayed.moveHistory[0].at)
    expect(sameBoardState(first, replayed)).toBe(true)
    expect(sameBoardState(first, a)).toBe(false)
  })
})
