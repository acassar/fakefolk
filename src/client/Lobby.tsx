import type { CharacterConfig, GameView } from "../shared/types";
import { MAX_PLAYERS, MIN_PLAYERS, TURN_SECONDS_OPTIONS } from "../shared/config";
import { send } from "./socket";
import { useState } from "react";
import { safeUrl, useTheme } from "./theme";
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
  const { t, pawnColor } = useTheme();
  const me = view.players.find((p) => p.id === view.you);
  const reveal = view.settings.revealMode;
  const tooMany = reveal && view.players.length > view.config.characters.length;
  const ready = view.players.length >= MIN_PLAYERS && (reveal ? !tooMany : view.players.every((p) => p.characterId));
  const seat = (id?: string) => Math.max(0, view.players.findIndex((p) => p.id === id));

  const pick = async (id: string) => {
    const r = await send("pick", id);
    if (!r.ok) onError(r.error);
  };
  const setTimer = async (turnSeconds: number) => {
    const r = await send("settings", { turnSeconds });
    if (!r.ok) onError(r.error);
  };
  const setReveal = async (revealMode: boolean) => {
    const r = await send("settings", { revealMode });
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
            {view.players.map((p, i) => {
              const c = view.config.characters.find((x) => x.id === p.characterId);
              return (
                <li key={p.id}>
                  <Avatar c={c} color={pawnColor(i)} size={36} fallback={p.name} />
                  <div className="col" style={{ gap: 0, flex: 1 }}>
                    <strong>{p.bot && "🤖 "}{p.name} {p.isHost && <span className="chip">{t("host")}</span>}{p.bot && <span className="chip">{t("botTag")}</span>}</strong>
                    <span className="muted small">{c ? c.name : reveal ? t("dealtAtStart") : t("pickingCharacter")}</span>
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
          <label className="row small" style={{ gap: 8, flexWrap: "nowrap", alignItems: "flex-start" }}>
            <input
              type="checkbox"
              checked={reveal}
              disabled={!me?.isHost}
              onChange={(e) => setReveal(e.target.checked)}
              style={{ marginTop: 3 }}
            />
            <span className="col" style={{ gap: 0 }}>
              <span className="label">{t("revealMode")}</span>
              <span className="muted">{t("revealModeHelp")}</span>
            </span>
          </label>
          {me?.isHost ? (
            <button className={`btn btn--primary ${ready ? "btn--pulse" : ""}`} disabled={!ready} onClick={start}>
              {ready ? t("startGame") : tooMany ? t("tooManyPlayers", { count: view.config.characters.length })
                : t(reveal ? "needPlayersReveal" : "needPlayers", { min: MIN_PLAYERS })}
            </button>
          ) : (
            <p className="muted small">{view.spectator ? t("youWatch") : t("waitingHost")}</p>
          )}
        </section>

        <section className="col">
          <h2>{reveal ? t("revealModeDeck") : t("pickCharacter")}</h2>
          {reveal && <p className="muted" style={{ margin: 0 }}>{t("revealModeDeckHelp")}</p>}
          <div className="characters">
            {view.config.characters.map((c, i) => {
              const owner = view.players.find((p) => p.characterId === c.id);
              const mine = !!me && owner?.id === me.id;
              return (
                <button
                  key={c.id}
                  className={`character ${mine ? "mine" : ""} ${reveal ? "character--deck" : ""}`}
                  style={{ animationDelay: `${i * 40}ms` }}
                  disabled={view.spectator || reveal || (!!owner && !mine)}
                  onClick={() => pick(c.id)}
                >
                  <div className="row" style={{ flexWrap: "nowrap" }}>
                    <Avatar c={c} color={pawnColor(owner ? seat(owner.id) : view.players.length)} size={52} />
                    <div className="col" style={{ gap: 2 }}>
                      <h4>{c.name}</h4>
                      {c.nickname && <span className="muted small">{c.nickname}</span>}
                      <span className="small" style={{ color: "var(--heal)", fontWeight: 700 }}>{c.hp} {t("hp")}</span>
                    </div>
                  </div>
                  <div className="small"><strong>{c.trait.name}</strong> : {c.trait.text}</div>
                  {c.quote && <div className="quote">« {c.quote} »</div>}
                  {owner && <span className="chip" style={{ alignSelf: "flex-start" }}>{mine ? t("itsYou") : t("takenBy", { name: owner.name })}</span>}
                </button>
              );
            })}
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
