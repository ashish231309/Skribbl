import { io } from "socket.io-client";

// Socket.IO client connection (same-origin; dev server proxies it to the API)
export const socket = io();
