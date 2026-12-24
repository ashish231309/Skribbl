// Game: match state for one room — phases, rounds, strokes and scores
import { Phase, RoomSettings, Stroke } from "./types";

export class Game {
  phase: Phase = "lobby";
  round =0;
  drawerId = "";
  word = "";
  wordOptions: string[] = [];
  strokes: Stroke[] = [];
  guessedPlayers = new Set<string>();
  timeLeft =0;
  private timer: NodeJS.Timeout | null = null;

  constructor(readonly settings: RoomSettings) {}

  // feature10: a turn begins — the drawer picks one of the offered words
  startWordSelect(drawerId: string, wordOptions: string[]): void {
    this.phase = "word_select";
    this.drawerId = drawerId;
    this.wordOptions = wordOptions;
    this.word = "";
    this.round = Math.max(1, this.round);
  }

  // feature10: the drawer's choice starts the drawing phase
  chooseWord(word: string): void {
    this.word = word;
    this.wordOptions = [];
    this.phase = "drawing";
  }

  // clear round-scoped state before a new round starts
  reset(): void {
    this.word = "";
    this.wordOptions = [];
    this.strokes = [];
    this.guessedPlayers.clear();
    this.timeLeft =0;
    this.stopTimer();
  }

  stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
