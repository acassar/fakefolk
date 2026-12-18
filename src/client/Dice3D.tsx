import { useEffect, useRef, useState } from "react";

// Dés en 3D (CSS). La valeur vient toujours du serveur : l'animation tourne au hasard
// puis se pose sur la face tirée.

const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Rotation du cube qui amène la face n devant la caméra.
const D6_FACE: Record<number, [number, number]> = {
  1: [0, 0],
  2: [0, -90],
  6: [0, -180],
  5: [0, 90],
  3: [-90, 0],
  4: [90, 0],
};
const D6_LAYOUT: [number, string][] = [
  [1, "rotateY(0deg)"],
  [2, "rotateY(90deg)"],
  [6, "rotateY(180deg)"],
  [5, "rotateY(-90deg)"],
  [3, "rotateX(90deg)"],
  [4, "rotateX(-90deg)"],
];
const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function spin() {
  return 360 * (2 + Math.floor(Math.random() * 2)) * (Math.random() < 0.5 ? -1 : 1);
}

export function D6({ value, rolling }: { value: number; rolling: boolean }) {
  const [rot, setRot] = useState<[number, number, number]>(() => [...D6_FACE[value], 0] as [number, number, number]);
  const base = useRef<[number, number]>([0, 0]);
  useEffect(() => {
    if (!rolling) return;
    const [fx, fy] = D6_FACE[value];
    // On repart de la position courante + plusieurs tours, pour finir sur la bonne face.
    base.current = [base.current[0] + spin(), base.current[1] + spin()];
    // L'inclinaison (rotateZ) est appliquée en dernier, dans le plan de l'écran : appliquée
    // avant les autres rotations, elle faisait pivoter le cube de biais et laissait voir
    // une tranche d'une face voisine.
    setRot([base.current[0] + fx, base.current[1] + fy, (Math.random() - 0.5) * 20]);
  }, [rolling, value]);
  return (
    <div className={`d3-scene ${rolling && !reduced() ? "d3-throw" : ""}`} aria-label={String(value)}>
      <div
        className="d6"
        style={{ transform: `rotateZ(${rot[2]}deg) rotateX(${rot[0]}deg) rotateY(${rot[1]}deg)` }}
      >
        {D6_LAYOUT.map(([n, tr]) => (
          <div key={n} className="d6-face" style={{ transform: `${tr} translateZ(var(--d6-half))` }}>
            {Array.from({ length: 9 }, (_, i) => <span key={i} className={PIPS[n].includes(i) ? "pip" : ""} />)}
          </div>
        ))}
      </div>
    </div>
  );
}

// Tétraèdre : comme sur un vrai d4, le résultat se lit en haut de chaque face visible.
export function D4({ value, rolling }: { value: number; rolling: boolean }) {
  const [shown, setShown] = useState(value);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!rolling || reduced()) return setShown(value);
    setTurn((t) => t + spin());
    const id = setInterval(() => setShown(1 + Math.floor(Math.random() * 4)), 90);
    const stop = setTimeout(() => {
      clearInterval(id);
      setShown(value);
    }, 600);
    return () => {
      clearInterval(id);
      clearTimeout(stop);
    };
  }, [rolling, value]);
  return (
    <div className={`d3-scene ${rolling && !reduced() ? "d3-throw" : ""}`} aria-label={String(value)}>
      <div className="d4" style={{ transform: `rotateX(-18deg) rotateY(${turn + 30}deg)` }}>
        {[0, 120, 240].map((a) => (
          <div key={a} className="d4-face" style={{ transform: `rotateY(${a}deg) translateZ(var(--d4-in)) rotateX(19.47deg)` }}>
            <b>{shown}</b>
          </div>
        ))}
      </div>
    </div>
  );
}
