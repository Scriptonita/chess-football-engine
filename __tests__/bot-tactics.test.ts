import { describe, it, expect } from 'vitest'
import { getValidPasses } from '../src/game-logic'
import { applyMove, applyPass } from '../src/game-engine'
import { __internals, makeTier, TIERS } from '../src/bot-engine'
import { runBotTurn } from '../src/bot-turn-core'
import { runMatch } from '../scripts/self-play/harness'
import type { BotAction } from '../src/types/bot'
import type { BoardState, Piece, Side } from '../src/types/game'
import { mkBoard, mkPiece, resetIdCounter } from './helpers'
import {
    sq, squareName, mirror, start, end, mv, directShot, tackleThenShot, partialTurn, captureTurn, CLOCK,
} from './bot-helpers'

const holder = (s: BoardState) => s.pieces.find((p) => p.id === s.ball.holderId)
const canShoot = (s: BoardState, side: Side) => {
    const h = holder(s)
    return !!h && h.side === side && getValidPasses(h, s).some((t) => applyPass(s, t, 1).goalScored)
}

describe('bot test helpers', () => {
    it('maps rules notation to engine coordinates', () => {
        expect(sq('A1')).toEqual({ x: 0, y: 0 })
        expect(sq('I12')).toEqual({ x: 8, y: 11 })
        expect(sq('E11')).toEqual({ x: 4, y: 10 })
        expect(squareName({ x: 4, y: 5 })).toBe('E6')
        expect(() => sq('J1')).toThrow()
        expect(() => sq('A13')).toThrow()
    })

    it('mirrors colours keeping files, unique squares, both kings and a consistent holder', () => {
        const m = mirror(directShot())
        expect(m.turn).toBe('black')
        const kings = m.pieces.filter((p) => p.type === 'king')
        expect(kings.map((k) => k.side).sort()).toEqual(['black', 'white'])
        expect(new Set(m.pieces.map((p) => `${p.pos.x},${p.pos.y}`)).size).toBe(m.pieces.length)
        expect(new Set(m.pieces.map((p) => p.id)).size).toBe(m.pieces.length)
        const h = holder(m)!
        expect(h.side).toBe('black')
        expect(h.pos).toEqual(m.ball.pos)
        expect(mirror(m)).toEqual(directShot())
    })
})

describe('diagnosis positions are legal and reproduce the reported facts', () => {
    it('direct shot: the side to move can score with one pass, also mirrored', () => {
        for (const ap of [1, 5]) {
            expect(directShot(ap).turn).toBe('white')
            expect(directShot(ap).actionPoints).toBe(ap)
        }
        const s = directShot()
        expect(holder(s)!.pos).toEqual(sq('E6'))
        expect(canShoot(s, 'white')).toBe(true)
        expect(canShoot(mirror(s), 'black')).toBe(true)
    })

    it('tackle then shot: black can tackle E6 and then score down the E-file', () => {
        const s = tackleThenShot()
        expect(s.turn).toBe('black')
        expect(canShoot(s, 'black')).toBe(false)
        const tackled = mv(s, 'E7', 'E6')
        expect(holder(tackled)!.side).toBe('black')
        expect(canShoot(tackled, 'black')).toBe(true)
    })

    it('partial turn: 3 AP left and the B2 rook has already moved', () => {
        const s = partialTurn()
        expect(s.actionPoints).toBe(3)
        expect(holder(s)!.pos).toEqual(sq('I2'))
        expect(s.pieces.find((p) => p.pos.x === 1 && p.pos.y === 1)!.hasMovedThisTurn).toBe(true)
    })

    it('kickoff with 1 or 2 AP after ending the first turn hands black the move', () => {
        for (const ap of [1, 2]) {
            const s = end(start('white', ap))
            expect(s.turn).toBe('black')
            expect(s.actionPoints).toBe(ap)
        }
    })
})

// ── BOT-03 · one pass that scores is always taken ──────────────────────────────

const ALL_PROFILES = __internals.PROFILE_IDS
const bot = (id: string, seed: number) => __internals.instantiateProfile(id, seed)!

function synthetic(pieces: Piece[], holder: Piece, ap = 5, turn: Side = 'white'): BoardState {
    return mkBoard({ pieces, ball: { pos: { ...holder.pos }, holderId: holder.id }, actionPoints: ap, maxActionPoints: 5, turn })
}

