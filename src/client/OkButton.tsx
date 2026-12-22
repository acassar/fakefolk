import { useState } from "react";
import { send } from "./socket";
import { useTheme } from "./theme";

/** « OK, j'ai lu » : quand tous les joueurs concernés ont cliqué, on passe à la suite. */
export function OkButton({ seq }: { seq: number }) {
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
      }}
    >
      {t(sent ? "okWaiting" : "ok")}
    </button>
  );
}
