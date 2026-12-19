import { describe, it, expect } from 'vitest'
import { playBotTurn } from '../src/bot-turn'
import { runBotTurn } from '../src/bot-turn-core'
import { resolveGoal } from '../src/goal-transition'
import { CHAMPIONSHIP_ROSTER, STARTER_BOT, __internals } from '../src/bot-engine'
import { runMatch } from '../scripts/self-play/harness'
import { createScript } from '../scripts/registry'
import type { BoardState, Side } from '../src/types/game'
import type { BotAction } from '../src/types/bot'
import { mkBoard, mkPiece, resetIdCounter } from './helpers'
import { CLOCK, sq, start, directShot, mv } from './bot-helpers'

const scripted = (actions: BotAction[]) => ({ play: () => actions })
const pieceOn = (s: BoardState, name: string) => {
    const p = sq(name)
    return s.pieces.find((q) => q.pos.x === p.x && q.pos.y === p.y)!
}

function expectParity(bot: { play: (b: BoardState, s: Side) => BotAction[] }, board: BoardState) {
    const core = runBotTurn(bot, board, board.turn, CLOCK)
    const pub = playBotTurn(bot, board, board.turn, CLOCK)
    expect(core.states).toEqual(pub.states)
    expect(core.closedByEndTurn).toBe(pub.closedByEndTurn)
    expect(core.goalScored).toBe(pub.goalScored)
    return core
}

describe('lab turn executor matches playBotTurn', () => {
    it('drops a second move of the same rook as already_moved', () => {
        const s = start()
        const rook = pieceOn(s, 'A2')
        const r = expectParity(scripted([
            { type: 'move', pieceId: rook.id, to: sq('B2') },
            { type: 'move', pieceId: rook.id, to: sq('B8') },
        ]), s)
        expect(r.discarded.map((d) => d.reason)).toEqual(['already_moved'])
        expect(r.end).toBe('plan_exhausted')
    })

    it('drops a rival piece and a pass by a piece without the ball', () => {
        const s = start()
        const r = expectParity(scripted([
            { type: 'move', pieceId: pieceOn(s, 'A11').id, to: sq('A9') },
            { type: 'pass', pieceId: pieceOn(s, 'C5').id, to: sq('C9') },
            { type: 'end_turn' },
        ]), s)
        expect(r.discarded.map((d) => d.reason)).toEqual(['not_own_piece', 'not_ball_holder'])
        expect(r.end).toBe('voluntary')
        expect(r.states).toHaveLength(1)
    })

    it('stops at an interception and counts the unread actions as leftover', () => {
        const s = start()
        const r = expectParity(scripted([
            { type: 'pass', pieceId: pieceOn(s, 'E6').id, to: sq('E9') },
            { type: 'move', pieceId: pieceOn(s, 'A2').id, to: sq('B2') },
        ]), s)
        expect(r.end).toBe('forced')
        expect(r.leftover).toBe(1)
        expect(r.states.at(-1)!.lastMove!.type).toBe('interception')
    })

    it('ends on the last AP and applies offside at that turn end', () => {
        resetIdCounter()
        const rook = mkPiece('rook', 'white', 2, 7)
        const wKing = mkPiece('king', 'white', 4, 1)
        const bKing = mkPiece('king', 'black', 4, 10)
        const s = mkBoard({
            pieces: [rook, wKing, bKing], actionPoints: 1, maxActionPoints: 5,
            ball: { pos: { x: 2, y: 7 }, holderId: rook.id },
        })
        const r = expectParity(scripted([{ type: 'move', pieceId: rook.id, to: sq('C11') }]), s)
        expect(r.end).toBe('forced')
        expect(r.states).toHaveLength(1)
        const last = r.states[0]
        expect(last.turn).toBe('black')
        expect(last.lastMove!.type).toBe('offside')
        expect(last.ball.holderId).toBe(bKing.id)
    })

    it('auto-releases a warned king on its last AP', () => {
        resetIdCounter()
        const wKing = mkPiece('king', 'white', 4, 1)
        const rook = mkPiece('rook', 'white', 0, 5)
        const bKing = mkPiece('king', 'black', 4, 10)
        const s = mkBoard({
            pieces: [wKing, rook, bKing], actionPoints: 2, maxActionPoints: 5,
            ball: { pos: { x: 4, y: 1 }, holderId: wKing.id }, kingMustRelease: 'white',
        })
        const r = expectParity(scripted([
            { type: 'move', pieceId: rook.id, to: { x: 1, y: 5 } },
            { type: 'move', pieceId: wKing.id, to: { x: 3, y: 1 } },
        ]), s)
        expect(r.end).toBe('forced')
        expect(r.leftover).toBe(1)
        expect(r.states.at(-1)!.ball.holderId).toBeNull()
        expect(r.states.at(-1)!.keeperBlockedId).toBe(wKing.id)
    })

    it('reports a goal and an exception', () => {
        const s = directShot()
        const goal = expectParity(scripted([{ type: 'pass', pieceId: pieceOn(s, 'E6').id, to: sq('E12') }]), s)
        expect(goal.end).toBe('goal')
        expect(goal.goalScored).toBe('white')

        const thrown = expectParity({ play: () => { throw new Error('boom') } }, s)
        expect(thrown.end).toBe('exception')
        expect(thrown.states).toHaveLength(1)
        expect(thrown.closedByEndTurn).toBe(true)
    })
})

