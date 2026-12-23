import type { GameView, PlayerView } from "../shared/types";
import { campGoal } from "../shared/config";
import { useTheme } from "./theme";

/**
 * Ce que cherche un joueur dont on connaît le camp : son objectif personnel (neutre), sinon le but de son
 * camp. Rien tant que le camp est secret, ou si le thème n'a rien à en dire.
 */
export function Goal({ view, player, className = "" }: { view: GameView; player: PlayerView; className?: string }) {
  const { t } = useTheme();
  if (!player.camp) return null;
  const obj = view.config.objectives.find((o) => o.id === player.objectiveId);
  const text = obj?.text ?? campGoal(view.config, player.camp, view.players.length);
  if (!text) return null;
  return (
    // Un `span` : il se glisse aussi dans une info-bulle, qui n'accepte pas de paragraphe.
    <span className={`goal ${className}`}>
      <strong>{t("objective")}{obj && ` : ${obj.name}`}</strong> · {text}
    </span>
  );
}
