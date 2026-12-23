import { useRef, useState, type CSSProperties } from "react";
import type { Action, GameView, PlayerView } from "../shared/types";
import { powersOf } from "../shared/powers";
import { Goal } from "./Goal";
import { Avatar } from "./Lobby";
import { Icon, useTheme } from "./theme";

/** « Me révéler », avec une confirmation qui montre ce que les autres vont découvrir. */
export function RevealButton({ view, me, act }: { view: GameView; me: PlayerView; act: (a: Action) => void }) {
  const { t, icon } = useTheme();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button type="button" className="btn btn--reveal btn--small reveal-button" onClick={() => setAsking(true)}>
        <Icon src={icon("actions", "reveal")} size={16} />{t("reveal")}
      </button>
      {asking && (
        <ConfirmReveal view={view} me={me} onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); act({ type: "reveal" }); }} />
      )}
    </>
  );
}

function ConfirmReveal({ view, me, onConfirm, onClose }: { view: GameView; me: PlayerView; onConfirm: () => void; onClose: () => void }) {
  const { t, icon, campColor, pawn } = useTheme();
  const c = view.config.characters.find((x) => x.id === me.characterId);
  // Le clic qui ouvre la fenêtre ne doit pas la refermer : on ne ferme que si l'appui a commencé sur le voile.
  const onVeil = useRef(false);
  return (
    // `dialog` modal : au-dessus de tout, focus retenu à l'intérieur et Échap pour annuler, sans rien à coder.
    <dialog
      className="confirm-reveal"
      ref={(el) => { if (el && !el.open) el.showModal(); }}
      onClose={onClose}
      onPointerDown={(e) => { onVeil.current = e.target === e.currentTarget; }}
      onClick={(e) => onVeil.current && e.target === e.currentTarget && onClose()}
      aria-labelledby="confirm-reveal-title"
      style={{ "--camp": me.camp ? campColor(me.camp) : "var(--accent)" } as CSSProperties}
    >
      <div className="confirm-reveal-box">
        {me.camp && (
          <div className="card-band confirm-reveal-band">
            <span>{view.config.camps[me.camp].name}</span>
            <Icon src={icon("camps", me.camp)} size={18} />
          </div>
        )}
        <div className="confirm-reveal-body">
          <Avatar c={c} color={pawn(me.pawnId).color} size={88} fallback={me.name} />
          <h2 id="confirm-reveal-title">{t("confirmRevealTitle")}</h2>
          <p>{t(view.settings.revealMode ? "confirmRevealTrait" : "confirmReveal")}</p>
          <div className="confirm-reveal-card">
            <h3>{c?.name ?? me.name}</h3>
            {powersOf(c, me.camp).map((x, i) => <p key={i}><strong>{x.name}</strong> : {x.text}</p>)}
            <Goal view={view} player={me} />
          </div>
        </div>
        <div className="confirm-reveal-actions">
          {/* Le focus part sur « rester caché » : une touche Entrée de trop ne révèle rien. */}
          <button type="button" className="btn btn--ghost" autoFocus onClick={onClose}>{t("stayHidden")}</button>
          <button type="button" className="btn btn--reveal" onClick={onConfirm}>
            <Icon src={icon("actions", "reveal")} size={18} />{t("reveal")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
