import { io } from "socket.io-client";

function playerId(): string {
  let id = localStorage.getItem("playerId");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("playerId", id);
  }
  return id;
}

export const socket = io({ auth: { playerId: playerId() } });

export type Res = { ok: true; code?: string } | { ok: false; error: string };

export function send(event: string, ...args: unknown[]): Promise<Res> {
  return new Promise((resolve) => socket.emit(event, ...args, (r: Res) => resolve(r)));
}