describe('BOT-03 · every bot takes a one-pass goal', () => {
    const positions: [string, () => BoardState][] = [
        ['E6 queen, E-file clear, 5 AP', () => directShot()],
        ['same, 1 AP', () => directShot(1)],
        ['mirrored (black shoots)', () => mirror(directShot())],
        ['mirrored, 1 AP', () => mirror(directShot(1))],
        ['knight L shot over a crowd', () => {
            resetIdCounter()
            const n = mkPiece('knight', 'white', 3, 8)
            return synthetic([n, mkPiece('king', 'white', 4, 1), mkPiece('king', 'black', 4, 10),
                mkPiece('rook', 'black', 3, 9), mkPiece('bishop', 'black', 4, 9), mkPiece('queen', 'black', 4, 8)], n)
        }],
        ['own piece between shooter and king', () => {
            resetIdCounter()
            const q = mkPiece('queen', 'white', 4, 5)
            return synthetic([q, mkPiece('rook', 'white', 4, 7), mkPiece('king', 'white', 4, 1),
                mkPiece('king', 'black', 4, 10), mkPiece('bishop', 'black', 0, 7)], q)
        }],
    ]

    for (const [label, make] of positions) {
        it(`scores on the first action: ${label}`, () => {
            const s = make()
            for (const id of ALL_PROFILES) {
                for (const seed of [5, 295]) {
                    const t = captureTurn(bot(id, seed), s)
                    expect(t.scored, `${id} seed ${seed}`).toBe(true)
                    expect(t.executed, `${id} seed ${seed}`).toBe(1)
                                    }
            }
        })
    }

    it('a pass aimed beyond the king is a goal the engine accepts', () => {
        const s = directShot()
        const q = holder(s)!
        expect(applyPass(s, sq('E12'), 1).goalScored).toBe(true)
        expect(getValidPasses(q, s)).toContainEqual(sq('E12'))
    })

    it('a rival in the lane is not a goal: no bot claims one and every action is legal', () => {
        resetIdCounter()
        const q = mkPiece('queen', 'white', 4, 5)
        const s = synthetic([q, mkPiece('king', 'white', 4, 1), mkPiece('king', 'black', 4, 10),
            mkPiece('bishop', 'black', 4, 7)], q)
        expect(__internals.immediateGoal(s, 'white')).toBeNull()
        for (const id of ALL_PROFILES) {
            const t = captureTurn(bot(id, 5), s)
            const first = t.states[0]
            expect(first.lastMove?.type === 'goal' && t.executed === 1).toBe(false)
            expect(t.states.length).toBeGreaterThan(0)
        }
    })
})

describe.runIf(process.env.BOT_MASSIVE)('BOT-03 · massive sample (lab only)', () => {
    it('seeds 0–999 score with the first action in every tier', () => {
        const s = directShot()
        for (const tier of Object.keys(TIERS)) {
            let goals = 0
            for (let seed = 0; seed < 1000; seed++) {
                const t = captureTurn(makeTier(tier as keyof typeof TIERS, seed), s)
                if (t.scored && t.executed === 1) goals++
            }
            expect(goals, tier).toBe(1000)
        }
    }, 120_000)
})

// ── BOT-04 · announced combos survive execution ────────────────────────────────

/** Turn starts and mid-turn states from short lab matches, both colours. */
function labPositions(): BoardState[] {
    const out: BoardState[] = []
    for (const [w, b, sw, sb] of [
        ['tier-intermediate', 'tier-beginner', 1, 2],
        ['tier-beginner', 'tier-advanced', 3, 4],
        ['tier-advanced', 'tier-intermediate', 5, 6],
    ] as const) {
        const r = runMatch(w, b, { seeds: { white: sw, black: sb }, maxGoals: 2, turnCap: 60, trace: true })
        for (const t of r.trace!) {
            out.push(t.start)
            for (const st of t.states) if (st.turn === t.side && !st.lastMove?.type.match(/goal/)) out.push(st)
        }
    }
    return out
}

function replayCombo(s: BoardState, combo: BotAction[]) {
    const r = runBotTurn({ play: () => combo }, s, s.turn, CLOCK)
    return { ...r, scored: r.goalScored === s.turn }
}