describe('self-play harness', () => {
    it('replays every turn exactly like playBotTurn and resolveGoal', () => {
        const r = runMatch('tier-intermediate', 'tier-beginner', {
            seeds: { white: 11, black: 23 }, maxGoals: 2, turnCap: 120, trace: true,
        })
        const trace = r.trace!
        expect(trace.length).toBe(r.turns)
        let goals = 0
        for (let i = 0; i < trace.length; i++) {
            const t = trace[i]
            const replay = playBotTurn(scripted(t.actions), t.start, t.side, () => t.index)
            expect(replay.states).toEqual(t.states)
            const last = t.states.at(-1)!
            const next = trace[i + 1]
            if (t.goal) {
                goals++
                const transition = resolveGoal(last, 2)!
                if (next) {
                    expect(next.start).toEqual(transition.boardState)
                    expect(next.side).not.toBe(t.goal)
                } else {
                    expect(transition.status).toBe('finished')
                }
            } else if (next) {
                expect(next.start).toEqual(last)
            }
        }
        expect(goals).toBe(r.score.white + r.score.black)
    })

    it('surfaces a deliberately broken bot in the report', () => {
        const broken = {
            id: 'broken',
            play: (b: BoardState, side: Side): BotAction[] => {
                const mine = b.pieces.find((p) => p.side === side && p.type === 'rook')!
                return [
                    { type: 'move', pieceId: mine.id, to: { x: mine.pos.x, y: mine.pos.y } },
                    { type: 'move', pieceId: b.pieces.find((p) => p.side !== side)!.id, to: { x: 4, y: 4 } },
                ]
            },
        }
        const r = runMatch(broken, 'tier-beginner', { turnCap: 10 })
        expect(r.metrics.white.discarded).toBe(r.metrics.white.proposed)
        expect(r.metrics.white.discardedBy.illegal_destination).toBeGreaterThan(0)
        expect(r.metrics.white.discardedBy.not_own_piece).toBeGreaterThan(0)
        expect(r.metrics.white.emptyTurns).toBe(r.metrics.white.turns)
    })

    it('a match does not depend on the matches played before it', () => {
        const opts = { seeds: { white: 3, black: 4 }, maxGoals: 1, turnCap: 60 }
        const first = runMatch('tier-beginner', 'starter-rookie', opts)
        runMatch('tier-intermediate', 'tier-beginner', { seeds: { white: 9, black: 9 }, maxGoals: 1, turnCap: 30 })
        const again = runMatch('tier-beginner', 'starter-rookie', opts)
        expect(again.score).toEqual(first.score)
        expect(again.turns).toBe(first.turns)
    })

    it('instantiates the shipped profiles with their identity and config, not a lab copy', () => {
        for (const bot of [...CHAMPIONSHIP_ROSTER, STARTER_BOT]) {
            const fresh = __internals.instantiateProfile(bot.id, 1)!
            expect({ ...fresh, play: null }).toEqual({ ...bot, play: null })
        }
        const s = mv(start(), 'A2', 'B2')
        for (const id of ['engine-champ-qf', 'midfield-possession']) {
            expect(createScript(id, 5)!.play(s, 'white')).toEqual(
                __internals.instantiateProfile('midfield-possession', 5)!.play(s, 'white'))
        }
        expect(createScript('nope')).toBeNull()
    })
})

describe('profile settings', () => {
    it('match the bot each profile builds', () => {
        const s = mv(start(), 'A2', 'B2')
        for (const id of __internals.PROFILE_IDS) {
            const { config, bias } = __internals.profileSettings(id)!
            const plans = __internals.searchPlans(s, 'white', config, bias)
            expect(plans.length, id).toBeGreaterThan(1)
        }
        expect(__internals.profileSettings('midfield-possession')!.bias).toEqual({ possession: 25 })
        expect(__internals.profileSettings('defender-positional')!.config.lookahead).toBe(2)
        expect(__internals.profileSettings('nope')).toBeNull()
    })
})
