// MessageHandler: owns the room registry and routes socket events
import { Server, Socket } from "socket.io";
import { Room, generateRoomCode } from "./room";
import { Game } from "./game";
import { Player } from "./player";
import { DEFAULT_SETTINGS, validateSettings } from "./settings";
import { RoomSettings, Stroke } from "./types";
import { pickWordOptions } from "./words";

// feature11: how long the word reveal stays up before the next round
const REVEAL_MS = 4000;

interface CreateRoomPayload {
  hostName: string;
  settings?: Partial<RoomSettings>;
  avatar?: number[];
  isPublic?: boolean;
}

interface JoinRoomPayload {
  roomId: string;
  playerName: string;
  avatar?: number[];
}

interface JoinAck {
  ok: boolean;
  roomId?: string;
  players?: ReturnType<Player["toPublic"]>[];
  settings?: RoomSettings;
  selfId?: string;
  error?: string;
}

interface ReadyPayload {
  ready?: boolean;
}

interface StartAck {
  ok: boolean;
  error?: string;
}

interface DrawStartPayload {
  x?: unknown;
  y?: unknown;
  color?: unknown;
  size?: unknown;
  tool?: unknown;
}

interface DrawPointPayload {
  x?: unknown;
  y?: unknown;
  size?: unknown;
}

interface ChatPayload {
  text: string;
}

interface WordChosenPayload {
  word?: unknown;
}

export class MessageHandler {
  readonly rooms = new Map<string, Room>();
  private readonly membership = new Map<string, string>(); // socketId -> roomId
  private readonly liveStrokes = new Map<string, Stroke>(); // socketId -> in-progress stroke
  private readonly chatTimes = new Map<string, number[]>(); // socketId -> recent chat send times

  constructor(private readonly io: Server) {}

  attach(socket: Socket): void {
    console.log(`client connected: ${socket.id}`);
    socket.on("create_room", (payload: CreateRoomPayload, ack) =>
      this.handleCreateRoom(socket, payload, ack),
    );
    socket.on("join_room", (payload: JoinRoomPayload, ack) =>
      this.handleJoinRoom(socket, payload, ack),
    );
    socket.on("join_public", (payload: JoinRoomPayload, ack) =>
      this.handleJoinPublic(socket, payload, ack),
    );
    socket.on("update_settings", (payload: unknown, ack) =>
      this.handleUpdateSettings(socket, payload, ack),
    );
    socket.on("player_ready", (payload: ReadyPayload) =>
      this.handlePlayerReady(socket, payload),
    );
    socket.on("start_game", (payload: unknown, ack) =>
      this.handleStartGame(socket, payload, ack),
    );
    socket.on("word_chosen", (payload: WordChosenPayload) =>
      this.handleWordChosen(socket, payload),
    );
    socket.on("draw_start", (payload: DrawStartPayload) =>
      this.handleDrawStart(socket, payload),
    );
    socket.on("draw_move", (payload: DrawPointPayload) =>
      this.handleDrawMove(socket, payload),
    );
    socket.on("draw_end", () => this.handleDrawEnd(socket));
    socket.on("canvas_clear", () => this.handleCanvasClear(socket));
    socket.on("draw_undo", () => this.handleDrawUndo(socket));
    socket.on("chat", (payload: ChatPayload) => this.handleChat(socket, payload));
    socket.on("guess", (payload: ChatPayload) => this.handleGuess(socket, payload));
    socket.on("disconnect", () => this.handleDisconnect(socket));
  }

  private handleCreateRoom(
    socket: Socket,
    payload: CreateRoomPayload,
    ack?: (res: JoinAck) => void,
  ): void {
    const name = String(payload?.hostName ?? "").trim();
    if (!name) {
      ack?.({ ok: false, error: "Enter a name" });
      return;
    }
    const { settings, error } = validateSettings(payload?.settings);
    if (error) {
      ack?.({ ok: false, error });
      return;
    }
    this.leaveCurrentRoom(socket);
    let id = generateRoomCode();
    while (this.rooms.has(id)) id = generateRoomCode();
    const room = new Room(id, settings, Boolean(payload?.isPublic));
    const player = room.addPlayer(socket.id, name, payload.avatar);
    this.rooms.set(id, room);
    this.membership.set(socket.id, id);
    socket.join(id);
    void player;
    ack?.({
      ok: true,
      roomId: id,
      players: this.playerList(room),
      settings: room.settings,
      selfId: socket.id,
    });
  }

