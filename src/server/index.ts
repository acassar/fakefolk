import express from "express";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server, type Socket } from "socket.io";
import { Game, GameError } from "./engine";
import { playBotStep } from "./bot";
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

interface Room {
  game: Game;
  touched: number;
  /** Jeton secret du navigateur -> identifiant public du joueur (le seul visible des autres). */
  ids: Map<string, string>;
}
const games = new Map<string, Room>();
const MAX_ROOMS = 200;
const MAX_CREATES_PER_SOCKET = 5;

function newCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  let code = "";
  do {
    code = Array.from(randomBytes(4), (b) => letters[b % letters.length]).join("");
  } while (games.has(code));
  return code;
}

/** État d'un joueur, sans le fichier de configuration (envoyé une seule fois, à l'entrée dans le salon). */
function stateFor(game: Game, playerId: string) {
  const { config: _config, deeds: _deeds, goalMet: _goalMet, ...state } = game.view(playerId);
  return state;
}

function broadcast(game: Game) {
  for (const [, s] of io.of("/").sockets) {
    if (s.data.code === game.code && s.data.playerId) s.emit("state", stateFor(game, s.data.playerId));
  }
  scheduleBot(game);
}

/**
 * Bots : quand c'est le tour d'un bot, il joue une action après un petit délai, pour que les humains
 * voient les dés rouler et suivent ce qui se passe. Une seule action en attente par salon.
 */
const botTimers = new Map<string, { timer: NodeJS.Timeout; since: number }>();
const BOT_DELAY_MS = Number(process.env.BOT_DELAY_MS ?? 2000);

