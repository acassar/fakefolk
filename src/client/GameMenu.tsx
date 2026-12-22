import { ThemeSwitch } from "./Lobby";
import { useTheme } from "./theme";
import { useTapTip } from "./tapTip";

/**
 * Menu flottant de la partie : nom, code du salon, son, thème et sortie, sans prendre de hauteur.
 * S'ouvre au survol, au clavier, ou d'un appui sur téléphone.
 */
export function GameMenu({ name, code, onLeave }: { name: string; code: string; onLeave: () => void }) {
  const { t } = useTheme();
  const tap = useTapTip<HTMLDivElement>();
  return (
    <div ref={tap.ref} className={`game-menu ${tap.open ? "game-menu--open" : ""}`}>
      <button type="button" {...tap.props} className="btn btn--ghost btn--small game-menu-button" aria-label={t("settings")} title={t("settings")}>
        <span aria-hidden="true">⚙</span>
      </button>
      <div className="game-menu-drop">
        <div className="panel game-menu-box">
          <div className="game-menu-title">
            {name}
            <span className="chip">{code}</span>
          </div>
          <ThemeSwitch />
          <button className="btn btn--ghost btn--small" onClick={onLeave}>{t("leave")}</button>
        </div>
      </div>
    </div>
  );
}
