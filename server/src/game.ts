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
  // guesser points awarded this round, by player — the drawer bonus is
  // paid from this at round end; voided entirely if the drawer leaves
  // (original scoring rules)
  roundPoints = new Map<string, number>();
  votes = new Map<string, boolean>(); // drawing ratings this round
  roundEndAt = 0; // feature11: epoch ms when the draw timer expires
  // combination mode: per-word lengths for the guesser slot layout ("4 5")
  wordLengths: [number, number] | null = null;
  // why the current reveal is showing (time / all_guessed / drawer_left) —
  // carried in join state so late joiners render the same round-end overlay
  lastReason: string | undefined;
  // per-player reveal scoreboard of the last finished round (running
  // total + points gained that round) — carried in join state so late
  // joiners see the same round-end overlay as everyone else
  lastRevealScores:
    | { playerId: string; name: string; score: number; gained: number }[]
    | undefined;
  private timer: NodeJS.Timeout | null = null;
  wordSelectTimer: NodeJS.Timeout | null = null; // 15s auto-pick (original)
  // feature15: scheduled hint reveals + the letters already shown this round
  hintTimers: NodeJS.Timeout[] = [];
  revealedLetters = new Set<string>();

  constructor(readonly settings: RoomSettings) {}

  // feature10: a turn begins — the drawer picks one of the offered words
  startWordSelect(drawerId: string, wordOptions: string[]): void {
    this.phase = "word_select";
    this.drawerId = drawerId;
    this.wordOptions = wordOptions;
    this.word = "";
    this.wordLengths = null;
    this.lastReason = undefined;
    this.votes.clear();
    this.round = Math.max(1, this.round);
  }

  // feature10: the drawer's choice starts the drawing phase
  chooseWord(word: string): void {
    if (this.wordSelectTimer) {
      clearTimeout(this.wordSelectTimer);
      this.wordSelectTimer = null;
    }
    this.word = word;
    this.wordOptions = [];
    this.phase = "drawing";
  }

  // feature11: the authoritative draw timer — starts when the word is chosen
  // and expires into endRound("time")
  startDrawTimer(seconds: number, onExpire: () => void): void {
    this.stopTimer();
    this.roundEndAt = Date.now() + seconds * 1000;
    this.timer = setTimeout(onExpire, seconds * 1000);
  }

  // remaining seconds of the current drawing phase (0 outside drawing)
  getTimeLeft(): number {
    if (this.phase !== "drawing" || !this.roundEndAt) return 0;
    return Math.max(0, Math.ceil((this.roundEndAt - Date.now()) / 1000));
  }

  // feature11: the round is over — enter the reveal phase, stop the timer
  endRound(): void {
    this.phase = "round_end";
    this.stopTimer();
    this.clearHints();
  }

  // clear round-scoped state before a new round starts
  reset(): void {
    this.word = "";
    this.wordOptions = [];
    this.wordLengths = null;
    this.lastReason = undefined;
    this.lastRevealScores = undefined;
    this.strokes = [];
    if (this.wordSelectTimer) {
      clearTimeout(this.wordSelectTimer);
      this.wordSelectTimer = null;
    }
    this.guessedPlayers.clear();
    this.roundPoints.clear();
    this.votes.clear();
    this.stopTimer();
    this.clearHints();
  }

  // feature15: pending hint timers die with their round
  clearHints(): void {
    for (const t of this.hintTimers) clearTimeout(t);
    this.hintTimers = [];
    this.revealedLetters.clear();
  }

  stopTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.roundEndAt = 0;
  }
}