function scheduleBot(game: Game) {
  // Recalculé à chaque changement : un « OK » de tous les joueurs raccourcit l'attente.
  const pending = botTimers.get(game.code);
  clearTimeout(pending?.timer);
  const cur = game.actor;
  if (!cur?.bot || game.waitingFor.length) return void botTimers.delete(game.code);
  // Le bot attend que les annonces en cours (« A attaque B », dégâts, cartes…) aient été lues, puis
  // marque encore une petite pause. Mode révélation : on attend aussi la fin de la distribution des cartes.
  const now = Date.now();
  const since = pending?.since ?? now;
  const base = game.phase === "move" ? BOT_DELAY_MS * 0.8 : BOT_DELAY_MS;
  const deal = game.dealRemainingMs;
  const at = Math.max(since + base, game.screenBusyUntil() + BOT_DELAY_MS * 0.5, deal && now + deal + base);
  const timer = setTimeout(() => {
    botTimers.delete(game.code);
    // Salon fermé, ou partie mise en pause (déconnexion) pendant l'attente : rien à jouer.
    if (games.get(game.code)?.game !== game || game.waitingFor.length || !game.actor?.bot) return;
    try {
      if (playBotStep(game)) games.get(game.code)!.touched = Date.now();
      else console.error(`Bot bloqué dans ${game.code} (phase ${game.phase})`);
    } catch (err) {
      console.error(err);
    }
    broadcast(game);
  }, at - now);
  timer.unref();
  botTimers.set(game.code, { timer, since });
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
  // Le jeton reste secret : les autres joueurs ne voient qu'un identifiant public tiré au hasard.
  const token = String(socket.handshake.auth?.token ?? "").slice(0, 64);
  if (!/^[\w-]{16,64}$/.test(token)) return socket.disconnect(true);
  let creates = 0;
  const me = () => {
    const id = socket.data.playerId as string | undefined;
    if (!id) throw new GameError("Rejoins d'abord un salon.");
    return id;
  };
  /** Quitte proprement le salon courant de cette connexion (autre onglet du même navigateur encore là ou non). */
  const detach = () => {
    const g = games.get(socket.data.code)?.game;
    const playerId = socket.data.playerId as string | undefined;
    socket.data.code = undefined;
    socket.data.playerId = undefined;
    if (!g || !playerId) return;
    const stillHere = [...io.of("/").sockets.values()].some(
      (s) => s.id !== socket.id && s.data.playerId === playerId && s.data.code === g.code,
    );
    if (!stillHere) {
      g.setConnected(playerId, false);
      broadcast(g);
    }
  };
  const enter = (room: Room) => {
    let id = room.ids.get(token);
    if (!id) room.ids.set(token, (id = randomUUID()));
    socket.data.code = room.game.code;
    socket.data.playerId = id;
    socket.emit("config", room.game.config);
    return id;
  };

  socket.on("create", (msg: { config: GameConfig; name: string }, ack: Ack) =>
    handle(socket, ack, () => {
      const errors = validateConfig(msg?.config);
      if (errors.length) throw new GameError("Fichier de configuration invalide :\n" + errors.join("\n"));
      if (games.size >= MAX_ROOMS) throw new GameError("Trop de salons ouverts, réessaie plus tard.");
      if (++creates > MAX_CREATES_PER_SOCKET) throw new GameError("Trop de salons créés d'un coup.");
      detach();
      const code = newCode();
      const game = new Game(code, msg.config);
      const room: Room = { game, touched: Date.now(), ids: new Map() };
      games.set(code, room);
      game.join(enter(room), String(msg.name ?? ""));
      return game;
    }),
  );

  socket.on("join", (msg: { code: string; name: string; spectate?: boolean }, ack: Ack) =>
    handle(socket, ack, () => {
      const code = String(msg?.code ?? "").toUpperCase().trim();
      const entry = games.get(code);
      if (!entry) throw new GameError("Aucun salon avec ce code.");
      const known = entry.ids.get(token);
      const id = known ?? randomUUID();
      const g = entry.game;
      const name = String(msg.name ?? "");
      // Spectateur si demandé, ou si la partie a commencé sans nous.
      const isPlayer = g.players.some((p) => p.id === id);
      if (g.phase === "lobby") g.setRole(id, name, !!msg.spectate);
      else if (isPlayer) g.join(id, name);
      else g.spectate(id, name);
      if (!known) entry.ids.set(token, id);
      // Changer de salon sans recharger : l'ancien salon doit savoir qu'on est parti.
      if (socket.data.code && (socket.data.code !== code || socket.data.playerId !== id)) detach();
      if (socket.data.code !== code) socket.emit("config", g.config);
      socket.data.code = code;
      socket.data.playerId = id;
      return entry.game;
    }),
  );

  socket.on("settings", (msg: { turnSeconds?: number }, ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      if (msg?.turnSeconds !== undefined) g.setTurnSeconds(me(), Number(msg.turnSeconds));
      return g;
    }),
  );

  socket.on("choosePawn", (pawnId: string, ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.choosePawn(me(), String(pawnId));
      return g;
    }),
  );

  socket.on("addBot", (ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.addBot(me());
      return g;
    }),
  );

  socket.on("removeBot", (botId: string, ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.removeBot(me(), String(botId));
      return g;
    }),
  );

  socket.on("start", (ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.start(me());
      return g;
    }),
  );

  socket.on("act", (action: Action, ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.act(me(), action);
      return g;
    }),
  );

  socket.on("ok", (seq: number, ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.acknowledge(me(), Number(seq));
      return g;
    }),
  );

  socket.on("continueWithout", (target: string, ack: Ack) =>
    handle(socket, ack, () => {
      const g = gameOf(socket);
      g.continueWithout(me(), String(target));
      return g;
    }),
  );

  socket.on("leave", (ack: Ack) =>
    handle(socket, ack, () => {
      const room = games.get(socket.data.code);
      const id = socket.data.playerId as string | undefined;
      socket.data.code = undefined;
      socket.data.playerId = undefined;
      if (room && id) {
        room.game.leave(id);
        if (room.game.phase === "lobby") room.ids.delete(token);
        return room.game;
      }
    }),
  );

  socket.on("disconnect", detach);
});

// Chrono des tours : une vérification par seconde suffit.
setInterval(() => {
  for (const e of games.values()) {
    try {
      if (e.game.tick()) broadcast(e.game);
    } catch (err) {
      console.error(err);
    }
  }
}, 1000).unref();

// Ménage : salons vides depuis 30 min, ou inactifs depuis 12 h.
setInterval(() => {
  const now = Date.now();
  for (const [code, e] of games) {
    const empty = !e.game.players.some((p) => p.connected && !p.bot);
    if ((empty && e.touched < now - 30 * 60_000) || e.touched < now - 12 * 3600_000) games.delete(code);
  }
}, 5 * 60_000).unref();

http.listen(PORT, () => console.log(`Serveur de jeu sur http://localhost:${PORT}`));
