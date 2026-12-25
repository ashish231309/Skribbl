# Architecture Overview

A multiplayer drawing-and-guessing game: one player draws a secret word,
everyone else guesses it in chat for points. Most points wins.

Stack: React + TypeScript + Vite (client), HTML5 Canvas, Node + Express
(server), Socket.IO (real-time).

## System structure

```mermaid
flowchart LR
    A["Player browsers: React, Canvas, Socket.IO"] -->|"join room"| B["Node server: Express and Socket.IO"]
    B --> C["In-memory state: Rooms, Games, Players"]
    B -->|"strokes, chat, scores"| A
```

One Node process runs everything: Express serves the frontend, Socket.IO
handles real-time messages, and all game state (rooms, scores, timers) lives
in memory. There is no database.

The server is organised in four classes:

| Class | Job |
|---|---|
| `MessageHandler` | Handles every client message; runs the game rules and timers |
| `Room` | One room: its players, settings, host, bans/kick state |
| `Game` | One match: round, drawer, secret word, strokes, scores |
| `Player` | One connected user: name, avatar, score |

**Rule of thumb:** the server is always in charge. It keeps the secret word,
the timer and the scores. Clients only send requests ("draw this point",
"my guess is…") and the server decides what is allowed — for example, only
the current drawer can draw.

## WebSocket events

Every client has one Socket.IO connection. Messages the client sends:

| Message | Meaning |
|---|---|
| `create_room` / `join_room` / `join_public` | Create a private room, join by code/link, or join a random public room |
| `player_ready` | "I'm ready" in a private lobby (the host doesn't need to ready) |
| `update_settings` | Host changes room settings (private rooms, host only) |
| `start_game` | Host starts the match (server checks host, ≥2 players, everyone ready) |
| `draw_start` / `draw_move` / `draw_end` | Drawing a stroke, point by point |
| `guess` | Text typed while a round is running (guesses and chat share this) |
| `chat` | Normal chat message |
| `word_chosen` | Drawer picked one of the offered words |
| `vote`, `kick_player`, `votekick`, `report_player` | Drawing rating and moderation actions |

Messages the server sends back:

| Message | Meaning |
|---|---|
| `player_joined` / `player_left` / `player_ready` | Player list changed |
| `round_start` | New turn — word choices included **only on the drawer's screen** |
| `word_assigned` | The word, privately to the drawer, if the 15-second pick timer ran out |
| `word_chosen` | Drawing has started (word length only, never the word) |
| `hint` | One letter revealed (shown at every position it occurs in) |
| `draw_data` | Someone's drawing, relayed to everyone in the room — drawer included |
| `guess_result` | "X guessed the word!" + points; the actual word goes **only to that guesser** |
| `guess_close` | "X is close!" — the near-miss text is never shown |
| `chat_message`, `chat_spam` | Chat lines; spam warning sent only to the sender |
| `round_end` | Word revealed, reason, and everyone's score + points gained this round |
| `game_over` | Final ranking and winner(s) — shown as a podium |

Joining mid-match works too: the join reply includes a snapshot (phase,
round, timer, revealed hints, guessed players, all strokes so far), so a
late joiner lands exactly where the game is.

## Drawing flow

```mermaid
sequenceDiagram
    participant D as Drawer
    participant S as Server
    participant G as Guesser
    D->>S: draw_start
    S-->>G: draw_data start
    D->>S: draw_move many times
    S-->>G: draw_data move
    D->>S: draw_end
    S-->>G: draw_data end
```

1. **Capture.** The drawer's pointer position is converted to coordinates
   between 0 and 1 (fractions of the canvas), so the drawing looks the same
   on every screen size. Brush size comes from a fixed set of 5 sizes; pen
   pressure (where supported) is sent along and widens the line.
2. **Send.** Each point goes to the server immediately. The eraser is just
   the brush in white; the fill bucket sends a single "fill here" stroke.
3. **Check + relay.** The server accepts drawing only from the current
   drawer during the drawing phase, stores every stroke, and relays each
   step to the whole room as `draw_data`.
4. **Render.** Every client paints the same line segments with the same
   drawing routine, so all screens match pixel for pixel.
5. **Undo / clear / late joiners** work because the server keeps the full
   stroke list: undo pops the last stroke, clear empties it, and anyone
   joining late replays the list once to rebuild the picture. Resizing the
   window simply replays the same list.

## Game flow and state

```
lobby -> pick a word -> drawing -> reveal -> next player draws -> ... -> game over
```

- **Picking:** the drawer gets wordCount options (1–5). If they don't pick
  within 15 seconds, the server picks for them and sends the word privately.
- **Drawing:** lasts `drawTime` seconds (server timer). Hint letters appear
  at equal intervals during the round, splitting the word open gradually.
- **Reveal:** when time runs out, everyone has guessed, or the drawer
  leaves, the word is shown with everyone's points **gained that round**,
  then the next player in seat order draws. The round counter goes up after
  the next turn starts, so a drawer leaving early doesn't skip a round.
- **Private rooms** start only by the host, with at least 2 players, all
  guests readied. **Public rooms** start automatically once 2+ players are
  in, and restart after the podium (or return to the lobby if too few stay).
- **Scoring:** a correct guess earns points scaled by speed and guess order
  (`max(25, round(100 × timeLeft ÷ drawTime) + 50 − 25 × guessOrder)`) —
  everyone who guesses scores, the first guesser most. The drawer earns a
  25% bonus of the round's guesser points at round end; if the drawer
  leaves mid-round, the round scores nothing.

## Words and guessing

- **Word banks:** 28 languages × 300 words, grouped by category (animals,
  objects, actions…). The host can also add custom words, or restrict the
  game to custom words only.
- **Modes:** Normal (blanks + hints), Hidden (no blanks/hints shown),
  Combination (the word is two halves the drawer pairs up).
- **Checking a guess** (on the server):
  - Trim spaces, ignore letter case → exact match = correct: points,
    "X guessed the word!" in chat, word revealed only to that guesser.
  - Off by one letter (two letters for long words): "X is close!" in chat —
    the typed text itself is **never shown**, so it doesn't give the word away.
  - Anything else: treated as a normal chat message.
- **Chat visibility** follows the original: what the drawer or an
  already-correct player type is hidden from players still guessing.