describe('BOT-04 · scoring combos are executable', () => {
    it('partial turn: no bot proposes moving the B2 rook again', () => {
        const s = partialTurn()
        const moved = s.pieces.find((p) => p.pos.x === 1 && p.pos.y === 1)!
        expect(__internals.findScoringCombo(s, 'white')?.some((a) => a.type === 'move' && a.pieceId === moved.id) ?? false).toBe(false)
        for (const id of ALL_PROFILES) {
            for (const seed of [0, 1, 2]) {
                const actions = bot(id, seed).play(s, 'white')
                const r = replayCombo(s, actions)
                expect(r.discarded, `${id} seed ${seed}: ${JSON.stringify(actions)}`).toEqual([])
                const combo = __internals.findScoringCombo(s, 'white')
                if (combo) expect(replayCombo(s, combo).scored).toBe(true)
            }
        }
    })

    it('a receiver that has not moved may carry and shoot', () => {
        resetIdCounter()
        const q = mkPiece('queen', 'white', 4, 5)
        const r = mkPiece('rook', 'white', 1, 5)
        const s = synthetic([q, r, mkPiece('king', 'white', 4, 1), mkPiece('king', 'black', 4, 10),
            mkPiece('bishop', 'black', 4, 7), mkPiece('knight', 'black', 3, 7)], q, 3)
        // Queen cannot shoot (bishop on E8); pass B6, rook B6–B11, shoot along row 11.
        expect(__internals.immediateGoal(s, 'white')).toBeNull()
        const combo = __internals.findScoringCombo(s, 'white')!
        expect(combo).not.toBeNull()
        const res = replayCombo(s, combo)
        expect(res.scored).toBe(true)
        expect(res.discarded).toEqual([])
    })

    it('a receiver that already moved still shoots first time', () => {
        resetIdCounter()
        // Both have moved: the only goal left is pass B6–B11 and a first-time shot.
        const q = mkPiece('queen', 'white', 1, 5, true)
        const r = mkPiece('rook', 'white', 1, 10, true)
        const s = synthetic([q, r, mkPiece('king', 'white', 4, 1), mkPiece('king', 'black', 4, 10),
            mkPiece('bishop', 'black', 4, 7)], q, 3)
        expect(__internals.immediateGoal(s, 'white')).toBeNull()
        const combo = __internals.findScoringCombo(s, 'white')!
        expect(combo.map((a) => a.type)).toEqual(['pass', 'pass'])
        expect(replayCombo(s, combo).scored).toBe(true)
    })

    it('every non-null combo over lab positions scores, legally and within budget', () => {
        let checked = 0
        for (const s of labPositions()) {
            const combo = __internals.findScoringCombo(s, s.turn)
            if (!combo) continue
            checked++
            const res = replayCombo(s, combo)
            expect(res.discarded, JSON.stringify(combo)).toEqual([])
            expect(res.scored).toBe(true)
            expect(combo.length).toBeLessThanOrEqual(s.actionPoints)
        }
        expect(checked).toBeGreaterThan(0)
    }, 60_000)
})

// ── BOT-05 · shooting threats follow the pass rules ────────────────────────────

