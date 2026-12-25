// Word bank: categorized pictionary words served as options to the drawer.
// Data lives in words.json (English, PDF: "Word list: JSON/DB, categorized")
// plus per-language banks in words/<code>.json for the original's28-language
// dropdown — pickWordOptions samples from the room's language, falling back
// to English when a bank is missing so a game never breaks.
import fs from "fs";
import path from "path";
import entries from "./words.json";

export interface WordEntry {
  word: string;
  category: string;
}

const EN: WordEntry[] = entries;

// original language dropdown index -> word-bank file (0 = English = words.json)
const LANG_CODES: Record<number, string> = {
  1: "de",
  2: "bg",
  3: "cs",
  4: "da",
  5: "nl",
  6: "fi",
  7: "fr",
  8: "et",
  9: "el",
  10: "he",
  11: "hu",
  12: "it",
  13: "ja",
  14: "ko",
  15: "lv",
  16: "mk",
  17: "no",
  18: "pt",
  19: "pl",
  20: "ro",
  21: "ru",
  22: "sr",
  23: "sk",
  24: "es",
  25: "sv",
  26: "tl",
  27: "tr",
};

const bankCache = new Map<number, WordEntry[]>();

// lazily read words/<code>.json once per language (English ships as words.json)
export function getWordBank(lang: number): WordEntry[] {
  const hit = bankCache.get(lang);
  if (hit) return hit;
  let bank = EN;
  const code = LANG_CODES[lang];
  if (code) {
    try {
      const file = path.join(__dirname, "words", `${code}.json`);
      const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(raw)) {
        const words = (raw as WordEntry[]).filter(
          (e) => e && typeof e.word === "string" && e.word.length > 0,
        );
        if (words.length > 0) bank = words;
      }
    } catch {
      bank = EN; // missing/invalid bank -> English fallback
    }
  }
  bankCache.set(lang, bank);
  return bank;
}

// n distinct random words for the drawer to choose from (partial Fisher-Yates)
export function pickWordOptions(
  n: number,
  lang = 0,
  custom?: WordEntry[],
  customOnly = false,
): string[] {
  let base: WordEntry[];
  const customOk = (custom?.length ?? 0) > 0;
  if (customOnly && customOk) base = custom as WordEntry[];
  else if (customOk) base = [...(custom as WordEntry[]), ...getWordBank(lang)];
  else base = getWordBank(lang);
  const count = Math.max(1, Math.min(Math.floor(n), base.length));
  const pool = base.map((w) => w.word);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}
