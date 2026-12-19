// Aggregation helpers shared by the self-play runners.
import { emptyMetrics, type MatchResult, type SideMetrics } from './harness.ts'

export function addMetrics(into: SideMetrics, m: SideMetrics): SideMetrics {
  for (const k of Object.keys(into) as (keyof SideMetrics)[]) {
    const a = into[k], b = m[k]
    if (Array.isArray(a) && Array.isArray(b)) (a as number[]).push(...(b as number[]))
    else if (typeof a === 'number' && typeof b === 'number') (into[k] as number) = a + b
    else if (typeof a === 'object' && typeof b === 'object') {
      for (const [kk, v] of Object.entries(b as Record<string, number>)) {
        (a as Record<string, number>)[kk] = ((a as Record<string, number>)[kk] ?? 0) + v
      }
    }
  }
  return into
}

export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]
}

const ratio = (n: number, d: number) => ({ n, d, rate: d ? +(n / d).toFixed(4) : null })

/** Metrics with their denominators, as reported per profile. */
export function summarize(m: SideMetrics) {
  return {
    turns: m.turns,
    goals: m.goals,
    missedDirect: ratio(m.missedDirect, m.directChances),
    discarded: ratio(m.discarded, m.proposed),
    discardedBy: m.discardedBy,
    emptyTurns: ratio(m.emptyTurns, m.turns),
    ends: m.ends,
    leftover: m.leftover,
    concededNext: ratio(m.concededNext, m.turns),
    concededOpenShots: ratio(m.concededOpenShots, m.turns),
    lostToInterception: ratio(m.lostToInterception, m.turns),
    offsides: ratio(m.offsides, m.turns),
    recoveries: ratio(m.recoveries, m.turns - m.possessionTurns),
    tackles: m.tackles,
    interceptionsWon: m.interceptionsWon,
    cycles: ratio(m.cycles, m.turns),
    forwardPasses: ratio(m.forwardPasses, m.completedPasses),
    kingForcedRelease: m.kingForcedRelease,
    possession: ratio(m.possessionTurns, m.turns),
    playMs: { p50: +percentile(m.playMs, 50).toFixed(2), p95: +percentile(m.playMs, 95).toFixed(2), n: m.playMs.length },
    turnMs: { p50: +percentile(m.turnMs, 50).toFixed(2), p95: +percentile(m.turnMs, 95).toFixed(2), n: m.turnMs.length },
  }
}

export function byProfile(results: MatchResult[]): Record<string, SideMetrics> {
  const out: Record<string, SideMetrics> = {}
  for (const r of results) {
    for (const side of ['white', 'black'] as const) {
      const id = r[side]
      addMetrics(out[id] ??= emptyMetrics(), r.metrics[side])
    }
  }
  return out
}
