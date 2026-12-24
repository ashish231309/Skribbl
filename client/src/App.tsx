// Entry screen: create a room with settings or join one by code
import { useEffect, useState } from "react";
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

const DEFAULT_SETTINGS: Settings = {
  maxPlayers:8,
  rounds:3,
  drawTime:80,
  wordCount:3,
  hints:2,
};

const SETTING_FIELDS: { key: keyof Settings; label: string; min: number; max: number }[] = [
  { key: "maxPlayers", label: "Players", min:2, max:20 },
  { key: "rounds", label: "Rounds", min:2, max:10 },
  { key: "drawTime", label: "Draw time (s)", min:15, max:240 },
  { key: "wordCount", label: "Words", min:1, max:5 },
  { key: "hints", label: "Hints", min:0, max:5 },
];

function App() {
  const [connected, setConnected] = useState(socket.connected);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [roomSettings, setRoomSettings] = useState<Settings | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    const onPlayerJoined = (data: { players: PlayerInfo[] }) =>
      setPlayers(data.players);
    const onPlayerLeft = (data: { players: PlayerInfo[] }) =>
      setPlayers(data.players);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("player_joined", onPlayerJoined);
    socket.on("player_left", onPlayerLeft);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("player_joined", onPlayerJoined);
      socket.off("player_left", onPlayerLeft);
    };
  }, []);

  const handleAck = (res: JoinAck) => {
    if (res?.ok && res.roomId) {
      setRoomId(res.roomId);
      setPlayers(res.players ?? []);
      setRoomSettings(res.settings ?? null);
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

  const updateSetting = (key: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setSettings((s) => ({ ...s, [key]: Number(e.target.value) }));

  if (!connected) {
    return (
      <main>
        <h1>skribbl clone</h1>
        <p>Connecting...</p>
      </main>
    );
  }

  if (!roomId) {
    return (
      <main>
        <h1>skribbl clone</h1>
        <div className="row">
          <input
            placeholder="Your name"
            value={name}
            maxLength={20}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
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
        <div className="row">
          <button onClick={createRoom} disabled={!name.trim()}>
            Create room
          </button>
        </div>
        <div className="row">
          <input
            placeholder="Room code"
            value={code}
            maxLength={6}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <button
            onClick={joinRoom}
            disabled={!name.trim() || code.trim().length <6}
          >
            Join
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </main>
    );
  }

  return (
    <main>
      <h2>Room {roomId}</h2>
      {roomSettings && (
        <p className="muted">
          {roomSettings.maxPlayers} players · {roomSettings.rounds} rounds ·{" "}
          {roomSettings.drawTime}s draw · {roomSettings.wordCount} words ·{" "}
          {roomSettings.hints} hints
        </p>
      )}
      <ul className="players">
        {players.map((p) => (
          <li key={p.id}>
            {p.name}
            {p.isHost ? " (host)" : ""}
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </main>
  );
}

export default App;