  private handleJoinRoom(
    socket: Socket,
    payload: JoinRoomPayload,
    ack?: (res: JoinAck) => void,
  ): void {
    const name = String(payload?.playerName ?? "").trim();
    if (!name) {
      ack?.({ ok: false, error: "Enter a name" });
      return;
    }
    const id = String(payload?.roomId ?? "").trim().toUpperCase();
    const room = this.rooms.get(id);
    if (!room) {
      ack?.({ ok: false, error: "Room not found" });
      return;
    }
    if (room.isFull) {
      ack?.({ ok: false, error: "Room is full" });
      return;
    }
    const existing = room.getPlayer(socket.id);
    if (existing) {
      ack?.({
        ok: true,
        roomId: id,
        players: this.playerList(room),
        settings: room.settings,
        selfId: socket.id,
      });
      return;
    }
    this.leaveCurrentRoom(socket);
    const player = room.addPlayer(socket.id, name, payload.avatar);
    this.membership.set(socket.id, id);
    socket.join(id);
    socket.to(id).emit("player_joined", {
      player: player.toPublic(),
      players: this.playerList(room),
    });
    ack?.({
      ok: true,
      roomId: id,
      players: this.playerList(room),
      settings: room.settings,
      selfId: socket.id,
    });
  }

  // Play!: join a random open public room, or create one (PDF "public room" feature)
  private handleJoinPublic(
    socket: Socket,
    payload: JoinRoomPayload,
    ack?: (res: JoinAck) => void,
  ): void {
    const name = String(payload?.playerName ?? "").trim();
    if (!name) {
      ack?.({ ok: false, error: "Enter a name" });
      return;
    }
    this.leaveCurrentRoom(socket);
    const open = [...this.rooms.values()].filter(
      (r) => r.isPublic && !r.isFull,
    );
    open.sort((a, b) => a.players.size - b.players.size); // least crowded first
    let room = open[open.length -1]; // newest among the least crowded
    let created = false;
    if (!room) {
      let id = generateRoomCode();
      while (this.rooms.has(id)) id = generateRoomCode();
      room = new Room(id, DEFAULT_SETTINGS, true);
      this.rooms.set(id, room);
      created = true;
    }
    const player = room.addPlayer(socket.id, name, payload.avatar);
    this.membership.set(socket.id, room.id);
    socket.join(room.id);
    if (!created) {
      socket.to(room.id).emit("player_joined", {
        player: player.toPublic(),
        players: this.playerList(room),
      });
    }
    ack?.({
      ok: true,
      roomId: room.id,
      players: this.playerList(room),
      settings: room.settings,
      selfId: socket.id,
    });
  }

