// Dev-only benchmarking registry — NOT part of the published package (`files: ["dist"]`).
//
// Every entry is instantiated from the engine's own profile config (no second table
// of knobs that could drift from what the apps ship), with an explicit seed and a
// FRESH instance per call: bots keep a move counter, so a shared instance would make
// one match depend on the matches played before it.
import { __internals } from '../src/bot-engine'
import type { BotScript } from '../src/types/bot'

const { instantiateProfile, PROFILE_IDS } = __internals

/** Historical lab names → shipped profile ids. */
const ALIASES: Record<string, string> = {
    'engine-beginner':     'tier-beginner',
    'engine-intermediate': 'tier-intermediate',
    'engine-advanced':     'tier-advanced',
    'engine-expert':       'tier-expert',
    'engine-legendary':    'tier-legendary',
    'engine-champ-r16':    'striker-direct',
    'engine-champ-qf':     'midfield-possession',
    'engine-champ-sf':     'defender-positional',
    'engine-champ-final':  'champion-boss',
}

export const DEFAULT_SEED = 0x1234

export const REGISTERED_IDS = [...PROFILE_IDS, ...Object.keys(ALIASES)]

/** Fresh seeded instance of a shipped profile (canonical id, `tier-<name>` or alias). */
export function createScript(id: string, seed = DEFAULT_SEED): BotScript | null {
    return instantiateProfile(ALIASES[id] ?? id, seed)
}

/** Older runners: one fresh instance with the default seed. */
export function getScript(id: string): BotScript | null {
    return createScript(id)
}
