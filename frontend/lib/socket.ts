/**
 * Socket.IO client for real-time reparse events.
 * Connects to the same API origin (NEXT_PUBLIC_API_URL) so long-running reparse
 * does not hit HTTP timeouts; server emits reparse_started / reparse_done / reparse_error over the socket.
 */

import { io, type Socket } from "socket.io-client";

const getApiBase = () => process.env.NEXT_PUBLIC_API_URL || "/ics";

let socketInstance: Socket | null = null;

/**
 * Get or create the Socket.IO client. Call only in the browser (e.g. inside useEffect or event handlers).
 * The frontend is served behind nginx at /ics/, and the backend mounts python-socketio under
 * /ics/socket.io/. We pass the basePath as part of the `path` option (NOT as the io() URL — that
 * argument is interpreted as a Socket.IO namespace, not a sub-path).
 */
export function getSocket(): Socket | null {
  if (typeof window === "undefined") return null;
  const base = getApiBase();
  if (!base) return null;
  const trimmed = base.replace(/\/$/, "");
  // If base looks like a path (starts with "/"), connect to the current origin and use base as
  // a path prefix for socket.io. Otherwise treat it as an absolute origin URL.
  let ioUrl: string;
  let socketPath: string;
  if (trimmed.startsWith("/")) {
    ioUrl = window.location.origin;
    socketPath = `${trimmed}/socket.io`;
  } else {
    ioUrl = trimmed;
    socketPath = "/socket.io";
  }
  if (!socketInstance) {
    socketInstance = io(ioUrl, {
      path: socketPath,
      transports: ["websocket", "polling"],
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
    });
  }
  return socketInstance;
}

/**
 * Ensure socket is connected; if not, connect and resolve when connected (or reject on error).
 * Use this before emitting reparse so one click is enough.
 */
export function ensureConnected(): Promise<Socket> {
  const socket = getSocket();
  if (!socket) return Promise.reject(new Error("NEXT_PUBLIC_API_URL is not set"));
  if (socket.connected) return Promise.resolve(socket);
  return new Promise((resolve, reject) => {
    const onConnect = () => {
      socket.off("connect_error", onError);
      resolve(socket);
    };
    const onError = (err: Error) => {
      socket.off("connect", onConnect);
      reject(err);
    };
    socket.once("connect", onConnect);
    socket.once("connect_error", onError);
    socket.connect();
  });
}

/**
 * Disconnect and clear the socket instance (e.g. on unmount if you want to release the connection).
 */
export function disconnectSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
