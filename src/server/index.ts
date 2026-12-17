import express from "express";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server, type Socket } from "socket.io";
import { Game, GameError } from "./engine";
import { validateConfig } from "../shared/config";
import type { Action, GameConfig } from "../shared/types";

const PORT = Number(process.env.PORT ?? 3001);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const app = express();
const http = createServer(app);
const io = new Server(http, { maxHttpBufferSize: 2e6 });

app.use("/examples", express.static(path.join(root, "examples")));
if (process.env.NODE_ENV === "production") {
  app.use(express.static(path.join(root, "dist")));
  app.get(/^(?!\/socket\.io).*/, (_req, res) => res.sendFile(path.join(root, "dist/index.html")));
}

const games = new Map<string, { game: Game; touched: number }>();

function newCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  let code = "";
  do {
    code = Array.from(randomBytes(4), (b) => letters[b % letters.length]).join("");
  } while (games.has(code));
  return code;
}

function broadcast(game: Game) {
  for (const [, s] of io.of("/").sockets) {
    if (s.data.code === game.code && s.data.playerId) s.emit("state", game.view(s.data.playerId));
  }
}

type Ack = (res: { ok: true; code?: string } | { ok: false; error: string }) => void;

function handle(socket: Socket, ack: Ack | undefined, fn: () => Game | void) {
  try {
    const game = fn();
    if (game) {
      games.get(game.code)!.touched = Date.now();
      broadcast(game);
    }
    ack?.({ ok: true, code: socket.data.code });
  } catch (e) {
    const error = e instanceof GameError || e instanceof Error ? e.message : "Erreur inconnue.";
    if (!(e instanceof GameError)) console.error(e);
    ack?.({ ok: false, error });
  }
}

function gameOf(socket: Socket): Game {
  const entry = games.get(socket.data.code);
  if (!entry) throw new GameError("Salon introuvable.");
  return entry.game;
}

io.on("connection", (socket) => {
  const playerId = String(socket.handshake.auth?.playerId ?? "").slice(0, 64);
  if (!/^[\w-]{8,64}$/.test(playerId)) return socket.disconnect(true);
  socket.data.playerId = playerId;

  socket.on("create", (msg: { config: GameConfig; name: string }, ack: Ack) =>
    handle(socket, ack, () => {
      const errors = validateConfig(msg?.config);
      if (errors.length) throw new GameError("Fichier de configuration invalide :\n" + errors.join("\n"));
      const code = newCode();
      const game = new Game(code, msg.config);
      games.set(code, { game, touched: Date.now() });
      game.join(playerId, String(msg.name ?? ""));
      socket.data.code = code;
      return game;
    }),
  );

  socket.on("join", (msg: { code: string; name: string }, ack: Ack) =>
    handle(socket, ack, () => {
      const code = String(msg?.code ?? "").toUpperCase().trim();
      const entry = games.get(code);
      if (!entry) throw new GameError("Aucun salon avec ce code.");
      entry.game.join(playerId, String(msg.name ?? ""));
      socket.data.code = code;
      return entry.game;
    }),
  );

  socket.on("pick", (characterId: string, ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.pickCharacter(playerId, String(characterId));
      return g;
    }),
  );

  socket.on("start", (ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.start(playerId);
      return g;
    }),
  );

  socket.on("act", (action: Action, ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.act(playerId, action);
      return g;
    }),
  );

  socket.on("leave", (ack: Ack) =>
    handle(socket, ack, () => {
      const g = games.get(socket.data.code)?.game;
      socket.data.code = undefined;
      if (g) {
        g.setConnected(playerId, false);
        return g;
      }
    }),
  );

  socket.on("disconnect", () => {
    const g = games.get(socket.data.code)?.game;
    if (!g) return;
    const stillHere = [...io.of("/").sockets.values()].some(
      (s) => s.id !== socket.id && s.data.playerId === playerId && s.data.code === g.code,
    );
    if (!stillHere) {
      g.setConnected(playerId, false);
      broadcast(g);
    }
  });
});

// Ménage : salons inactifs depuis 12 h.
setInterval(() => {
  const limit = Date.now() - 12 * 3600_000;
  for (const [code, e] of games) if (e.touched < limit) games.delete(code);
}, 3600_000).unref();

http.listen(PORT, () => console.log(`Serveur de jeu sur http://localhost:${PORT}`));
