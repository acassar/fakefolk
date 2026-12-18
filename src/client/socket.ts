import { io } from "socket.io-client";
import { newToken } from "./token";

// Jeton secret propre à ce navigateur : il permet de retrouver sa place après un rechargement.
function token(): string {
  let t = localStorage.getItem("token");
  if (!t) {
    t = newToken();
    localStorage.setItem("token", t);
  }
  return t;
}

export const socket = io({ auth: { token: token() } });

export type Res = { ok: true; code?: string } | { ok: false; error: string };

export function send(event: string, ...args: unknown[]): Promise<Res> {
  return new Promise((resolve) => socket.emit(event, ...args, (r: Res) => resolve(r)));
}
