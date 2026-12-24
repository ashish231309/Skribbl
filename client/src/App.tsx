// Draw & Guess — entry screen, lobby shell with ready-up and host start
import { useEffect, useMemo, useState } from "react";
import { socket } from "./socket";

interface PlayerInfo {
  id: string;
  name: string;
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

const SETTING_FIELDS: {
  key: keyof Settings;
  label: string;
  min: number;
  max: number;
}[] = [
  { key: "maxPlayers", label: "Players", min: 2, max: 20 },
  { key: "rounds", label: "Rounds", min: 2, max: 10 },
  { key: "drawTime", label: "Draw time (s)", min: 15, max: 240 },
  { key: "wordCount", label: "Words", min: 1, max: 5 },
  { key: "hints", label: "Hints", min: 0, max: 5 },
];

const SWATCH_COLORS = [
  "#000000", "#ffffff", "#ef4444", "#f97316", "#f59e0b",
  "#22c55e", "#3b82f6", "#8b5cf6", "#ec4899", "#78350f",
];

function App() {
  const [connected, setConnected] = useState(socket.connected);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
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
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("player_joined", onPlayers);
    socket.on("player_left", onPlayers);
    socket.on("player_ready", onPlayers);
    socket.on("start_game", onStart);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("player_joined", onPlayers);
      socket.off("player_left", onPlayers);
      socket.off("player_ready", onPlayers);
      socket.off("start_game", onStart);
    };
  }, []);

  const handleAck = (res: JoinAck) => {
    if (res?.ok && res.roomId) {
      setRoomId(res.roomId);
      setPlayers(res.players ?? []);
      setRoomSettings(res.settings ?? null);
      setSelfId(res.selfId ?? null);
      setError("");
    } else {
      setError(res?.error ?? "Something went wrong");
    }
  };

  const createRoom = () => {
    setError("");
    socket.emit("create_room", { hostName: name, settings }, handleAck);
  };

  const joinRoom = () => {
    setError("");
    socket.emit(
      "join_room",
      { roomId: code.trim().toUpperCase(), playerName: name },
      handleAck,
    );
  };

  const updateSetting =
    (key: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setSettings((s) => ({ ...s, [key]: Number(e.target.value) }));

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
      <div className="bg">
        <main className="entry-panel">
          <h1 className="logo">
            Draw <span className="amp">&amp;</span> Guess
          </h1>
          <p className="connecting">Connecting...</p>
        </main>
      </div>
    );
  }

  if (!roomId) {
    return (
      <div className="bg">
        <main className="entry-panel">
          <h1 className="logo">
            Draw <span className="amp">&amp;</span> Guess
          </h1>
          <input
            className="field"
            placeholder="Your name"
            value={name}
            maxLength={20}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="settings">
            {SETTING_FIELDS.map(({ key, label, min, max }) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  min={min}
                  max={max}
                  value={settings[key]}
                  onChange={updateSetting(key)}
                />
              </label>
            ))}
          </div>
          <button
            className="btn btn-primary"
            onClick={createRoom}
            disabled={!name.trim()}
          >
            Create room
          </button>
          <div className="divider">or join an existing room</div>
          <div className="join-row">
            <input
              className="field"
              placeholder="Room code"
              value={code}
              maxLength={6}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
            <button
              className="btn btn-blue"
              onClick={joinRoom}
              disabled={!name.trim() || code.trim().length < 6}
            >
              Join
            </button>
          </div>
          {error && <p className="error">{error}</p>}
        </main>
      </div>
    );
  }

  if (started) {
    return (
      <div className="bg">
        <main className="entry-panel">
          <h2 className="starting">Game starting...</h2>
          <p className="connecting">
            Rounds, drawing and guessing arrive in the next updates.
          </p>
        </main>
      </div>
    );
  }

  return (
    <div className="game">
      <header className="topbar">
        <span className="logo-mini">
          Draw <span className="amp">&amp;</span> Guess
        </span>
        <span className="room-badge">Room {roomId}</span>
        <span className="chips">{settingsChips}</span>
        <button
          className="btn btn-ghost"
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
                <span className="avatar">{p.name.charAt(0).toUpperCase()}</span>
                <span className="pname">{p.name}</span>
                {p.isHost && <span className="host-star" title="Host">★</span>}
                <span className={`ready-tag ${p.isReady ? "on" : ""}`}>
                  {p.isReady ? "✓ ready" : "not ready"}
                </span>
              </li>
            ))}
          </ul>
          <div className="lobby-actions">
            <button
              className={`btn ${me?.isReady ? "btn-green" : "btn-orange"}`}
              onClick={toggleReady}
            >
              {me?.isReady ? "Ready ✓" : "Ready up"}
            </button>
            {isHost && (
              <button
                className="btn btn-blue"
                onClick={startGame}
                disabled={!allReady}
              >
                Start game
              </button>
            )}
            {!isHost && (
              <p className="hint">
                {allReady ? "Waiting for the host to start..." : "Waiting for players to ready up"}
              </p>
            )}
          </div>
        </aside>

        <section className="board">
          <div className="board-placeholder">
            <p className="board-title">Lobby</p>
            <p className="hint">
              {isHost
                ? "You are the host — ready up and press Start game"
                : "The game begins once everyone is ready"}
            </p>
          </div>
        </section>

        <aside className="panel chat-panel">
          <h3>Chat</h3>
          <div className="chat-log">
            <p className="hint">Guesses and chat will appear here.</p>
          </div>
          <input className="field" placeholder="Chat coming soon" disabled />
        </aside>
      </div>

      <footer className="toolbar">
        {SWATCH_COLORS.map((c) => (
          <span
            key={c}
            className="swatch"
            style={{ background: c }}
            title={c}
          />
        ))}
        <span className="tool disabled">✏️</span>
        <span className="tool disabled">⌫</span>
        <span className="tool disabled">🧹</span>
      </footer>
      {error && <p className="error floating">{error}</p>}
    </div>
  );
}

export default App;
