<p align="center">
  <img alt="Chess.Football" src="./assets/cover.png" />
</p>

# @scriptonita/chess-football-engine

Canonical **code** implementation of the Chess.Football rules engine — pure and framework-agnostic (no DOM, no Node APIs, no state-management library).

> **Rules source of truth:** the human-readable spec lives at
> [github.com/Scriptonita/chess.football](https://github.com/Scriptonita/chess.football).
> This package implements that spec in code and is consumed by every game client
> (the web app [Chess.Football](https://chess.football) and the -next- CrazyGames build). When the spec changes,
> update it here once, publish a new version, and bump the dependency in both games.

## Install

```bash
npm install @scriptonita/chess-football-engine
```

## Board overview

Chess.Football is played on a **9×12 grid** (columns A–I, ranks 1–12).

- **White** starts at the bottom (ranks 1–2 penalty area), **Black** at the top (ranks 11–12).
- Each side has one **King** (goalkeeper) restricted to its own penalty area, plus **Queen**, **Rooks**, **Bishops**, and **Knights** that cannot enter their own penalty area.
- Each turn a side has a configurable number of **Action Points (AP)** — **1–5, default 5** (`maxActionPoints`). Moving or passing costs 1 AP. The turn ends when all AP are spent, a pass is intercepted, or the player calls `applyEndTurn`.
- Passing flies over pieces. The first enemy on the path either intercepts (non-king) or concedes a goal (king).

## API Reference

### Types

```ts
import type {
  Side, PieceType, Position, Piece, Ball,
  BoardState, MoveHistoryEntry, MoveHistoryType,
  GameStatus, Match,
  AIAction, AIPlayerScript,
} from '@scriptonita/chess-football-engine'
```

#### `Side`
```ts
type Side = 'white' | 'black'
```

#### `PieceType`
```ts
type PieceType = 'king' | 'queen' | 'rook' | 'bishop' | 'knight'
```

#### `Position`
```ts
interface Position {
  x: number  // 0–8  → columns A–I
  y: number  // 0–11 → ranks 1–12
}
```

#### `Piece`
```ts
interface Piece {
  id: string              // e.g. "white_queen", "black_rook_1"
  type: PieceType
  side: Side
  pos: Position
  hasMovedThisTurn: boolean
  passUsedOnTurn?: number // turn in which it last passed or shot; read it with hasPassedThisTurn
}
```

#### `Ball`
```ts
interface Ball {
  pos: Position
  holderId: string | null  // Piece.id of the holder, or null if loose on the board
}
```

#### `MoveHistoryType`
```ts
type MoveHistoryType = 'move' | 'pass' | 'tackle' | 'goal' | 'interception'
```

#### `MoveHistoryEntry`
```ts
interface MoveHistoryEntry {
  type: MoveHistoryType
  pieceType: PieceType
  pieceSide: Side
  from?: Position
  to: Position
  at: number       // Unix timestamp (ms)
  turnNumber: number
}
```

#### `BoardState`

The complete, self-contained snapshot of the game at any point in time.

```ts
interface BoardState {
  pieces: Piece[]
  ball: Ball
  score: { white: number; black: number }
  actionPoints: number       // AP remaining in the current turn (1–5)
  maxActionPoints?: number   // Defaults to 5
  turn: Side                 // Whose turn it is
  turnNumber: number
  lastMove?: {
    type: MoveHistoryType
    from?: Position
    to: Position
    playerId: string
    at: number
  }
  moveHistory: MoveHistoryEntry[]  // Last 60 entries
  kingMustRelease?: Side    // This side's king must pass the ball this turn or lose it
  keeperBlockedId?: string  // This keeper cannot receive passes until an opponent touches the ball
}
```

#### `BotAction`
```ts
interface BotAction {
  type: 'move' | 'pass' | 'end_turn'
  pieceId?: string  // Required for 'move' and 'pass'
  to?: Position     // Required for 'move' and 'pass'
}
```

#### `BotScript`
```ts
interface BotScript {
  name: string
  description: string
  avatar: string                                          // Emoji identifier
  difficulty: 'beginner' | 'intermediate' | 'advanced' | 'expert' | 'legendary'
  badgeName: string                                       // Trophy awarded to the player who beats this bot
  badgeIcon: string                                       // Lucide icon name for the badge
  play: (boardState: BoardState, botSide: Side) => BotAction[]
  // Pure function. Called once per bot turn. Returns up to 5 actions (one per AP).
}
```

---

### Rules / Movement

```ts
import {
  getValidMoves, getValidPasses, hasPassedThisTurn, tackleDisplacement, checkGoal,
  isInOwnArea, isInEnemyArea, getAreaForSide,
  WHITE_AREA, BLACK_AREA,
} from '@scriptonita/chess-football-engine'
```

#### `WHITE_AREA` / `BLACK_AREA`

```ts
const WHITE_AREA = { xMin: 2, xMax: 6, yMin: 0,  yMax: 1  }  // columns C–G, ranks 1–2
const BLACK_AREA = { xMin: 2, xMax: 6, yMin: 10, yMax: 11 }  // columns C–G, ranks 11–12
```

The penalty areas where each King is confined.

#### `getAreaForSide(side)`

```ts
function getAreaForSide(side: Side): { xMin: number; xMax: number; yMin: number; yMax: number }
```

Returns `WHITE_AREA` or `BLACK_AREA` for the given side.

#### `isInOwnArea(pos, side)`

```ts
function isInOwnArea(pos: Position, side: Side): boolean
```

Returns `true` if `pos` falls inside `side`'s own penalty area.

#### `isInEnemyArea(pos, side)`

```ts
function isInEnemyArea(pos: Position, side: Side): boolean
```

Returns `true` if `pos` falls inside the opponent's penalty area.

#### `getValidMoves(piece, boardState)`

```ts
function getValidMoves(piece: Piece, boardState: BoardState): Position[]
```

Returns all positions the piece can legally move to, according to Chess.Football rules:

- **King** — one square in any direction, restricted to its own penalty area.
- **Queen** — any number of squares horizontally, vertically, or diagonally (blocked by pieces).
- **Rook** — any number of squares horizontally or vertically.
- **Bishop** — any number of squares diagonally.
- **Knight** — standard L-shaped jumps, ignores pieces in between.
- No piece (except King) can enter its own penalty area.
- A piece can move to an opponent's square **only** if that opponent holds the ball and there is an orthogonally adjacent empty square, outside their own area, to displace them to (tackle). The square the tackler leaves counts as empty, also only outside that area.

#### `tackleDisplacement(boardState, carrier, tacklerId)`

Returns the square a tackle pushes `carrier` to: the first empty one to its right, left, up or down (up is towards row 12 for both sides) outside its own area. Returns `undefined` when there is none, and then the tackle is illegal. Kings cannot be tackled.

#### `getValidPasses(piece, boardState)`

```ts
function getValidPasses(piece: Piece, boardState: BoardState): Position[]
```

Returns all squares the ball holder can pass to. Passes fly over all pieces — blocking is not checked here (interceptions are resolved inside `applyPass`). The keeper-blocked rule is applied: a keeper with `keeperBlockedId` cannot receive passes until an opponent touches the ball. A piece that has already passed or shot this turn gets no destinations: each piece has one move and one pass per turn, and regaining the ball does not restore them.

#### `hasPassedThisTurn(piece, boardState)`

```ts
function hasPassedThisTurn(piece: Piece, boardState: BoardState): boolean
```

True if `piece` has used its pass (or shot) in the current turn. The engine records it in `passUsedOnTurn` and only counts it while it equals `boardState.turnNumber`, so a missing or stale value means the pass is available and older saved boards load unchanged. Clients read the allowance through this predicate, never the field.

#### `checkGoal(boardState)`

```ts
function checkGoal(boardState: BoardState): Side | null
```

Returns which side just scored, or `null` if no goal occurred. A goal is detected when `boardState.lastMove.type === 'goal'`.

#### `resolveGoal(boardState, targetGoals, options?)`

Converts a pending goal from `applyPass` or `playBotTurn` into a version 1
`GoalTransition`. The target must be an integer from 1 through 10. The result
includes the scorer, the score before the goal (`sourceScore`), a `status` of
`'kickoff'` or `'finished'`, and the resulting `boardState`. The kickoff goes to
the opponent with the match's configured action points. If an old board lacks
`maxActionPoints`, the optional `fallbackMaxActionPoints` supplies it and defaults to 5.

The engine returns `null` for ordinary moves and boards that already include
the final score. Pending goals saved by earlier versions use the same format as
new goals. A consumer persisting the result must condition the write on the
match revision or compare the current score with `sourceScore` within that
match. Reprocessing an old snapshot computes the same result and leaves that
write condition to the caller. Use the resulting board's score in the UI.

---

### Engine (state transitions)

```ts
import {
  applyMove, applyPass, applyEndTurn, getPath,
} from '@scriptonita/chess-football-engine'
import type { MoveResult, PassResult } from '@scriptonita/chess-football-engine'
```

Transitions return new state without mutating the input. Supply a millisecond
timestamp `at` to reproduce an action and any offside it causes. Existing
callers can omit the timestamp for `Date.now()`. A manual end turn that does
not create an offside retains the previous `lastMove`. Persisted boards keep
their existing `lastMove` and `moveHistory` shapes.

> These functions do **not** validate destinations. Always call `getValidMoves` / `getValidPasses` first and only pass legal targets. The one check made here is the pass allowance: `applyPass` refuses a second pass by the same piece (see `rejected`).

#### `applyMove(boardState, pieceId, to, at?)`

```ts
function applyMove(boardState: BoardState, pieceId: string, to: Position, at?: number): MoveResult

type MoveResult = {
  boardState: BoardState
  moveType: 'move' | 'tackle'
}
```

Moves a piece to `to`. Handles:

- **Ball conduction** — if the piece holds the ball it moves with it.
- **Ball capture** — linear pieces that cross the ball's square pick it up; knights pick it up by landing on it.
- **Tackle** — if `to` is occupied by an opponent who holds the ball, the ball is stolen and the opponent is displaced to the square `tackleDisplacement` gives: the first empty one to its right, left, up or down that is not in its own area.
- **AP management** — decrements `actionPoints`; ends the turn and switches `turn` when AP reaches 0.
- **King possession penalty** — if the King ends a turn still holding the ball a first time, `kingMustRelease` is set for the next turn; on the second consecutive offence the ball is auto-released.

#### `applyPass(boardState, to, at?)`

```ts
function applyPass(boardState: BoardState, to: Position, at?: number): PassResult

type PassResult = {
  boardState: BoardState
  forcedTurnEnd: boolean  // true when the pass was intercepted or a goal was scored
  goalScored: boolean
  rejected?: 'no_holder' | 'already_passed' // set when the board is returned unchanged
}
```

Passes the ball from the current holder toward `to`. Handles:

- **Goal** — if the rival King is the first piece on the path, `goalScored` is `true` and the turn ends.
- **Interception** — if any other rival piece is the first on the path, it picks up the ball and the turn ends.
- **Normal pass** — ball lands at `to`; if a teammate is there they become the new holder.
- **King release rule** — when the King passes the ball, `keeperBlockedId` is set so the King cannot receive it back until the opponent touches it.
- **One pass per piece** — the passer's allowance is recorded. If nobody holds the ball, or the holder has already passed this turn, the board is returned unchanged and `rejected` says why.

#### `applyEndTurn(boardState, at?)`

```ts
function applyEndTurn(boardState: BoardState, at?: number): BoardState
```

Manually ends the current side's turn. Resets `actionPoints` to `maxActionPoints` (default 5), increments `turnNumber`, resets `hasMovedThisTurn` and the pass allowance on all pieces, and enforces the King possession penalty if applicable.

#### `getPath(from, to)`

```ts
function getPath(from: Position, to: Position): Position[]
```

Returns every position along the straight line from `from` to `to`, **including** `to` and **excluding** `from`. Used internally by `applyPass` and ball-capture logic.

---

### Board equality (0.8.3)

```ts
import { canonicalBoardState, sameBoardState } from '@scriptonita/chess-football-engine'
```

#### `canonicalBoardState(state)`

The canonical projection of a board, as a string: pieces sorted by id
(`[id, type, side, x, y, moved]`, plus `'passed'` while the piece's pass is current),
the ball, the score, the side on turn, the action points, the turn number and the
king's obligation. `moveHistory` is left out: its event times change when a turn is
replayed. Two clients agree on it whatever the key order of their objects.

It is the one equality the turn player, the match ledger and the reconciliation with
a server copy use. It moved here unchanged from the webapp, so every stored hash
stays the same; hash it (SHA-256) where a digest is needed.

#### `sameBoardState(a, b)`

`canonicalBoardState(a) === canonicalBoardState(b)`.

---

### Replaying a history (0.8.3)

```ts
import { replayHistory } from '@scriptonita/chess-football-engine'
```

#### `replayHistory(board, events, turnNumber)`

```ts
function replayHistory(
  board: BoardState, events: readonly MoveHistoryEntry[], turnNumber: number,
): { states: BoardState[]; closedByEndTurn: boolean } | null
```

Turns the `moveHistory` entries that followed `board` back into the board each action
left, so a client that only received the result can show the whole turn. `turnNumber` is
the turn of the board they lead to: ending a turn records no event. The shape is
`playBotTurn`'s, ready for the same turn player.

Returns `null` when the events cannot have happened on that board. A result still has to
be compared with the authority's board (`sameBoardState`) before it is shown.

---

### Notation

```ts
import {
  squareName, FILE_LABELS, RANK_LABELS, SHORT_KEY, LONG_KEY,
} from '@scriptonita/chess-football-engine'
```

#### `squareName(pos)`

```ts
function squareName(pos: Position): string
// squareName({ x: 3, y: 4 }) → "D5"
```

Converts an internal `Position` to algebraic notation (column letter + rank number).

#### `FILE_LABELS`

```ts
const FILE_LABELS: readonly string[]  // ["A", "B", "C", "D", "E", "F", "G", "H", "I"]
```

#### `RANK_LABELS`

```ts
const RANK_LABELS: readonly number[]  // [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
```

#### `SHORT_KEY` / `LONG_KEY`

```ts
const SHORT_KEY: Record<PieceType, PieceShortKey>
const LONG_KEY:  Record<PieceType, PieceLongKey>
```

Maps each `PieceType` to an i18n key for use in UI translation dictionaries.

---

### Bot opponents

```ts
import {
  CHAMPIONSHIP_ROSTER, STARTER_BOT, getBotById, LEGACY_BOT_ID_MAP,
  makeTier, createChampionBot, TIERS, playBotTurn,
} from '@scriptonita/chess-football-engine'
```

The bot engine is the **only** source of machine opponents (one search+eval core,
parameterised into difficulty tiers). Every bot carries a canonical identity —
`id`, `name`, `description`, `avatar`, `difficulty`, `badgeName`, `badgeIcon` —
owned by this package: apps must never mint their own bot ids.

#### `CHAMPIONSHIP_ROSTER`

Four championship bots in ascending difficulty, with **stable ids**:

| `id` | Name | Style | Difficulty |
|---|---|---|---|
| `'striker-direct'` | Ariete | Aggressive, direct | expert |
| `'midfield-possession'` | Tikitaka | Patient, possession | expert |
| `'defender-positional'` | Estratega | Positional, methodical | legendary |
| `'champion-boss'` | Campeón | The boss | legendary |

#### `STARTER_BOT`

The opponent for a player's first match: `'starter-rookie'` (Canterano), plain
`beginner` tier. It is **not** part of `CHAMPIONSHIP_ROSTER`, but its id is just as
canonical and stable. `getBotById(id)` resolves the starter bot or any roster bot
(`null` when unknown).

#### `playBotTurn(bot, board, side, clock?)`

Runs one bot turn and returns `{ states, closedByEndTurn, goalScored }`: the board
after each applied action. Illegal actions are dropped (`applyMove` / `applyPass` do
not validate destinations), the turn is cut on a goal or a forced turn end, and it is ended if it
is still the bot's once the plan runs out. `closedByEndTurn` tells a replay that the
last state is a bare end-of-turn with nothing to show. A request on the other
side's turn returns an empty `states` array and leaves the board untouched.
On the bot's own turn, an empty or illegal plan passes control to the opponent.
Apps replay `states` and apply `resolveGoal` to settle the last state when
`goalScored` is present. To replay event times, pass a clock function that gives
the same value for each corresponding applied action in the turn.

#### `makeTier(tier, seed?)`

Builds a practice bot at any difficulty (`'beginner' | 'intermediate' | 'advanced' |
'expert' | 'legendary'`). Pass a fixed seed for reproducible play.

#### `LEGACY_BOT_ID_MAP`

Migration map from pre-0.6.0 bot ids to the stable roster ids above. Apps that
persisted old ids (database rows, localStorage, URL slugs) must migrate through
this map — never by minting their own replacements.

The `play` method on every bot is **pure and synchronous** — no network calls, no
hidden state; randomness comes from a seeded RNG.

```ts
const bot = CHAMPIONSHIP_ROSTER[0]
const { states, goalScored } = playBotTurn(bot, boardState, 'black')
boardState = states[states.length - 1]
```

---

## Full usage example

```ts
import {
  getValidMoves,
  getValidPasses,
  applyMove,
  applyPass,
  applyEndTurn,
  checkGoal,
  squareName,
  makeTier,
} from '@scriptonita/chess-football-engine'

// boardState is provided by each game client (the initial state lives there, not here)

// 1. Get legal moves for a piece
const queen = boardState.pieces.find(p => p.id === 'white_queen')!
const moves = getValidMoves(queen, boardState)
console.log('Queen can move to:', moves.map(squareName))

// 2. Move the queen
const { boardState: afterMove } = applyMove(boardState, 'white_queen', moves[0])

// 3. Get valid passes if queen now holds the ball
if (afterMove.ball.holderId === 'white_queen') {
  const passes = getValidPasses(queen, afterMove)
  const { boardState: afterPass, goalScored } = applyPass(afterMove, passes[0])
  if (goalScored) console.log('GOAL!')
}

// 4. End the turn manually
const nextTurn = applyEndTurn(boardState)

// 5. Run a bot turn
const bot = makeTier('advanced')
const actions = bot.play(boardState, 'black')
```

## What's NOT included

These are kept per-app intentionally:

- `getInitialBoardState` — initial piece placement and setup.
- Zustand store / React state — state orchestration lives in each game client.

## Scripts

```bash
npm run build      # tsup → ESM + CJS + .d.ts in dist/
npm run typecheck  # tsc --noEmit over src/
npm test           # vitest (rules test suite)
```

## License

MIT
