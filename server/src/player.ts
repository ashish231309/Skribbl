// Player: one participant in a room (identity, score and lobby flags)
export class Player {
  readonly id: string;
  name: string;
  score =0;
  isHost = false;
  isReady = false;

  constructor(id: string, name: string) {
    this.id = id;
    this.name = name.trim() || "Player";
  }

  // shape sent to other clients in lobby/player-list broadcasts
  toPublic() {
    return {
      id: this.id,
      name: this.name,
      score: this.score,
      isHost: this.isHost,
      isReady: this.isReady,
    };
  }
}
