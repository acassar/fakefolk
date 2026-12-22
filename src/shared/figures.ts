/*
 * Figurines par défaut en papier découpé : des aplats sans contour, chacun posé sur son ombre.
 * Chaque personnage est découpé en pièces articulées comme un pantin, ce qui donne quatre images SVG :
 * debout sur son socle, en marche (sans socle), à l'attaque et à la pioche (animées par CSS à l'intérieur du SVG).
 * `currentColor` devient la couleur du pion. Les membres sont dessinés du côté gauche vers l'avant :
 * en mouvement, la figurine regarde vers la gauche. `DECK` marque la couleur de la carte piochée.
 */

const INK = "#4a3547";
const CREAM = "#fffaf0";
const PAWN = "currentColor";
const GOLD = "#ffc93c";
const STEEL = "#c3ccd8";
const BLADE = "#dfe6ee";
const WOOD = "#9a6436";

/* ───── Découpes : chaque forme est précédée de son ombre décalée ───── */

const cast = (shape: string, paint: string) =>
  `<g transform="translate(1.3 2)" opacity=".3">${shape} ${paint.replace(/COLOR/g, "#2b1a20")}/></g>${shape} `;
const cut = (shape: string, fill: string) => cast(shape, `fill="COLOR"`) + `fill="${fill}"/>`;
const path = (d: string, fill: string) => cut(`<path d="${d}"`, fill);
const oval = (cx: number, cy: number, rx: number, ry: number, fill: string) =>
  cut(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"`, fill);
const dot = (cx: number, cy: number, r: number, fill = INK) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`;
/** Ombre propre d'un volume, sans découpe. */
const shade = (d: string, opacity = 0.2) => `<path d="${d}" fill="#1d1720" opacity="${opacity}"/>`;
/** Trait dessiné (bouche, sourcils, rayures). */
const line = (d: string, width = 3.2, color = INK) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** Membre : une bande épaisse à liseré sombre. */
const limb = (d: string, color: string, width = 7) => line(d, width + 4) + line(d, width, color);
const eye = (x: number, y: number, r = 6, look = 1.5) =>
  oval(x, y, r, r * 1.15, CREAM) + dot(x + look, y + 1, r * 0.48) + dot(x + look + 1, y - 0.8, 1.1, CREAM);
const shoe = (x: number, y: number, fill = INK, dir = 1) =>
  path(`M${x - 6 * dir} ${y - 6}q${9 * dir} -3 ${14 * dir} 4q${2 * dir} 5 ${-4 * dir} 5l${-11 * dir} 0q${-3 * dir} -4 ${dir} -9z`, fill);

/* ───── Pantins ───── */

type Joint = "legL" | "legR" | "armL" | "armR" | "head" | "tail";
/** Une pièce : fixe (chaîne seule), ou articulée autour d'un pivot. */
type Piece = string | [Joint, number, number, string];

/** Amplitude du balancement de chaque articulation, en degrés (le signe donne le sens). */
const SWING: Record<Joint, number> = { legL: 24, legR: -24, armL: 16, armR: -16, head: 4, tail: 12 };
const STEP_S = 0.6;

const walkStyle = `<style>${Object.entries(SWING)
  .map(([j, a]) => `.${j}{animation:${j} ${STEP_S}s ease-in-out infinite}@keyframes ${j}{0%,100%{rotate:0deg}25%{rotate:${a}deg}75%{rotate:${-a}deg}}`)
  .join("")}.body{animation:bob ${STEP_S / 2}s ease-in-out infinite alternate}@keyframes bob{to{translate:0 -5px}}</style>`;

/* ───── Gestes joués une seule fois : l'attaque et la pioche ───── */

export const ATTACK_MS = 900;
export const DRAW_MS = 1600;
/** Remplacé à l'affichage par la couleur de la pioche. */
export const DECK = "DECK";

/** Images clés d'un geste : [instant en %, propriétés CSS]. */
type Keys = [number, string][];
const gesture = (ms: number, parts: Record<string, Keys>) =>
  `<style>${Object.entries(parts)
    .map(([name, keys]) => `.${name}{animation:${name} ${ms}ms ease-in-out both}@keyframes ${name}{${keys.map(([at, css]) => `${at}%{${css}}`).join("")}}`)
    .join("")}</style>`;

// L'arme (ou le bras) part en arrière puis s'abat vers l'avant, tout le corps suit.
const attackStyle = gesture(ATTACK_MS, {
  armR: [[0, "rotate:0deg"], [30, "rotate:45deg"], [55, "rotate:-105deg"], [75, "rotate:-95deg"], [100, "rotate:0deg"]],
  armL: [[0, "rotate:0deg"], [30, "rotate:-25deg"], [55, "rotate:55deg"], [100, "rotate:0deg"]],
  legL: [[0, "rotate:0deg"], [55, "rotate:28deg"], [100, "rotate:0deg"]],
  head: [[0, "rotate:0deg"], [30, "rotate:7deg"], [55, "rotate:-10deg"], [100, "rotate:0deg"]],
  lunge: [[0, "translate:0 0"], [30, "translate:8px 0"], [55, "translate:-9px 2px"], [75, "translate:-8px 1px"], [100, "translate:0 0"]],
  swoosh: [[0, "opacity:0"], [45, "opacity:0"], [55, "opacity:1"], [80, "opacity:1"], [100, "opacity:0"]],
});

// Le bras avant se lève, la carte sort et se retourne au-dessus de la main.
const drawStyle = gesture(DRAW_MS, {
  armL: [[0, "rotate:0deg"], [30, "rotate:115deg"], [85, "rotate:115deg"], [100, "rotate:0deg"]],
  head: [[0, "rotate:0deg"], [30, "rotate:-10deg"], [85, "rotate:-10deg"], [100, "rotate:0deg"]],
  lunge: [[0, "translate:0 0"], [30, "translate:0 -4px"], [45, "translate:0 0"], [100, "translate:0 0"]],
  card: [
    [0, "opacity:0;translate:14px 40px;scale:.2"], [30, "opacity:1;translate:0 0;scale:1 1"], [42, "scale:.1 1.05"],
    [55, "scale:1 1"], [85, "opacity:1;translate:0 -3px"], [100, "opacity:0;translate:0 -10px;scale:1 1"],
  ],
});

const swoosh = `<g class="swoosh">${line("M13 40Q1 62 9 90", 4, CREAM)}${line("M16 52Q11 64 15 76", 3, CREAM)}${line("M9 66l-7 0M9 97l-6 4M11 32l-6-5", 3, GOLD)}</g>`;
const card =
  `<g transform="translate(-1 -2)"><g class="card" style="transform-origin:13px 28px">${path("M2 8h22v34H2z", CREAM)}${path("M5 11h16v28H5z", DECK)}` +
  `${path("M13 18l2 5 5 2-5 2-2 6-2-6-5-2 5-2z", CREAM)}</g></g>`;

/** 100 × 150, proportions 2:3, pieds en bas. */
const svg = (inner: string) => `<svg viewBox="0 -16 100 150">${inner}</svg>`;

const base = oval(50, 119, 31, 8, PAWN);
const isLeg = (p: Piece) => typeof p !== "string" && (p[0] === "legL" || p[0] === "legR");

/** Les pièces en groupes animables : le corps d'un côté, chaque articulation autour de son pivot. */
const rig = (pieces: Piece[]) =>
  pieces.map((p) => {
    if (typeof p === "string") return `<g class="body">${p}</g>`;
    const [joint, x, y, art] = p;
    // La tête avance un peu : on voit de quel côté la figurine va.
    const inner = joint === "head" ? `<g transform="translate(-3 0)">${art}</g>` : art;
    const turning = `<g class="${joint}" style="transform-origin:${x}px ${y}px">${inner}</g>`;
    return isLeg(p) ? turning : `<g class="body">${turning}</g>`;
  }).join("");

export function puppet(pieces: Piece[]) {
  const still = pieces.map((p) => (typeof p === "string" ? p : p[3])).join("");
  const moving = rig(pieces);
  // Pendant un geste, tout le haut du corps s'avance d'un bloc ; le socle et les jambes restent au sol.
  const acting = (style: string, art: string, extra: string) => svg(`${style}${base}<g class="lunge">${art}</g>${extra}`);
  // Au moment de frapper, le bras armé passe devant le reste.
  const armed = (p: Piece) => (typeof p !== "string" && p[0] === "armR" ? 1 : 0);
  const striking = rig([...pieces].sort((a, b) => armed(a) - armed(b)));
  const ground = `<ellipse cx="50" cy="121" rx="24" ry="5" fill="#2b1a20" opacity=".28"/>`;
  return {
    figure: svg(base + still),
    walk: svg(`${walkStyle}${ground}<g transform="rotate(-5 50 110)">${moving}</g>`),
    attack: acting(attackStyle, striking, swoosh),
    draw: acting(drawStyle, moving, card),
  };
}

/* ───── Les dix personnages ───── */

const queen = () => {
  const skin = "#f2b990";
  const hair = "#8a3b1c";
  return puppet([
    ["legL", 40, 98, shoe(38, 117, hair, -1)],
    ["legR", 60, 98, shoe(62, 117, hair)],
    ["armL", 37, 74, limb("M36 76Q22 74 20 62", PAWN) + oval(19, 59, 5, 5, skin)],
    path("M37 66Q50 60 63 66L80 112Q50 124 20 112Z", PAWN) + shade("M58 66L80 112Q66 119 56 117Z") + line("M24 105q26 10 52 0", 3, CREAM),
    ["armR", 63, 74, limb("M63 75q12 6 3 16", PAWN) + oval(65, 93, 5, 5, skin)],
    ["head", 50, 62,
      path("M25 40Q18 66 30 68Q34 50 50 50Q66 50 70 68Q84 64 75 38Z", hair) + oval(50, 42, 23, 22, skin) +
      path("M27 39Q28 18 52 19Q74 20 74 40Q60 36 55 27Q45 40 27 39Z", hair) +
      line("M35 39q6-4 11 0M56 39q6-4 11 0", 2.8) + line("M38 41h5M59 41h5", 2.6) + path("M43 52q9 8 16-2q-8 3-16 2z", "#c4384c") +
      path("M33 24L29 4L42 13L51 1L59 13L73 5L68 24Q50 18 33 24Z", GOLD) + oval(51, 16, 3, 3, "#e5484d")],
  ]);
};

const wizard = () => {
  const skin = "#f6caa2";
  return puppet([
    ["legL", 40, 100, shoe(36, 116, "#6b4226", -1)],
    ["legR", 58, 100, shoe(60, 116, "#6b4226")],
    path("M36 64Q50 58 64 66L72 111Q50 118 28 111Z", PAWN) + shade("M57 63L72 111L58 114Z"),
    // Bâton et bras qui le tient.
    ["armR", 63, 73,
      line("M80 22L76 112", 9) + line("M80 22L76 112", 4, WOOD) + oval(81, 17, 8, 8, "#7fe3f2") + line("M93 8l4-4M94 20h5M82 4V0", 2.4) +
      limb("M63 73Q74 80 77 71", PAWN) + oval(77, 69, 5.5, 5.5, skin)],
    ["head", 50, 62,
      oval(49, 46, 19, 17, skin) + path("M29 50Q38 56 48 51Q58 57 68 48Q72 74 56 82Q54 96 42 101Q44 90 36 86Q24 72 29 50Z", CREAM) +
      line("M40 66q3 10 8 14M56 64q0 8-4 12", 2) + eye(41, 41, 5, -1.5) + eye(56, 41, 5, -1.5) + path("M45 46q4-4 8 0q3 7-4 8q-7-1-4-8z", "#e8a57c") +
      line("M32 33q7-6 13-1M52 32q7-5 13 1", 4.5, CREAM) +
      path("M27 32Q34 8 58 2Q74 0 80 14Q68 10 64 16L72 32Z", PAWN) + shade("M58 4Q72 1 80 14Q68 10 64 16L72 32L60 30Z") +
      path("M15 34Q48 22 84 32Q86 39 78 38Q48 31 21 40Q13 40 15 34Z", PAWN) + path("M46 11l3 6 7 1-5 4 1 7-6-4-6 4 1-7-5-4 7-1z", GOLD)],
    ["armL", 37, 74, limb("M36 74Q24 84 28 92", PAWN) + oval(29, 94, 5.5, 5.5, skin)],
  ]);
};

const pirate = () => {
  const skin = "#b5754a";
  return puppet([
    ["legR", 60, 96, line("M60 96L62 117", 10) + line("M60 96L62 117", 5, "#b57a45")],
    ["legL", 42, 96, limb("M42 96L38 112", "#453a5c", 9) + shoe(38, 116, "#3a2a22", -1)],
    ["armR", 66, 70,
      limb("M66 70Q84 66 84 48", PAWN) + line("M84 46V24", 7) + line("M84 46V24", 2.5, BLADE) +
      path("M84 26Q70 8 94 2Q90 14 96 22Q90 28 84 26Z", BLADE) + line("M76 46h16", 5) + oval(84, 50, 6, 6, skin)],
    path("M33 64Q50 58 68 66L66 98Q50 104 34 98Z", PAWN) + shade("M58 62L68 66L66 98L58 100Z") +
      path("M43 62h16l-3 34h-10z", CREAM) + line("M45 70h13M46 78h11M46 86h10", 3.4, "#d6453d") +
      path("M33 90q17 6 34 0v8q-17 6-34 0z", INK) + path("M45 91h11v9H45z", GOLD),
    ["armL", 36, 72, limb("M36 72Q22 78 24 90", PAWN) + line("M23 93q-9 6-4 12q6 3 7-4", 4, "#c7d0da")],
    ["head", 50, 62,
      oval(50, 45, 21, 19, skin) + line("M30 34L70 50", 3) + oval(61, 45, 7.5, 7, INK) + eye(40, 42, 6, -1.5) + line("M32 33q8-4 15 2", 3.6) +
      path("M37 54q13 3 25-3q-2 14-13 13q-10-1-12-10z", CREAM) + line("M45 55v7M53 54v8", 1.8) + oval(29, 53, 3.5, 3.5, GOLD) +
      path("M13 34Q6 16 26 17Q34 0 52 3Q70 1 76 18Q96 14 87 32Q70 22 50 25Q30 24 13 34Z", "#2e2640") +
      line("M18 29q14-8 32-7t32 5", 3.6, GOLD) + oval(51, 12, 5, 5, CREAM) + dot(49, 12, 1.3) + dot(53.5, 12, 1.3)],
  ]);
};

const astronaut = () =>
  puppet([
    path("M22 62h18v34H22z", PAWN) + line("M26 98l-4 8M34 98v9", 4, "#ff9a3c"),
    ["legL", 44, 94, limb("M44 94L36 108", CREAM, 10) + shoe(34, 116, PAWN, -1)],
    ["legR", 58, 94, limb("M58 94L64 108", CREAM, 10) + shoe(66, 116, PAWN)],
    path("M34 64Q52 56 68 66L66 96Q50 104 36 96Z", CREAM) + shade("M58 61L68 66L66 96L58 99Z", 0.16) +
      path("M42 74h18v12H42z", PAWN) + dot(47, 80, 2.2, "#e5484d") + dot(55, 80, 2.2, GOLD),
    ["armR", 66, 70, limb("M66 70Q84 66 82 50", CREAM, 9) + oval(82, 47, 6.5, 6.5, PAWN)],
    ["armL", 36, 72, limb("M36 72Q22 82 26 90", CREAM, 9) + oval(27, 92, 6.5, 6.5, PAWN)],
    ["head", 52, 62,
      oval(50, 38, 27, 26, CREAM) + oval(46, 39, 20, 18, "#31508f") + line("M32 33q4-9 13-10", 4, CREAM) + line("M58 49l3-4", 3, "#9fd0ff") +
      oval(76, 38, 4, 8, PAWN)],
  ]);

const robot = () => {
  const metal = "#b8c2cf";
  const joint = "#8591a3";
  return puppet([
    ["legL", 42, 96, limb("M42 96L36 108L40 115", joint) + shoe(40, 118, "#56606f", -1)],
    ["legR", 58, 96, limb("M58 96L66 106L62 115", joint) + shoe(62, 118, "#56606f")],
    ["armL", 34, 72, limb("M34 72L18 66L16 48", joint, 6) + line("M16 46q-10-3-7-13M16 46q10-3 8-13", 5)],
    ["armR", 66, 74, limb("M66 74L80 84L76 96", joint, 6) + line("M76 97q-7 3-5 11M76 97q8 2 7 11", 5)],
    path("M32 64h36l-4 34H36z", metal) + shade("M56 64h12l-4 34H54z") + path("M39 72h22v15H39z", PAWN) +
      line("M42 80h4l3-5 4 9 3-4h3", 2.2, CREAM),
    ["head", 50, 62,
      line("M50 24Q46 12 56 8") + oval(58, 8, 5, 5, "#ff5d52") + oval(23, 43, 4, 8, metal) + oval(79, 43, 4, 8, metal) +
      path("M25 27Q25 22 31 22L70 20Q76 20 76 26L78 56Q78 62 72 62L31 63Q25 63 25 57Z", PAWN) +
      shade("M62 21L70 20Q76 20 76 26L78 56Q78 62 72 62L64 62Z") + path("M29 30h38l1 24H30z", INK) +
      `<g fill="#8ff5e4"><circle cx="39" cy="39" r="5.5"/><circle cx="58" cy="38" r="3.5"/></g>` +
      line("M38 49l4-2 4 2 4-2 4 2 4-2", 2.2, "#8ff5e4")],
  ]);
};

const knight = () =>
  puppet([
    ["legL", 42, 96, limb("M42 96L39 112", STEEL, 9) + shoe(40, 118, "#7d899b", -1)],
    ["legR", 59, 96, limb("M59 96L62 112", STEEL, 9) + shoe(62, 118, "#7d899b")],
    ["armR", 64, 68,
      line("M78 76L92 30", 9) + line("M78 76L92 30", 4, "#eef3f8") + line("M71 72l16 6", 5) +
      limb("M64 68Q76 70 78 76", STEEL) + oval(78, 77, 6, 6, STEEL)],
    path("M34 62Q50 56 66 62L68 100Q50 108 32 100Z", PAWN) + shade("M57 60L66 62L68 100L57 104Z") + line("M50 66v30M40 76h20", 5, CREAM),
    ["head", 50, 62,
      path("M52 16Q46-2 22 6Q32 9 28 16Q16 16 18 28Q34 14 52 22Z", PAWN) + path("M27 40Q27 14 51 14Q75 14 75 40L74 58Q51 68 28 58Z", STEEL) +
      shade("M62 17Q76 24 75 40L74 58L62 62Z") + path("M29 34q18-6 38 0l-1 11q-18 5-36 0z", INK) +
      `<g fill="${CREAM}"><ellipse cx="41" cy="40" rx="3" ry="3.5"/><ellipse cx="56" cy="40" rx="3" ry="3.5"/></g>` +
      line("M48 15v17M48 47v15", 2.6) + line("M35 52h1M35 57h1M62 52h1M62 57h1", 3)],
    ["armL", 34, 70, path("M9 68Q20 68 26 61Q32 68 44 68Q44 94 26 105Q8 94 9 68Z", PAWN) + line("M26 68v30M16 80h20", 4.5, CREAM)],
  ]);

const viking = () => {
  const skin = "#f6caa2";
  const beard = "#e07b32";
  return puppet([
    ["legL", 40, 98, limb("M40 98L37 112", "#6d4a34", 10) + shoe(38, 118, "#4a3426", -1)],
    ["legR", 61, 98, limb("M61 98L64 112", "#6d4a34", 10) + shoe(62, 118, "#4a3426")],
    ["armR", 68, 68,
      line("M80 92L86 34", 9) + line("M80 92L86 34", 4, WOOD) + path("M85 36Q70 24 74 44Q78 52 85 48Z", BLADE) +
      path("M87 34Q102 30 98 50Q92 54 87 48Z", BLADE) + limb("M68 68Q84 74 80 84", skin, 9) + oval(80, 84, 6.5, 6.5, skin)],
    path("M28 62Q50 52 72 62L70 101Q50 108 30 101Z", PAWN) + shade("M60 58L72 62L70 101L60 104Z"),
    ["armL", 32, 68, limb("M32 68Q16 76 24 90", skin, 9) + oval(25, 92, 6.5, 6.5, skin)],
    ["head", 50, 62,
      path("M27 62q23-10 46 0l3 10-9-2-4 7-7-5-6 6-6-6-7 5-4-7-9 2z", "#a98665") + oval(50, 42, 20, 17, skin) +
      eye(42, 38, 4.5, -1.5) + eye(58, 38, 4.5, -1.5) + line("M33 30l13 4M67 30l-13 4", 4) +
      path("M28 45Q40 54 50 46Q60 54 72 45Q76 64 64 66L68 80L57 74L50 90L43 74L32 80L36 66Q24 64 28 45Z", beard) +
      path("M41 47q9-7 18 0q4 7-3 8l-6-4-6 4q-7-1-3-8z", beard) + oval(50, 45, 5, 4.5, "#e8a57c") +
      path("M30 22Q8 26 8 2Q14 0 17 5Q18 15 33 13Z", CREAM) + path("M70 22Q92 26 92 2Q86 0 83 5Q82 15 67 13Z", CREAM) +
      path("M27 30Q27 6 50 6T73 30Z", STEEL) + path("M25 25h50v7H25z", PAWN) + path("M46 6h8v26h-8z", PAWN)],
  ]);
};

const ninja = () => {
  const suit = "#3d3654";
  return puppet([
    line("M24 30L84 90", 8) + line("M24 30L84 90", 3, STEEL) + line("M22 28l10 10", 9) + line("M23 29l8 8", 4, PAWN),
    ["legL", 44, 92, limb("M44 92L30 100L28 112", suit, 10) + shoe(29, 118, INK, -1)],
    ["legR", 58, 92, limb("M58 92L68 98L70 112", suit, 10) + shoe(69, 118, INK)],
    path("M36 62Q52 56 68 66L62 96Q48 100 38 92Z", suit) + line("M40 66L62 88M62 68L40 86", 2.6) +
      path("M37 86q13 6 27 2l-2 9q-13 4-24-2z", PAWN),
    ["armL", 40, 70,
      limb("M40 70Q22 74 22 62", suit, 8) + oval(22, 59, 6, 6, suit) + path("M22 45l3 8 8 3-8 3-3 8-3-8-8-3 8-3z", BLADE)],
    ["armR", 64, 70, limb("M64 70Q78 76 72 86", suit, 8) + oval(70, 88, 6, 6, suit)],
    ["head", 52, 60,
      path("M74 34Q92 22 98 30Q90 32 92 38Q84 36 76 42Z", PAWN) + path("M74 40Q90 44 90 56Q84 50 74 48Z", PAWN) +
      oval(52, 40, 24, 22, suit) + path("M30 36q20-7 42 0q2 9-2 13q-20 4-38 0q-4-5-2-13z", "#e8ab7c") +
      eye(41, 43, 4.5, -2) + eye(58, 43, 4.5, -2) + path("M32 37l15 3v4l-15-3zM67 37l-15 3v4l15-3z", INK) +
      path("M29 28q23-9 47 0l1 8q-24-7-49 0z", PAWN)],
  ]);
};

const cat = () =>
  puppet([
    ["tail", 64, 98, limb("M66 100Q90 106 86 84Q82 70 92 62", PAWN, 8)],
    ["legL", 43, 94, limb("M43 96L40 113", PAWN, 9) + oval(37, 115, 9, 5, CREAM)],
    ["legR", 57, 94, limb("M57 96L58 113", PAWN, 9) + oval(54, 115, 9, 5, CREAM)],
    path("M38 66Q50 60 62 66L68 98Q50 110 32 98Z", PAWN) + oval(50, 85, 10, 13, CREAM),
    ["armL", 38, 74, limb("M38 73Q29 80 31 90", PAWN, 8) + oval(31, 92, 6, 6, CREAM)],
    ["armR", 62, 73, limb("M62 73Q71 80 69 90", PAWN, 8) + oval(69, 92, 6, 6, CREAM)],
    ["head", 50, 62,
      path("M27 34L18 4Q22 0 27 4L45 18Z", PAWN) + path("M73 34L84 5Q80 1 75 5L56 18Z", PAWN) +
      path("M25 11l4 16 9-7z", "#f59ab0") + path("M77 11l-4 16-9-7z", "#f59ab0") +
      path("M50 15Q76 15 78 40L86 46L76 49Q70 66 50 66Q30 66 24 49L14 46L22 40Q24 15 50 15Z", PAWN) + line("M46 17l1 9M54 17l-1 9", 3) +
      // Le museau et les yeux un peu décalés : le chat regarde du côté opposé à sa queue.
      eye(33, 36, 7, -2.5) + eye(55, 36, 7, -2.5) + oval(46, 52, 13, 9, CREAM) + path("M42 46h8l-4 5z", "#e8637f") +
      line("M46 51v3q-4 5-8 0M46 54q4 5 8 0", 2.4) + line("M28 50l-16 2M29 55l-13 7M66 50l16 2M65 55l13 7", 2)],
    path("M35 64q15 6 30 0v6q-15 6-30 0z", "#e5484d") + oval(50, 73, 4.5, 4.5, GOLD),
  ]);

const chef = () => {
  const skin = "#80503a";
  return puppet([
    ["legL", 42, 98, limb("M42 98L39 112", "#453a5c", 10) + shoe(38, 118, INK, -1)],
    ["legR", 59, 98, limb("M59 98L62 112", "#453a5c", 10) + shoe(62, 118, INK)],
    ["armR", 66, 74,
      limb("M66 74Q82 76 82 62", CREAM, 9) + line("M82 62L80 36", 8) + line("M82 62L80 36", 3.5, "#c58a50") +
      oval(79, 29, 8, 10, "#c58a50") + oval(82, 63, 6, 6, skin)],
    path("M31 62Q50 54 69 62Q78 92 66 102Q50 108 34 102Q22 92 31 62Z", CREAM) + path("M34 80h32l2 22q-18 8-36 0z", PAWN) +
      line("M46 66v1M46 73v1M56 66v1M56 73v1", 3.5),
    ["armL", 34, 70, limb("M34 70Q20 78 30 88", CREAM, 9) + oval(32, 89, 6, 6, skin)],
    ["head", 50, 62,
      oval(50, 45, 20, 18, skin) + line("M36 37q5-4 10 0M55 37q5-4 10 0", 3) + line("M38 42q3 3 7 0M56 42q3 3 7 0", 2.8) +
      oval(50, 50, 6, 5, "#9a6448") + path("M50 53q-7-4-13 1q-5 3-8-2q0 13 12 9q6-1 9-5q3 4 9 5q12 4 12-9q-3 5-8 2q-6-5-13-1z", INK) +
      path("M32 30Q16 28 20 14Q26 4 37 10Q42-2 56 3Q66 4 66 11Q80 6 83 17Q86 30 69 30Z", CREAM) + path("M31 26q19-6 39 0v8q-20-5-39 0z", PAWN)],
  ]);
};

export const FIGURES = {
  reine: queen(), magicien: wizard(), pirate: pirate(), astronaute: astronaut(), robot: robot(),
  chevalier: knight(), viking: viking(), ninja: ninja(), chat: cat(), cuistot: chef(),
};

/** Figurine neutre d'un thème qui ne donne qu'une silhouette (`icon`) : l'écran la pose sur son ventre. */
export const PLAIN_FIGURE = puppet([
  ["legL", 42, 96, limb("M42 96L39 112", PAWN, 10) + shoe(40, 118, INK, -1)],
  ["legR", 59, 96, limb("M59 96L62 112", PAWN, 10) + shoe(62, 118, INK)],
  path("M32 62Q50 54 68 62L70 101Q50 108 30 101Z", PAWN),
  ["head", 50, 62, oval(50, 40, 22, 21, PAWN) + eye(41, 38, 5, -1.5) + eye(57, 38, 5, -1.5)],
]);
