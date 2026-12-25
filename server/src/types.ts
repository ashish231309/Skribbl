// Shared types used across room, game and message handling
export interface RoomSettings {
  maxPlayers: number; //2..20
  rounds: number; //2..10
  drawTime: number; // seconds,15..240
  wordCount: number; // options shown to the drawer,1..5
  hints: number; // letter reveals,0..5
  lang: number; // word language, index into the original's28-language list
  wordMode: number; //0 normal,1 hidden,2 combination (original #item-settings-mode)
  customWordsonly: boolean; // draw only from the host's custom word list
}

export type Phase =
  | "lobby"
  | "word_select"
  | "drawing"
  | "round_end"
  | "game_over";

export interface StrokePoint {
  x: number; // normalized0..1 against canvas size
  y: number;
  size?: number; // pen-pressure-scaled width for this segment (optional)
}

export interface Stroke {
  points: StrokePoint[];
  color: string;
  size: number;
  tool: "brush" | "eraser" | "fill";
}
