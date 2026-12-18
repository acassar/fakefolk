import type { CSSProperties } from "react";
import type { CampKind, GameView } from "../shared/types";
import { Avatar } from "./Lobby";
import { Icon, useTheme } from "./theme";

/** Durée de l'animation de révélation, réglée sur les étapes du CSS (chute, tremblement, retournement, éclat). */
export const REVEAL_MS = 4800;
export const KO_REVEAL_MS = 4200;

const SPARKS = 18;

/**
 * Révélation (ou KO) : la carte du joueur tombe face cachée, tremble, se retourne dans un éclair
 * aux couleurs de son camp, avec des rayons et des étincelles. On découvre son personnage, son camp
 * et, en mode révélation, le trait qui s'active.
 */
export function RevealAnimation({ view, player, camp, ko, onClose }: {
  view: GameView; player: string; camp: CampKind; ko: boolean; onClose: () => void;
}) {
  const { t, campColor, icon, pawnColor } = useTheme();
  const cfg = view.config;
  const p = view.players.find((x) => x.id === player);
  const c = cfg.characters.find((x) => x.id === p?.characterId);
  const campCfg = cfg.camps[camp];
  const name = c?.name ?? p?.name ?? "";
  const label = c && p ? `${c.name} (${p.name})` : name;
  const awakeTrait = view.settings.revealMode && !ko && c && c.trait.effect.type !== "none" ? c.trait : null;
  const seat = Math.max(0, view.players.findIndex((x) => x.id === player));

  return (
    <div className="overlay reveal-anim" onClick={onClose}>
      <div
        className={`reveal-stage ${ko ? "reveal-stage--ko" : ""}`}
        role="dialog"
        aria-live="assertive"
        style={{ "--camp": campColor(camp) } as CSSProperties}
      >
        <div className="reveal-burst" aria-hidden>
          <div className="reveal-rays" />
          <div className="reveal-flash" />
          {Array.from({ length: SPARKS }, (_, i) => (
            <i
              key={i}
              className="reveal-spark"
              style={{
                "--a": `${(360 / SPARKS) * i + (i % 3) * 7}deg`,
                "--r": `${150 + ((i * 37) % 90)}px`,
                "--d": `${(i % 4) * 40}ms`,
              } as CSSProperties}
            />
          ))}
        </div>

        <div className="reveal-drop">
          <div className="reveal-flip">
            <div className="card card--back" style={{ background: "var(--primary)" }}>
              <Icon src={icon("actions", "secret")} size={64} />
            </div>
            <div className="card reveal-face">
              <div className="card-band" style={{ background: campColor(camp) }}>
                <span>{campCfg.name}</span>
                <Icon src={icon("camps", camp)} size={18} />
              </div>
              <div className="reveal-face-body">
                <Avatar c={c} color={pawnColor(seat)} size={104} fallback={p?.name} />
                <h3>{name}</h3>
                {c && p && <span className="muted small">{p.bot && "🤖 "}{p.name}</span>}
                {c && <p className="small"><strong>{c.trait.name}</strong> : {c.trait.text}</p>}
              </div>
              {ko && <span className="reveal-stamp">{t("ko")}</span>}
            </div>
          </div>
        </div>

        <h2 className="reveal-title">
          {t(ko ? "logKo" : "logReveal", { name: label, camp: campCfg.name })}
        </h2>
        {awakeTrait && (
          <p className="reveal-trait">{t("logTraitAwake", { name: label, trait: awakeTrait.name })}</p>
        )}
      </div>
    </div>
  );
}
