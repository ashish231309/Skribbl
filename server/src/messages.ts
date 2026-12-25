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

// original close guess: edit distance 1, or 2 for words longer than 6
// letters (the server then broadcasts "$ is close!" to the room)
function isCloseGuess(guess: string, word: string): boolean {
  const a = guess.trim().toLowerCase();
  const b = word.trim().toLowerCase();
  if (!a || a === b) return false;
  const threshold = b.length > 6 ? 2 : 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
    if (prev[b.length] > threshold && i > threshold && Math.abs(a.length - b.length) > threshold) {
      // early exit is unsafe in general; fall through to full DP result
    }
  }
  return prev[b.length] <= threshold;
}

interface CreateRoomPayload {
  hostName: string;
  settings?: Partial<RoomSettings>;
  avatar?: number[];
  isPublic?: boolean;
  lang?: unknown; // home-screen word language (original login payload)
}

interface JoinRoomPayload {
  roomId: string;
  playerName: string;
  avatar?: number[];
  lang?: unknown; // join_public: word language picked on the home screen
}

// everything a client needs to reconstruct a match it joins mid-game
// (original join payload carries state + drawCommands — the stroke history
// and round state that keep late joiners in sync)
interface JoinGameState {
  phase: Game["phase"];
  round: number;
  totalRounds: number;
  drawerId: string;
  wordLength: number;
  wordLengths?: [number, number] | null; // combination mode slot layout
  word: string; // drawer / reveal only — guessers stay blind
  timeLeft: number;
  reason?: string; // round_end: why the round ended
  scores?: { playerId: string; name: string; score: number; gained: number }[]; // round_end reveal scoreboard
  revealed: { index: number; letter: string }[]; // hint pairs shown so far
  strokes: Stroke[];
  guessedIds: string[];
  winners?: { id: string; name: string; score: number }[]; // game_over
}

interface JoinAck {
  ok: boolean;
  roomId?: string;
  players?: ReturnType<Player["toPublic"]>[];
  settings?: RoomSettings;
  selfId?: string;
  isPublic?: boolean;
  game?: JoinGameState | null;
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
  word2?: unknown; // combination mode: the second picked word
}

interface KickPayload {
  targetId?: unknown;
  ban?: unknown;
}

interface ReportPayload {
  targetId?: unknown;
  reasons?: unknown;
}

interface ModAck {
  ok: boolean;
  error?: string;
}

