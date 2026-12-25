// skribbl.io clone — homepage (logo, avatar customizer, Play/Create), settings modal, lobby, drawing
import { useEffect, useMemo, useRef, useState } from "react";
import { socket } from "./socket";
import { translate } from "./i18n";

type Avatar = [number, number, number, number]; // [color, eyes, mouth, special]

interface PlayerInfo {
  id: string;
  name: string;
  avatar: Avatar;
  score: number;
  isHost: boolean;
  isReady: boolean;
}

interface Settings {
  maxPlayers: number;
  rounds: number;
  drawTime: number;
  wordCount: number;
  hints: number;
  lang: number; // word language index (original #item-settings-language)
  wordMode: number; // 0 normal, 1 hidden, 2 combination (original #item-settings-mode)
  customWordsonly: boolean; // draw only from the host's custom word list
}

// f17: everything a client needs to reconstruct a match it joins mid-game
// (phase, timer, revealed hints, stroke history, guessed players, winners).
// The word itself is only present for the drawer or during the reveal.
interface JoinGameState {
  phase: "lobby" | "word_select" | "drawing" | "round_end" | "game_over";
  round: number;
  totalRounds: number;
  drawerId: string;
  wordLength: number;
  wordLengths?: [number, number] | null; // combination mode slot layout
  word: string; // drawer / reveal only — guessers stay blind
  timeLeft: number;
  reason?: string; // round_end: why the round ended
  scores?: { playerId: string; name: string; score: number; gained: number }[]; // round_end reveal scoreboard
  revealed: { index: number; letter: string }[]; // hint pairs shown so far
  strokes: Stroke[];
  guessedIds: string[];
  winners?: { id: string; name: string; score: number }[]; // game_over
}

interface JoinAck {
  ok: boolean;
  roomId?: string;
  players?: PlayerInfo[];
  settings?: Settings;
  selfId?: string;
  isPublic?: boolean;
  game?: JoinGameState | null;
  error?: string;
}

interface StartAck {
  ok: boolean;
  error?: string;
}

const DEFAULT_SETTINGS: Settings = {
  maxPlayers: 8,
  rounds: 3,
  drawTime: 80,
  wordCount: 3,
  hints: 2,
  lang: 0,
  wordMode: 0,
  customWordsonly: false,
};

const DRAW_TIME_OPTIONS = [
  15, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 150, 180, 210, 240,
];

const LANGUAGES: [string, string][] = [
  ["0", "English"], ["1", "German"], ["2", "Bulgarian"], ["3", "Czech"],
  ["4", "Danish"], ["5", "Dutch"], ["6", "Finnish"], ["7", "French"],
  ["8", "Estonian"], ["9", "Greek"], ["10", "Hebrew"], ["11", "Hungarian"],
  ["12", "Italian"], ["13", "Japanese"], ["14", "Korean"], ["15", "Latvian"],
  ["16", "Macedonian"], ["17", "Norwegian"], ["18", "Portuguese"],
  ["19", "Polish"], ["20", "Romanian"], ["21", "Russian"], ["22", "Serbian"],
  ["23", "Slovakian"], ["24", "Spanish"], ["25", "Swedish"], ["26", "Tagalog"],
  ["27", "Turkish"],
];

const range = (a: number, b: number) =>
  Array.from({ length: b - a + 1 }, (_, i) => a + i);

// room form fields in the original .room order (players, language, drawtime,
// rounds, game mode, word count, hints); optionLabels overrides the numeric
// caption (language names are autonyms, modes go through t())
const LANGUAGE_NAMES = LANGUAGES.map(([, n]) => n);
const SETTINGS_FIELDS: {
  key: keyof Settings;
  id: string;
  label: string;
  icon: string;
  options: number[];
  optionLabels?: string[];
}[] = [
  { key: "maxPlayers", id: "item-settings-slots", label: "Players", icon: "setting_1", options: range(2, 20) },
  { key: "lang", id: "item-settings-language", label: "Language", icon: "setting_0", options: range(0, 27), optionLabels: LANGUAGE_NAMES },
  { key: "drawTime", id: "item-settings-drawtime", label: "Drawtime", icon: "setting_2", options: DRAW_TIME_OPTIONS },
  { key: "rounds", id: "item-settings-rounds", label: "Rounds", icon: "setting_3", options: range(2, 10) },
  { key: "wordMode", id: "item-settings-mode", label: "Game Mode", icon: "setting_6", options: [0, 1, 2], optionLabels: ["Normal", "Hidden", "Combination"] },
  { key: "wordCount", id: "item-settings-wordcount", label: "Word Count", icon: "setting_4", options: range(1, 5) },
  { key: "hints", id: "item-settings-hints", label: "Hints", icon: "setting_5", options: range(0, 5) },
];

const TUTORIAL_STEPS = [1, 2, 3, 4, 5];

// filled cells per atlas: colors28, eyes57, mouths51 (from the original game code)
const AVATAR_COUNTS = [28, 57, 51] as const;

const randomAvatar = (): Avatar => [
  Math.floor(Math.random() * AVATAR_COUNTS[0]),
  Math.floor(Math.random() * AVATAR_COUNTS[1]),
  Math.floor(Math.random() * AVATAR_COUNTS[2]),
  -1,
];

// sprite position for a10x10 atlas cell
const cellPos = (i: number) =>
  `${((i % 10) * 100) / 9}% ${((Math.floor(i / 10)) * 100) / 9}%`;

function Avatar({
  data,
  owner,
  drawing,
  className,
}: {
  data: Avatar;
  owner?: boolean;
  drawing?: boolean;
  className?: string;
}) {
  return (
    <div className={`avatar${className ? ` ${className}` : ""}`}>
      <div className="color" style={{ backgroundPosition: cellPos(data[0]) }} />
      <div className="eyes" style={{ backgroundPosition: cellPos(data[1]) }} />
      <div className="mouth" style={{ backgroundPosition: cellPos(data[2]) }} />
      {data[3] >= 0 && (
        <div className="special" style={{ backgroundPosition: cellPos(data[3]) }} />
      )}
      {drawing && <div className="drawing show" />}
      {owner && <div className="owner" />}
    </div>
  );
}

const SHOWCASE: Avatar[] = Array.from({ length: 8 }, (_, i) => [
  (i * 3) % AVATAR_COUNTS[0],
  (i * 7) % AVATAR_COUNTS[1],
  (i * 5) % AVATAR_COUNTS[2],
  -1,
]);

interface Stroke {
  points: { x: number; y: number; size?: number }[]; // normalized0..1 against the canvas
  color: string;
  size: number;
  tool: "brush" | "eraser" | "fill";
}

// brush palette and sizes copied from the original game (kt / et arrays)
const PALETTE: [number, number, number][] = [
  [255, 255, 255], [0, 0, 0], [193, 193, 193], [80, 80, 80],
  [239, 19, 11], [116, 11, 7], [255, 113, 0], [194, 56, 0],
  [255, 228, 0], [232, 162, 0], [0, 204, 0], [0, 70, 25],
  [0, 255, 145], [0, 120, 93], [0, 178, 255], [0, 86, 158],
  [35, 31, 211], [14, 8, 101], [163, 0, 186], [85, 0, 105],
  [223, 105, 167], [135, 53, 84], [255, 172, 142], [204, 119, 77],
  [160, 82, 45], [99, 48, 13],
];

const COLOR_NAMES = [
  "White", "Black", "Light Gray", "Gray", "Red", "Dark Red", "Orange",
  "Dark Orange", "Yellow", "Dark Yellow", "Green", "Dark Green", "Mint",
  "Dark Mint", "Skyblue", "Dark Skyblue", "Seablue", "Dark Seablue",
  "Purple", "Dark Purple", "Pink", "Dark Pink", "Beige", "Dark Beige",
  "Brown", "Dark Brown",
];

const COLOR_TOP = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24];
const COLOR_BOTTOM = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25];
const SIZES = [4, 10, 20, 32, 40];

// gear menu options
type Hotkeys = { brush: string; eraser: string; fill: string; undo: string; clear: string; swap: string };
const DEFAULT_HOTKEYS: Hotkeys = { brush: "B", eraser: "E", fill: "F", undo: "U", clear: "C", swap: "S" };

// f28: original report reasons (exact strings from the skribbl.io bundle)
const REPORT_REASONS = [
  "Inappropriate Messages / Drawings",
  "Spam",
  "Botting / Cheating",
];
const KEYBOARD_LAYOUTS: { code: string; label: string }[] = [
  { code: "en", label: "English" },
  { code: "de", label: "Deutsch" },
  { code: "fr", label: "Français" },
  { code: "ru", label: "Русский" },
  { code: "es", label: "Español" },
  { code: "it", label: "Italiano" },
  { code: "pt", label: "Português" },
  { code: "nl", label: "Nederlands" },
  { code: "tr", label: "Türkçe" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "zh", label: "中文" },
];
const colorRgb = (i: number) => `rgb(${PALETTE[i].join(",")})`;

