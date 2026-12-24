// Word bank: categorized pictionary words served as options to the drawer.
// Data lives in words.json (PDF: "Word list: JSON/DB, categorized").
import entries from "./words.json";

export interface WordEntry {
  word: string;
  category: string;
}

const WORDS: WordEntry[] = entries;

export const WORD_CATEGORIES: string[] = [
  ...new Set(WORDS.map((w) => w.category)),
];

export const WORD_BANK_SIZE = WORDS.length;

// n distinct random words for the drawer to choose from (partial Fisher-Yates)
export function pickWordOptions(n: number): string[] {
  const count = Math.max(1, Math.min(Math.floor(n), WORDS.length));
  const pool = WORDS.map((w) => w.word);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}
