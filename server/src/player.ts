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

// filled cells per atlas: colors28, eyes57, mouths51 (mirrors the original game)
const AVATAR_LAYER_COUNTS = [28, 57, 51];

// avatar = [color, eyes, mouth, special] indices into the10x10 sprite atlases
// (special -1 = none); anything out of range falls back to a random valid cell
export function sanitizeAvatar(input?: unknown): number[] {
  const rndLayer = (count: number) => Math.floor(Math.random() * count);
  if (!Array.isArray(input) || input.length !== 4) {
    return [rndLayer(28), rndLayer(57), rndLayer(51), -1];
  }
  const layer = (v: unknown, index: number) => {
    const n = Number(v);
    const count = AVATAR_LAYER_COUNTS[index];
    return Number.isInteger(n) && n >= 0 && n < count ? n : rndLayer(count);
  };
  const sp = Number(input[3]);
  const special = Number.isInteger(sp) && sp >= -1 && sp < 80 ? sp : -1;
  return [
    layer(input[0], 0),
    layer(input[1], 1),
    layer(input[2], 2),
    special,
  ];
}
