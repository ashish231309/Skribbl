// MessageHandler: owns the room registry and routes socket events
import { Server, Socket } from "socket.io";
import { Room, generateRoomCode } from "./room";
import { Player } from "./player";
import { validateSettings } from "./settings";
import { RoomSettings } from "./types";

interface CreateRoomPayload {
  hostName: string;
  settings?: Partial<RoomSettings>;
  avatar?: number[];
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

export class MessageHandler {
  readonly rooms = new Map<string, Room>();
  private readonly membership = new Map<string, string>(); // socketId -> roomId

  constructor(private readonly io: Server) {}

  attach(socket: Socket): void {
    console.log(`client connected: ${socket.id}`);
    socket.on("create_room", (payload: CreateRoomPayload, ack) =>
      this.handleCreateRoom(socket, payload, ack),
    );
    socket.on("join_room", (payload: JoinRoomPayload, ack) =>
      this.handleJoinRoom(socket, payload, ack),
    );
    socket.on("player_ready", (payload: ReadyPayload) =>
      this.handlePlayerReady(socket, payload),
    );
    socket.on("start_game", (payload: unknown, ack) =>
      this.handleStartGame(socket, payload, ack),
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
    this.leaveCurrentRoom(socket);
    let id = generateRoomCode();
    while (this.rooms.has(id)) id = generateRoomCode();
    const room = new Room(id, settings);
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

  private handleDisconnect(socket: Socket): void {
    console.log(`client disconnected: ${socket.id}`);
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
    const waiting = this.playerList(room).filter((p) => !p.isReady);
    if (waiting.length > 0) {
      ack?.({
        ok: false,
        error: `Waiting for ${waiting.map((p) => p.name).join(", ")} to ready up`,
      });
      return;
    }
    room.startGame();
    this.io.to(room.id).emit("start_game", { players: this.playerList(room) });
    ack?.({ ok: true });
  }
}
