// Express and Socket.IO server entry point
import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { MessageHandler } from "./messages";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

const PORT = Number(process.env.PORT) || 3001;
const messages = new MessageHandler(io);

io.on("connection", (socket) => messages.attach(socket));

httpServer.listen(PORT, () => {
  console.log(`server listening on http://localhost:${PORT}`);
});
