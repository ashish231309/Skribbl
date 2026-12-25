// Room: a match instance — its players, settings and Game
import { Game } from "./game";
import { Player } from "./player";
import { DEFAULT_SETTINGS } from "./settings";
import { RoomSettings } from "./types";
import { WordEntry } from "./words";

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
  readonly isPublic: boolean; // public rooms are joinable via join_public (Play!)
  // host-supplied custom words, validated when the game starts (id22 payload)
  customWords: WordEntry[] = [];
  // public rooms auto-start ~2s after enough players are present
  autoStartTimer: NodeJS.Timeout | null = null;
  // moderation (original player modal): bans + kick history by IP, an
  // optional votekick in flight, votekick initiator cooldowns, reports
  readonly bannedIps = new Set<string>();
  readonly kickLog = new Map<string, { count: number; until: number }>();
  votekick: {
    targetId: string;
    initiatorId: string;
    voters: Set<string>;
    timer: NodeJS.Timeout;
  } | null = null;
  readonly votekickCooldowns = new Map<string, number>();
  readonly reports: { targetId: string; reporterId: string; reasons: string[] }[] = [];

  constructor(
    id: string,
    settings: RoomSettings = DEFAULT_SETTINGS,
    isPublic = false,
  ) {
    this.id = id;
    this.settings = { ...settings };
    this.isPublic = isPublic;
  }

  get host(): Player | undefined {
    return [...this.players.values()].find((p) => p.isHost);
  }

  get isFull(): boolean {
    return this.players.size >= this.settings.maxPlayers;
  }

  addPlayer(id: string, name: string, avatar?: number[]): Player {
    const player = new Player(id, name, avatar);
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
