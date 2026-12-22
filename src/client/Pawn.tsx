import { Icon, useTheme, type PawnLook } from "./theme";

/** La figurine d'un pion, debout sur son socle. Sa taille se règle en CSS (`--fig-w`), sa hauteur suit. */
export function Figurine({ look, walking, acting }: { look: PawnLook; walking?: boolean; acting?: string }) {
  return (
    <span className="figurine" aria-hidden="true">
      <img src={acting || (walking && look.walkArt) || look.art} alt="" draggable={false} />
      {look.plain && <span className="figurine-badge"><Icon src={look.icon} size={9} /></span>}
    </span>
  );
}

/** Le nom sous une figurine, à la couleur du pion : on sait qui est qui sans survoler. */
export function PawnTag({ color, name }: { color: string; name: string }) {
  return <span className="pawn-tag" style={{ background: color }}>{name}</span>;
}

/** Le pion d'un joueur en médaillon : le buste de sa figurine sur un fond à sa couleur. */
export function Pawn({ id, size = 26, label }: { id: string; size?: number; label?: string }) {
  const look = useTheme().pawn(id);
  return (
    <span
      className="pawn"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={label}
      style={{ ["--pawn" as string]: look.color, width: size, height: size }}
    >
      {look.plain ? <Icon src={look.icon} size={Math.round(size * 0.62)} /> : <img src={look.art} alt="" />}
    </span>
  );
}

/** Le pion d'un joueur réduit à un point de couleur, là où une figurine serait illisible. */
export function PawnDot({ id, label }: { id: string; label: string }) {
  const { color } = useTheme().pawn(id);
  return <span className="pawn-dot" role="img" aria-label={label} title={label} style={{ background: color }} />;
}
