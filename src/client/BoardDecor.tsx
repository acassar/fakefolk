import type { BoardDecor } from "../shared/types";
import { safeUrl, useTheme } from "./theme";

/** Haut du plateau : l'image du thème, ou un dessin aux couleurs du plateau, avec le rappel du 7. */
export function BoardTop({ decor }: { decor: BoardDecor }) {
  const { t } = useTheme();
  const img = safeUrl(decor.topImage);
  const roof = decor.top === "roof" || decor.top === "snowyRoof";
  return (
    <div className="board-head">
      {img ? (
        <img className="board-head-art" src={img} alt="" />
      ) : (
        <svg className="board-head-art" aria-hidden="true" viewBox="0 0 860 70" preserveAspectRatio="none">
          <path d={roof ? "M0 70 L120 8 H740 L860 70 Z" : "M0 70 V20 Q0 10 10 10 H850 Q860 10 860 20 V70 Z"} className="board-head-body" />
          {decor.top === "snowyRoof" && (
            <path d="M120 8 H740 L752 14 Q700 20 640 13 Q560 22 480 14 Q400 21 330 13 Q250 22 180 14 Q140 18 108 14 Z" className="board-head-snow" />
          )}
        </svg>
      )}
      <span className="board-head-sign"><b>7</b>{t("sevenAnywhere")}</span>
    </div>
  );
}

/** Passage d'une aile à l'autre (escalier ou échelle) : les pions l'empruntent pour changer d'aile. */
export function WingLink({ wing, kind }: { wing: number; kind: BoardDecor["links"] }) {
  if (kind !== "stairs" && kind !== "ladder") return null;
  return (
    <div className="wing-link" data-link={wing} aria-hidden="true">
      <svg viewBox="0 0 44 100" preserveAspectRatio="none">
        {kind === "stairs" ? (
          <>
            {Array.from({ length: 6 }, (_, i) => (
              <rect key={i} className={i % 2 ? "step step--b" : "step"} x={4 + i * 6} y={100 - (i + 1) * 12} width={40 - i * 6} height={12} />
            ))}
            <path className="rail" d="M6 92 L40 16" />
            <path className="rail rail--posts" d="M6 92v-14M17 68v-14M29 44v-14M40 16v-12" />
          </>
        ) : (
          <path className="rail" d="M12 0V100M32 0V100M12 10H32M12 26H32M12 42H32M12 58H32M12 74H32M12 90H32" />
        )}
      </svg>
    </div>
  );
}
