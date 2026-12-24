// skribbl.io clone — homepage (logo, avatar customizer, Play/Create), settings modal, lobby, drawing
import { useEffect, useMemo, useRef, useState } from "react";
import { socket } from "./socket";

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
  points: { x: number; y: number }[]; // normalized0..1 against the canvas
  color: string;
  size: number;
  tool: "brush" | "eraser";
}

// brush palette and sizes copied from the original game (kt / et arrays)
const PALETTE: [number, number, number][] = [
  [255, 255, 255], [0, 0, 0], [193, 193, 193], [80, 80, 80],
  [193, 19, 11], [116, 11, 7], [255, 113, 0], [194, 56, 0],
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
  const [lang, setLang] = useState("0");
  const [code, setCode] = useState(
    () =>
      new URLSearchParams(window.location.search)
        .get("room")
        ?.toUpperCase()
        .slice(0, 6) ?? "",
  );
  const [copied, setCopied] = useState(false);
  const [colorIdx, setColorIdx] = useState(1); // default black
  const [sizeIdx, setSizeIdx] = useState(1);
  const [sizesOpen, setSizesOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<{ owner: string; stroke: Stroke }[]>([]);
  const drawingRef = useRef(false);
  const currentStrokeRef = useRef<Stroke | null>(null);
  const remoteStrokesRef = useRef<Map<string, Stroke>>(new Map());
  const [avatar, setAvatar] = useState<Avatar>(randomAvatar);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(false);
  const [step, setStep] = useState(0);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [roomSettings, setRoomSettings] = useState<Settings | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    const onPlayers = (data: { players: PlayerInfo[] }) =>
      setPlayers(data.players);
    const onStart = (data: { players: PlayerInfo[] }) => {
      setPlayers(data.players);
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
        drawDot(data.stroke);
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
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("player_joined", onPlayers);
    socket.on("player_left", onPlayers);
    socket.on("player_ready", onPlayers);
    socket.on("start_game", onStart);
    socket.on("draw_data", onData);
    socket.on("draw_undo", onUndo);
    socket.on("canvas_clear", onClear);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("player_joined", onPlayers);
      socket.off("player_left", onPlayers);
      socket.off("player_ready", onPlayers);
      socket.off("start_game", onStart);
      socket.off("draw_data", onData);
      socket.off("draw_undo", onUndo);
      socket.off("canvas_clear", onClear);
    };
  }, []);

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
      setError(res?.error ?? "Something went wrong");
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

  const updateSetting =
    (key: keyof Settings) => (e: React.ChangeEvent<HTMLSelectElement>) =>
      setSettings((s) => ({ ...s, [key]: Number(e.target.value) }));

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

  const toggleReady = () => {
    socket.emit("player_ready", { ready: !me?.isReady });
  };

  const startGame = () => {
    setError("");
    socket.emit("start_game", {}, (res: StartAck) => {
      if (!res?.ok) setError(res?.error ?? "Could not start the game");
    });
  };

  const inviteUrl = useMemo(
    () => (roomId ? `${window.location.origin}/?room=${roomId}` : ""),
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

  const toPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
  };

  // points stay normalized so the sync layer can broadcast them as-is
  const drawSegment = (stroke: Stroke, from: number, to: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const a = stroke.points[from];
    const b = stroke.points[to];
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(a.x * canvas.width, a.y * canvas.height);
    ctx.lineTo(b.x * canvas.width, b.y * canvas.height);
    ctx.stroke();
  };

  // drawer-only gating arrives with the game state machine (feature 11)
  const startDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!started) return;
    const id = socket.id;
    const canvas = canvasRef.current;
    if (!id || !canvas) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const stroke: Stroke = {
      points: [toPoint(e)],
      color: colorRgb(colorIdx),
      size: SIZES[sizeIdx],
      tool: "brush",
    };
    strokesRef.current.push({ owner: id, stroke });
    currentStrokeRef.current = stroke;
    drawDot(stroke);
    socket.emit("draw_start", {
      x: stroke.points[0].x,
      y: stroke.points[0].y,
      color: stroke.color,
      size: stroke.size,
      tool: stroke.tool,
    });
  };

  const drawDot = (stroke: Stroke) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.fillStyle = stroke.color;
    const p = stroke.points[0];
    ctx.beginPath();
    ctx.arc(
      p.x * canvas.width,
      p.y * canvas.height,
      stroke.size / 2,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  };

  const redrawAll = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const { stroke } of strokesRef.current) {
      if (stroke.points.length === 1) {
        drawDot(stroke);
        continue;
      }
      for (let i = 1; i < stroke.points.length; i++) {
        drawSegment(stroke, i - 1, i);
      }
    }
  };

  const moveDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const live = currentStrokeRef.current;
    if (!live) return;
    const pt = toPoint(e);
    const prev = live.points[live.points.length - 1];
    if (pt.x === prev.x && pt.y === prev.y) return;
    live.points.push(pt);
    drawSegment(live, live.points.length - 2, live.points.length - 1);
    socket.emit("draw_move", { x: pt.x, y: pt.y });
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
        <span className="chip">{roomSettings.maxPlayers} players</span>
        <span className="chip">{roomSettings.rounds} rounds</span>
        <span className="chip">{roomSettings.drawTime}s</span>
        <span className="chip">{roomSettings.wordCount} words</span>
        <span className="chip">{roomSettings.hints} hints</span>
      </>
    );
  }, [roomSettings]);

  if (!connected) {
    return (
      <div id="home" className="loading">
        <div className="logo-big">
          <img src="/img/logo.gif" alt="skribbl.io" />
        </div>
        <p className="connecting">Connecting...</p>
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
                  placeholder="Enter your name"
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
                  title="Randomize your Avatar!"
                  onClick={() => setAvatar(randomAvatar())}
                />
              </div>
              <button
                className="button-play"
                disabled={!name.trim()}
                onClick={() => createRoom(DEFAULT_SETTINGS)}
              >
                <span>Play!</span>
              </button>
              <button
                className="button-create"
                disabled={!name.trim()}
                onClick={() => setShowSettings(true)}
              >
                <span>Create Private Room</span>
              </button>
              <div className="join-room">
                <input
                  type="text"
                  placeholder="Room code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                />
                <button
                  className="button-join"
                  disabled={!name.trim() || code.trim().length < 6}
                  onClick={joinRoom}
                >
                  Join
                </button>
              </div>
              {error && <p className="error">{error}</p>}
            </div>
          </div>

          <div className="bottom">
            <svg viewBox="0 0 1 1" preserveAspectRatio="none">
              <polygon points="0,0 1,1 0,1" />
            </svg>
            <div className="footer">
              <div className="section-container">
                <div className="section panel">
                  <img className="icon" src="/img/about.gif" alt="" />
                  <h2>About</h2>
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
                  <h2>News</h2>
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
                  <h2>How to play</h2>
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

        {showSettings && (
          <div id="modal" className="open">
            <div className="modal-wrapper">
              <div className="modal-container">
                <div className="modal-title">
                  <div className="text">Create Private Room</div>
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
                          <span>{f.label}</span>
                        </div>
                        <div className="value">
                          <select
                            value={settings[f.key]}
                            onChange={updateSetting(f.key)}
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
                  </div>
                  <button
                    className="button-play modal-create"
                    onClick={() => {
                      setShowSettings(false);
                      createRoom(settings);
                    }}
                  >
                    <span>Create!</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="game">
      <header className="topbar">
        <img className="topbar-logo" src="/img/logo.gif" alt="skribbl.io" />
        <span className="room-badge">Room {roomId}</span>
        <span className="chips">{settingsChips}</span>
        <button
          className="button-leave"
          onClick={() => window.location.reload()}
        >
          Leave
        </button>
      </header>

      <div className="shell">
        <aside className="panel players-panel">
          <h3>Players ({players.length})</h3>
          <ul className="players">
            {players.map((p) => (
              <li key={p.id} className={p.id === selfId ? "me" : ""}>
                <div className="player-avatar">
                  <Avatar data={p.avatar} owner={p.isHost} />
                </div>
                <span className="pname">{p.name}</span>
                <span className={`ready-tag ${p.isReady ? "on" : ""}`}>
                  {p.isReady ? "✓ ready" : "not ready"}
                </span>
              </li>
            ))}
          </ul>
          {!started && (
            <div className="lobby-actions">
              <button
                className={`button-ready ${me?.isReady ? "is-ready" : ""}`}
                onClick={toggleReady}
              >
                {me?.isReady ? "Ready ✓" : "Ready up"}
              </button>
              {isHost && (
                <button
                  className="button-play button-start"
                  onClick={startGame}
                  disabled={!allReady}
                >
                  Start!
                </button>
              )}
              {!isHost && (
                <p className="hint">
                  {allReady
                    ? "Waiting for the host to start..."
                    : "Waiting for players to ready up"}
                </p>
              )}
            </div>
          )}
          <div className="invite">
            <div className="invite-text">Invite your friends!</div>
            <div className="input-container">
              <input
                id="invite-input"
                readOnly
                value={inviteUrl}
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className="link-overlay">
                <span>Hover over me to see the invite link!</span>
              </div>
            </div>
            <button className="copy-invite" onClick={copyInvite}>
              {copied ? "Copied!" : "Copy"}
            </button>
          </div>
        </aside>

        <section className="board">
          {started ? (
            <canvas
              ref={canvasRef}
              className="game-canvas"
              width={800}
              height={600}
              onPointerDown={startDraw}
              onPointerMove={moveDraw}
              onPointerUp={endDraw}
              onLostPointerCapture={endDraw}
            />
          ) : (
            <div className="board-placeholder">
              <p className="board-title">Lobby</p>
              <p className="hint">
                {isHost
                  ? "You are the host — ready up and press Start!"
                  : "The game begins once everyone is ready"}
              </p>
            </div>
          )}
        </section>

        <aside className="panel chat-panel">
          <h3>Chat</h3>
          <div className="chat-log">
            <p className="hint">Guesses and chat will appear here.</p>
          </div>
          <input
            className="chat-input"
            placeholder="Type your guess here..."
            maxLength={100}
            disabled
          />
        </aside>
      </div>

      {started && (
        <footer className="toolbar">
          <div
            className="color-preview"
            style={{ background: colorRgb(colorIdx) }}
          />
          <div className="colors" title="Pick a color!">
            <div className="top">
              {COLOR_TOP.map((i) => (
                <div
                  key={i}
                  className={`color ${colorIdx === i ? "selected" : ""}`}
                  style={{ background: colorRgb(i) }}
                  title={COLOR_NAMES[i]}
                  onClick={() => setColorIdx(i)}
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
              title="Click to change brush size!"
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
          <div className="toolbar-actions">
            <button
              className="tool-btn"
              title="Undo last stroke"
              disabled={!started}
              onClick={undoStroke}
            >
              <img src="/img/undo.gif" alt="Undo" />
            </button>
            <button
              className="tool-btn"
              title="Clear canvas"
              disabled={!started}
              onClick={clearCanvas}
            >
              <img src="/img/clear.gif" alt="Clear" />
            </button>
          </div>
        </footer>
      )}
      {error && <p className="error floating">{error}</p>}
    </div>
  );
}

export default App;