describe('BOT-05 · shot geometry', () => {
    const { shootingThreats, knightThreats, hasCleanShot } = __internals
    const lanes = (s: BoardState, side: Side) => shootingThreats(s, side) + knightThreats(s, side)

    /** White pieces given, black king on E11, white king on E2, nobody holds the ball. */
    function around(white: [Piece['type'], string][], black: [Piece['type'], string][] = []): BoardState {
        resetIdCounter()
        const pieces = [
            mkPiece('king', 'white', 4, 1), mkPiece('king', 'black', 4, 10),
            ...white.map(([t, n]) => mkPiece(t, 'white', sq(n).x, sq(n).y)),
            ...black.map(([t, n]) => mkPiece(t, 'black', sq(n).x, sq(n).y)),
        ]
        return mkBoard({ pieces, ball: { pos: sq('A1'), holderId: null } })
    }

    it.each([
        ['rook', 'B8'], ['bishop', 'E8'], ['knight', 'E8'],
    ] as const)('a %s on %s does not shoot at E11', (type, at) => {
        expect(lanes(around([[type, at]]), 'white')).toBe(0)
    })

    it.each([
        ['rook', 'E8'], ['bishop', 'B8'], ['knight', 'D9'],
    ] as const)('a %s on %s shoots at E11, counted once', (type, at) => {
        expect(lanes(around([[type, at]]), 'white')).toBe(1)
    })

    it('a teammate in the lane does not block; a rival does', () => {
        expect(lanes(around([['queen', 'E6'], ['knight', 'E8']]), 'white')).toBe(1)
        expect(lanes(around([['queen', 'E6']], [['knight', 'E8']]), 'white')).toBe(0)
    })

    it('works for black attacking E2 too (mirror)', () => {
        expect(lanes(mirror(around([['rook', 'E8']])), 'black')).toBe(1)
        expect(lanes(mirror(around([['rook', 'B8']])), 'black')).toBe(0)
        expect(lanes(mirror(around([['queen', 'E6'], ['knight', 'E8']])), 'black')).toBe(1)
    })

    it('matches the engine: ball on each shooter, some legal pass scores iff hasCleanShot', () => {
        let compared = 0
        for (const s0 of labPositions().filter((_, i) => i % 3 === 0)) {
            for (const side of ['white', 'black'] as const) {
                const king = s0.pieces.find((p) => p.type === 'king' && p.side !== side)!
                for (const p of s0.pieces) {
                    if (p.side !== side || p.type === 'king') continue
                    const s = { ...s0, ball: { pos: { ...p.pos }, holderId: p.id }, keeperBlockedId: undefined }
                    const engine = getValidPasses(p, s).some((t) => applyPass(s, t, 1).goalScored)
                    expect(hasCleanShot(s, p, p.pos, king), `${p.id} ${JSON.stringify(p.pos)}`).toBe(engine)
                    compared++
                }
            }
        }
        expect(compared).toBeGreaterThan(500)
    }, 60_000)
})

// ── BOT-06 · only threats the responder can afford ─────────────────────────────

describe('BOT-06 · threats need the action points to carry them out', () => {
    const { candidateScore, evaluate, countGoalThreats, opponentCanGrabLoose } = __internals
    const kickoffHandedOver = (ap: number) => end(start('white', ap))

    it('after ceding the kickoff, black with 1 AP can tackle but not also shoot; with 2 it can', () => {
        expect(countGoalThreats(kickoffHandedOver(1), 'black', 3)).toBe(0)
        expect(countGoalThreats(kickoffHandedOver(2), 'black', 3)).toBeGreaterThan(0)
        const delta = (ap: number) =>
            candidateScore(kickoffHandedOver(ap), 'white', TIERS.advanced, {}) - evaluate(kickoffHandedOver(ap), 'white', {})
        expect(delta(1)).toBeGreaterThan(delta(2))
        // Original weights: −160 for the tackle alone, −860 with the shot on top.
        expect(delta(1)).toBe(-160)
        expect(delta(2)).toBe(-860)
    })

    it('two-action routes count from 2 AP up to 5', () => {
        for (const ap of [2, 3, 4, 5]) expect(countGoalThreats(kickoffHandedOver(ap), 'black', 3), `${ap} AP`).toBeGreaterThan(0)
    })

    it('a one-action shot is still punished with 1 AP', () => {
        const s = directShot(1)
        const handed = { ...s, turn: 'white' as Side }
        expect(__internals.immediateGoal(handed, 'white')).not.toBeNull()
        const asBlack = candidateScore(handed, 'black', TIERS.intermediate, {}) - evaluate(handed, 'black', {})
        expect(asBlack).toBeLessThanOrEqual(-5000)
    })

    it('a loose ball: with 1 AP the grab is still seen, the grab-and-shoot is not', () => {
        resetIdCounter()
        const rook = mkPiece('rook', 'black', 4, 8)
        const pieces = [mkPiece('king', 'white', 4, 1), mkPiece('king', 'black', 4, 10), rook,
            mkPiece('bishop', 'white', 0, 0 + 7)]
        const loose = (ap: number) => mkBoard({ pieces, ball: { pos: sq('E5'), holderId: null }, turn: 'black', actionPoints: ap, maxActionPoints: ap })
        expect(opponentCanGrabLoose(loose(1), 'black')).toBe(true)
        expect(countGoalThreats(loose(1), 'black', 3)).toBe(0)
        expect(countGoalThreats(loose(2), 'black', 3)).toBe(1)
    })

    it('a king with the ball can feed an adjacent teammate who shoots (2 AP)', () => {
        resetIdCounter()
        const bKing = mkPiece('king', 'black', 4, 10)
        const pieces = [mkPiece('king', 'white', 2, 1), bKing, mkPiece('rook', 'black', 5, 9)]
        const s = (ap: number) => mkBoard({ pieces, ball: { pos: { ...bKing.pos }, holderId: bKing.id }, turn: 'black', actionPoints: ap, maxActionPoints: ap })
        // Rook F10 is adjacent to the king but has no line to a king on C2.
        expect(countGoalThreats(s(2), 'black', 3)).toBe(0)
        const aligned = [mkPiece('king', 'white', 5, 1), bKing, mkPiece('rook', 'black', 5, 9)]
        const t = (ap: number) => mkBoard({ pieces: aligned, ball: { pos: { ...bKing.pos }, holderId: bKing.id }, turn: 'black', actionPoints: ap, maxActionPoints: ap })
        expect(countGoalThreats(t(1), 'black', 3)).toBe(0)
        expect(countGoalThreats(t(2), 'black', 3)).toBe(1)
    })

    it('our last AP hands the rival its full budget: threats use it', () => {
        const s = start('white', 2)
        const afterLast = mv(mv(s, 'A2', 'B2'), 'I2', 'H2')
        expect(afterLast.turn).toBe('black')
        expect(afterLast.actionPoints).toBe(2)
        expect(countGoalThreats(afterLast, 'black', 3)).toBeGreaterThan(0)
    })
})