function App() {
  const [connected, setConnected] = useState(socket.connected);
  // original le(): name + lang are persisted across visits (localStorage)
  const [name, setName] = useState(
    () => window.localStorage.getItem("name") ?? "",
  );
  useEffect(() => {
    window.localStorage.setItem("name", name);
  }, [name]);
  const [lang, setLang] = useState(
    () =>
      window.localStorage.getItem("language") ??
      window.localStorage.getItem("lang") ??
      "0",
  );
  useEffect(() => {
    window.localStorage.setItem("language", lang);
    window.localStorage.setItem("lang", lang);
    window.localStorage.setItem("displaylang", lang);
  }, [lang]);
  // t() supports "$" placeholders (filled in order, like the original E())
  const t = (s: string, ...args: (string | number)[]) => {
    let out = translate(s, lang);
    for (const a of args) out = out.replace("$", String(a));
    return out;
  };
  // socket handlers registered once need the current language
  const langRef = useRef(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);
  const tAt = (s: string, ...args: (string | number)[]) => {
    let out = translate(s, langRef.current);
    for (const a of args) out = out.replace("$", String(a));
    return out;
  };
  const [code, setCode] = useState(() => {
    const sp = new URLSearchParams(window.location.search);
    const legacy = sp.get("room");
    if (legacy) return legacy.toUpperCase().slice(0, 6);
    // original invite links are a bare ?CODE parameter
    for (const key of sp.keys()) {
      if (/^[A-Z0-9]{4,8}$/i.test(key) && !sp.get(key)) {
        return key.toUpperCase().slice(0, 6);
      }
    }
    return "";
  });
  const [copied, setCopied] = useState(false);
  const [colorIdx, setColorIdx] = useState(1); // default black (primary)
  const [secondaryIdx, setSecondaryIdx] = useState(0); // right-click color (white)
  const [pressure, setPressure] = useState(
    () => window.localStorage.getItem("pressure") !== "0", // original default: on
  );
  // gear menu
  const [volume, setVolume] = useState(() => {
    const n = Number(window.localStorage.getItem("volume") ?? 100);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 100;
  });
  const [hotkeys, setHotkeys] = useState<Hotkeys>(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem("keyboard") ?? "{}");
      const merged = { ...DEFAULT_HOTKEYS };
      (Object.keys(DEFAULT_HOTKEYS) as (keyof Hotkeys)[]).forEach((k) => {
        if (typeof raw[k] === "string" && raw[k].length === 1)
          merged[k] = raw[k].toUpperCase();
      });
      return merged;
    } catch {
      return { ...DEFAULT_HOTKEYS };
    }
  });
  const [captureKey, setCaptureKey] = useState<keyof Hotkeys | null>(null);
  const [mobileKeyboard, setMobileKeyboard] = useState(
    () => window.localStorage.getItem("mobileKeyboard") ?? "0",
  );
  const [keyboardLayout, setKeyboardLayout] = useState(
    () => window.localStorage.getItem("keyboardlayout") ?? "en",
  );
  const [mobileChatLayout, setMobileChatLayout] = useState(
    () => window.localStorage.getItem("mobileChatLayout") ?? "bottom",
  );
  const [chatBubbles, setChatBubbles] = useState(
    () => window.localStorage.getItem("chatBubbles") ?? "0",
  );
  const persistSetting = (key: string, value: string) =>
    window.localStorage.setItem(key, value);
  const setHotkey = (k: keyof Hotkeys, v: string) => {
    const next = { ...hotkeys, [k]: v.toUpperCase() };
    setHotkeys(next);
    persistSetting("keyboard", JSON.stringify(next));
  };
  const resetHotkeys = () => {
    setHotkeys({ ...DEFAULT_HOTKEYS });
    persistSetting("keyboard", JSON.stringify(DEFAULT_HOTKEYS));
  };
  const [sizeIdx, setSizeIdx] = useState(1);
  const [tool, setTool] = useState<"brush" | "eraser" | "fill">("brush");
  const [sizesOpen, setSizesOpen] = useState(false);
  const [colorsOpen, setColorsOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<{ owner: string; stroke: Stroke }[]>([]);
  const drawingRef = useRef(false);
  const currentStrokeRef = useRef<Stroke | null>(null);
  const remoteStrokesRef = useRef<Map<string, Stroke>>(new Map());
  const [avatar, setAvatar] = useState<Avatar>(randomAvatar);
  const [showSettings, setShowSettings] = useState(false);
  const [step, setStep] = useState(0);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [roomSettings, setRoomSettings] = useState<Settings | null>(null);
  // f17: public rooms have no host/ready/start/settings UI (server-enforced)
  const [isPublic, setIsPublic] = useState(false);
  // f17: host's custom word list for the .room form (sent with start_game)
  const [customWords, setCustomWords] = useState("");
  const [selfId, setSelfId] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  // feature10: turn state — who draws and whether the word was chosen yet
  const [phase, setPhase] = useState<
    "lobby" | "word_select" | "drawing" | "round_end" | "game_over"
  >("lobby");
  const [drawerId, setDrawerId] = useState("");
  // feature13: players who found the word (green rows, chat opens up);
  // ref mirrors keep the once-registered socket handlers current
  const [guessedIds, setGuessedIds] = useState<ReadonlySet<string>>(new Set());
  const guessedRef = useRef<Set<string>>(new Set());
  const drawerIdRef = useRef("");
  // feature13: after a correct guess the guesser sees the full word in the
  // hint slots (original ga() fills the blanks)
  const [revealedWord, setRevealedWord] = useState("");
  // feature15: letters revealed over time by the server's hint events
  const [hintMap, setHintMap] = useState<Record<number, string>>({});
  const [wordOptions, setWordOptions] = useState<string[]>([]);
  const [myWord, setMyWord] = useState(""); // the drawer's chosen word
  const [wordLength, setWordLength] = useState(0); // guessers only: blank count
  // f17 combination mode: [len1, len2] slot layout + the first picked word
  const [wordLengths, setWordLengths] = useState<[number, number] | null>(null);
  const [combinationFirst, setCombinationFirst] = useState<string | null>(null);
  // feature11: round counter, countdown and reveal state
  const [round, setRound] = useState({ value: 1, total: 1 });
  const [timeLeft, setTimeLeft] = useState(0);
  const [roundEndInfo, setRoundEndInfo] = useState<{
    word: string;
    reason: string;
    // every player's points gained this round (original reveal list)
    scores?: { playerId: string; name: string; score: number; gained: number }[];
  } | null>(null);
  const [winners, setWinners] = useState<
    { id: string; name: string; score: number }[]
  >([]);
  const drawTimeRef = useRef(80);
  // feature12: chat log — player lines plus colored system lines
  // (join/leave/drawing/spam), capped at the original's 100-message quota
  type ChatLine = {
    key: number;
    playerId: string;
    playerName: string;
    text: string;
    system?: boolean;
    color?: string;
    guessed?: boolean; // feature13: "$ guessed the word!" line (green + bg)
  muted?: boolean; // f28: locally muted player (original modal mute)
  };
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [bubbles, setBubbles] = useState<ChatLine[]>([]);
  const [myVote, setMyVote] = useState<boolean | null>(null);
  // f28: original player modal (right-click) + local mute state
  const [mutedIds, setMutedIds] = useState<Set<string>>(new Set());
  const mutedIdsRef = useRef<Set<string>>(new Set());
  const [modalPlayerId, setModalPlayerId] = useState<string | null>(null);
  const [modError, setModError] = useState("");
  useEffect(() => {
    if (!modError) return;
    const t = setTimeout(() => setModError(""), 4000);
    return () => clearTimeout(t);
  }, [modError]);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportSel, setReportSel] = useState<string[]>([]);
  // f28: original 15s word-choice countdown shown in the game clock
  const [wordSelectLeft, setWordSelectLeft] = useState<number | null>(null);
  useEffect(() => {
    if (phase !== "word_select") {
      setWordSelectLeft(null);
      return;
    }
    const end = Date.now() + 15_000;
    const tick = () =>
      setWordSelectLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const iv = setInterval(tick, 200);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  const bubbleSeenRef = useRef<number | null>(null);
  const chatCountRef = useRef(0);
  const chatLogRef = useRef<HTMLDivElement>(null);
  const wasAtBottomRef = useRef(true);
  const playersRef = useRef<PlayerInfo[]>([]);
  const pushChat = (line: Omit<ChatLine, "key">) => {
    if (!line.system && line.playerId && mutedIdsRef.current.has(line.playerId)) {
      line = { ...line, muted: true };
    }
    const el = chatLogRef.current;
    if (el)
      wasAtBottomRef.current =
        el.scrollHeight - el.scrollTop - el.clientHeight <= 20;
    const key = chatCountRef.current++;
    setChat((prev) => {
      const next = [...prev, { ...line, key }];
      return next.length > 100 ? next.slice(next.length - 100) : next;
    });
  };
  // chat bubbles: each new line also pops onto the board for 2.5s
  useEffect(() => {
    if (bubbleSeenRef.current === null) {
      bubbleSeenRef.current = chat.length ? chat[chat.length - 1].key : -1;
      return;
    }
    const fresh = chat.filter((l) => l.key > (bubbleSeenRef.current as number));
    if (!fresh.length) return;
    bubbleSeenRef.current = chat[chat.length - 1].key;
    if (!started || fresh.length > 3) return; // replayed history: no bubbles
    const show =
      chatBubbles === "0" ||
      (chatBubbles === "1" && drawerIdRef.current !== socket.id);
    if (!show) return;
    for (const line of fresh) {
      setBubbles((prev) => [...prev.slice(-9), line]);
      setTimeout(
        () => setBubbles((prev) => prev.filter((b) => b.key !== line.key)),
        2500,
      );
    }
  }, [chat, chatBubbles, started]);

  const [error, setError] = useState("");
  // every message/warning popup disappears on its own after a few seconds
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(""), 4000);
    return () => clearTimeout(t);
  }, [error]);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    if (socket.connected) onConnect(); // connection may complete before listeners attach
    const syncPlayers = (players: PlayerInfo[]) => {
      playersRef.current = players;
      setPlayers(players);
    };
    const onPlayers = (data: { players: PlayerInfo[] }) =>
      syncPlayers(data.players);
    // feature12: colored system lines in the chat (original chat colors)
    const onJoined = (data: { player: PlayerInfo; players: PlayerInfo[] }) => {
      syncPlayers(data.players);
      pushChat({
        playerId: data.player.id,
        playerName: data.player.name,
        text: tAt("$ joined the room!", data.player.name),
        system: true,
        color: "var(--COLOR_CHAT_TEXT_JOIN)",
      });
    };
    const onOwnerChanged = (data: { playerName: string }) =>
      pushChat({
        playerId: "",
        playerName: "",
        text: tAt("$ is now the room owner!", data.playerName),
        system: true,
        color: "var(--COLOR_CHAT_TEXT_OWNER)",
      });
    const onLeft = (data: {
      playerId: string;
      playerName?: string;
      reason?: string;
      players: PlayerInfo[];
    }) => {
      syncPlayers(data.players);
      setModalPlayerId((cur) => (cur === data.playerId ? null : cur));
      pushChat({
        playerId: data.playerId,
        playerName: data.playerName ?? "",
        text: tAt(
          data.reason === "kicked"
            ? "$ has been kicked!"
            : data.reason === "banned"
              ? "$ has been banned!"
              : "$ left the room!",
          data.playerName ?? "",
        ),
        system: true,
        color: "var(--COLOR_CHAT_TEXT_LEAVE)",
      });
    };
    // f28: original packets — close guess ("$ is close!"), votekick
    // progress ("$ is voting to kick $ (votes/needed)"), kicked/banned
    const onGuessClose = (data: { playerId: string; playerName: string }) => {
      pushChat({
        playerId: data.playerId,
        playerName: data.playerName,
        text: tAt("$ is close!", data.playerName),
        system: true,
        color: "var(--COLOR_CHAT_TEXT_CLOSE)",
      });
    };
    const onVotekickUpdate = (data: {
      initiatorName: string;
      targetName: string;
      votes: number;
      needed: number;
    }) => {
      pushChat({
        playerId: "system",
        playerName: "",
        text: tAt("$ is voting to kick $ ($/$)", data.initiatorName, data.targetName, data.votes, data.needed),
        system: true,
        color: "var(--COLOR_CHAT_TEXT_LEAVE)",
      });
    };
    const onKicked = (data: { reason?: string }) => {
      pushChat({
        playerId: "system",
        playerName: "",
        text: t(data.reason === "banned" ? "You have been banned!" : "You have been kicked!"),
        system: true,
        color: "var(--COLOR_CHAT_TEXT_LEAVE)",
      });
      setStarted(false);
      setSelfId(null);
      setPlayers([]);
      setRoomId("");
      setModalPlayerId(null);
    };
    const onStart = (data: { players: PlayerInfo[] }) => {
      syncPlayers(data.players);
      setStarted(true);
    };
    const onData = (data: {
      playerId: string;
      event: "start" | "move" | "end";
      stroke?: Stroke;
      point?: { x: number; y: number };
    }) => {
      if (data.playerId === socket.id) return; // own strokes render locally
      if (data.event === "start" && data.stroke) {
        remoteStrokesRef.current.set(data.playerId, data.stroke);
        strokesRef.current.push({ owner: data.playerId, stroke: data.stroke });
        renderStroke(data.stroke);
      } else if (data.event === "move" && data.point) {
        const s = remoteStrokesRef.current.get(data.playerId);
        if (!s) return;
        s.points.push(data.point);
        drawSegment(s, s.points.length - 2, s.points.length - 1);
      } else if (data.event === "end") {
        remoteStrokesRef.current.delete(data.playerId);
      }
    };
    const onUndo = (data: { playerId: string }) => {
      const arr = strokesRef.current;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i].owner === data.playerId) {
          arr.splice(i, 1);
          break;
        }
      }
      redrawAll();
    };
    const onClear = () => {
      strokesRef.current.length = 0;
      remoteStrokesRef.current.clear();
      redrawAll();
    };
    const onSettings = (data: { settings: Settings }) =>
      setRoomSettings(data.settings);
    // feature10: round_start carries options only for the drawer
    const onRoundStart = (data: {
      drawerId: string;
      wordOptions?: string[];
      round: number;
      totalRounds: number;
      drawTime: number;
    }) => {
      setPhase("word_select");
      setMyVote(null);
      setDrawerId(data.drawerId);
      setWordOptions(data.wordOptions ?? []);
      setMyWord("");
      setWordLength(0);
      setWordLengths(null);
      setCombinationFirst(null);
      setRound({ value: data.round, total: data.totalRounds });
      drawTimeRef.current = data.drawTime;
      setTimeLeft(data.drawTime); // full time shown while the word is picked
      setRoundEndInfo(null);
      // feature13: a fresh round resets guessed state and word reveals
      // (original Fa(all,false) on round_start)
      guessedRef.current = new Set();
      setGuessedIds(new Set());
      setRevealedWord("");
      setHintMap({});
      drawerIdRef.current = data.drawerId;
      // feature12: "$ is drawing now!" system line (original chat notice)
      const drawer = playersRef.current.find((p) => p.id === data.drawerId);
      pushChat({
        playerId: data.drawerId,
        playerName: drawer?.name ?? "",
        text: tAt("$ is drawing now!", drawer?.name ?? ""),
        system: true,
        color: "var(--COLOR_CHAT_TEXT_DRAWING)",
      });
    };
    // feature10: word picked — drawing begins; the word itself stays server-side
    // f17: combination mode also carries wordLengths [l1, l2] for the slots
    const onWordChosen = (data: {
      drawerId: string;
      wordLength: number;
      wordLengths?: [number, number] | null;
    }) => {
      setPhase("drawing");
      setDrawerId(data.drawerId);
      drawerIdRef.current = data.drawerId;
      setWordLength(data.wordLength);
      setWordLengths(data.wordLengths ?? null);
      setCombinationFirst(null);
      setTimeLeft(drawTimeRef.current); // #game-clock counts down from here
    };
    // f29: private word delivery to the drawer (auto-pick path)
    const onWordAssigned = (data: { word?: string }) => {
      if (data.word) {
        setRevealedWord(data.word);
        setMyWord(data.word);
      }
    };
    // feature14: authoritative score lists (guess_result + round_end) —
    // refresh every player row so the list doubles as a live leaderboard
    const applyScores = (scores: { playerId: string; score: number }[]) => {
      const byId = new Map(scores.map((s) => [s.playerId, s.score]));
      setPlayers((prev) => {
        const next = prev.map((p) =>
          byId.has(p.id) ? { ...p, score: byId.get(p.id)! } : p,
        );
        playersRef.current = next;
        return next;
      });
    };
    // feature11: round over — reveal the word and reason while the server
    // rotates to the next drawer or finishes the game
    const onRoundEnd = (data: {
      word: string;
      reason: string;
      nextDrawer: string | null;
      scores?: { playerId: string; name: string; score: number; gained: number }[];
    }) => {
      setPhase("round_end");
      setRoundEndInfo({ word: data.word, reason: data.reason, scores: data.scores });
      setTimeLeft(0);
      if (data.scores) applyScores(data.scores);
    };
    const onGameOver = (data: {
      winners: { id: string; name: string; score: number }[];
    }) => {
      setPhase("game_over");
      setWinners(data.winners);
      setTimeLeft(0);
    };
    // public rooms only: podium finished with < 2 players -> waiting lobby
    const onRoomLobby = (data: { players: PlayerInfo[] }) => {
      syncPlayers(data.players);
      setPhase("lobby");
      setStarted(false);
      setWinners([]);
      setDrawerId("");
      drawerIdRef.current = "";
      setMyWord("");
      setRevealedWord("");
      setWordLength(0);
      setGuessedIds(new Set());
      setRoundEndInfo(null);
    };
    // feature12: chat — server echoes every message to the whole room
    // (including the sender), and answers floods with chat_spam
    const onChatMessage = (data: {
      playerId: string;
      playerName: string;
      text: string;
    }) => {
      // feature13: original Ba() visibility — players who know the word
      // (drawer + guessed) chat among themselves and are hidden from those
      // still guessing; the room owner sees everything
      const me = socket.id;
      const iAmDrawer = !!me && drawerIdRef.current === me;
      const iGuessed = !!me && guessedRef.current.has(me);
      const iAmHost =
        playersRef.current.find((p) => p.id === me)?.isHost === true;
      const senderKnowsWord =
        data.playerId === drawerIdRef.current ||
        guessedRef.current.has(data.playerId);
      if (!(iAmDrawer || iGuessed || iAmHost || !senderKnowsWord)) return;
      pushChat({
        playerId: data.playerId,
        playerName: data.playerName,
        text: data.text,
      });
    };
    // feature13: a correct guess — green system line, guessed player rows,
    // and the full word revealed to the guesser only
    const onGuessResult = (data: {
      correct: boolean;
      playerId: string;
      playerName: string;
      word?: string;
      points?: number;
      scores?: { playerId: string; score: number }[];
    }) => {
      if (!data.correct) return; // wrong guesses travel as chat instead
      const next = new Set(guessedRef.current);
      next.add(data.playerId);
      guessedRef.current = next;
      setGuessedIds(next);
      if (data.scores) applyScores(data.scores); // feature14: live totals
      pushChat({
        playerId: "",
        playerName: "",
        text: tAt("$ guessed the word!", data.playerName),
        system: true,
        guessed: true,
        color: "var(--COLOR_CHAT_TEXT_GUESSED)",
      });
      if (data.word && data.playerId === socket.id) setRevealedWord(data.word);
    };
    // feature15: timed hints — one letter per event, shown in every slot it
    // occupies (original Ma=13 → ma() fills the hint elements)
    const onHint = (data: { hints: { index: number; letter: string }[] }) => {
      setHintMap((prev) => {
        const next = { ...prev };
        for (const h of data.hints) next[h.index] = h.letter;
        return next;
      });
    };
    const onChatSpam = () =>
      pushChat({
        playerId: "",
        playerName: "",
        text: tAt("Spam detected! You're sending messages too quickly."),
        system: true,
        color: "var(--COLOR_CHAT_TEXT_LEAVE)",
      });
    const onVoteCast = (data: {
      playerId: string;
      playerName: string;
      like: boolean;
    }) =>
      pushChat({
        playerId: data.playerId,
        playerName: data.playerName,
        text: tAt(
          data.like ? "$ liked the drawing!" : "$ disliked the drawing!",
          data.playerName,
        ),
        system: true,
        color: data.like
          ? "var(--COLOR_CHAT_TEXT_GUESSED)"
          : "var(--COLOR_CHAT_TEXT_LEAVE)",
      });
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("player_joined", onJoined);
    socket.on("owner_changed", onOwnerChanged);
    socket.on("player_left", onLeft);
    socket.on("guess_close", onGuessClose);
    socket.on("votekick_update", onVotekickUpdate);
    socket.on("kicked", onKicked);
    socket.on("player_ready", onPlayers);
    socket.on("chat_message", onChatMessage);
    socket.on("chat_spam", onChatSpam);
    socket.on("vote_cast", onVoteCast);
    socket.on("guess_result", onGuessResult);
    socket.on("hint", onHint);
    socket.on("start_game", onStart);
    socket.on("round_start", onRoundStart);
    socket.on("word_chosen", onWordChosen);
    socket.on("word_assigned", onWordAssigned);
    socket.on("round_end", onRoundEnd);
    socket.on("game_over", onGameOver);
    socket.on("room_lobby", onRoomLobby);
    socket.on("draw_data", onData);
    socket.on("draw_undo", onUndo);
    socket.on("canvas_clear", onClear);
    socket.on("settings_updated", onSettings);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("player_joined", onJoined);
      socket.off("owner_changed", onOwnerChanged);
      socket.off("player_left", onLeft);
      socket.off("guess_close", onGuessClose);
      socket.off("votekick_update", onVotekickUpdate);
      socket.off("kicked", onKicked);
      socket.off("player_ready", onPlayers);
      socket.off("chat_message", onChatMessage);
      socket.off("chat_spam", onChatSpam);
      socket.off("vote_cast", onVoteCast);
      socket.off("guess_result", onGuessResult);
      socket.off("hint", onHint);
      socket.off("start_game", onStart);
      socket.off("round_start", onRoundStart);
      socket.off("word_chosen", onWordChosen);
      socket.off("word_assigned", onWordAssigned);
      socket.off("round_end", onRoundEnd);
      socket.off("game_over", onGameOver);
      socket.off("room_lobby", onRoomLobby);
      socket.off("draw_data", onData);
      socket.off("draw_undo", onUndo);
      socket.off("canvas_clear", onClear);
      socket.off("settings_updated", onSettings);
    };
  }, []);

  // feature11: local countdown for #game-clock (the server timer is
  // authoritative — the client only mirrors it between events)
  useEffect(() => {
    if (!started || phase !== "drawing") return;
    const id = setInterval(
      () => setTimeLeft((t) => Math.max(0, t - 1)),
      1000,
    );
    return () => clearInterval(id);
  }, [started, phase]);

  // feature12: keep the chat pinned to the bottom (original scrolls when
  // the view was already within 20px of the bottom)
  useEffect(() => {
    const el = chatLogRef.current;
    if (el && wasAtBottomRef.current) el.scrollTop = el.scrollHeight + 100;
  }, [chat]);

  // hotkeys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowSettings(false);
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")
      )
        return;
      if (e.key.length !== 1) return;
      const k = e.key.toUpperCase();
      if (k === hotkeys.brush) setTool("brush");
      else if (k === hotkeys.eraser) setTool("eraser");
      else if (k === hotkeys.fill) setTool("fill");
      else if (k === hotkeys.undo && started) undoStroke();
      else if (k === hotkeys.clear && started) clearCanvas();
      else if (k === hotkeys.swap) {
        setColorIdx(secondaryIdx);
        setSecondaryIdx(colorIdx);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [started, hotkeys, colorIdx, secondaryIdx]);

  // original clears the canvas to opaque white (Jt) — every pixel stays opaque so
  // fill never has to deal with transparency
  // f17: a mid-game joiner replays the stroke history the ack carried
  // (original drawCommands replay on login) right after the white-out
  useEffect(() => {
    if (!started) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const { stroke } of strokesRef.current) {
      renderStroke(stroke);
    }
  }, [started]);

  // f17: rebuild a running match from the join ack's game snapshot — the
  // original login payload carries state + drawCommands so late joiners and
  // reconnects land mid-game instead of in the lobby. The word only arrives
  // for the drawer (myWord) or during the reveal (roundEndInfo); guessers
  // get blanks + the hints revealed so far, never the word.
  const applyJoinGame = (game: JoinGameState, self: string, settings: Settings) => {
    setStarted(true);
    setPhase(game.phase);
    setDrawerId(game.drawerId);
    drawerIdRef.current = game.drawerId;
    setRound({ value: game.round, total: game.totalRounds });
    drawTimeRef.current = settings.drawTime;
    setTimeLeft(game.timeLeft);
    setWordLength(game.wordLength);
    setWordLengths(game.wordLengths ?? null);
    setWordOptions([]);
    setCombinationFirst(null);
    strokesRef.current = (game.strokes ?? []).map((stroke) => ({
      owner: game.drawerId,
      stroke,
    }));
    const guessed = new Set(game.guessedIds ?? []);
    guessedRef.current = guessed;
    setGuessedIds(new Set(guessed));
    const hints: Record<number, string> = {};
    for (const h of game.revealed ?? []) hints[h.index] = h.letter;
    setHintMap(hints);
    const iAmDrawer = game.drawerId === self;
    setMyWord(iAmDrawer ? game.word : "");
    setRevealedWord(iAmDrawer ? game.word : "");
    if (game.phase === "round_end") {
      setRoundEndInfo({
        word: game.word,
        reason: game.reason ?? "time",
        scores: game.scores,
      });
    } else {
      setRoundEndInfo(null);
    }
    if (game.phase === "game_over" && game.winners) setWinners(game.winners);
  };

  const handleAck = (res: JoinAck) => {
    if (res?.ok && res.roomId) {
      setRoomId(res.roomId);
      const joinedPlayers = res.players ?? [];
      playersRef.current = joinedPlayers;
      setPlayers(joinedPlayers);
      const settings = res.settings ?? DEFAULT_SETTINGS;
      setRoomSettings(res.settings ?? null);
      const self = res.selfId ?? null;
      setSelfId(self);
      setIsPublic(Boolean(res.isPublic));
      setError("");
      if (res.game && self) {
        applyJoinGame(res.game, self, settings);
      } else {
        setStarted(false);
        setPhase("lobby");
      }
      if (window.location.search) {
        window.history.replaceState({}, "", window.location.pathname);
      }
    } else {
      setError(res?.error ?? t("Something went wrong"));
    }
  };

  // original login sends the home-screen language with every join/create;
  // a private room's word language defaults to it (host can change it later
  // in the .room form)
  const homeLang = () => {
    const n = Number(lang);
    return Number.isInteger(n) && n >= 0 && n <= 27 ? n : 0;
  };

  const createRoom = (withSettings: Settings) => {
    setError("");
    socket.emit(
      "create_room",
      {
        hostName: name,
        settings: { ...withSettings, lang: homeLang() },
        avatar,
      },
      handleAck,
    );
  };

  const joinRoom = () => {
    setError("");
    socket.emit(
      "join_room",
      { roomId: code.trim().toUpperCase(), playerName: name, avatar },
      handleAck,
    );
  };

  // Play!: join a random open public room, else a new one (original sends
  // lang=<home selection>; the server seeds a fresh public room with it)
  const joinPublic = () => {
    setError("");
    socket.emit(
      "join_public",
      { playerName: name, avatar, lang: homeLang() },
      handleAck,
    );
  };

  // .room form: host edits room settings, server broadcasts settings_updated
  // (the server validates the FULL object — partial payloads reset the rest)
  const sendSettings = (next: Settings) => {
    setRoomSettings(next);
    socket.emit("update_settings", { settings: next }, (res: { ok: boolean; error?: string }) => {
      if (!res?.ok) setError(res?.error ?? t("Could not update settings"));
    });
  };

  const updateRoomSetting =
    (key: keyof Settings) => (e: React.ChangeEvent<HTMLSelectElement>) => {
      const next = { ...(roomSettings ?? DEFAULT_SETTINGS), [key]: Number(e.target.value) };
      sendSettings(next);
    };

  const updateCustomWordsOnly = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = {
      ...(roomSettings ?? DEFAULT_SETTINGS),
      customWordsonly: e.target.checked,
    };
    sendSettings(next);
  };

  const cycleLayer = (layer: number, dir: number) =>
    setAvatar((a) => {
      const n: Avatar = [...a];
      const max = AVATAR_COUNTS[layer];
      n[layer] = (((n[layer] + dir) % max) + max) % max;
      return n;
    });

  const me = players.find((p) => p.id === selfId);
  const isHost = me?.isHost ?? false;
  const allReady = players.filter((p) => !p.isHost).every((p) => p.isReady);
  // why Start is blocked right now — persistent hint under the button and
  // popped up on click, so the reason is always understandable at a glance
  const unreadyNames = players
    .filter((p) => !p.isHost && !p.isReady)
    .map((p) => p.name)
    .join(", ");
  const startBlockReason =
    !roomId || isPublic || !isHost
      ? ""
      : players.length < 2
        ? t("You need at least 2 players to start the game!")
        : !allReady
          ? tAt("Waiting for $ to ready up", unreadyNames)
          : "";
  // feature10: only the current drawer may draw, and only after picking a word
  // f28: player-modal actions (original: right-click a player row)
  const modalPlayer = modalPlayerId
    ? players.find((p) => p.id === modalPlayerId)
    : undefined;
  const toggleMutePlayer = (id: string) => {
    setMutedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      mutedIdsRef.current = next;
      return next;
    });
  };
  const modAckError = (res: { ok: boolean; error?: string } | undefined) => {
    if (res && !res.ok) {
      setModError(t(res.error ?? ""));
      return true;
    }
    return false;
  };
  const modKick = (ban: boolean) => {
    if (!modalPlayerId) return;
    socket.emit("kick_player", { targetId: modalPlayerId, ban }, (res: { ok: boolean; error?: string }) => {
      if (!modAckError(res)) setModalPlayerId(null);
    });
  };
  const modVotekick = () => {
    if (!modalPlayerId) return;
    socket.emit("votekick", { targetId: modalPlayerId }, (res: { ok: boolean; error?: string }) => {
      if (!modAckError(res)) setModalPlayerId(null);
    });
  };
  const modReport = () => {
    if (!modalPlayerId || !modalPlayer) return;
    socket.emit("report_player", { targetId: modalPlayerId, reasons: reportSel }, (res: { ok: boolean; error?: string }) => {
      if (modAckError(res)) return;
      pushChat({
        playerId: "system",
        playerName: "",
        text: tAt("Your report for '$' has been sent!", modalPlayer.name),
        system: true,
      });
      setModalPlayerId(null);
    });
  };
  const isDrawer = selfId !== null && selfId === drawerId;
  // original tool cursors (bundle yt()): brush/eraser show a filled disc
  // whose diameter is the selected size, fill shows the bucket image.
  // The disc is a rendered follower element (the data-URL CSS cursor
  // proved unreliable cross-browser), native cursor hidden while active.
  const discActive = isDrawer && phase === "drawing" && tool !== "fill";
  const cursorDiscRef = useRef<HTMLDivElement>(null);
  const updateCursorDisc = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const el = cursorDiscRef.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const d = SIZES[sizeIdx] * (rect.width / 800);
    el.style.display = "block";
    el.style.width = `${d}px`;
    el.style.height = `${d}px`;
    el.style.transform = `translate(${e.nativeEvent.offsetX - d / 2}px, ${
      e.nativeEvent.offsetY - d / 2
    }px)`;
  };
  const hideCursorDisc = () => {
    const el = cursorDiscRef.current;
    if (el) el.style.display = "none";
  };
  const showToolbar = started && phase === "drawing" && isDrawer;
  const drawerPlayer = players.find((p) => p.id === drawerId);

  const toggleReady = () => {
    socket.emit("player_ready", { ready: !me?.isReady });
  };

  const startGame = () => {
    setError("");
    // original: starting a private room needs at least 2 players (the
    // server rejects with the same message; this guard is instant)
    if (players.length < 2) {
      setError(t("You need at least 2 players to start the game!"));
      return;
    }
    if (!allReady) {
      setError(
        tAt(
          "Waiting for $ to ready up",
          players
            .filter((p) => !p.isHost && !p.isReady)
            .map((p) => p.name)
            .join(", "),
        ),
      );
      return;
    }
    // original id22: the host's custom words ride along with the start
    socket.emit("start_game", { customWords: customWords.trim() }, (res: StartAck) => {
      if (!res?.ok)
        setError(
          res?.error === "You need at least 2 players to start the game!"
            ? t("You need at least 2 players to start the game!")
            : (res?.error ?? t("Could not start the game")),
        );
    });
  };

  // feature10: the drawer clicks one of the offered words (original .word button)
  // f17 combination: first click picks from the first half, second from the
  // second half, and the pair joins into "w1 w2" (original ha([i, j]))
  const chooseWord = (word: string) => {
    if ((roomSettings?.wordMode ?? 0) === 2) {
      if (!combinationFirst) {
        setCombinationFirst(word);
        return;
      }
      const first = combinationFirst;
      setMyWord(`${first} ${word}`);
      setCombinationFirst(null);
      socket.emit("word_chosen", { word: first, word2: word });
      return;
    }
    setMyWord(word);
    socket.emit("word_chosen", { word });
  };

  const inviteUrl = useMemo(
    () => (roomId ? `${window.location.origin}/?${roomId}` : ""),
    [roomId],
  );

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
    } catch {
      const input = document.getElementById(
        "invite-input",
      ) as HTMLInputElement | null;
      input?.select();
      document.execCommand("copy");
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const toPoint = (
    e: React.PointerEvent<HTMLCanvasElement>,
  ): { x: number; y: number; size?: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
  };

  // The original game paints strokes as a Bresenham line of hard-edged discs
  // written straight into ImageData (function Xt in game.js) — no Canvas2D
  // anti-aliasing. Anti-aliased edges leave a light fringe that a dark fill
  // cannot remove (±3 tolerance), which showed up as a glowing "boundary"
  // around every stroke; exact-color discs make fills meet stroke edges
  // pixel-exactly and keep live, replayed and remote renders identical.
  const rgbOf = (color: string): [number, number, number] => {
    const m = color.match(/(\d+)\D+(\d+)\D+(\d+)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  };

  const paintSpan = (
    stroke: Stroke,
    from: number,
    to: number,
    dotOnly = false,
  ) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const a = stroke.points[from];
    const b = stroke.points[to];
    const x0 = Math.floor(a.x * W);
    const y0 = Math.floor(a.y * H);
    const x1 = dotOnly ? x0 : Math.floor(b.x * W);
    const y1 = dotOnly ? y0 : Math.floor(b.y * H);
    const c0 = Math.floor((a.size ?? stroke.size) / 2);
    const c1 = Math.floor((b.size ?? stroke.size) / 2);
    const rad = Math.max(c0, dotOnly ? c0 : c1);
    const rx0 = Math.max(0, Math.min(x0, x1) - rad);
    const ry0 = Math.max(0, Math.min(y0, y1) - rad);
    const rx1 = Math.min(W - 1, Math.max(x0, x1) + rad);
    const ry1 = Math.min(H - 1, Math.max(y0, y1) + rad);
    if (rx1 < rx0 || ry1 < ry0) return;
    const img = ctx.getImageData(rx0, ry0, rx1 - rx0 + 1, ry1 - ry0 + 1);
    const data = img.data;
    const iw = img.width;
    const ih = img.height;
    const [fr, fg, fb] = rgbOf(stroke.tool === "eraser" ? "rgb(255, 255, 255)" : stroke.color);
    // original disc: integer center, dist² < floor(size/2)², exact color
    const stamp = (cx: number, cy: number, c: number) => {
      const d = c * c;
      for (let dy = -c; dy <= c; dy++) {
        const py = cy + dy - ry0;
        if (py < 0 || py >= ih) continue;
        for (let dx = -c; dx <= c; dx++) {
          if (dx * dx + dy * dy >= d) continue;
          const px = cx + dx - rx0;
          if (px < 0 || px >= iw) continue;
          const i = (py * iw + px) * 4;
          data[i] = fr;
          data[i + 1] = fg;
          data[i + 2] = fb;
          data[i + 3] = 255;
        }
      }
    };
    if (x0 === x1 && y0 === y1) {
      stamp(x0, y0, c0);
    } else {
      // Bresenham identical to the original Xt(); radius lerps for pen pressure
      const dxs = Math.abs(x1 - x0);
      const dys = Math.abs(y1 - y0);
      const sx = x0 < x1 ? 1 : -1;
      const sy = y0 < y1 ? 1 : -1;
      let err = dxs - dys;
      let cx = x0;
      let cy = y0;
      const steps = Math.max(dxs, dys);
      let step = 0;
      for (;;) {
        stamp(cx, cy, Math.floor(c0 + ((c1 - c0) * step) / steps));
        if (cx === x1 && cy === y1) break;
        const e2 = 2 * err;
        if (e2 > -dys) {
          err -= dys;
          cx += sx;
        }
        if (e2 < dxs) {
          err += dxs;
          cy += sy;
        }
        step++;
      }
    }
    ctx.putImageData(img, rx0, ry0);
  };

  // points stay normalized so the sync layer can broadcast them as-is
  const drawSegment = (stroke: Stroke, from: number, to: number) =>
    paintSpan(stroke, from, to);

  // drawer-only gating (feature10): drawing requires the drawing phase and
  // the drawer seat — the server enforces the same rules on every event
  const startDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!started || phase !== "drawing" || !isDrawer) return;
    const id = socket.id;
    const canvas = canvasRef.current;
    if (!id || !canvas) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    let size = SIZES[sizeIdx];
    if (pressure && e.pointerType === "pen" && e.pressure > 0) {
      size = Math.round(Math.min(40, Math.max(4, 4 + (size - 4) * e.pressure)));
    }
    const pt = toPoint(e);
    if (size !== SIZES[sizeIdx]) pt.size = size;
    const stroke: Stroke = {
      points: [pt],
      color: e.button === 2 ? colorRgb(secondaryIdx) : colorRgb(colorIdx),
      size,
      tool,
    };
    strokesRef.current.push({ owner: id, stroke });
    currentStrokeRef.current = stroke;
    renderStroke(stroke);
    socket.emit("draw_start", {
      x: stroke.points[0].x,
      y: stroke.points[0].y,
      color: stroke.color,
      size: stroke.size,
      tool: stroke.tool,
    });
  };

  const drawDot = (stroke: Stroke) => paintSpan(stroke, 0, 0, true);

  const redrawAll = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const { stroke } of strokesRef.current) {
      renderStroke(stroke);
    }
  };

  // fill tool: flood-fill the clicked region from the stroke's single point
  const floodFill = (stroke: Stroke) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const p = stroke.points[0];
    const sx = Math.max(0, Math.min(w - 1, Math.round(p.x * w)));
    const sy = Math.max(0, Math.min(h - 1, Math.round(p.y * h)));
    const img = ctx.getImageData(0, 0, w, h);
    const data = img.data;
    const start = (sy * w + sx) * 4;
    const tr = data[start];
    const tg = data[start + 1];
    const tb = data[start + 2];
    const rgb = stroke.color.match(/\d+/g);
    if (!rgb) return;
    const fr = Number(rgb[0]);
    const fg = Number(rgb[1]);
    const fb = Number(rgb[2]);
    if (tr === fr && tg === fg && tb === fb) return;
    // original match (game.js Ze): not the fill color, and within tolerance
    // ±3 of the target per channel (alpha ignored)
    const match = (i: number) =>
      (data[i] !== fr || data[i + 1] !== fg || data[i + 2] !== fb) &&
      Math.abs(data[i] - tr) < 3 &&
      Math.abs(data[i + 1] - tg) < 3 &&
      Math.abs(data[i + 2] - tb) < 3;
    const stack: number[] = [sx, sy];
    while (stack.length) {
      const y = stack.pop() as number;
      let x = stack.pop() as number;
      const row = y * w;
      while (x >= 0 && match((row + x) * 4)) x--;
      x++;
      let up = false;
      let down = false;
      while (x < w && match((row + x) * 4)) {
        const i = (row + x) * 4;
        data[i] = fr;
        data[i + 1] = fg;
        data[i + 2] = fb;
        data[i + 3] = 255;
        if (y > 0) {
          const m = match((row - w + x) * 4);
          if (m && !up) {
            stack.push(x, y - 1);
            up = true;
          } else if (!m) up = false;
        }
        if (y < h - 1) {
          const m = match((row + w + x) * 4);
          if (m && !down) {
            stack.push(x, y + 1);
            down = true;
          } else if (!m) down = false;
        }
        x++;
      }
    }
    ctx.putImageData(img, 0, 0);
  };

  const renderStroke = (stroke: Stroke) => {
    if (stroke.tool === "fill") {
      floodFill(stroke);
    } else {
      // replay the exact sequence the live path paints: initial dot, then
      // every segment — keeps drawer, observers and undo replays pixel-identical
      drawDot(stroke);
      for (let i = 1; i < stroke.points.length; i++) {
        drawSegment(stroke, i - 1, i);
      }
    }
  };

  const moveDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const live = currentStrokeRef.current;
    if (!live || live.tool === "fill") return;
    const pt = toPoint(e);
    const prev = live.points[live.points.length - 1];
    if (pt.x === prev.x && pt.y === prev.y) return;
    let size = live.size;
    if (pressure && e.pointerType === "pen" && e.pressure > 0) {
      size = Math.round(Math.min(40, Math.max(4, 4 + (live.size - 4) * e.pressure)));
    }
    if (size !== live.size) pt.size = size;
    live.points.push(pt);
    drawSegment(live, live.points.length - 2, live.points.length - 1);
    socket.emit(
      "draw_move",
      pt.size != null ? { x: pt.x, y: pt.y, size: pt.size } : { x: pt.x, y: pt.y },
    );
  };

  const endDraw = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    currentStrokeRef.current = null;
    socket.emit("draw_end", {});
  };

  const undoStroke = () => socket.emit("draw_undo", {});
  const clearCanvas = () => socket.emit("canvas_clear", {});
  const castVote = (like: boolean) => {
    if (myVote !== null) return;
    setMyVote(like);
    socket.emit("vote", { like });
  };

  if (!connected) {
    return (
      <div id="home" className="loading">
        <div className="logo-big">
          <img src="/img/logo.gif" alt="skribbl.io" />
        </div>
        <p className="connecting">{t("Connecting...")}</p>
      </div>
    );
  }

  if (!roomId) {
    return (
      <>
        <div id="home">
          <div className="logo-big">
            <img src="/img/logo.gif" alt="skribbl.io" />
            <div className="avatar-container">
              {SHOWCASE.map((a, i) => (
                <Avatar key={i} data={a} />
              ))}
            </div>
          </div>
          <div className="panels">
            <div className="panel">
              <div className="container-name-lang">
                <input
                  className="input-name"
                  type="text"
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={t("Enter your name")}
                  maxLength={21}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <select value={lang} onChange={(e) => setLang(e.target.value)}>
                  {LANGUAGES.map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <div className="avatar-customizer">
                <div className="arrows left">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="arrow"
                      onClick={() => cycleLayer(i, -1)}
                    />
                  ))}
                </div>
                <div className="container">
                  <Avatar data={avatar} />
                </div>
                <div className="arrows right">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="arrow"
                      onClick={() => cycleLayer(i, 1)}
                    />
                  ))}
                </div>
                <div
                  className="randomize"
                  title={t("Randomize your Avatar!")}
                  onClick={() => setAvatar(randomAvatar())}
                />
              </div>
              <button
                className="button-play"
                disabled={!name.trim()}
                onClick={joinPublic}
              >
                <span>{t("Play!")}</span>
              </button>
              <button
                className="button-create"
                disabled={!name.trim()}
                onClick={() => createRoom(DEFAULT_SETTINGS)}
              >
                <span>{t("Create Private Room")}</span>
              </button>
              <div className="join-room">
                <input
                  type="text"
                  placeholder={t("Room code")}
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                />
                <button
                  className="button-join"
                  disabled={!name.trim() || code.trim().length < 6}
                  onClick={joinRoom}
                >
                  {t("Join")}
                </button>
              </div>
              {error && <p className="error">{error}</p>}
            </div>
          </div>

          <div className="home-bottom">
            <svg viewBox="0 0 1 1" preserveAspectRatio="none">
              <polygon points="0,0 1,1 0,1" />
            </svg>
            <div className="footer">
              <div className="section-container">
                <div className="section panel">
                  <img className="icon" src="/img/about.gif" alt="" />
                  <h2>{t("About")}</h2>
                  <b>skribbl.io </b>
                  <span>
                    is a free online multiplayer drawing and guessing pictionary
                    game.
                  </span>
                  <br />
                  <br />
                  <span>
                    A normal game consists of a few rounds, where every round a
                    player has to draw their chosen word and others have to guess
                    it to gain points!
                  </span>
                  <br />
                  <br />
                  <span>
                    The person with the most points at the end of the game, will
                    then be crowned as the winner!
                  </span>
                  <br />
                  <span>Have fun!</span>
                </div>
                <div className="section panel">
                  <img className="icon" src="/img/news.gif" alt="" />
                  <h2>{t("News")}</h2>
                  <div className="news">
                    <div className="head">
                      <div className="title">Fresh paint</div>
                      <div className="date">9th November 2022</div>
                    </div>
                    <div className="news-content">
                      Hello!
                      <ul>
                        <li>Redesign of the page</li>
                        <li>Mobile support</li>
                        <li>
                          Reworked toolbar
                          <ul>
                            <li>Undo button</li>
                            <li>More colors</li>
                            <li>Left- and rightclick to select colors and draw</li>
                          </ul>
                        </li>
                        <li>
                          Better player interactions/moderation
                          <ul>
                            <li>Ability to kick and ban any player as a room owner</li>
                            <li>Votekick, Mute and Report naughty players</li>
                          </ul>
                        </li>
                        <li>Invite your friends to public rooms</li>
                        <li>
                          More room settings
                          <ul>
                            <li>Increased player count in custom rooms to 20</li>
                            <li>Set the amount of Words to choose from (1-5)</li>
                            <li>Set the amount of Hints or disable them completely</li>
                          </ul>
                        </li>
                        <li>A dozen new avatar options :)</li>
                      </ul>
                      <br />
                      Hope you enjoy it!
                      <br />
                      Please let me know if you find any bugs, or if you have any
                      suggestions!
                      <br />
                      <br />
                      <span>
                        Thanks! <b>- Mel</b>
                      </span>
                    </div>
                  </div>
                </div>
                <div className="section panel">
                  <img className="icon" src="/img/how.gif" alt="" />
                  <h2>{t("How to play")}</h2>
                  <div className="pages">
                    <div className="page active">
                      <img
                        src={`/img/tutorial/step${TUTORIAL_STEPS[step]}.gif`}
                        alt={`How to play step ${step + 1}`}
                      />
                    </div>
                  </div>
                  <div className="navigation">
                    <div
                      className="nav-arrow"
                      onClick={() => setStep((s) => (s + 4) % 5)}
                    />
                    <span className="nav-count">
                      {step + 1} / {TUTORIAL_STEPS.length}
                    </span>
                    <div
                      className="nav-arrow right"
                      onClick={() => setStep((s) => (s + 1) % 5)}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

      </>
    );
  }

  // feature10: game-bar copy — WAITING while the word is being picked, then
  // DRAW THIS (full word) or GUESS THIS (blanks + letter count), like #game-word
  // f17 hidden mode (original pa()): guessers see WORD HIDDEN + three "?"
  // slots and no letter count until they guess the word themselves
  const wordMode = roomSettings?.wordMode ?? 0;
  const isHiddenMode = wordMode === 1;
  const wordDesc =
    phase === "drawing"
      ? isDrawer
        ? t("DRAW THIS")
        : isHiddenMode && !revealedWord
          ? t("WORD HIDDEN")
          : t("GUESS THIS")
      : phase === "word_select" || phase === "lobby"
        ? t("WAITING")
        : ""; // round_end / game_over: the canvas overlay takes over
  const showWordBar = phase === "drawing" && isDrawer;
  const showHints = phase === "drawing" && !isDrawer;
  const slotCount = isHiddenMode && !revealedWord ? 3 : wordLength;
  const lengthText = wordLengths
    ? `${wordLengths[0]} ${wordLengths[1]}`
    : String(wordLength);
  // feature11: reveal copy and final standings for the round/game overlays
  const reasonText =
    roundEndInfo?.reason === "drawer_left"
      ? t("The drawer left the game!")
      : roundEndInfo?.reason === "all_guessed"
        ? t("Everyone guessed the word!")
        : t("Time is up!");
  const winnerNames = winners.map((w) => w.name).join(", ");
  const standings = [...players].sort((a, b) => b.score - a.score);
  // player ranks
  const rankedIds = [...players].sort((a, b) => b.score - a.score).map((p) => p.id);

  return (
    <div className={`game${roomId ? " in-room" : ""}${mobileChatLayout === "top" ? " input-top" : ""}`}>
      {/* logo; the gear button is in the game bar */}
      <header className="topbar">
        <a className="topbar-logo-link" href="/">
          <img className="topbar-logo" src="/img/logo.gif" alt="skribbl.io" />
        </a>
        {!roomId && (
          <button
            className="gear"
            title={t("Settings")}
            onClick={() => setShowSettings(true)}
          >
            <img src="/img/settings.gif" alt={t("Settings")} />
          </button>
        )}
      </header>

      {showSettings && (
        <div id="modal" className="open">
          <div className="modal-wrapper">
            <div className="modal-container">
              <div className="modal-title">
                <div className="text">{t("Settings")}</div>
                <div className="close" onClick={() => setShowSettings(false)}>
                  &times;
                </div>
              </div>
              <div className="modal-content">
                {/* settings */}
                <div className="settings-modal">
                  <div className="setting-volume">
                    <div className="key">
                      <span>{t("Volume")}</span>
                      <span>{volume}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={volume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setVolume(v);
                        persistSetting("volume", String(v));
                      }}
                    />
                  </div>
                  <div className="setting-hotkeys">
                    <div className="head">
                      <span>{t("Hotkeys")}</span>
                      <button
                        type="button"
                        className="button-reset"
                        onClick={resetHotkeys}
                      >
                        {t("Reset")}
                      </button>
                    </div>
                    <div className="keys">
                      {(
                        Object.keys(DEFAULT_HOTKEYS) as (keyof Hotkeys)[]
                      ).map((k) => (
                        <label key={k}>
                          <span>
                            {t(
                              k === "brush"
                                ? "Brush"
                                : k === "fill"
                                  ? "Fill"
                                  : k === "undo"
                                    ? "Undo"
                                    : k === "clear"
                                      ? "Clear"
                                      : "Swap",
                            )}
                          </span>
                          <input
                            value={hotkeys[k]}
                            readOnly
                            onFocus={() => setCaptureKey(k)}
                            onBlur={() => setCaptureKey(null)}
                            onKeyDown={(e) => {
                              if (captureKey !== k) return;
                              e.preventDefault();
                              if (e.key.length === 1) setHotkey(k, e.key);
                              (e.target as HTMLInputElement).blur();
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="setting-miscellaneous">
                    <div className="head">
                      <span>{t("Miscellaneous")}</span>
                    </div>
                    <div className="row">
                      <span>{t("Mobile Keyboard (Experimental)")}</span>
                      <select
                        value={mobileKeyboard}
                        onChange={(e) => {
                          setMobileKeyboard(e.target.value);
                          persistSetting("mobileKeyboard", e.target.value);
                        }}
                      >
                        <option value="0">{t("Disabled")}</option>
                        <option value="1">{t("Enabled")}</option>
                      </select>
                    </div>
                    <div className="row">
                      <span>{t("Mobile Keyboard Language Layout")}</span>
                      <select
                        value={keyboardLayout}
                        onChange={(e) => {
                          setKeyboardLayout(e.target.value);
                          persistSetting("keyboardlayout", e.target.value);
                        }}
                      >
                        {KEYBOARD_LAYOUTS.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="row">
                      <span>{t("Mobile Chat Input Layout")}</span>
                      <select
                        value={mobileChatLayout}
                        onChange={(e) => {
                          setMobileChatLayout(e.target.value);
                          persistSetting("mobileChatLayout", e.target.value);
                        }}
                      >
                        <option value="bottom">{t("Bottom")}</option>
                        <option value="top">{t("Top")}</option>
                      </select>
                    </div>
                    <div className="row">
                      <span>{t("Brush Pressure Sensitivity")}</span>
                      <select
                        value={pressure ? "1" : "0"}
                        onChange={(e) => {
                          const on = e.target.value === "1";
                          setPressure(on);
                          persistSetting("pressure", on ? "1" : "0");
                        }}
                      >
                        <option value="1">{t("On")}</option>
                        <option value="0">{t("Off")}</option>
                      </select>
                    </div>
                    <div className="row">
                      <span>
                        {t(
                          "Mobile Chat Bubbles (chat messages on drawing board)",
                        )}
                      </span>
                      <select
                        value={chatBubbles}
                        onChange={(e) => {
                          setChatBubbles(e.target.value);
                          persistSetting("chatBubbles", e.target.value);
                        }}
                      >
                        <option value="0">{t("Enabled")}</option>
                        <option value="1">{t("Disabled while drawing")}</option>
                        <option value="2">{t("Disabled")}</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {roomId && (
        <div className="game-bar">
          <div className="game-clock">
            <div className="text">{phase === "word_select" && wordSelectLeft !== null ? wordSelectLeft : timeLeft}</div>
          </div>
          <div className="game-round">
            <div className="text">
              {t(
                "Round $ of $",
                started ? round.value : 1,
                started ? round.total : (roomSettings?.rounds ?? DEFAULT_SETTINGS.rounds),
              )}
            </div>
            {!isPublic && roomId && (
              <span
                className="game-room-code"
                title={t("Room code")}
                onClick={copyInvite}
              >
                <span className="game-room-code-label">
                  {copied ? t("Copied!") : t("Room code")}
                </span>
                <span className="game-room-code-value">{roomId}</span>
              </span>
            )}
          </div>
          <button
            className="gear"
            title={t("Settings")}
            onClick={() => setShowSettings(true)}
          >
            <span className="gear-label">{t("Settings")}</span>
            <img src="/img/settings.gif" alt={t("Settings")} />
          </button>
          <div className="game-word">
            <div
              className={`description${
                phase === "drawing" ? "" : " waiting"
              }`}
            >
              {wordDesc}
            </div>
            <div className="word" style={{ display: showWordBar ? "" : "none" }}>
              {myWord}
            </div>
            <div
              className="hints"
              style={{ display: showHints ? "" : "none" }}
            >
              <div className="container">
                {Array.from({ length: slotCount }, (_, i) => {
                  // feature15: a slot shows the full-word reveal (f13), else
                  // the timed hint letter, else the blank; f17 hidden mode
                  // shows "?" until the word is revealed to this guesser
                  const letter = revealedWord
                    ? (revealedWord[i] ?? "_")
                    : isHiddenMode
                      ? "?"
                      : (hintMap[i] ?? "_");
                  const uncover = letter !== "_" && letter !== "?";
                  return (
                    <div
                      className={`hint${uncover ? " uncover" : ""}`}
                      key={i}
                      style={
                        wordLengths && i === wordLengths[0]
                          ? { marginLeft: "0.35em" }
                          : undefined
                      }
                    >
                      {letter}
                    </div>
                  );
                })}
                {slotCount > 0 && !revealedWord && !isHiddenMode && (
                  <span className="word-length">{lengthText}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className={`shell${roomId ? " fit" : ""}`}>
        <aside className="panel players-panel">
          <ul className="players">
            {players.map((p) => (
              <li
                key={p.id}
                className={`player${p.id === selfId ? " me" : ""}${guessedIds.has(p.id) ? " guessed" : ""}`}
                onContextMenu={(e) => {
                  if (p.id === selfId) return;
                  e.preventDefault();
                  setModError("");
                  setReportSel([]);
                  setReportOpen(false);
                  setModalPlayerId(p.id);
                }}
              >
                <span className="player-rank">
                  #{rankedIds.indexOf(p.id) + 1}
                </span>
                <span className="player-icons">
                  {p.isHost && (
                    <span className="icon owner" title={t("Room owner")} />
                  )}
                  {mutedIds.has(p.id) && (
                    <span className="icon mute" title={t("Muted")} />
                  )}
                  {!started && !isPublic && p.isReady && (
                    <span className="ready-check" title={t("Ready \u2713")}>
                      {"\u2713"}
                    </span>
                  )}
                </span>
                <div className="player-info">
                  <span className="player-name">
                    {p.name}
                    {p.id === selfId && <span className="you"> ({t("You")})</span>}
                  </span>
                  <span className="player-score">{p.score} points</span>
                </div>
                <div className="player-avatar-container">
                  <Avatar
                    data={p.avatar}
                    owner={p.isHost}
                    drawing={p.id === drawerId && phase === "drawing"}
                  />
                </div>
              </li>
            ))}
          </ul>
          {modalPlayer && (
            <div
              className="modal-player-backdrop"
              onClick={() => setModalPlayerId(null)}
            >
              <div
                className="modal-player"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="mp-player">
                  <div className="mp-avatar">
                    <Avatar data={modalPlayer.avatar} />
                  </div>
                  <div className="mp-name">{modalPlayer.name}</div>
                </div>
                <div className="mp-side">
                  <div className="mp-buttons">
                    <button onClick={() => toggleMutePlayer(modalPlayer.id)}>
                      {t(mutedIds.has(modalPlayer.id) ? "Unmute" : "Mute")}
                    </button>
                    <button onClick={() => setReportOpen((o) => !o)}>
                      {t("Report")}
                    </button>
                    <button onClick={modVotekick}>{t("Votekick")}</button>
                    {me?.isHost && !isPublic && (
                      <div className="mp-pair">
                        <button
                          className="mp-kick"
                          onClick={() => modKick(false)}
                        >
                          {t("Kick")}
                        </button>
                        <button onClick={() => modKick(true)}>{t("Ban")}</button>
                      </div>
                    )}
                  </div>
                  {reportOpen && (
                    <div className="mp-report">
                      <div className="mp-report-desc">
                        {t("Please select the reasons for your report")}
                      </div>
                      {REPORT_REASONS.map((r) => (
                        <div className="row" key={r}>
                          <input
                            type="checkbox"
                            checked={reportSel.includes(r)}
                            onChange={() =>
                              setReportSel((prev) =>
                                prev.includes(r)
                                  ? prev.filter((x) => x !== r)
                                  : [...prev, r],
                              )
                            }
                          />
                          <label
                            onClick={(e) => {
                              e.preventDefault();
                              setReportSel((prev) =>
                                prev.includes(r)
                                  ? prev.filter((x) => x !== r)
                                  : [...prev, r],
                              );
                            }}
                          >
                            {t(r)}
                          </label>
                        </div>
                      ))}
                      <button id="report-send" onClick={modReport}>
                        {t("Submit")}
                      </button>
                    </div>
                  )}
                  {modError && <div className="mp-error">{modError}</div>}
                </div>
              </div>
            </div>
          )}
          {/* ready-up (private rooms) */}
          {!started && !isPublic && !isHost && (
            <div className="lobby-actions">
              <button
                className={`button-ready ${me?.isReady ? "is-ready" : ""}`}
                onClick={toggleReady}
              >
                {me?.isReady ? t("Ready ✓") : t("Ready up")}
              </button>
              {!isHost && (
                <p className="hint">
                  {allReady
                    ? t("Waiting for the host to start...")
                    : t("Waiting for players to ready up")}
                </p>
              )}
            </div>
          )}
        </aside>

        <section className={`board${started ? " with-canvas" : ""}`}>
          <canvas
            ref={canvasRef}
            className="game-canvas"
            width={800}
            height={600}
            style={{
              cursor:
                tool === "fill"
                  ? "url(/img/fill_cur.png) 7 38, default"
                  : discActive
                    ? "none"
                    : undefined,
              pointerEvents: started ? undefined : "none",
            }}
            onPointerDown={startDraw}
            onPointerMove={(e) => {
              moveDraw(e);
              if (discActive) updateCursorDisc(e);
            }}
            onPointerLeave={hideCursorDisc}
            onPointerUp={endDraw}
            onLostPointerCapture={endDraw}
            onContextMenu={(e) => e.preventDefault()}
          />
          {discActive && (
            <div
              ref={cursorDiscRef}
              className="cursor-disc"
              style={{
                background: tool === "eraser" ? "#ffffff" : colorRgb(colorIdx),
              }}
            />
          )}
          {started ? (
            <>
              {bubbles.length > 0 && (
                <div className="chat-bubbles">
                  {bubbles.map((m) => (
                    <p
                      key={m.key}
                      style={m.color ? { color: m.color } : undefined}
                    >
                      {m.system ? (
                        <b>{m.text}</b>
                      ) : (
                        <>
                          <b>{m.playerName}: </b>
                          <span>{m.text}</span>
                        </>
                      )}
                    </p>
                  ))}
                </div>
              )}
              {phase === "drawing" && !isDrawer && (
                <div className="likes">
                  <button
                    type="button"
                    className={myVote === true ? "voted" : ""}
                    disabled={myVote !== null}
                    onClick={() => castVote(true)}
                  >
                    <img src="/img/thumbsup.gif" alt={t("Like")} />
                  </button>
                  <button
                    type="button"
                    className={myVote === false ? "voted" : ""}
                    disabled={myVote !== null}
                    onClick={() => castVote(false)}
                  >
                    <img src="/img/thumbsdown.gif" alt={t("Dislike")} />
                  </button>
                </div>
              )}
              {(phase === "word_select" ||
                phase === "round_end" ||
                phase === "game_over") && (
                <>
                  <div className="overlay show" />
                  <div className="overlay-content">
                    {phase === "round_end" && (
                      <div className="reveal show">
                        <p>
                          {t("The word was")}
                          <span className="word">
                            {roundEndInfo?.word ?? myWord}
                          </span>
                        </p>
                        <div className="reason">{reasonText}</div>
                        <div className="player-container">
                          {[...(roundEndInfo?.scores ?? [])]
                            .sort((a, b) => b.gained - a.gained)
                            .slice(0, 12)
                            .map((s) => (
                              <div className="player" key={s.playerId}>
                                <span className="name">{s.name}</span>
                                <span
                                  className={`score${s.gained <= 0 ? " zero" : ""}`}
                                >
                                  {s.gained > 0 ? `+${s.gained}` : s.gained}
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                    {phase === "game_over" && (
                      <div className="result show has-actions">
                        <div className="message">
                          <span>{t("Winner:")}&nbsp;</span>
                          <b className="winner-name">{winnerNames}</b>
                        </div>
                        <div className="podests">
                          {standings[1] && (
                            <div className="podest podest-2">
                              <div className="avatar-container">
                                <Avatar data={standings[1].avatar} />
                              </div>
                              <div className="border">
                                <span className="rank-place">2</span>
                              </div>
                            </div>
                          )}
                          {standings[0] && (
                            <div className="podest podest-1">
                              <div className="avatar-container">
                                <div className="trophy" />
                                <Avatar
                                  data={standings[0].avatar}
                                  className="winner"
                                />
                              </div>
                              <div className="border">
                                <span className="rank-place">1</span>
                              </div>
                            </div>
                          )}
                          {standings[2] && (
                            <div className="podest podest-3">
                              <div className="avatar-container">
                                <Avatar data={standings[2].avatar} />
                              </div>
                              <div className="border">
                                <span className="rank-place">3</span>
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="ranks">
                          {standings.map((p, i) => (
                            <div className="rank" key={p.id}>
                              <span className="rank-place">#{i + 1}</span>
                              <Avatar data={p.avatar} />
                              <span className="rank-name">{p.name}</span>
                              <span className="rank-score">{p.score}</span>
                            </div>
                          ))}
                        </div>
                        {!isPublic && isHost ? (
                          <button
                            type="button"
                            className="button-play"
                            onClick={startGame}
                          >
                            {t("Play again")}
                          </button>
                        ) : !isPublic ? (
                          <div className="reason">
                            {t("Waiting for the host to start...")}
                          </div>
                        ) : null}
                      </div>
                    )}
                    {phase === "word_select" &&
                      (isDrawer ? (
                        <>
                          <div className="text show">
                            {wordMode === 2
                              ? combinationFirst
                                ? t("Choose the second word")
                                : t("Choose the first word")
                              : t("Choose a word")}
                          </div>
                          <div className="words show">
                            {(wordMode === 2
                              ? combinationFirst
                                ? wordOptions.slice(
                                    Math.ceil(wordOptions.length / 2),
                                  )
                                : wordOptions.slice(
                                    0,
                                    Math.ceil(wordOptions.length / 2),
                                  )
                              : wordOptions
                            ).map((w, i) => (
                              <button
                                type="button"
                                className="word"
                                key={`${i}-${w}`}
                                onClick={() => chooseWord(w)}
                              >
                                {w}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <div className="text show">
                          <span>
                            {t("$ is choosing a word!").replace(
                              "$",
                              drawerPlayer?.name ?? "",
                            )}
                          </span>
                          <div className="chooser-avatar">
                            {drawerPlayer && (
                              <Avatar data={drawerPlayer.avatar} />
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </>
              )}
            </>
          ) : isPublic ? (
            // public lobby
            <div className="board-placeholder">
              <p className="board-title">{t("Lobby")}</p>
              <p className="hint">
                {players.length >= 2
                  ? t("Game starting in a few seconds...")
                  : t("Waiting for players...")}
              </p>
            </div>
          ) : (
            // private lobby room form
            <div className="room show">
              <div className="group-settings game-room-group">
                <div className="items">
                  {SETTINGS_FIELDS.map((f) => (
                    <div className="item" key={f.key}>
                      <div className="key">
                        <img src={`/img/${f.icon}.gif`} alt="" />
                        <span>{t(f.label)}</span>
                      </div>
                      <div className="value">
                        <select
                          id={f.id}
                          value={
                            (roomSettings ?? DEFAULT_SETTINGS)[f.key] as number
                          }
                          onChange={updateRoomSetting(f.key)}
                          disabled={!isHost}
                        >
                          {f.options.map((o, i) => (
                            <option key={o} value={o}>
                              {f.optionLabels
                                ? f.key === "lang"
                                  ? f.optionLabels[i]
                                  : t(f.optionLabels[i])
                                : o}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="group-customwords game-room-group customwords">
                <div className="game-room-name">
                  <span>{t("Custom words")}</span>
                  <div className="game-room-checkbox">
                    <label htmlFor="item-settings-customwordsonly">
                      {t("Use custom words only")}
                    </label>
                    <input
                      id="item-settings-customwordsonly"
                      type="checkbox"
                      checked={
                        (roomSettings ?? DEFAULT_SETTINGS).customWordsonly
                      }
                      onChange={updateCustomWordsOnly}
                      disabled={!isHost}
                    />
                  </div>
                </div>
                <textarea
                  id="item-settings-customwords"
                  maxLength={20000}
                  spellCheck={false}
                  placeholder={t(
                    "Minimum of 10 words. 1-32 characters per word! 20000 characters maximum. Separated by a , (comma)",
                  )}
                  value={customWords}
                  onChange={(e) => setCustomWords(e.target.value)}
                  disabled={!isHost}
                />
              </div>
              <div id="game-invite" className="invite">
                <div className="input-container">
                  <input
                    id="invite-input"
                    readOnly
                    value={inviteUrl}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <div className="link-overlay">
                    <span>{t("Hover over me to see the invite link!")}</span>
                  </div>
                </div>
                <button
                  id="copy-invite"
                  type="button"
                  className="copy-invite"
                  onClick={copyInvite}
                >
                  {copied ? t("Copied!") : t("Copy")}
                </button>
                <button
                  id="button-start-game"
                  type="button"
                  className={`button-play button-start${startBlockReason ? " is-blocked" : ""}`}
                  onClick={startGame}
                >
                  {t("Start!")}
                </button>
                {startBlockReason && (
                  <div className="start-hint">{startBlockReason}</div>
                )}
              </div>
            </div>
          )}
        </section>

        <aside
          className={`panel chat-panel${mobileChatLayout === "top" ? " input-top" : ""}`}
        >
          <div className="chat-log" ref={chatLogRef}>
            {chat.map((m) => (
                <p
                  key={m.key}
                  className={(m.guessed ? "guessed" : "") + (m.muted ? " muted-line" : "")}
                  style={{
                    color: m.system
                      ? m.color
                      : m.playerId === drawerId && phase === "drawing"
                        ? "var(--COLOR_CHAT_TEXT_DRAWING)"
                        : "var(--COLOR_CHAT_TEXT_BASE)",
                  }}
                >
                  {m.system ? (
                    <b>{m.text}</b>
                  ) : (
                    <>
                      <b>{m.playerName}: </b>
                      <span>{m.text}</span>
                    </>
                  )}
                </p>
              ))}
          </div>
          <form
            className="chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              const text = chatInput.trim();
              if (text) {
                // feature13: while the drawing runs every line travels as a
                // guess (original: one pipeline, the server converts matches)
                if (phase === "drawing") socket.emit("guess", { text });
                else socket.emit("chat", { text });
              }
              setChatInput("");
            }}
          >
            <span
              className={"characters" + (chatInput.length ? " visible" : "")}
            >
              {chatInput.length}
            </span>
            <input
              className="chat-input"
              placeholder={t("Type your guess here...")}
              maxLength={100}
              disabled={!connected}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
            />
          </form>
        </aside>
      </div>

          <form
            className="chat-input-mobile"
            onSubmit={(e) => {
              e.preventDefault();
              const text = chatInput.trim();
              if (text) {
                if (phase === "drawing") socket.emit("guess", { text });
                else socket.emit("chat", { text });
              }
              setChatInput("");
            }}
          >
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={t("Type your guess here...")}
            />
          </form>
      {started && (
        <footer
          className={`toolbar${showToolbar ? "" : " toolbar-hidden"}`}
          /* hidden until the drawer has a word (and for guessers) */
        >
          <div
            className="color-preview"
            title={t("Left-/Rightclick to choose a color!")}
            onClick={() => {
              if (window.innerWidth <= 900) {
                setColorsOpen((o) => !o);
                return;
              }
              setColorIdx(secondaryIdx);
              setSecondaryIdx(colorIdx);
            }}
          >
            <svg viewBox="0 0 1 1" preserveAspectRatio="none">
              <polygon
                points="0,0 0,1 1,1 1,0"
                style={{ fill: colorRgb(colorIdx) }}
              />
            </svg>
            <svg viewBox="0 0 1 1" preserveAspectRatio="none">
              <polygon
                points="0.85,0 1,0 1,1 0.15,1"
                style={{ fill: colorRgb(secondaryIdx) }}
              />
            </svg>
          </div>
          <div
            className="color-preview-mobile"
            title={t("Left-/Rightclick to choose a color!")}
            onClick={() => setColorsOpen((o) => !o)}
          >
            <svg viewBox="0 0 1 1" preserveAspectRatio="none">
              <polygon
                points="0,0 0,1 1,1 1,0"
                style={{ fill: colorRgb(colorIdx) }}
              />
            </svg>
            <svg viewBox="0 0 1 1" preserveAspectRatio="none">
              <polygon
                points="0.85,0 1,0 1,1 0.15,1"
                style={{ fill: colorRgb(secondaryIdx) }}
              />
            </svg>
          </div>
          <div
            className={`colors${colorsOpen ? " open" : ""}`}
            title={t("Left-/Rightclick to choose a color!")}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="top">
              {COLOR_TOP.map((i) => (
                <div
                  key={i}
                  className={`color ${colorIdx === i ? "selected" : ""}`}
                  style={{ background: colorRgb(i) }}
                  title={COLOR_NAMES[i]}
                  onClick={() => {
                    setColorIdx(i);
                    setColorsOpen(false);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setSecondaryIdx(i);
                  }}
                />
              ))}
            </div>
            <div className="bottom">
              {COLOR_BOTTOM.map((i) => (
                <div
                  key={i}
                  className={`color ${colorIdx === i ? "selected" : ""}`}
                  style={{ background: colorRgb(i) }}
                  title={COLOR_NAMES[i]}
                  onClick={() => {
                    setColorIdx(i);
                    setColorsOpen(false);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setSecondaryIdx(i);
                  }}
                />
              ))}
            </div>
          </div>
          <div className={`sizes ${sizesOpen ? "open" : ""}`}>
            {sizesOpen && (
              <div className="container">
                {SIZES.map((s, i) => (
                  <div
                    key={s}
                    className={`size-option ${sizeIdx === i ? "selected" : ""}`}
                    onClick={() => {
                      setSizeIdx(i);
                      setSizesOpen(false);
                    }}
                  >
                    <span
                      className="size-dot"
                      style={{
                        width: Math.max(3, s / 2),
                        height: Math.max(3, s / 2),
                      }}
                    />
                  </div>
                ))}
                <div className="arrow" />
              </div>
            )}
            <div
              className="size-preview"
              title={t("Click to change brush size!")}
              onClick={() => setSizesOpen((o) => !o)}
            >
              <span
                className="size-dot"
                style={{
                  width: Math.max(3, SIZES[sizeIdx] / 2),
                  height: Math.max(3, SIZES[sizeIdx] / 2),
                }}
              />
            </div>
          </div>
          <div className="toolbar-tools">
            <div
              className={`tool clickable ${tool === "brush" ? "selected" : ""}`}
              title={`${t("Brush")} (${hotkeys.brush})`}
              onClick={() => setTool("brush")}
            >
              <div className="icon" style={{ backgroundImage: "url(/img/pen.gif)" }} />
              <div className="key">{hotkeys.brush}</div>
            </div>
            <div
              className={`tool clickable ${tool === "fill" ? "selected" : ""}`}
              title={`${t("Fill")} (${hotkeys.fill})`}
              onClick={() => setTool("fill")}
            >
              <div className="icon" style={{ backgroundImage: "url(/img/fill.gif)" }} />
              <div className="key">{hotkeys.fill}</div>
            </div>
            <div
              className={`tool clickable ${tool === "eraser" ? "selected" : ""}`}
              title={`${t("Eraser")} (${hotkeys.eraser})`}
              onClick={() => setTool("eraser")}
            >
              <div className="icon" style={{ backgroundImage: "url(/img/eraser.png)" }} />
              <div className="key">{hotkeys.eraser}</div>
            </div>
          </div>
          <div className="toolbar-actions">
            <div
              className="tool clickable"
              title={`${t("Undo")} (${hotkeys.undo})`}
              onClick={undoStroke}
            >
              <div className="icon" style={{ backgroundImage: "url(/img/undo.gif)" }} />
              <div className="key">{hotkeys.undo}</div>
            </div>
            <div
              className="tool clickable"
              title={`${t("Clear")} (${hotkeys.clear})`}
              onClick={clearCanvas}
            >
              <div className="icon" style={{ backgroundImage: "url(/img/clear.gif)" }} />
              <div className="key">{hotkeys.clear}</div>
            </div>
          </div>
        </footer>
      )}
      {error && <p className="error floating">{error}</p>}
    </div>
  );
}

export default App;
