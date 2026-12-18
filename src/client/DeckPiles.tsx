import { useId, type CSSProperties } from "react";
import type { GameConfig } from "../shared/types";
import { Icon, useTheme } from "./theme";
import { useTapTip } from "./tapTip";

interface Props {
  config: GameConfig;
  counts: Record<string, number>;
  /** Dernière pioche : la pile concernée s'anime (clé changeante pour rejouer l'animation). */
  drawn: { key: number; deck: string } | null;
}

/** Les pioches posées sur le plateau, avec une aide au survol (ou au toucher / au clavier). */
export function DeckPiles({ config, counts, drawn }: Props) {
  const { t } = useTheme();
  return (
    <div className="piles" role="list" aria-label={t("decksTitle")}>
      {config.decks.map((deck) => (
        <Pile
          key={deck.id}
          config={config}
          deckId={deck.id}
          count={counts[deck.id] ?? 0}
          animKey={drawn?.deck === deck.id ? drawn.key : 0}
        />
      ))}
    </div>
  );
}

function Pile({ config, deckId, count, animKey }: { config: GameConfig; deckId: string; count: number; animKey: number }) {
  const { t, deckColor, icon } = useTheme();
  const tipId = useId();
  const tap = useTapTip<HTMLDivElement>();
  const deck = config.decks.find((d) => d.id === deckId)!;
  const total = deck.cards.reduce((n, c) => n + (c.copies ?? 1), 0);
  const rooms = config.rooms.filter((r) => r.effect.type === "draw" && r.effect.deck === deckId).map((r) => r.name);
  // Épaisseur de la pile : de 0 à 3 cartes visibles dessous, selon ce qu'il reste.
  const layers = count === 0 ? 0 : Math.min(3, Math.ceil((count / Math.max(total, 1)) * 3));
  return (
    <div
      ref={tap.ref}
      {...tap.props}
      className={`pile ${count === 0 ? "pile--empty" : ""} ${tap.open ? "pile--open" : ""}`}
      role="listitem"
      tabIndex={0}
      aria-describedby={tipId}
      style={{ "--deck": deckColor(deckId) } as CSSProperties}
    >
      <div className="pile-stack" aria-hidden="true">
        {Array.from({ length: layers }, (_, i) => (
          <span key={i} className="pile-layer" style={{ "--i": layers - i } as CSSProperties} />
        ))}
        <span key={animKey} className={`pile-top ${animKey ? "pile-top--drawn" : ""}`}>
          <Icon src={icon("decks", deckId)} size={22} />
        </span>
      </div>
      <div className="pile-label">
        <b>{deck.name}</b>
        <span className="pile-count">{t("deckCount", { n: count })}</span>
      </div>
      <div className="pile-tip" role="tooltip" id={tipId}>
        <b>{deck.name}</b>
        {deck.description && <p>{deck.description}</p>}
        {rooms.length > 0 && <p className="muted">{t("deckDrawnIn", { rooms: rooms.join(", ") })}</p>}
        <p className="muted">{t("deckLeft", { n: count, total })}</p>
      </div>
    </div>
  );
}
