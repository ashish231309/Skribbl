// Entry screen: create a room or join one by code
import { useEffect, useState } from "react";
import { socket } from "./socket";

interface PlayerInfo {
  id: string;
  name: string;
  score: number;
  isHost: boolean;
  isReady: boolean;
}

interface JoinAck {
  ok: boolean;
  roomId?: string;
  players?: PlayerInfo[];
  settings?: Record<string, number>;
  selfId?: string;
  error?: string;
}

function App() {
  const [connected, setConnected] = useState(socket.connected);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [roomId, setRoomId] = useState<string | null>(null);
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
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
      setError("");
    } else {
      setError(res?.error ?? "Something went wrong");
    }
  };

  const createRoom = () => {
    setError("");
    socket.emit("create_room", { hostName: name }, handleAck);
  };

  const joinRoom = () => {
    setError("");
    socket.emit(
      "join_room",
      { roomId: code.trim().toUpperCase(), playerName: name },
      handleAck,
    );
  };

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
