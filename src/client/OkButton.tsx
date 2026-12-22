import { useState } from "react";
import { send } from "./socket";
import { useTheme } from "./theme";

/**
 * « OK, j'ai lu » : quand tous les joueurs concernés ont cliqué, on passe à la suite.
 * Avec `onOk`, l'annonce se ferme aussi tout de suite chez celui qui clique.
 */
export function OkButton({ seq, onOk }: { seq: number; onOk?: () => void }) {
  const { t } = useTheme();
  const [sent, setSent] = useState(false);
  return (
    <button
      type="button"
      className="btn btn--small btn--primary ok-button"
      disabled={sent}
      onClick={(e) => {
        e.stopPropagation();
        setSent(true);
        void send("ok", seq);
        onOk?.();
      }}
    >
      {t(sent ? "okWaiting" : "ok")}
    </button>
  );
}
