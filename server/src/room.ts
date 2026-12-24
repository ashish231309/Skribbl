// Room: a match instance — its players, settings and Game
import { Game } from "./game";
import { Player } from "./player";
import { RoomSettings } from "./types";

export const DEFAULT_SETTINGS: RoomSettings = {
  maxPlayers:8,
  rounds:3,
  drawTime:80,
  wordCount:3,
  hints:2,
};

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // excludes0/O/1/I

//6-character room code with unambiguous characters
export function generateRoomCode(length =6): string {
  let code = "";
  for (let i =0; i < length; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export class Room {
  readonly id: string;
  settings: RoomSettings;
  readonly players = new Map<string, Player>();
  game: Game | null = null;

  constructor(id: string, overrides: Partial<RoomSettings> = {}) {
    this.id = id;
    this.settings = { ...DEFAULT_SETTINGS, ...overrides };
  }

  get host(): Player | undefined {
    return [...this.players.values()].find((p) => p.isHost);
  }

  get isFull(): boolean {
    return this.players.size >= this.settings.maxPlayers;
  }

  addPlayer(id: string, name: string): Player {
    const player = new Player(id, name);
    if (this.players.size ===0) player.isHost = true;
    this.players.set(id, player);
    return player;
  }

  removePlayer(id: string): Player | undefined {
    const player = this.players.get(id);
    if (!player) return undefined;
    this.players.delete(id);
    if (player.isHost) this.promoteNextHost();
    return player;
  }

  getPlayer(id: string): Player | undefined {
    return this.players.get(id);
  }

  // host starts the match: create its Game
  startGame(): Game {
    this.game = new Game(this.settings);
    return this.game;
  }

  private promoteNextHost(): void {
    const next = this.players.values().next();
    if (!next.done) next.value.isHost = true;
  }
}