// ── BOT-07 · room for error without giving turns away ──────────────────────────

describe('BOT-07 · mistakes stay plausible', () => {
    const rookie = ['starter-rookie', 'tier-beginner']

    it('kickoff, seeds 0–19: the beginner never passes its whole turn', () => {
        for (const id of rookie) {
            for (let seed = 0; seed < 20; seed++) {
                expect(captureTurn(bot(id, seed), start()).executed, `${id} seed ${seed}`).toBeGreaterThan(0)
            }
        }
    })

    it('after A2–B2, seeds 0–99: the beginner always acts; tackling without scoring is fine', () => {
        const s = tackleThenShot()
        for (const id of rookie) {
            for (let seed = 0; seed < 100; seed++) {
                const t = captureTurn(bot(id, seed), s)
                expect(t.executed, `${id} seed ${seed}`).toBeGreaterThan(0)
                expect(t.discarded ?? []).toEqual([])
            }
        }
    })

    /** White: king C1 + rook F4 screening a black bishop with the ball on G5. */
    function screen(boxedKing: boolean): BoardState {
        resetIdCounter()
        const bishop = mkPiece('bishop', 'black', 6, 4)
        const pieces = [
            mkPiece('king', 'white', 2, 0), mkPiece('rook', 'white', 5, 3),
            mkPiece('king', 'black', 4, 10), bishop,
            ...(boxedKing ? [mkPiece('knight', 'black', 3, 0), mkPiece('knight', 'black', 3, 1), mkPiece('rook', 'black', 2, 1)] : []),
        ]
        return mkBoard({ pieces, ball: { pos: { ...bishop.pos }, holderId: bishop.id }, maxActionPoints: 5 })
    }

    it('never lifts a screen that gives the rival a one-pass goal when a safe option exists', () => {
        const s = screen(false)
        expect(__internals.immediateGoal({ ...s, turn: 'black' }, 'black')).toBeNull()
        for (const id of ALL_PROFILES) {
            for (let seed = 0; seed < 20; seed++) {
                const t = captureTurn(bot(id, seed), s)
                const last = t.states.at(-1)!
                expect(last.turn).toBe('black')
                expect(__internals.immediateGoal(last, 'black'), `${id} seed ${seed}`).toBeNull()
            }
        }
    })

    it('waits when every action would hurt', () => {
        const s = screen(true)
        for (const id of ALL_PROFILES) {
            for (let seed = 0; seed < 10; seed++) {
                const t = captureTurn(bot(id, seed), s)
                expect(t.executed, `${id} seed ${seed}`).toBe(0)
            }
        }
    })

    it('same seed and inputs, same decisions; different seeds keep some variety', () => {
        for (const id of ['tier-beginner', 'tier-intermediate']) {
            const plans = new Set<string>()
            for (let seed = 0; seed < 20; seed++) {
                const a = bot(id, seed).play(start(), 'white')
                expect(bot(id, seed).play(start(), 'white')).toEqual(a)
                plans.add(JSON.stringify(a))
            }
            expect(plans.size, id).toBeGreaterThan(2)
        }
    })
})

