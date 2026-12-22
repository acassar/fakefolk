import { useEffect, useState, type CSSProperties } from "react";
import type { GameView, PlayerView } from "../shared/types";
import { DEAL_MS, DEAL_STEPS } from "../shared/config";
import { Avatar } from "./Lobby";
import { Icon, useTheme } from "./theme";
import { Pawn } from "./Pawn";
import { playSound } from "./sound";
import { OkButton } from "./OkButton";
import { DEAL_SEQ } from "../shared/pace";

type Stage = "shuffle" | "deal" | "reveal";

const stageAt = (elapsed: number): Stage =>
  elapsed < DEAL_STEPS.shuffle ? "shuffle" : elapsed < DEAL_STEPS.shuffle + DEAL_STEPS.deal ? "deal" : "reveal";

/** Places autour de la table : soi-même en bas, les autres répartis sur une ellipse. */
function seatPositions(view: GameView) {
  const ids = view.players.map((p) => p.id);
  const mine = Math.max(0, ids.indexOf(view.you));
  const rx = Math.min(window.innerWidth * 0.38, 420);
  const ry = Math.min(window.innerHeight * 0.27, 230);
  return Object.fromEntries(
    ids.map((id, i) => {
      const k = (i - mine + ids.length) % ids.length;
      const a = Math.PI / 2 + (k * 2 * Math.PI) / ids.length;
      return [id, { x: Math.round(Math.cos(a) * rx), y: Math.round(Math.sin(a) * ry) }];
    }),
  );
}

/**
 * Mode révélation : le paquet de personnages est mélangé, une carte part vers chaque joueur, puis chacun
 * découvre la sienne pendant quelques secondes. Le serveur bloque le jeu pendant ce temps ;
 * `remainingMs` permet de reprendre au bon endroit après un rechargement de page.
 */
export function DealOverlay({ view, me, remainingMs, onDone }: { view: GameView; me: PlayerView | null; remainingMs: number; onDone: () => void }) {
  const { t, pawn, campColor, icon } = useTheme();
  const [start] = useState(() => performance.now() - (DEAL_MS - remainingMs));
  const [elapsed, setElapsed] = useState(DEAL_MS - remainingMs);
  const [seats, setSeats] = useState(() => seatPositions(view));
  const stage = stageAt(elapsed);
  const cfg = view.config;
  const n = view.players.length;
  const dealGap = DEAL_STEPS.deal / Math.max(n, 1);

  useEffect(() => {
    const id = setInterval(() => {
      const e = performance.now() - start;
      setElapsed(e);
      if (e >= DEAL_MS) onDone();
    }, 100);
    const onResize = () => setSeats(seatPositions(view));
    window.addEventListener("resize", onResize);
    return () => {
      clearInterval(id);
      window.removeEventListener("resize", onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tout le monde a cliqué « OK » : le serveur a clos la distribution avant la fin prévue.
  useEffect(() => {
    if (view.dealRemainingMs === null) onDone();
  }, [view.dealRemainingMs, onDone]);

  // Petits bruits de cartes, à chaque étape.
  useEffect(() => {
    if (stage === "shuffle") playSound("draw");
    if (stage === "deal") {
      const timers = view.players.map((_, i) => window.setTimeout(() => playSound("click"), i * dealGap));
      return () => timers.forEach(clearTimeout);
    }
    if (stage === "reveal") playSound("reveal");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  const myChar = cfg.characters.find((c) => c.id === me?.characterId);
  const camp = me?.camp ? cfg.camps[me.camp] : null;
  const obj = cfg.objectives.find((o) => o.id === me?.objectiveId);
  const revealLeft = Math.max(0, DEAL_MS - elapsed);
  const back = (extra = "", style?: CSSProperties) => (
    <div className={`deal-card card card--back ${extra}`} style={{ background: "var(--primary)", ...style }}>
      <Icon src={icon("actions", "secret")} size={40} />
    </div>
  );

  return (
    <div className="overlay deal" role="dialog" aria-live="assertive" aria-label={t("dealDeal")}>
      <div className="deal-title">{stage === "shuffle" ? t("dealShuffle") : stage === "deal" ? t("dealDeal") : me ? t("dealYourCard") : t("dealOthersLook")}</div>

      <div className="deal-table">
        {view.players.map((p) => (
          <div key={p.id} className="deal-seat" style={{ transform: `translate(${seats[p.id].x}px, ${seats[p.id].y + 78}px)` }}>
            <Pawn id={p.pawnId} />
            <span className="small">{p.bot && "🤖 "}{p.name}</span>
          </div>
        ))}

        {stage === "shuffle" &&
          Array.from({ length: Math.max(n, 6) + 2 }, (_, i) =>
            back("deal-card--shuffle", { animationDelay: `${i * 55}ms`, ["--side" as string]: i % 2 ? 1 : -1, zIndex: i }),
          )}

        {stage !== "shuffle" &&
          view.players.map((p, i) => {
            const mine = p.id === me?.id;
            if (mine && stage === "reveal") return null;
            return back(stage === "deal" ? "deal-card--fly" : "deal-card--seated", {
              ["--x" as string]: `${seats[p.id].x}px`,
              ["--y" as string]: `${seats[p.id].y}px`,
              animationDelay: stage === "deal" ? `${i * dealGap}ms` : undefined,
              animationDuration: stage === "deal" ? `${Math.min(700, dealGap * 1.6)}ms` : undefined,
            });
          })}

        {stage === "reveal" && me && myChar && (
          <div className="deal-mine">
            <div className="deal-mine-inner">
              <div className="card card--back" style={{ background: "var(--primary)" }}>
                <Icon src={icon("actions", "secret")} size={56} />
              </div>
              <div className="card card--face deal-mine-face">
                <div className="card-band" style={{ background: me.camp ? campColor(me.camp) : "var(--primary)" }}>
                  <span>{camp?.name}</span>
                  {me.camp && <Icon src={icon("camps", me.camp)} size={16} />}
                </div>
                <div className="card-body">
                  <div className="row" style={{ flexWrap: "nowrap", gap: 10 }}>
                    <Avatar c={myChar} color={pawn(me.pawnId).color} size={52} />
                    <div className="col" style={{ gap: 0 }}>
                      <h4>{myChar.name}</h4>
                      <span className="small" style={{ color: "var(--heal)", fontWeight: 700 }}>{myChar.hp} {t("hp")}</span>
                    </div>
                  </div>
                  {myChar.powers.map((x) => (
                    <p key={x.name}><strong>{x.name}</strong> : {x.text}<br />
                      <em className="muted">({t("traitAsleep")})</em></p>
                  ))}
                  {obj && <p><strong>{t("objective")} : {obj.name}</strong><br />{obj.text}</p>}
                  {camp && <p><strong>{t("power")} : {camp.power.name}</strong><br />{camp.power.text}</p>}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {stage === "reveal" && (
        <div className="deal-bottom">
          {me && <OkButton seq={DEAL_SEQ} />}
          <div className="deal-timer" aria-hidden>
            <i style={{ width: `${(100 * revealLeft) / DEAL_STEPS.reveal}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}
