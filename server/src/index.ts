// Express and Socket.IO server entry point
import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

const PORT = Number(process.env.PORT) || 3001;

io.on("connection", (socket) => {
  console.log(`client connected: ${socket.id}`);
  socket.on("disconnect", () => {
    console.log(`client disconnected: ${socket.id}`);
  });
});

httpServer.listen(PORT, () => {
  console.log(`server listening on http://localhost:${PORT}`);
});
