// Express and Socket.IO server entry point
import express from "express";
import { createServer } from "http";
import path from "path";
import { Server } from "socket.io";
import { MessageHandler } from "./messages";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

const PORT = Number(process.env.PORT) || 3001;
const messages = new MessageHandler(io);

// Production: serve the built client (root `npm run build` → client/dist).
// Works from both server/src (tsx dev) and server/dist (node start): the
// relative climb is the same two levels to the repo root.
const CLIENT_DIST = path.resolve(__dirname, "../../client/dist");
app.use(express.static(CLIENT_DIST));
// Single-page app: any other GET returns the shell (Socket.IO handles
// /socket.io itself before Express sees the request).
app.get("*", (_req, res) => {
  res.sendFile(path.join(CLIENT_DIST, "index.html"));
});

io.on("connection", (socket) => messages.attach(socket));

httpServer.listen(PORT, () => {
  console.log(`server listening on http://localhost:${PORT}`);
});
