import type { CharacterConfig, GameView } from "../shared/types";
import { MAX_PLAYERS, MIN_PLAYERS, TURN_SECONDS_OPTIONS, hpRange } from "../shared/config";
import { send } from "./socket";
import { useState } from "react";
import { safeUrl, useTheme } from "./theme";
import { Figurine, Pawn } from "./Pawn";
import { isMuted, playSound, setMuted } from "./sound";

export function Avatar({ c, color, size = 40, fallback }: { c?: CharacterConfig; color: string; size?: number; fallback?: string }) {
  const img = safeUrl(c?.avatar);
  const letter = c?.avatar && !img ? c.avatar : (c?.name ?? fallback ?? "?").replace(/^(le|la|les|l')\s*/i, "")[0]?.toUpperCase();
  return (
    <span className="avatar" style={{ width: size, height: size, background: c?.color ?? color, fontSize: size * 0.42 }}>
      {img ? <img src={img} alt="" /> : letter}
    </span>
  );
}

export function ThemeSwitch() {
  const { modes, mode, setMode, t } = useTheme();
  const [muted, setM] = useState(isMuted());
  const toggle = () => {
    setMuted(!muted);
    setM(!muted);
    if (muted) playSound("click");
  };
  return (
    <div className="row" style={{ gap: 6 }} aria-label={t("theme")}>
      <button className="btn btn--ghost btn--small" onClick={toggle} aria-pressed={!muted}>
        {muted ? t("soundOff") : t("soundOn")}
      </button>
      {modes.length > 1 && modes.map((m) => (
        <button key={m.id} className={`btn btn--small ${m.id === mode.id ? "btn--primary" : "btn--ghost"}`} onClick={() => setMode(m.id)}>
          {m.name}
        </button>
      ))}
    </div>
  );
}

export function Lobby({ view, onError, onLeave }: { view: GameView; onError: (e: string) => void; onLeave: () => void }) {
  const { t, pawn, pawns } = useTheme();
  const me = view.players.find((p) => p.id === view.you);
  // Les personnages sont tirés au hasard au lancement : il en faut juste un par joueur.
  const tooMany = view.players.length > view.config.characters.length;
  const ready = view.players.length >= MIN_PLAYERS && !tooMany;

  const setTimer = async (turnSeconds: number) => {
    const r = await send("settings", { turnSeconds });
    if (!r.ok) onError(r.error);
  };
  const addBot = async () => {
    const r = await send("addBot");
    if (!r.ok) onError(r.error);
  };
  const removeBot = async (id: string) => {
    const r = await send("removeBot", id);
    if (!r.ok) onError(r.error);
  };
  const choosePawn = async (pawnId: string) => {
    const r = await send("choosePawn", pawnId);
    if (r.ok) playSound("click");
    else onError(r.error);
  };
  const start = async () => {
    const r = await send("start");
    if (!r.ok) onError(r.error);
  };

  return (
    <div className="lobby">
      <header className="topbar">
        <div className="title">{view.config.name}</div>
        <ThemeSwitch />
        <button className="btn btn--ghost btn--small" onClick={onLeave}>{t("leave")}</button>
      </header>
      {view.config.description && <p className="muted" style={{ marginTop: -8 }}>{view.config.description}</p>}

      <div className="lobby-grid">
        <section className="panel">
          <span className="label">{t("roomCode")}</span>
          <div className="big-code">{view.code}</div>
          <span className="label">{t("players")} · {view.players.length}/{MAX_PLAYERS}</span>
          <ul className="lobby-players">
            {view.players.map((p) => {
              const c = view.config.characters.find((x) => x.id === p.characterId);
              return (
                <li key={p.id}>
                  <Pawn id={p.pawnId} size={36} label={pawn(p.pawnId).name} />
                  <div className="col" style={{ gap: 0, flex: 1 }}>
                    <strong>{p.bot && "🤖 "}{p.name} {p.isHost && <span className="chip">{t("host")}</span>}{p.bot && <span className="chip">{t("botTag")}</span>}</strong>
                    <span className="muted small">{c ? c.name : t("dealtAtStart")}</span>
                  </div>
                  {p.bot && me?.isHost && (
                    <button className="btn btn--ghost btn--small" onClick={() => removeBot(p.id)} aria-label={`${t("removeBot")} ${p.name}`}>
                      {t("removeBot")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {me && (
            <div className="col" style={{ gap: 6 }}>
              <span className="label">{t("yourPawn")} · {pawn(me.pawnId).name}</span>
              <div className="pawn-picker" role="radiogroup" aria-label={t("yourPawn")}>
                {pawns.map((x) => {
                  const owner = view.players.find((p) => p.pawnId === x.id);
                  const mine = owner?.id === me.id;
                  const taken = !!owner && !mine;
                  return (
                    <button
                      key={x.id}
                      role="radio"
                      aria-checked={mine}
                      disabled={taken}
                      className={`pawn-choice ${mine ? "pawn-choice--mine" : ""}`}
                      title={taken ? t("pawnTakenBy", { pawn: x.name, name: owner!.name }) : x.name}
                      aria-label={taken ? t("pawnTakenBy", { pawn: x.name, name: owner!.name }) : x.name}
                      onClick={() => !mine && choosePawn(x.id)}
                      style={{ ["--pawn" as string]: x.color }}
                    >
                      <Figurine look={x} />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {me?.isHost && view.players.length < MAX_PLAYERS && view.players.length < view.config.characters.length && (
            <>
              <button className="btn btn--ghost btn--small" onClick={addBot}>{t("addBot")}</button>
              {view.players.length < MIN_PLAYERS && <p className="muted small" style={{ margin: 0 }}>{t("botsHelp")}</p>}
            </>
          )}
          {view.spectators.length > 0 && (
            <p className="muted small" style={{ margin: 0 }}>{t("spectatorsList", { names: view.spectators.join(", ") })}</p>
          )}
          <label className="row small" style={{ gap: 8 }}>
            <span className="label">{t("turnTimer")}</span>
            <select
              className="field field--small"
              value={view.settings.turnSeconds}
              disabled={!me?.isHost}
              onChange={(e) => setTimer(Number(e.target.value))}
            >
              {TURN_SECONDS_OPTIONS.map((n) => (
                <option key={n} value={n}>{formatSeconds(t, n)}</option>
              ))}
            </select>
          </label>
          {me?.isHost ? (
            <button className={`btn btn--primary ${ready ? "btn--pulse" : ""}`} disabled={!ready} onClick={start}>
              {ready ? t("startGame") : tooMany ? t("tooManyPlayers", { count: view.config.characters.length })
                : t("needPlayersReveal", { min: MIN_PLAYERS })}
            </button>
          ) : (
            <p className="muted small">{view.spectator ? t("youWatch") : t("waitingHost")}</p>
          )}
        </section>

        <section className="col">
          <h2>{t("revealModeDeck")}</h2>
          <p className="muted" style={{ margin: 0 }}>{t("revealModeDeckHelp")}</p>
          <div className="characters">
            {view.config.characters.map((c, i) => (
              <div key={c.id} className="character character--deck" style={{ animationDelay: `${i * 40}ms` }}>
                <div className="row" style={{ flexWrap: "nowrap" }}>
                  <Avatar c={c} color="var(--surface-high)" size={52} />
                  <div className="col" style={{ gap: 2 }}>
                    <h4>{c.name}</h4>
                    {c.nickname && <span className="muted small">{c.nickname}</span>}
                    <span className="small" style={{ color: "var(--heal)", fontWeight: 700 }}>{hpRange(c.hp)} {t("hp")}</span>
                  </div>
                </div>
                {c.powers.map((x, i) => (
                  <div key={i} className="small">{x.camp && `${view.config.camps[x.camp].name} · `}<strong>{x.name}</strong> : {x.text}</div>
                ))}
                {c.quote && <div className="quote">« {c.quote} »</div>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

export function formatSeconds(t: ReturnType<typeof useTheme>["t"], n: number) {
  if (!n) return t("timerOff");
  return n % 60 === 0 ? t("timerMinutes", { n: n / 60 }) : t("timerSeconds", { n });
}
