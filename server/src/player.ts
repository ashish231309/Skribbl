// Player: one participant in a room (identity, avatar, score and lobby flags)
export class Player {
  readonly id: string;
  name: string;
  avatar: number[];
  score = 0;
  isHost = false;
  isReady = false;

  constructor(id: string, name: string, avatar?: number[]) {
    this.id = id;
    this.name = name.trim() || "Player";
    this.avatar = sanitizeAvatar(avatar);
  }

  // shape sent to other clients in lobby/player-list broadcasts
  toPublic() {
    return {
      id: this.id,
      name: this.name,
      avatar: this.avatar,
      score: this.score,
      isHost: this.isHost,
      isReady: this.isReady,
    };
  }
}

// avatar = [color, eyes, mouth, special] indices into the10x10 sprite atlases
// (special -1 = none); anything malformed falls back to a random face
export function sanitizeAvatar(input?: unknown): number[] {
  const rnd = () => Math.floor(Math.random() * 100);
  if (!Array.isArray(input) || input.length !== 4) {
    return [rnd(), rnd(), rnd(), -1];
  }
  const layer = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 99 ? n : fallback;
  };
  const sp = Number(input[3]);
  const special = Number.isInteger(sp) && sp >= -1 && sp <= 99 ? sp : -1;
  return [
    layer(input[0], rnd()),
    layer(input[1], rnd()),
    layer(input[2], rnd()),
    special,
  ];
}