  // host edits room settings from the in-game gear modal, lobby only
  private handleUpdateSettings(
    socket: Socket,
    payload: unknown,
    ack?: (res: { ok: boolean; settings?: RoomSettings; error?: string }) => void,
  ): void {
    const roomId = this.membership.get(socket.id);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room) {
      ack?.({ ok: false, error: "Room not found" });
      return;
    }
    const player = room.getPlayer(socket.id);
    if (!player?.isHost) {
      ack?.({ ok: false, error: "Only the host can change settings" });
      return;
    }
    if (room.game) {
      ack?.({ ok: false, error: "Settings are locked once the game has started" });
      return;
    }
    const incoming = (payload as { settings?: unknown })?.settings;
    const { settings, error } = validateSettings(
      incoming as Partial<Record<string, unknown>> | undefined,
    );
    if (error) {
      ack?.({ ok: false, error });
      return;
    }
    room.settings = settings;
    this.io.to(room.id).emit("settings_updated", { settings });
    ack?.({ ok: true, settings });
  }

  private handleDisconnect(socket: Socket): void {
    console.log(`client disconnected: ${socket.id}`);
    const roomId = this.membership.get(socket.id);
    if (this.liveStrokes.delete(socket.id) && roomId) {
      this.io.to(roomId).emit("draw_data", {
        playerId: socket.id,
        event: "end",
      });
    }
    this.leaveCurrentRoom(socket);
    this.chatTimes.delete(socket.id);
  }

  // remove the socket's player from its room, notify others, drop empty rooms
  private leaveCurrentRoom(socket: Socket): void {
    const roomId = this.membership.get(socket.id);
    if (!roomId) return;
    this.membership.delete(socket.id);
    socket.leave(roomId);
    const room = this.rooms.get(roomId);
    if (!room) return;
    const leavingName = room.getPlayer(socket.id)?.name ?? "";
    room.removePlayer(socket.id);
    if (room.players.size ===0) {
      this.rooms.delete(roomId);
      return;
    }
    socket.to(roomId).emit("player_left", {
      playerId: socket.id,
      playerName: leavingName,
      players: this.playerList(room),
    });
    // feature10: the drawer left mid-selection -> no soft-lock; feature11
    // continues the seat rotation with the next player
    const game = room.game;
    if (game && game.drawerId === socket.id) {
      if (game.phase === "word_select") {
        this.beginWordSelect(room, game, this.nextDrawerId(room, socket.id));
      } else if (game.phase === "drawing") {
        // feature11: the drawer left mid-round -> reveal and skip ahead
        this.endRound(room, game, "drawer_left");
      }
    }
  }

  private playerList(room: Room): ReturnType<Player["toPublic"]>[] {
    return [...room.players.values()].map((p) => p.toPublic());
  }

  // lobby: a player toggles their ready flag; everyone gets the fresh list
  private handlePlayerReady(socket: Socket, payload?: ReadyPayload): void {
    const roomId = this.membership.get(socket.id);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    if (!room) return;
    const player = room.getPlayer(socket.id);
    if (!player) return;
    player.isReady = Boolean(payload?.ready);
    this.io.to(room.id).emit("player_ready", {
      playerId: player.id,
      ready: player.isReady,
      players: this.playerList(room),
    });
  }

  // lobby: the host starts the match once every player is ready
  private handleStartGame(
    socket: Socket,
    _payload: unknown,
    ack?: (res: StartAck) => void,
  ): void {
    const roomId = this.membership.get(socket.id);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room) {
      ack?.({ ok: false, error: "Room not found" });
      return;
    }
    const player = room.getPlayer(socket.id);
    if (!player?.isHost) {
      ack?.({ ok: false, error: "Only the host can start the game" });
      return;
    }
    // feature11: a finished game (game_over) may be restarted by the host
    if (room.game && room.game.phase !== "game_over") {
      ack?.({ ok: false, error: "Game already in progress" });
      return;
    }
    const waiting = this.playerList(room).filter((p) => !p.isReady);
    if (waiting.length > 0) {
      ack?.({
        ok: false,
        error: `Waiting for ${waiting.map((p) => p.name).join(", ")} to ready up`,
      });
      return;
    }
    for (const p of room.players.values()) p.score = 0; // fresh match
    const game = room.startGame();
    this.io.to(room.id).emit("start_game", { players: this.playerList(room) });
    this.beginWordSelect(room, game);
    ack?.({ ok: true });
  }

  // feature10: each round — the given drawer (host first) picks a word; every
  // player gets a round_start, only the drawer's copy carries the options.
  // feature11: later rounds rotate through seat order and start clean.
  private beginWordSelect(room: Room, game: Game, drawerId?: string): void {
    const drawer =
      (drawerId ? room.getPlayer(drawerId) : undefined) ??
      room.host ??
      [...room.players.values()][0];
    if (!drawer) return;
    game.reset();
    this.io.to(room.id).emit("canvas_clear");
    const wordOptions = pickWordOptions(room.settings.wordCount);
    game.startWordSelect(drawer.id, wordOptions);
    const base = {
      drawerId: drawer.id,
      round: game.round,
      totalRounds: room.settings.rounds,
      drawTime: room.settings.drawTime,
    };
    for (const pid of room.players.keys()) {
      const s = this.io.sockets.sockets.get(pid);
      if (!s) continue;
      s.emit(
        "round_start",
        pid === drawer.id ? { ...base, wordOptions } : base,
      );
    }
  }

  // feature10: the drawer picks one of the offered words -> drawing phase.
  // The broadcast carries only the length; guessers never receive the word.
  private handleWordChosen(socket: Socket, payload: WordChosenPayload): void {
    const roomId = this.membership.get(socket.id);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    const game = room?.game;
    if (!room || !game) return;
    if (game.phase !== "word_select" || game.drawerId !== socket.id) return;
    const word = String(payload?.word ?? "").trim();
    if (!game.wordOptions.includes(word)) return;
    game.chooseWord(word);
    this.io.to(room.id).emit("word_chosen", {
      drawerId: socket.id,
      wordLength: word.length,
    });
    // feature11: the draw timer runs from the moment the word is picked
    game.startDrawTimer(room.settings.drawTime, () =>
      this.endRound(room, game, "time"),
    );
    // feature15: timed hint reveals — settings.hints letters spread across
    // the round (reveal k at drawTime × k/(N+1), so never at 0% or 100%),
    // each revealing one random not-yet-revealed letter at every position
    // it occurs (original Ma=13 payload = hint pairs)
    const hintCount = room.settings.hints;
    for (let k = 1; k <= hintCount; k++) {
      const delay = Math.round(
        (room.settings.drawTime * 1000 * k) / (hintCount + 1),
      );
      game.hintTimers.push(
        setTimeout(() => this.revealHint(room.id, game), delay),
      );
    }
  }

  // feature15: fire one scheduled hint (guards: the same game, still drawing)
  private revealHint(roomId: string, game: Game): void {
    const room = this.rooms.get(roomId);
    if (!room || room.game !== game || game.phase !== "drawing") return;
    const word = game.word;
    const candidates = [...new Set(word.toLowerCase().split(""))].filter(
      (ch) => ch !== " " && !game.revealedLetters.has(ch),
    );
    if (candidates.length === 0) return;
    const letter = candidates[Math.floor(Math.random() * candidates.length)];
    game.revealedLetters.add(letter);
    const hints: { index: number; letter: string }[] = [];
    for (let i = 0; i < word.length; i++) {
      if (word[i].toLowerCase() === letter) {
        hints.push({ index: i, letter: word[i] });
      }
    }
    this.io.to(roomId).emit("hint", { hints });
  }

  // feature11: seat-order rotation — the player after `afterId` (wrap-around);
  // if `afterId` already left, start again from the first remaining player
  private nextDrawerId(room: Room, afterId: string): string | undefined {
    const ids = [...room.players.keys()];
    if (ids.length === 0) return undefined;
    const i = ids.indexOf(afterId);
    return i === -1 ? ids[0] : ids[(i + 1) % ids.length];
  }

  // feature11: end the drawing phase and reveal the word; after a short
  // delay either the next round starts (rotated drawer) or the game ends
  private endRound(
    room: Room,
    game: Game,
    reason: "time" | "all_guessed" | "drawer_left",
  ): void {
    if (this.rooms.get(room.id) !== room || room.game !== game) return;
    if (game.phase !== "drawing") return;
    game.endRound();
    const lastRound = game.round >= room.settings.rounds;
    const scores = this.playerList(room).map((p) => ({
      playerId: p.id,
      name: p.name,
      score: p.score,
    }));
    this.io.to(room.id).emit("round_end", {
      word: game.word,
      reason,
      scores,
      nextDrawer: lastRound
        ? null
        : (this.nextDrawerId(room, game.drawerId) ?? null),
    });
    setTimeout(() => this.advanceRound(room.id), REVEAL_MS);
  }

  // feature11: after the reveal — game over once `rounds` rounds elapsed,
  // otherwise rotate to the next drawer for the following round
  private advanceRound(roomId: string): void {
    const room = this.rooms.get(roomId);
    const game = room?.game;
    if (!room || !game || game.phase !== "round_end") return;
    if (game.round >= room.settings.rounds) {
      game.phase = "game_over";
      const standings = [...this.playerList(room)].sort(
        (a, b) => b.score - a.score,
      );
      const top = standings[0]?.score ?? 0;
      this.io.to(room.id).emit("game_over", {
        winners: standings.filter((p) => p.score === top),
      });
      return;
    }
    game.round += 1;
    this.beginWordSelect(room, game, this.nextDrawerId(room, game.drawerId));
  }

  // membership + phase/drawer permission for anything drawn on the board:
  // no game yet = pre-start sandbox; once a game runs only the drawer draws,
  // and only after the word was chosen (feature10)
  private drawRoom(socket: Socket): string | null {
    const roomId = this.membership.get(socket.id);
    if (!roomId) return null;
    const room = this.rooms.get(roomId);
    if (!room) return null;
    const game = room.game;
    if (!game) return roomId; // pre-start sandbox (raw-socket tests)
    if (game.phase !== "drawing") return null;
    if (game.drawerId !== socket.id) return null;
    return roomId;
  }

  // stroke streaming: draw_start/move/end in, draw_data out to the whole room
  private handleDrawStart(socket: Socket, payload?: DrawStartPayload): void {
    const roomId = this.drawRoom(socket);
    if (!roomId) return;
    const x = Number(payload?.x);
    const y = Number(payload?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const size = Number(payload?.size);
    const color =
      typeof payload?.color === "string" && payload.color.length <= 64
        ? payload.color
        : "rgb(0,0,0)";
    const rawTool = payload?.tool;
    const stroke: Stroke = {
      points: [{ x, y }],
      color,
      size: Number.isFinite(size) ? Math.min(120, Math.max(1, size)) : 10,
      tool: rawTool === "eraser" || rawTool === "fill" ? rawTool : "brush",
    };
    this.liveStrokes.set(socket.id, stroke);
    this.io.to(roomId).emit("draw_data", {
      playerId: socket.id,
      event: "start",
      stroke: { ...stroke, points: [{ x, y }] },
    });
  }

  private handleDrawMove(socket: Socket, payload?: DrawPointPayload): void {
    const roomId = this.membership.get(socket.id);
    const stroke = this.liveStrokes.get(socket.id);
    if (!roomId || !stroke) return;
    const x = Number(payload?.x);
    const y = Number(payload?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const point: { x: number; y: number; size?: number } = { x, y };
    const size = Number(payload?.size);
    if (Number.isFinite(size)) {
      point.size = Math.min(120, Math.max(1, size)); // pen-pressure width
    }
    stroke.points.push(point);
    this.io.to(roomId).emit("draw_data", {
      playerId: socket.id,
      event: "move",
      point,
    });
  }

  private handleDrawEnd(socket: Socket): void {
    const roomId = this.membership.get(socket.id);
    if (!roomId || !this.liveStrokes.delete(socket.id)) return;
    this.io.to(roomId).emit("draw_data", {
      playerId: socket.id,
      event: "end",
    });
  }

  // clear wipes the whole board; undo removes the caller's last stroke
  private handleCanvasClear(socket: Socket): void {
    const roomId = this.drawRoom(socket);
    if (!roomId) return;
    this.liveStrokes.delete(socket.id);
    this.io.to(roomId).emit("canvas_clear", { playerId: socket.id });
  }

  private handleDrawUndo(socket: Socket): void {
    const roomId = this.drawRoom(socket);
    if (!roomId) return;
    this.io.to(roomId).emit("draw_undo", { playerId: socket.id });
  }

  // feature12: chat — any member, any phase; the original rate-limits
  // floods and answers the sender only with a "Spam detected!" notice
  // feature12/13: shared rate limit — floods answer the SENDER only with
  // chat_spam (the original id32 notice); false = the message was dropped
  private limitInput(socket: Socket): boolean {
    const now = Date.now();
    const times = (this.chatTimes.get(socket.id) ?? []).filter(
      (t) => now - t < 2000,
    );
    times.push(now);
    this.chatTimes.set(socket.id, times);
    if (times.length > 5) {
      socket.emit("chat_spam", {});
      return false;
    }
    return true;
  }

  private handleChat(socket: Socket, payload: ChatPayload): void {
    const roomId = this.membership.get(socket.id);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    if (!room) return;
    const player = room.getPlayer(socket.id);
    if (!player) return;
    const text = String(payload?.text ?? "")
      .trim()
      .slice(0, 200);
    if (!text) return;
    if (!this.limitInput(socket)) return;
    this.io.to(roomId).emit("chat_message", {
      playerId: socket.id,
      playerName: player.name,
      text,
    });
  }

  // feature13: guesses — the client sends `guess` for everything typed while
  // the drawing phase runs (original: one Na=30 pipeline, the server
  // converts matches). A correct answer marks the player as guessed and
  // notifies the room; everything else (wrong guess, drawer chat, already-
  // guessed player, other phases) falls through to the chat pipeline with
  // the original's per-viewer visibility filtered on the client (Ba()).
  private handleGuess(socket: Socket, payload: ChatPayload): void {
    const roomId = this.membership.get(socket.id);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    if (!room) return;
    const player = room.getPlayer(socket.id);
    if (!player) return;
    const text = String(payload?.text ?? "")
      .trim()
      .slice(0, 200);
    if (!text) return;
    if (!this.limitInput(socket)) return;
    const game = room.game;
    const correct =
      !!game &&
      game.phase === "drawing" &&
      socket.id !== game.drawerId &&
      !game.guessedPlayers.has(socket.id) &&
      text.toLowerCase() === game.word.trim().toLowerCase();
    if (!correct || !game) {
      this.io.to(roomId).emit("chat_message", {
        playerId: socket.id,
        playerName: player.name,
        text,
      });
      return;
    }
    // feature14: scoring (PDF: points for correct guesses, most points
    // wins) — faster guesses worth more: points = max(25, 100 × timeLeft /
    // drawTime), first guesser of the round +50, and the drawer earns 25%
    // of every correct guess (nobody guesses → nobody scores)
    const timeLeft = game.getTimeLeft();
    const ratio =
      room.settings.drawTime > 0
        ? Math.max(0, timeLeft) / room.settings.drawTime
        : 0;
    const firstGuess = game.guessedPlayers.size === 0;
    const points =
      (firstGuess ? 50 : 0) + Math.max(25, Math.round(100 * ratio));
    player.score += points;
    const drawer =
      game.drawerId !== socket.id ? room.getPlayer(game.drawerId) : undefined;
    if (drawer) drawer.score += Math.round(points * 0.25);
    game.guessedPlayers.add(socket.id);
    const base = {
      correct: true as const,
      playerId: socket.id,
      playerName: player.name,
      points,
      // authoritative totals after this guess — clients refresh their rows
      scores: this.playerList(room).map((p) => ({
        playerId: p.id,
        score: p.score,
      })),
    };
    // everyone learns who guessed; only the guesser receives the word
    // (original Da={id,word}, used solely by the guesser to fill hints)
    socket.to(roomId).emit("guess_result", base);
    socket.emit("guess_result", { ...base, word: game.word });
    // every non-drawer has guessed → the round ends early (original reason
    // B → "Everyone guessed the word!")
    const guessers = this.playerList(room).filter(
      (p) => p.id !== game.drawerId,
    );
    if (
      guessers.length > 0 &&
      guessers.every((p) => game.guessedPlayers.has(p.id))
    ) {
      this.endRound(room, game, "all_guessed");
    }
  }
}
