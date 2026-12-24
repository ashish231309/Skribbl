// MessageHandler: owns the room registry and routes socket events
import { Server, Socket } from "socket.io";
import { Room, generateRoomCode } from "./room";
import { Game } from "./game";
import { Player } from "./player";
import { DEFAULT_SETTINGS, validateSettings } from "./settings";
import { RoomSettings, Stroke } from "./types";
import { pickWordOptions } from "./words";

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

interface WordChosenPayload {
  word?: unknown;
}

export class MessageHandler {
  readonly rooms = new Map<string, Room>();
  private readonly membership = new Map<string, string>(); // socketId -> roomId
  private readonly liveStrokes = new Map<string, Stroke>(); // socketId -> in-progress stroke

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
  }

  // remove the socket's player from its room, notify others, drop empty rooms
  private leaveCurrentRoom(socket: Socket): void {
    const roomId = this.membership.get(socket.id);
    if (!roomId) return;
    this.membership.delete(socket.id);
    socket.leave(roomId);
    const room = this.rooms.get(roomId);
    if (!room) return;
    room.removePlayer(socket.id);
    if (room.players.size ===0) {
      this.rooms.delete(roomId);
      return;
    }
    socket.to(roomId).emit("player_left", {
      playerId: socket.id,
      players: this.playerList(room),
    });
    // feature10: the drawer left mid-selection -> no soft-lock, the next
    // player (host after migration) gets a fresh word choice
    const game = room.game;
    if (game?.phase === "word_select" && game.drawerId === socket.id) {
      this.beginWordSelect(room, game);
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
    if (room.game) {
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
    const game = room.startGame();
    this.io.to(room.id).emit("start_game", { players: this.playerList(room) });
    this.beginWordSelect(room, game);
    ack?.({ ok: true });
  }

  // feature10: first turn — the host draws first; each player gets a round_start,
  // only the drawer's copy carries the word options (PDF event contract)
  private beginWordSelect(room: Room, game: Game): void {
    const drawer = room.host ?? [...room.players.values()][0];
    if (!drawer) return;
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
}
