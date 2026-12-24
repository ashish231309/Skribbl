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
}

interface JoinAck {
  ok: boolean;
  roomId?: string;
  players?: PlayerInfo[];
  settings?: Settings;
  selfId?: string;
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

const SETTINGS_FIELDS: {
  key: keyof Settings;
  label: string;
  icon: string;
  options: number[];
}[] = [
  { key: "maxPlayers", label: "Players", icon: "setting_1", options: range(2, 20) },
  { key: "rounds", label: "Rounds", icon: "setting_3", options: range(2, 10) },
  { key: "drawTime", label: "Drawtime", icon: "setting_2", options: DRAW_TIME_OPTIONS },
  { key: "wordCount", label: "Word Count", icon: "setting_4", options: range(1, 5) },
  { key: "hints", label: "Hints", icon: "setting_5", options: range(0, 5) },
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

function Avatar({ data, owner }: { data: Avatar; owner?: boolean }) {
  return (
    <div className="avatar">
      <div className="color" style={{ backgroundPosition: cellPos(data[0]) }} />
      <div className="eyes" style={{ backgroundPosition: cellPos(data[1]) }} />
      <div className="mouth" style={{ backgroundPosition: cellPos(data[2]) }} />
      {data[3] >= 0 && (
        <div className="special" style={{ backgroundPosition: cellPos(data[3]) }} />
      )}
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
const colorRgb = (i: number) => `rgb(${PALETTE[i].join(",")})`;

function App() {
  const [connected, setConnected] = useState(socket.connected);
  const [name, setName] = useState("");
  const [lang, setLang] = useState(
    () => window.localStorage.getItem("language") ?? "0",
  );
  useEffect(() => {
    window.localStorage.setItem("language", lang);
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
  const [sizeIdx, setSizeIdx] = useState(1);
  const [tool, setTool] = useState<"brush" | "fill">("brush");
  const [sizesOpen, setSizesOpen] = useState(false);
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
  // feature11: round counter, countdown and reveal state
  const [round, setRound] = useState({ value: 1, total: 1 });
  const [timeLeft, setTimeLeft] = useState(0);
  const [roundEndInfo, setRoundEndInfo] = useState<{
    word: string;
    reason: string;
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
  };
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [chatInput, setChatInput] = useState("");
  const chatCountRef = useRef(0);
  const chatLogRef = useRef<HTMLDivElement>(null);
  const wasAtBottomRef = useRef(true);
  const playersRef = useRef<PlayerInfo[]>([]);
  const pushChat = (line: Omit<ChatLine, "key">) => {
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
  const [error, setError] = useState("");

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
    const onLeft = (data: {
      playerId: string;
      playerName?: string;
      players: PlayerInfo[];
    }) => {
      syncPlayers(data.players);
      pushChat({
        playerId: data.playerId,
        playerName: data.playerName ?? "",
        text: tAt("$ left the room!", data.playerName ?? ""),
        system: true,
        color: "var(--COLOR_CHAT_TEXT_LEAVE)",
      });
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
      setDrawerId(data.drawerId);
      setWordOptions(data.wordOptions ?? []);
      setMyWord("");
      setWordLength(0);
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
    const onWordChosen = (data: { drawerId: string; wordLength: number }) => {
      setPhase("drawing");
      setDrawerId(data.drawerId);
      drawerIdRef.current = data.drawerId;
      setWordLength(data.wordLength);
      setTimeLeft(drawTimeRef.current); // #game-clock counts down from here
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
      scores?: { playerId: string; score: number }[];
    }) => {
      setPhase("round_end");
      setRoundEndInfo({ word: data.word, reason: data.reason });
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
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("player_joined", onJoined);
    socket.on("player_left", onLeft);
    socket.on("player_ready", onPlayers);
    socket.on("chat_message", onChatMessage);
    socket.on("chat_spam", onChatSpam);
    socket.on("guess_result", onGuessResult);
    socket.on("hint", onHint);
    socket.on("start_game", onStart);
    socket.on("round_start", onRoundStart);
    socket.on("word_chosen", onWordChosen);
    socket.on("round_end", onRoundEnd);
    socket.on("game_over", onGameOver);
    socket.on("draw_data", onData);
    socket.on("draw_undo", onUndo);
    socket.on("canvas_clear", onClear);
    socket.on("settings_updated", onSettings);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("player_joined", onJoined);
      socket.off("player_left", onLeft);
      socket.off("player_ready", onPlayers);
      socket.off("chat_message", onChatMessage);
      socket.off("chat_spam", onChatSpam);
      socket.off("guess_result", onGuessResult);
      socket.off("hint", onHint);
      socket.off("start_game", onStart);
      socket.off("round_start", onRoundStart);
      socket.off("word_chosen", onWordChosen);
      socket.off("round_end", onRoundEnd);
      socket.off("game_over", onGameOver);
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

  // original hotkeys: B = brush, F = fill
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")
      )
        return;
      if (e.key === "b" || e.key === "B") setTool("brush");
      else if (e.key === "f" || e.key === "F") setTool("fill");
      else if ((e.key === "u" || e.key === "U") && started) undoStroke();
      else if ((e.key === "c" || e.key === "C") && started) clearCanvas();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [started]);

  // original clears the canvas to opaque white (Jt) — every pixel stays opaque so
  // fill never has to deal with transparency
  useEffect(() => {
    if (!started) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }, [started]);

  const handleAck = (res: JoinAck) => {
    if (res?.ok && res.roomId) {
      setRoomId(res.roomId);
      setPlayers(res.players ?? []);
      setRoomSettings(res.settings ?? null);
      setSelfId(res.selfId ?? null);
      setError("");
      if (window.location.search) {
        window.history.replaceState({}, "", window.location.pathname);
      }
    } else {
      setError(res?.error ?? t("Something went wrong"));
    }
  };

  const createRoom = (withSettings: Settings) => {
    setError("");
    socket.emit(
      "create_room",
      { hostName: name, settings: withSettings, avatar },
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

  // Play!: PDF public-room feature — random open public room, else a new one
  const joinPublic = () => {
    setError("");
    socket.emit(
      "join_public",
      { playerName: name, avatar },
      handleAck,
    );
  };

  // gear modal: host edits room settings, server broadcasts settings_updated
  const updateRoomSetting =
    (key: keyof Settings) => (e: React.ChangeEvent<HTMLSelectElement>) => {
      const next = { ...(roomSettings ?? DEFAULT_SETTINGS), [key]: Number(e.target.value) };
      setRoomSettings(next);
      socket.emit("update_settings", { settings: next }, (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) setError(res?.error ?? t("Could not update settings"));
      });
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
  const allReady = players.length > 0 && players.every((p) => p.isReady);
  // feature10: only the current drawer may draw, and only after picking a word
  const isDrawer = selfId !== null && selfId === drawerId;
  const showToolbar = started && phase === "drawing" && isDrawer;
  const drawerPlayer = players.find((p) => p.id === drawerId);

  const toggleReady = () => {
    socket.emit("player_ready", { ready: !me?.isReady });
  };

  const startGame = () => {
    setError("");
    socket.emit("start_game", {}, (res: StartAck) => {
      if (!res?.ok) setError(res?.error ?? t("Could not start the game"));
    });
  };

  // feature10: the drawer clicks one of the offered words (original .word button)
  const chooseWord = (word: string) => {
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
    const [fr, fg, fb] = rgbOf(stroke.color);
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

  const settingsChips = useMemo(() => {
    if (!roomSettings) return null;
    return (
      <>
        <span className="chip">
          {t("{n} players").replace("{n}", String(roomSettings.maxPlayers))}
        </span>
        <span className="chip">
          {t("{n} rounds").replace("{n}", String(roomSettings.rounds))}
        </span>
        <span className="chip">
          {t("{n}s").replace("{n}", String(roomSettings.drawTime))}
        </span>
        <span className="chip">
          {t("{n} words").replace("{n}", String(roomSettings.wordCount))}
        </span>
        <span className="chip">
          {t("{n} hints").replace("{n}", String(roomSettings.hints))}
        </span>
      </>
    );
  }, [roomSettings, lang]);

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
  const wordDesc =
    phase === "drawing"
      ? isDrawer
        ? t("DRAW THIS")
        : t("GUESS THIS")
      : phase === "word_select"
        ? t("WAITING")
        : ""; // round_end / game_over: the canvas overlay takes over
  const showWordBar = phase === "drawing" && isDrawer;
  const showHints = phase === "drawing" && !isDrawer;
  // feature11: reveal copy and final standings for the round/game overlays
  const reasonText =
    roundEndInfo?.reason === "drawer_left"
      ? t("The drawer left the game!")
      : roundEndInfo?.reason === "all_guessed"
        ? t("Everyone guessed the word!")
        : t("Time is up!");
  const winnerNames = winners.map((w) => w.name).join(", ");
  const standings = [...players].sort((a, b) => b.score - a.score);

  return (
    <div className={`game${roomId ? " in-room" : ""}`}>
      <header className="topbar">
        <img className="topbar-logo" src="/img/logo.gif" alt="skribbl.io" />
        <span className="room-badge">
          {t("Room")} {roomId}
        </span>
        <span className="chips">{settingsChips}</span>
        <select
          className="lang-select"
          value={lang}
          onChange={(e) => setLang(e.target.value)}
        >
          {LANGUAGES.map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
        <button
          className="gear"
          title={t("Settings")}
          onClick={() => setShowSettings(true)}
        >
          <img src="/img/settings.gif" alt={t("Settings")} />
        </button>
        <button
          className="button-leave"
          onClick={() => window.location.reload()}
        >
          {t("Leave")}
        </button>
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
                <div className="settings-grid">
                  {SETTINGS_FIELDS.map((f) => (
                    <div className="setting" key={f.key}>
                      <div className="key">
                        <img src={`/img/${f.icon}.gif`} alt="" />
                        <span>{t(f.label)}</span>
                      </div>
                      <div className="value">
                        <select
                          value={(roomSettings ?? DEFAULT_SETTINGS)[f.key]}
                          onChange={updateRoomSetting(f.key)}
                          disabled={!isHost || started}
                        >
                          {f.options.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}
                  <div className="setting">
                    <div className="key">
                      <span>{t("Pressure sensitivity")}</span>
                    </div>
                    <div className="value">
                      <select
                        value={pressure ? "1" : "0"}
                        onChange={(e) => {
                          const on = e.target.value === "1";
                          setPressure(on);
                          window.localStorage.setItem(
                            "pressure",
                            on ? "1" : "0",
                          );
                        }}
                      >
                        <option value="1">{t("On")}</option>
                        <option value="0">{t("Off")}</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {started && (
        <div className="game-bar">
          <div className="game-clock">
            <div className="text">{timeLeft}</div>
          </div>
          <div className="game-round">
            <div className="text">
              {round.value}/{round.total}
            </div>
          </div>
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
                {Array.from({ length: wordLength }, (_, i) => {
                  // feature15: a slot shows the full-word reveal (f13), else
                  // the timed hint letter, else the blank
                  const letter = revealedWord
                    ? (revealedWord[i] ?? "_")
                    : (hintMap[i] ?? "_");
                  return (
                    <div
                      className={`hint${letter !== "_" ? " uncover" : ""}`}
                      key={i}
                    >
                      {letter}
                    </div>
                  );
                })}
                {wordLength > 0 && !revealedWord && (
                  <span className="word-length">{wordLength}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className={`shell${started ? " fit" : ""}`}>
        <aside className="panel players-panel">
          <h3>
            {t("Players")} ({players.length})
          </h3>
          <ul className="players">
            {players.map((p) => (
              <li
                key={p.id}
                className={`${p.id === selfId ? "me" : ""}${guessedIds.has(p.id) ? " guessed" : ""}`}
              >
                <div className="player-avatar">
                  <Avatar data={p.avatar} owner={p.isHost} />
                </div>
                <span className="pname">{p.name}</span>
                {started || p.score > 0 ? (
                  // feature14: during a match the row shows the live score
                  // (original .player-score), not the lobby ready tag
                  <span className="pscore">{p.score}</span>
                ) : (
                  <span className={`ready-tag ${p.isReady ? "on" : ""}`}>
                    {p.isReady ? t("✓ ready") : t("not ready")}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {!started && (
            <div className="lobby-actions">
              <button
                className={`button-ready ${me?.isReady ? "is-ready" : ""}`}
                onClick={toggleReady}
              >
                {me?.isReady ? t("Ready ✓") : t("Ready up")}
              </button>
              {isHost && (
                <button
                  className="button-play button-start"
                  onClick={startGame}
                  disabled={!allReady}
                >
                  {t("Start!")}
                </button>
              )}
              {!isHost && (
                <p className="hint">
                  {allReady
                    ? t("Waiting for the host to start...")
                    : t("Waiting for players to ready up")}
                </p>
              )}
            </div>
          )}
          <div className="invite">
            <div className="invite-text">{t("Invite your friends!")}</div>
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
            <button className="copy-invite" onClick={copyInvite}>
              {copied ? t("Copied!") : t("Copy")}
            </button>
          </div>
        </aside>

        <section className={`board${started ? " with-canvas" : ""}`}>
          {started ? (
            <>
              <canvas
                ref={canvasRef}
                className="game-canvas"
                width={800}
                height={600}
                style={{
                  cursor:
                    tool === "fill" ? "url(/img/fill_cur.png) 7 38, crosshair" : undefined,
                }}
                onPointerDown={startDraw}
                onPointerMove={moveDraw}
                onPointerUp={endDraw}
                onLostPointerCapture={endDraw}
                onContextMenu={(e) => e.preventDefault()}
              />
              {(phase === "word_select" ||
                phase === "round_end" ||
                phase === "game_over") && (
                <>
                  <div className="overlay show" />
                  <div className="overlay-content">
                    {phase === "round_end" && (
                      <div className="reveal show">
                        <p>
                          {t("The word was")}:{" "}
                          <b>{roundEndInfo?.word ?? myWord}</b>
                        </p>
                        <div className="reason">{reasonText}</div>
                      </div>
                    )}
                    {phase === "game_over" && (
                      <div className="result show">
                        <div className="message">
                          <span>{t("Winner:")}&nbsp;</span>
                          <b className="winner-name">{winnerNames}</b>
                        </div>
                        <div className="ranks">
                          {standings.map((p, i) => (
                            <div className="rank" key={p.id}>
                              #{i + 1} {p.name} — {p.score}
                            </div>
                          ))}
                        </div>
                        {isHost ? (
                          <button
                            type="button"
                            className="button-play"
                            onClick={startGame}
                          >
                            {t("Play again")}
                          </button>
                        ) : (
                          <div className="reason">
                            {t("Waiting for the host to start...")}
                          </div>
                        )}
                      </div>
                    )}
                    {phase === "word_select" &&
                      (isDrawer ? (
                        <>
                          <div className="text show">{t("Choose a word")}</div>
                          <div className="words show">
                            {wordOptions.map((w) => (
                              <button
                                type="button"
                                className="word"
                                key={w}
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
          ) : (
            <div className="board-placeholder">
              <p className="board-title">{t("Lobby")}</p>
              <p className="hint">
                {isHost
                  ? t("You are the host — ready up and press Start!")
                  : t("The game begins once everyone is ready")}
              </p>
            </div>
          )}
        </section>

        <aside className="panel chat-panel">
          <h3>{t("Chat")}</h3>
          <div className="chat-log" ref={chatLogRef}>
            {chat.length === 0 ? (
              <p className="hint">{t("Guesses and chat will appear here.")}</p>
            ) : (
              chat.map((m) => (
                <p
                  key={m.key}
                  className={m.guessed ? "guessed" : ""}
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
              ))
            )}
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

      {started && (
        <footer
          className="toolbar"
          /* original hides the toolbar until the drawer has a word (and for
             guessers all round) — visibility keeps the row height stable */
          style={{ visibility: showToolbar ? undefined : "hidden" }}
        >
          <div
            className="color-preview"
            title={t("Left-/Rightclick to choose a color!")}
            onClick={() => {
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
            className="colors"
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
                  onClick={() => setColorIdx(i)}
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
                  onClick={() => setColorIdx(i)}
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
              title={t("Brush (B)")}
              onClick={() => setTool("brush")}
            >
              <div className="icon" style={{ backgroundImage: "url(/img/pen.gif)" }} />
              <div className="key">B</div>
            </div>
            <div
              className={`tool clickable ${tool === "fill" ? "selected" : ""}`}
              title={t("Fill (F)")}
              onClick={() => setTool("fill")}
            >
              <div className="icon" style={{ backgroundImage: "url(/img/fill.gif)" }} />
              <div className="key">F</div>
            </div>
          </div>
          <div className="toolbar-actions">
            <button
              className="tool-btn"
              title={t("Undo last stroke")}
              disabled={!started}
              onClick={undoStroke}
            >
              <img src="/img/undo.gif" alt={t("Undo")} />
            </button>
            <button
              className="tool-btn"
              title={t("Clear canvas")}
              disabled={!started}
              onClick={clearCanvas}
            >
              <img src="/img/clear.gif" alt={t("Clear")} />
            </button>
          </div>
        </footer>
      )}
      {error && <p className="error floating">{error}</p>}
    </div>
  );
}

export default App;