interface StartPayload {
  customWords?: unknown; // host's comma-separated custom word list (id22)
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
    socket.on("start_game", (payload: StartPayload, ack) =>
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
    socket.on("vote", (payload: { like?: unknown }) => this.handleVote(socket, payload));
    socket.on("kick_player", (payload: KickPayload, ack) =>
      this.handleKickPlayer(socket, payload, ack),
    );
    socket.on("votekick", (payload: KickPayload, ack) =>
      this.handleVotekick(socket, payload, ack),
    );
    socket.on("report_player", (payload: ReportPayload, ack) =>
      this.handleReportPlayer(socket, payload, ack),
    );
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
    // home-screen language: seeds the room's word bank (settings.lang wins
    // only when no top-level lang is sent, matching the original login)
    if (payload?.lang !== undefined) {
      const langNum = Number(payload.lang);
      if (!Number.isInteger(langNum) || langNum < 0 || langNum > 27) {
        ack?.({ ok: false, error: "lang must be a whole number between 0 and 27" });
        return;
      }
      settings.lang = langNum;
    }
    this.leaveCurrentRoom(socket);
    let id = generateRoomCode();
    while (this.rooms.has(id)) id = generateRoomCode();
    const room = new Room(id, settings, Boolean(payload?.isPublic));
    const player = room.addPlayer(socket.id, name, payload.avatar);
    this.rooms.set(id, room);
    this.membership.set(socket.id, id);
    socket.join(id);
    if (!room.isPublic) {
      this.io.to(id).emit("owner_changed", { playerName: player.name });
    }
    ack?.(this.ackFor(room, socket.id));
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
      ack?.(this.ackFor(room, socket.id));
      return;
    }
    const blocked = this.joinBlockReason(room, socket);
    if (blocked) {
      ack?.({ ok: false, error: blocked });
      return;
    }
    this.leaveCurrentRoom(socket);
    const player = room.addPlayer(socket.id, name, payload.avatar);
    this.membership.set(socket.id, id);
    socket.join(id);
    socket.to(id).emit("player_joined", {
      player: this.view(room, player),
      players: this.playerList(room),
    });
    ack?.(this.ackFor(room, socket.id));
    if (room.isPublic) this.maybeAutoStart(room);
  }

  // Play!: join a random open public room, or create one (PDF "public room" feature).
  // Public rooms follow the original matchmaking: no host exposure, default
  // locked settings (lang picked on the home screen), auto-start at2 players.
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
    const langNum = Number(payload?.lang);
    const lang =
      Number.isInteger(langNum) && langNum >= 0 && langNum <= 27 ? langNum : 0;
    this.leaveCurrentRoom(socket);
    const open = [...this.rooms.values()].filter(
      (r) => r.isPublic && !r.isFull && !this.joinBlockReason(r, socket),
    );
    open.sort((a, b) => a.players.size - b.players.size); // least crowded first
    let room = open[open.length -1]; // newest among the least crowded
    let created = false;
    if (!room) {
      let id = generateRoomCode();
      while (this.rooms.has(id)) id = generateRoomCode();
      room = new Room(id, { ...DEFAULT_SETTINGS, lang }, true);
      this.rooms.set(id, room);
      created = true;
    }
    const player = room.addPlayer(socket.id, name, payload.avatar);
    this.membership.set(socket.id, room.id);
    socket.join(room.id);
    if (!created) {
      socket.to(room.id).emit("player_joined", {
        player: this.view(room, player),
        players: this.playerList(room),
      });
    }
    ack?.(this.ackFor(room, socket.id));
    // two players in the room -> the match starts itself (original public play)
    this.maybeAutoStart(room);
  }

  // host edits room settings from the private-lobby .room form, lobby only;
  // public rooms keep the original's locked default settings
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
    if (room.isPublic) {
      ack?.({ ok: false, error: "Settings cannot be changed in public rooms" });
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
  private leaveCurrentRoom(
    socket: Socket,
    reason: "left" | "kicked" | "banned" = "left",
  ): void {
    const roomId = this.membership.get(socket.id);
    if (!roomId) return;
    this.membership.delete(socket.id);
    socket.leave(roomId);
    const room = this.rooms.get(roomId);
    if (!room) return;
    const leavingName = room.getPlayer(socket.id)?.name ?? "";
    const wasHost = room.getPlayer(socket.id)?.isHost === true;
    room.removePlayer(socket.id);
    if (room.players.size ===0) {
      if (room.autoStartTimer) {
        clearTimeout(room.autoStartTimer);
        room.autoStartTimer = null;
      }
      this.rooms.delete(roomId);
      return;
    }
    socket.to(roomId).emit("player_left", {
      playerId: socket.id,
      playerName: leavingName,
      reason,
      players: this.playerList(room),
    });
    // moderation: keep an in-flight votekick consistent with the leaver
    if (room.votekick) {
      if (room.votekick.targetId === socket.id) {
        this.clearVotekick(room, false);
      } else {
        room.votekick.voters.delete(socket.id);
        if (room.votekick.voters.size === 0) this.clearVotekick(room, false);
        else this.broadcastVotekick(room);
      }
    }
    if (wasHost && !room.isPublic) {
      const host = room.host;
      if (host) {
        this.io.to(roomId).emit("owner_changed", { playerName: host.name });
      }
    }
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
    return [...room.players.values()].map((p) => this.view(room, p));
  }

  private ipOf(socket: Socket): string {
    const addr = socket.handshake.address ?? "";
    return addr.startsWith("::ffff:") ? addr.slice(7) : addr;
  }

  // original join errors driven by moderation: banned / kicked too many
  // times (>= 3 kicks) / still on the 60s kick cooldown
  private joinBlockReason(room: Room, socket: Socket): string | null {
    const ip = this.ipOf(socket);
    if (room.bannedIps.has(ip)) return "You are banned from this room!";
    const log = room.kickLog.get(ip);
    if (log) {
      if (log.count >= 3) return "You have been kicked too many times!";
      if (log.until > Date.now()) return "You are on a kick cooldown!";
    }
    return null;
  }

  private clearVotekick(room: Room, cooldownInitiator: boolean): void {
    const vk = room.votekick;
    if (!vk) return;
    clearTimeout(vk.timer);
    room.votekick = null;
    if (cooldownInitiator) {
      room.votekickCooldowns.set(vk.initiatorId, Date.now() + 30_000);
    }
  }

  private broadcastVotekick(room: Room): void {
    const vk = room.votekick;
    if (!vk) return;
    const initiator = room.getPlayer(vk.initiatorId);
    const target = room.getPlayer(vk.targetId);
    if (!initiator || !target) return;
    const needed = Math.floor((room.players.size - 1) / 2) + 1;
    this.io.to(room.id).emit("votekick_update", {
      initiatorId: vk.initiatorId,
      initiatorName: initiator.name,
      targetId: vk.targetId,
      targetName: target.name,
      votes: vk.voters.size,
      needed,
    });
  }

  // shared kick/ban removal: reason rides player_left, target gets kicked
  private removeAsModerated(
    room: Room,
    targetId: string,
    reason: "kicked" | "banned",
  ): void {
    const targetSocket = this.io.sockets.sockets.get(targetId);
    if (!targetSocket) return;
    if (room.votekick?.targetId === targetId) this.clearVotekick(room, false);
    const ip = this.ipOf(targetSocket);
    const log = room.kickLog.get(ip) ?? { count: 0, until: 0 };
    log.count += 1;
    log.until = Date.now() + 60_000;
    room.kickLog.set(ip, log);
    if (reason === "banned") room.bannedIps.add(ip);
    targetSocket.emit("kicked", { reason });
    this.leaveCurrentRoom(targetSocket, reason);
    targetSocket.disconnect(true);
  }

  // owner direct kick/ban (original player-modal buttons, private rooms)
  private handleKickPlayer(
    socket: Socket,
    payload: KickPayload,
    ack?: (res: ModAck) => void,
  ): void {
    const roomId = this.membership.get(socket.id);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    const player = room?.getPlayer(socket.id);
    if (!room || !player) {
      ack?.({ ok: false, error: "Room not found" });
      return;
    }
    const targetId = String(payload?.targetId ?? "");
    const target = room.getPlayer(targetId);
    if (!target || target.id === socket.id) {
      ack?.({ ok: false, error: "Player not found" });
      return;
    }
    const ban = payload?.ban === true;
    if (!player.isHost || room.isPublic) {
      ack?.({
        ok: false,
        error: ban
          ? "Only the room owner can ban players"
          : "Only the room owner can kick players",
      });
      return;
    }
    this.removeAsModerated(room, targetId, ban ? "banned" : "kicked");
    ack?.({ ok: true });
  }

  // votekick (original): clicking Votekick starts a vote against a player
  // (the lobby owner is protected); further clicks add votes, broadcast as
  // "$ is voting to kick $ (votes/needed)" until majority kicks the target
  // or the vote expires after 30s (initiator then on a 30s cooldown)
  private handleVotekick(
    socket: Socket,
    payload: KickPayload,
    ack?: (res: ModAck) => void,
  ): void {
    const roomId = this.membership.get(socket.id);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    const player = room?.getPlayer(socket.id);
    if (!room || !player) {
      ack?.({ ok: false, error: "Room not found" });
      return;
    }
    const targetId = String(payload?.targetId ?? "");
    const target = room.getPlayer(targetId);
    if (!target || target.id === socket.id) {
      ack?.({ ok: false, error: "Player not found" });
      return;
    }
    if (target.isHost) {
      ack?.({ ok: false, error: "You can not votekick the lobby owner!" });
      return;
    }
    const active = room.votekick;
    if (active && active.targetId !== targetId) {
      ack?.({ ok: false, error: "A votekick is already in progress!" });
      return;
    }
    if (!active) {
      if ((room.votekickCooldowns.get(socket.id) ?? 0) > Date.now()) {
        ack?.({ ok: false, error: "You are on a kick cooldown!" });
        return;
      }
      room.votekick = {
        targetId,
        initiatorId: socket.id,
        voters: new Set([socket.id]),
        timer: setTimeout(() => this.clearVotekick(room, true), 30_000),
      };
    } else {
      if (active.voters.has(socket.id)) {
        ack?.({ ok: true });
        return;
      }
      active.voters.add(socket.id);
    }
    const vk = room.votekick;
    const needed = Math.floor((room.players.size - 1) / 2) + 1;
    if (vk && vk.voters.size >= needed) {
      this.clearVotekick(room, true);
      this.removeAsModerated(room, targetId, "kicked");
    } else {
      this.broadcastVotekick(room);
    }
    ack?.({ ok: true });
  }

  private handleReportPlayer(
    socket: Socket,
    payload: ReportPayload,
    ack?: (res: ModAck) => void,
  ): void {
    const roomId = this.membership.get(socket.id);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    const player = room?.getPlayer(socket.id);
    if (!room || !player) {
      ack?.({ ok: false, error: "Room not found" });
      return;
    }
    const targetId = String(payload?.targetId ?? "");
    const target = room.getPlayer(targetId);
    const reasons = Array.isArray(payload?.reasons)
      ? payload.reasons.map((r) => String(r)).slice(0, 5)
      : [];
    if (!target || target.id === socket.id) {
      ack?.({ ok: false, error: "Player not found" });
      return;
    }
    if (reasons.length === 0) {
      ack?.({ ok: false, error: "Please select the reasons for your report" });
      return;
    }
    room.reports.push({ targetId, reporterId: socket.id, reasons });
    ack?.({ ok: true });
  }

  // lobby: a player toggles their ready flag; everyone gets the fresh list.
  // Public rooms have no ready step — the original starts them automatically.
  private handlePlayerReady(socket: Socket, payload?: ReadyPayload): void {
    const roomId = this.membership.get(socket.id);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    if (!room || room.isPublic) return;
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
    payload: StartPayload,
    ack?: (res: StartAck) => void,
  ): void {
    const roomId = this.membership.get(socket.id);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room) {
      ack?.({ ok: false, error: "Room not found" });
      return;
    }
    // original: public matches have no start button — they run themselves
    if (room.isPublic) {
      ack?.({ ok: false, error: "Public rooms start automatically" });
      return;
    }
    const player = room.getPlayer(socket.id);
    if (!player?.isHost) {
      ack?.({ ok: false, error: "Only the host can start the game" });
      return;
    }
    // original: a private room needs at least 2 players to start
    if (room.players.size < 2) {
      ack?.({ ok: false, error: "You need at least 2 players to start the game!" });
      return;
    }
    // feature11: a finished game (game_over) may be restarted by the host
    if (room.game && room.game.phase !== "game_over") {
      ack?.({ ok: false, error: "Game already in progress" });
      return;
    }
    // the host never ready-ups (original: only guests gate the start)
    const waiting = this.playerList(room).filter((p) => !p.isHost && !p.isReady);
    if (waiting.length > 0) {
      ack?.({
        ok: false,
        error: `Waiting for ${waiting.map((p) => p.name).join(", ")} to ready up`,
      });
      return;
    }
    // custom words (original id22): comma-separated, min10 words of1-32 chars
    const raw = String(payload?.customWords ?? "").trim();
    if (raw) {
      if (raw.length > 20000) {
        ack?.({ ok: false, error: "Custom words are limited to20000 characters" });
        return;
      }
      const words = [
        ...new Set(
          raw
            .split(/[,\n]+/)
            .map((w) => w.trim())
            .filter(Boolean),
        ),
      ];
      if (words.length < 10) {
        ack?.({
          ok: false,
          error:
            "Custom words need at least10 words (1-32 characters, comma-separated)",
        });
        return;
      }
      if (words.some((w) => w.length > 32)) {
        ack?.({ ok: false, error: "Each custom word must be1-32 characters" });
        return;
      }
      room.customWords = words.map((w) => ({ word: w, category: "custom" }));
    } else {
      room.customWords = [];
    }
    this.startGameInternal(room);
    ack?.({ ok: true });
  }

  // start a fresh match in the room (host path after gates, auto-start path)
  private startGameInternal(room: Room): void {
    if (room.players.size < 2) return;
    if (room.autoStartTimer) {
      clearTimeout(room.autoStartTimer);
      room.autoStartTimer = null;
    }
    for (const p of room.players.values()) p.score = 0; // fresh match
    const game = room.startGame();
    this.io.to(room.id).emit("start_game", { players: this.playerList(room) });
    this.beginWordSelect(room, game);
  }

  // public rooms: once at least two players are present (and no match is
  // running) the game starts itself after a short grace period — the original
  // public flow has no host, ready or start step
  private maybeAutoStart(room: Room, delayMs = 2000): void {
    if (!room.isPublic || room.autoStartTimer) return;
    if (room.players.size < 2) return;
    if (room.game && room.game.phase !== "game_over") return;
    room.autoStartTimer = setTimeout(() => {
      room.autoStartTimer = null;
      if (this.rooms.get(room.id) !== room) return;
      if (room.players.size < 2) return;
      if (room.game && room.game.phase !== "game_over") return;
      this.startGameInternal(room);
    }, delayMs);
  }

  // the join ack shared by create/join/join_public: room identity plus the
  // full mid-game state a late joiner needs (original join payload parity)
  private ackFor(room: Room, socketId: string): JoinAck {
    return {
      ok: true,
      roomId: room.id,
      players: this.playerList(room),
      settings: room.settings,
      selfId: socketId,
      isPublic: room.isPublic,
      game: this.gameStateFor(room, socketId),
    };
  }

  // player view as sent in broadcasts — public rooms expose no host and no
  // ready flags (the original public match has neither concept)
  private view(room: Room, player: Player): ReturnType<Player["toPublic"]> {
    const pub = player.toPublic();
    if (room.isPublic) {
      pub.isHost = false;
      pub.isReady = false;
    }
    return pub;
  }

  // reconstruct a running match for a joining socket: phase, timer, revealed
  // hints, stroke history (original state + drawCommands), guessers, winners
  private gameStateFor(room: Room, socketId: string): JoinGameState | null {
    const game = room.game;
    if (!game || game.phase === "lobby") return null;
    const iAmDrawer = game.drawerId === socketId;
    const reveal = game.phase === "round_end" || game.phase === "game_over";
    // hint pairs for guessers from the letters revealed so far (Ma payload)
    const revealed: { index: number; letter: string }[] = [];
    if (game.word && !iAmDrawer) {
      for (const ch of game.revealedLetters) {
        for (let i = 0; i < game.word.length; i++) {
          if (game.word[i].toLowerCase() === ch) {
            revealed.push({ index: i, letter: game.word[i] });
          }
        }
      }
    }
    let winners: JoinGameState["winners"];
    if (game.phase === "game_over") {
      const standings = [...this.playerList(room)].sort(
        (a, b) => b.score - a.score,
      );
      const top = standings[0]?.score ?? 0;
      winners = standings.filter((p) => p.score === top);
    }
    return {
      phase: game.phase,
      round: game.round,
      totalRounds: room.settings.rounds,
      drawerId: game.drawerId,
      wordLength: game.word ? game.word.length : 0,
      wordLengths: game.wordLengths ?? null,
      // the word itself only for the drawer or during the reveal
      word: iAmDrawer || reveal ? game.word : "",
      timeLeft:
        game.phase === "drawing"
          ? game.getTimeLeft()
          : game.phase === "word_select"
            ? room.settings.drawTime
            : 0,
      reason: game.lastReason,
      scores: game.phase === "round_end" ? game.lastRevealScores : undefined,
      revealed,
      strokes: game.strokes,
      guessedIds: [...game.guessedPlayers],
      winners,
    };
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
    // combination mode offers two halves (2× wordCount words the drawer pairs
    // up); words come from the room's language bank, mixed with custom words
    const count =
      room.settings.wordMode === 2
        ? room.settings.wordCount * 2
        : room.settings.wordCount;
    const wordOptions = pickWordOptions(
      count,
      room.settings.lang,
      room.customWords,
      room.settings.customWordsonly,
    );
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
    // original: the drawer has 15s to choose — then a word is auto-picked
    if (game.wordSelectTimer) clearTimeout(game.wordSelectTimer);
    game.wordSelectTimer = setTimeout(() => {
      if (room.game !== game || game.phase !== "word_select") return;
      const pick = (arr: string[]): string =>
        arr[Math.floor(Math.random() * arr.length)];
      if (room.settings.wordMode === 2) {
        const half = Math.ceil(wordOptions.length / 2);
        const w1 = pick(wordOptions.slice(0, half));
        const w2 = pick(wordOptions.slice(half));
        this.startDrawing(room, game, `${w1} ${w2}`, [w1.length, w2.length]);
      } else {
        this.startDrawing(room, game, pick(wordOptions), null);
      }
    }, 15_000);
  }

  // feature10: the drawer picks one of the offered words -> drawing phase.
  // The broadcast carries only the length; guessers never receive the word.
  // Combination mode (original ha([i,j])) takes two picks — one from each
  // half of the options — joined into "w1 w2".
  private handleWordChosen(socket: Socket, payload: WordChosenPayload): void {
    const roomId = this.membership.get(socket.id);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    const game = room?.game;
    if (!room || !game) return;
    if (game.phase !== "word_select" || game.drawerId !== socket.id) return;
    const word = String(payload?.word ?? "").trim();
    if (!game.wordOptions.includes(word)) return;
    let finalWord = word;
    let wordLengths: [number, number] | null = null;
    if (room.settings.wordMode === 2) {
      const half = game.wordOptions.length / 2;
      const firstIndex = game.wordOptions.indexOf(word);
      const word2 = String(payload?.word2 ?? "").trim();
      const secondIndex = game.wordOptions.indexOf(word2);
      if (firstIndex < 0 || firstIndex >= half) return;
      if (secondIndex < half) return; // second pick must come from the 2nd half
      finalWord = `${word} ${word2}`;
      wordLengths = [word.length, word2.length];
    }
    this.startDrawing(room, game, finalWord, wordLengths);
  }

  // shared by manual picks and the 15s auto-pick: choose, time, hint
  private startDrawing(
    room: Room,
    game: Game,
    word: string,
    wordLengths: [number, number] | null,
  ): void {
    game.chooseWord(word);
    game.wordLengths = wordLengths;
    this.io.to(room.id).emit("word_chosen", {
      drawerId: game.drawerId,
      wordLength: word.length,
      ...(wordLengths ? { wordLengths } : {}),
    });
    // original: the drawer is told the word privately — on auto-pick they
    // never chose it themselves, but must still see what to draw
    this.io.sockets.sockets.get(game.drawerId)?.emit("word_assigned", { word });
    // feature11: the draw timer runs from the moment the word is picked
    game.startDrawTimer(room.settings.drawTime, () =>
      this.endRound(room, game, "time"),
    );
    // feature15: timed hint reveals — settings.hints letters spread across
    // the round (reveal k at drawTime × k/(N+1), so never at 0% or 100%),
    // each revealing one random not-yet-revealed letter at every position
    // it occurs (original Ma=13 payload = hint pairs). Hidden mode (the
    // original pa() path) reveals no hints at all.
    const hintCount = room.settings.wordMode === 1 ? 0 : room.settings.hints;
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
    // original scoring tail: drawer-left voids the turn's guesser points;
    // otherwise the drawer is paid 25% of them now (nobody guessed -> 0).
    // gained = points earned THIS round per player -- the reveal overlay
    // lists it for everyone (original score triples [id, total, gained];
    // shown as a red 0 when the drawer left or nobody scored)
    const gained = new Map<string, number>();
    if (reason === "drawer_left") {
      for (const [pid, pts] of game.roundPoints) {
        const p = room.getPlayer(pid);
        if (p) p.score -= pts;
      }
    } else if (game.roundPoints.size > 0) {
      for (const [pid, pts] of game.roundPoints) gained.set(pid, pts);
      const total = [...game.roundPoints.values()].reduce((a, b) => a + b, 0);
      const drawer = room.getPlayer(game.drawerId);
      if (drawer) {
        const bonus = Math.round(total * 0.25);
        drawer.score += bonus;
        gained.set(drawer.id, (gained.get(drawer.id) ?? 0) + bonus);
      }
    }
    game.roundPoints.clear();
    game.lastReason = reason; // join state carries it to late joiners
    const lastRound = game.round >= room.settings.rounds;
    const scores = this.playerList(room).map((p) => ({
      playerId: p.id,
      name: p.name,
      score: p.score,
      gained: gained.get(p.id) ?? 0,
    }));
    game.lastRevealScores = scores;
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
      // public matches: the podium shows for ~10s, then either the next
      // match starts (>= 2 players) or the room falls back to the waiting
      // lobby — the podium must never stick on screen for a lone player
      if (room.isPublic && !room.autoStartTimer) {
        room.autoStartTimer = setTimeout(() => {
          room.autoStartTimer = null;
          if (this.rooms.get(room.id) !== room) return;
          if (room.game !== game || game.phase !== "game_over") return;
          if (room.players.size >= 2) {
            this.startGameInternal(room);
          } else {
            room.game = null;
            this.io.to(room.id).emit("room_lobby", {
              players: this.playerList(room),
            });
          }
        }, 10_000);
      }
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
    // stroke history for join-time replay (original e.data.drawCommands) —
    // moves mutate the same object, so history tracks the live stroke
    this.rooms.get(roomId)?.game?.strokes.push(stroke);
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
    const game = this.rooms.get(roomId)?.game;
    if (game) game.strokes.length = 0;
    this.io.to(roomId).emit("canvas_clear", { playerId: socket.id });
  }

  private handleDrawUndo(socket: Socket): void {
    const roomId = this.drawRoom(socket);
    if (!roomId) return;
    const game = this.rooms.get(roomId)?.game;
    if (game && game.strokes.length > 0) game.strokes.pop();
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

  // vote: a guesser rates the drawing (thumbs up/down); one vote per player
  // per round, announced to the room as a system chat line
  private handleVote(socket: Socket, payload: { like?: unknown }): void {
    const roomId = this.membership.get(socket.id);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    const player = room?.getPlayer(socket.id);
    const game = room?.game;
    if (!room || !player || !game) return;
    if (typeof payload?.like !== "boolean") return;
    if (game.phase !== "drawing" || socket.id === game.drawerId) return;
    if (game.votes.has(socket.id)) return;
    game.votes.set(socket.id, payload.like);
    this.io.to(roomId).emit("vote_cast", {
      playerId: socket.id,
      playerName: player.name,
      like: payload.like,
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
      // original close guess: the room only sees "X is close!" -- the
      // guessed text itself is never broadcast (exactly like a correct
      // guess, whose word also never appears in chat)
      if (
        game &&
        game.phase === "drawing" &&
        socket.id !== game.drawerId &&
        !game.guessedPlayers.has(socket.id) &&
        isCloseGuess(text, game.word)
      ) {
        this.io.to(roomId).emit("guess_close", {
          playerId: socket.id,
          playerName: player.name,
        });
        return;
      }
      this.io.to(roomId).emit("chat_message", {
        playerId: socket.id,
        playerName: player.name,
        text,
      });
      return;
    }
    // scoring — the original's exact formula is server-side only (not in
    // the client bundle), but its rules are documented: guessers earn by
    // speed (time left) AND by order (first guesser most, last least);
    // the drawer gains when at least one player guesses; if nobody
    // guesses or the drawer leaves, nobody scores for the turn.
    // Clone formula: max(25, round(100 × timeLeft/drawTime) + 50 − 25×order)
    // where order = correct guesses before this one. The drawer bonus
    // (25% of the round's guesser points) is paid at round end.
    const timeLeft = game.getTimeLeft();
    const ratio =
      room.settings.drawTime > 0
        ? Math.max(0, timeLeft) / room.settings.drawTime
        : 0;
    const order = game.guessedPlayers.size;
    const points = Math.max(25, Math.round(100 * ratio) + 50 - 25 * order);
    player.score += points;
    game.roundPoints.set(socket.id, points);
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
