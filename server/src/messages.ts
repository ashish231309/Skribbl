// MessageHandler: owns the room registry and routes socket events
import { Server, Socket } from "socket.io";
import { Room } from "./room";

export class MessageHandler {
  readonly rooms = new Map<string, Room>();

  constructor(private readonly io: Server) {}

  attach(socket: Socket): void {
    console.log(`client connected: ${socket.id}`);
    socket.on("disconnect", () => this.handleDisconnect(socket));
  }

  private handleDisconnect(socket: Socket): void {
    console.log(`client disconnected: ${socket.id}`);
  }
}
