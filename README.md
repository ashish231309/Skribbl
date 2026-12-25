<p align="center">
  <img src="./client/public/img/favicon.png" width="120" alt="favicon" />
  <br />
  <a href="http://skribbl.io"><img src="./client/public/img/logo.gif" width="120" alt="skribbl.io" /></a>
</p>
<p align="center">A real-time multiplayer drawing and guessing game — a skribbl.io clone.</p>

<p align="center">
  <a href="https://skribbl-enp0.onrender.com"><img src="https://img.shields.io/badge/Play-Live%20Website-53e237?style=for-the-badge" alt="Play the live game" /></a>
</p>

---

One player draws on a shared canvas while the others race to guess the word in chat.
The whole game runs as a single Node service — Express serves the built client and
Socket.IO runs the real-time match on the same origin, so there is no CORS and no
second backend.

## Highlights

- **Rooms** — create a room, share the 6-character code, up to 8 players; the host starts the game.
- **Rounds & turns** — configurable rounds; every player draws once per round, in seat order.
- **Drawing** — freehand strokes, brush sizes, 26 colors, eraser, undo and clear; strokes sync to every client instantly.
- **Chat & guessing** — case-insensitive, whole-word matching; wrong guesses are public, guessed players chat privately, and when everyone guesses the round ends early.
- **Scoring** — points for guessing fast and first, a cut for the drawer, a live leaderboard in the players list, winners at game over.
- **Timed hints** — letters revealed across the draw time (all occurrences at once); `hints: 0` turns them off.
- **Word picking** — the drawer chooses from three candidate words each round.
- **Room settings** — draw time, rounds, word count, hints and max players, all editable from the gear modal.

**Hotkeys:** `B` brush · `F` fill · `U` undo · `C` clear

## Tech stack

| Area | Technologies |
| --- | --- |
| Server | Node.js, Express, Socket.IO, TypeScript |
| Client | React 18, TypeScript, Vite, HTML5 Canvas |
| Layout | npm workspaces (`server` + `client`) |
| State | In-memory rooms — no database |

## Run locally

You'll need [Node.js](https://nodejs.org/) and npm.

```bash
git clone https://github.com/ashish231309/Skribbl.git
cd Skribbl
npm install
npm run dev
```

Open http://localhost:5173 — Vite proxies `/socket.io` to the backend on port 3001.

To run the production build:

```bash
npm run build    # client → client/dist, server → server/dist
npm start        # Express serves the client and the game on $PORT (default 3001)
```

## Deployment

The game deploys as one [Render](https://render.com) web service — [`render.yaml`](render.yaml)
defines it (build `npm install && npm run build`, start `npm start`); Render provides `PORT`.
On the free tier the service sleeps after ~15 min idle, and Socket.IO clients reconnect
automatically.

**Live URL:** [https://skribbl-enp0.onrender.com](https://skribbl-enp0.onrender.com)

A single service is the point: Vercel and Netlify are serverless and cannot keep a
WebSocket server running, so a game like this would need a separate backend anyway —
Render supports WebSockets natively.

## Repository layout

```text
client/         React app — canvas, chat, lobby, HUD
  src/App.tsx   single-page UI and socket listeners
  src/index.css design tokens + layout (parity with skribbl.io)
server/         Express + Socket.IO service
  src/index.ts  HTTP entry — static client + WebSocket attach
  src/messages.ts  event handlers (rooms, chat, guesses, settings)
  src/game.ts   rounds, timer, hints, scoring
render.yaml     Render web service definition
```