// ── BOT-08 · whole decisions, with and without the ball ────────────────────────

describe('BOT-08 · mandatory conditions', () => {
    const { searchPlans, findScoringCombo, countGoalThreats, stateKey } = __internals
    const SEEDS = [0, 1, 2, 3, 4]

    function carrier(ap: number, extra: Piece[] = []) {
        resetIdCounter()
        const rook = mkPiece('rook', 'white', 2, 7)
        const bKing = mkPiece('king', 'black', 4, 10)
        const s = synthetic([rook, mkPiece('king', 'white', 4, 1), bKing, ...extra], rook, ap)
        return { s, rook, bKing }
    }

    it('carrying into the rival area with the last AP is valued after the offside handover', () => {
        const { s, rook, bKing } = carrier(1, [mkPiece('bishop', 'black', 3, 9), mkPiece('bishop', 'black', 4, 7)])
        const into = applyMove(s, rook.id, sq('C11'), 1).boardState
        const keep = applyMove(s, rook.id, sq('C10'), 1).boardState
        expect(into.ball.holderId).toBe(bKing.id)
        expect(into.lastMove!.type).toBe('offside')
        expect(keep.ball.holderId).toBe(rook.id)
        for (const tier of Object.keys(TIERS) as (keyof typeof TIERS)[]) {
            expect(__internals.candidateScore(into, 'white', TIERS[tier], {}), tier)
                .toBeLessThan(__internals.candidateScore(keep, 'white', TIERS[tier], {}))
        }
        for (const id of ALL_PROFILES.filter((x) => !rookie(x))) {
            for (const seed of SEEDS) {
                const last = captureTurn(bot(id, seed), s).states.at(-1)!
                expect(last.lastMove?.type, `${id} seed ${seed}`).not.toBe('offside')
            }
        }
    })

    it('entering the rival area and scoring in the same turn is kept and executed', () => {
        const { s } = carrier(2, [mkPiece('bishop', 'black', 4, 9), mkPiece('bishop', 'black', 6, 9)])
        expect(__internals.immediateGoal(s, 'white')).toBeNull()
        const combo = findScoringCombo(s, 'white')!
        expect(replayCombo(s, combo).scored).toBe(true)
        // Mandatory for the bots whose generator announces combos; the beginner may
        // miss a two-action goal, but whatever it plays is legal.
        for (const id of ALL_PROFILES) {
            for (const seed of SEEDS) {
                const t = runBotTurn(bot(id, seed), s, 'white', CLOCK)
                expect(t.discarded, `${id} seed ${seed}`).toEqual([])
                if (!rookie(id)) expect(t.goalScored, `${id} seed ${seed}`).toBe('white')
            }
        }
    })

    it('a warned king releases legally and nobody passes to a blocked keeper', () => {
        resetIdCounter()
        const wKing = mkPiece('king', 'white', 4, 1)
        const mate = mkPiece('rook', 'white', 4, 2)
        const pieces = [wKing, mate, mkPiece('bishop', 'white', 6, 4), mkPiece('king', 'black', 4, 10), mkPiece('queen', 'black', 0, 9)]
        const warned = mkBoard({ pieces, ball: { pos: { ...wKing.pos }, holderId: wKing.id }, kingMustRelease: 'white', maxActionPoints: 5 })
        const blocked = mkBoard({ pieces, ball: { pos: { ...mate.pos }, holderId: mate.id }, keeperBlockedId: wKing.id, maxActionPoints: 5 })
        for (const id of ALL_PROFILES) {
            for (const seed of SEEDS) {
                const w = runBotTurn(bot(id, seed), warned, 'white', CLOCK)
                expect(w.discarded, `${id} warned`).toEqual([])
                expect(w.states.at(-1)!.ball.holderId === wKing.id, `${id} king still holds`).toBe(false)
                const b = runBotTurn(bot(id, seed), blocked, 'white', CLOCK)
                expect(b.discarded, `${id} blocked`).toEqual([])
                expect(b.states.some((st) => st.ball.holderId === wKing.id), `${id} passed to blocked keeper`).toBe(false)
            }
        }
        // A rival touch lifts the block: the keeper is a legal target again.
        const touched = { ...blocked, keeperBlockedId: undefined }
        expect(getValidPasses(mate, touched)).toContainEqual(wKing.pos)
        expect(getValidPasses(mate, blocked)).not.toContainEqual(wKing.pos)
    })

    it('a rook running over a loose ball picks it up even if it stops beyond it', () => {
        resetIdCounter()
        const rook = mkPiece('rook', 'black', 4, 8)
        const s = mkBoard({
            pieces: [mkPiece('king', 'white', 4, 1), mkPiece('king', 'black', 4, 10), rook],
            ball: { pos: sq('E6'), holderId: null }, turn: 'black', maxActionPoints: 5,
        })
        expect(__internals.opponentCanGrabLoose(s, 'black')).toBe(true)
        expect(countGoalThreats(s, 'black', 3)).toBe(1)
    })

    it('a tackle is judged on the board after the displacement', () => {
        resetIdCounter()
        // White rook E5 with the ball; black queen E9 can tackle it and shoot down to E2.
        const holderAt = (blockUp: boolean) => {
            resetIdCounter()
            const wr = mkPiece('rook', 'white', 4, 4)
            const pieces = [mkPiece('king', 'white', 4, 1), wr, mkPiece('king', 'black', 4, 10), mkPiece('queen', 'black', 4, 8),
                mkPiece('knight', 'white', 5, 4), mkPiece('knight', 'white', 3, 4),
                ...(blockUp ? [mkPiece('bishop', 'white', 4, 5)] : [])]
            return mkBoard({ pieces, ball: { pos: { ...wr.pos }, holderId: wr.id }, turn: 'black', maxActionPoints: 5 })
        }
        // Right and left are taken: the tackled rook goes up (clear lane) or, if up is
        // also taken, down to E4 — into the shot lane.
        expect(countGoalThreats(holderAt(false), 'black', 3)).toBe(1)
        expect(countGoalThreats(holderAt(true), 'black', 3)).toBe(0)
    })

    it('distinct keeper/king flags are distinct search states', () => {
        const s = start()
        expect(stateKey({ ...s, keeperBlockedId: 'white_king_4_1' })).not.toBe(stateKey(s))
        expect(stateKey({ ...s, kingMustRelease: 'white' })).not.toBe(stateKey(s))
    })

    it('a piece that has already passed makes a distinct search state', () => {
        const s = start()
        const passed = { ...s, pieces: s.pieces.map((p, i) => i === 0 ? { ...p, passUsedOnTurn: s.turnNumber } : p) }
        const stale = { ...s, pieces: s.pieces.map((p, i) => i === 0 ? { ...p, passUsedOnTurn: s.turnNumber - 1 } : p) }
        expect(stateKey(passed)).not.toBe(stateKey(s))
        expect(stateKey(stale)).toBe(stateKey(s))
    })

    it('a there-and-back sequence is never kept as a plan of its own', () => {
        for (const tier of Object.keys(TIERS) as (keyof typeof TIERS)[]) {
            for (const s of [start(), tackleThenShot()]) {
                const plans = searchPlans(s, s.turn, TIERS[tier], {})
                const idle = plans.find((p) => p.actions[0].type === 'end_turn')!
                const same = plans.filter((p) => p !== idle && stateKey(p.after) === stateKey(idle.after))
                expect(same, tier).toEqual([])
                const lengths = new Set(plans.filter((p) => !p.scored).map((p) => p.bonus))
                expect([...lengths].every((b) => b <= 2), `${tier} per-action bonus`).toBe(true)
            }
        }
    })
})

function rookie(id: string) { return id === 'starter-rookie' || id === 'tier-beginner' }
