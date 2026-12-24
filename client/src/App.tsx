// skribbl.io clone — homepage (logo, avatar customizer, Play/Create), settings modal, lobby
import { useEffect, useMemo, useState } from "react";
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

  if (started) {
    return (
      <div id="home" className="loading">
        <div className="logo-big">
          <img src="/img/logo.gif" alt="skribbl.io" />
        </div>
        <div className="panels">
          <div className="panel">
            <p className="connecting">
              Game starting... rounds, drawing and guessing arrive in the next
              updates.
            </p>
          </div>
        </div>
      </div>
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
          <div className="board-placeholder">
            <p className="board-title">Lobby</p>
            <p className="hint">
              {isHost
                ? "You are the host — ready up and press Start!"
                : "The game begins once everyone is ready"}
            </p>
          </div>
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

      <footer className="toolbar">
        {[
          "#000000", "#ffffff", "#ef4444", "#f97316", "#f59e0b",
          "#22c55e", "#3b82f6", "#8b5cf6", "#ec4899", "#78350f",
        ].map((c) => (
          <span key={c} className="swatch" style={{ background: c }} />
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
