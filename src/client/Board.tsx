import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, Fragment } from "react";
import type { Action, BoardDecor, CampKind, CardView, GameEvent, GameStats, GameView, PlayerStats, PlayerView } from "../shared/types";
import { amountFor, powersOf, type ActivePower, type PowerConfig, type PowerOffer } from "../shared/powers";
import type { TextKey } from "../shared/texts";
import { send } from "./socket";
import { Avatar } from "./Lobby";
import { GameMenu } from "./GameMenu";
import { Icon, safeUrl, useTheme } from "./theme";
import { Figurine, Pawn, PawnDot, PawnTag } from "./Pawn";
import { D4, D6 } from "./Dice3D";
import { playSound } from "./sound";
import { DealOverlay } from "./Deal";
import { DeckPiles } from "./DeckPiles";
import { BoardTop, WingLink } from "./BoardDecor";
import { RevealAnimation } from "./Reveal";
import { StepQueue, type Step } from "./stepQueue";
import { OkButton } from "./OkButton";
import { hasOk, PACE, paceOf, rankOf } from "../shared/pace";
import { campGoal, maxStartHp } from "../shared/config";
import { attackBase, moveTotal } from "../shared/dice";
import { useTapTip } from "./tapTip";
import { ATTACK_MS, DRAW_MS } from "../shared/figures";

/** Mode révélation : le trait d'un joueur ne compte qu'une fois qu'il s'est révélé. */
const traitAwake = (view: GameView, p: PlayerView) => !view.settings.revealMode || p.revealed || view.phase === "over";

interface Props {
  view: GameView;
  onError: (e: string) => void;
  onLeave: () => void;
}

/** Geste en cours d'une figurine. */
type Gesture =
  | { kind: "attack"; key: number; target: string }
  | { kind: "draw"; key: number; deck: string };

interface Float { id: number; player: string; kind: "damage" | "heal"; amount: number }
/** Dés affichés : somme pour un déplacement, écart (et dégâts réels) pour une attaque. */
type DiceState =
  | { kind: "move"; d6: number; d4: number; rolling: boolean }
  | { kind: "attack"; d6: number; d4: number; amount: number; rolling: boolean };
/** L'action en cours, mise en avant en tête du journal, une à la fois. */
type Announce = { key: number; ms: number; ok: boolean } & (
  | { kind: "attack"; player: string; target: string; amount: number; d6: number; d4: number }
  | { kind: "say"; text: string }
  | { kind: "turn"; player: string }
);


const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Transforme les événements du serveur en effets visuels éphémères. */
function useEffects(view: GameView) {
  const last = useRef<number | null>(null);
  const [floats, setFloats] = useState<Float[]>([]);
  const [hit, setHit] = useState<Record<string, number>>({});
  const [healed, setHealed] = useState<Record<string, number>>({});
  const [arrive, setArrive] = useState<Record<string, number>>({});
  const [flashRoom, setFlashRoom] = useState<string | null>(null);
  const [dice, setDice] = useState<DiceState | null>(null);
  const [drawn, setDrawn] = useState<{ key: number; deck: string; card: CardView | null } | null>(null);
  const [reveal, setReveal] = useState<{ key: number; player: string; camp: CampKind; ko: boolean } | null>(null);
  const [banner, setBanner] = useState<number | null>(null);
  const [announce, setAnnounce] = useState<Announce | null>(null);
  /** Partie déjà finie à l'arrivée : l'écran de fin s'affiche tout de suite. */
  const [overShown, setOverShown] = useState(view.phase === "over");
  /** Une annonce est en cours : les actions attendent qu'elle soit passée. */
  const [busy, setBusy] = useState(false);
  const [queue] = useState(() => new StepQueue(setBusy));
  /** Joueurs tout juste révélés : leur place sur le plateau brille un moment. */
  const [revealedFx, setRevealedFx] = useState<Record<string, number>>({});
  /** Pions en train de marcher d'une pièce à l'autre. */
  const [walks, setWalks] = useState<Walk[]>([]);
  /** Dernier KO montré à l'écran (ceux d'avant l'arrivée comptent comme montrés). */
  const [koShown, setKoShown] = useState(() => view.events.at(-1)?.seq ?? 0);
  /** Pions retenus dans leur ancienne pièce tant que leur déplacement n'a pas été montré. */
  const [held, setHeld] = useState<Record<string, { room: string; seq: number }>>({});
  /** Dernière pièce connue de chaque joueur : point de départ de sa prochaine marche. */
  const lastRoom = useRef<Record<string, string | null>>({});
  const timers = useRef<number[]>([]);
  const [gestures, setGestures] = useState<Record<string, Gesture>>({});

  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    queue.clear();
  }, [queue]);

  useEffect(() => {
    const later = (fn: () => void, ms: number) =>
      timers.current.push(window.setTimeout(fn, ms));
    const evs = view.events;
    const rooms = lastRoom.current;
    lastRoom.current = Object.fromEntries(view.players.map((p) => [p.id, p.room]));
    if (last.current === null) {
      last.current = evs.at(-1)?.seq ?? 0;
      const roll = [...evs].reverse().find((e) => e.kind === "roll" || e.kind === "attack");
      if (roll && view.lastRoll) {
        if (roll.kind === "roll") setDice({ kind: "move", d6: roll.d6, d4: roll.d4, rolling: false });
        else if (roll.kind === "attack") setDice({ kind: "attack", d6: roll.d6, d4: roll.d4, amount: roll.amount, rolling: false });
      }
      return;
    }
    const fresh = evs.filter((e) => e.seq > last.current!);
    if (!fresh.length) return;
    last.current = fresh.at(-1)!.seq;

    const without = <T,>(m: Record<string, T>, k: string) => Object.fromEntries(Object.entries(m).filter(([x]) => x !== k)) as Record<string, T>;
    const gesture = (player: string, g: Gesture, ms: number) => {
      if (reduced()) return;
      setGestures((m) => ({ ...m, [player]: g }));
      later(() => setGestures((m) => (m[player]?.key === g.key ? without(m, player) : m)), ms);
    };
    /** Dégâts ou soin : le chiffre s'envole au-dessus du joueur. */
    const wound = (e: Extract<GameEvent, { kind: "damage" | "heal" }>) => {
      setFloats((fs) => [...fs, { id: e.seq, player: e.player, kind: e.kind, amount: e.amount }]);
      playSound(e.kind);
      (e.kind === "damage" ? setHit : setHealed)((h) => ({ ...h, [e.player]: e.seq }));
      later(() => setFloats((fs) => fs.filter((x) => x.id !== e.seq)), 1400);
    };
    const announcing = (a: Announce, start?: () => void): Step => ({
      seq: a.key,
      ms: a.ms,
      start: () => {
        setAnnounce(a);
        start?.();
      },
      end: () => setAnnounce((x) => (x?.key === a.key ? null : x)),
    });
    /** Les dégâts d'une attaque tombent pendant l'annonce « A attaque B ». */
    const struck = new Set<number>();

    const toStep = (e: GameEvent, i: number): Step | null => {
      const ms = paceOf(e, view.you);
      const ok = hasOk(e);
      switch (e.kind) {
        case "roll":
          // On retire les dés précédents pour ne pas afficher un ancien total en attendant son tour.
          setDice(null);
          return {
            seq: e.seq,
            ms,
            start: () => {
              setDice({ kind: "move", d6: e.d6, d4: e.d4, rolling: true });
              playSound("roll");
              later(() => setDice({ kind: "move", d6: e.d6, d4: e.d4, rolling: false }), 950);
            },
          };
        case "move": {
          const from = rooms[e.player] ?? null;
          rooms[e.player] = e.room;
          const walk = from && from !== e.room && !reduced();
          // Le pion reste dans son ancienne pièce jusqu'au moment de montrer son déplacement.
          if (walk) setHeld((h) => ({ ...h, [e.player]: { room: from!, seq: e.seq } }));
          return {
            seq: e.seq,
            ms,
            start: () => {
              if (walk) {
                // Un déplacement suivant déjà en attente garde sa propre retenue.
                setHeld((h) => (h[e.player]?.seq === e.seq ? without(h, e.player) : h));
                setWalks((ws) => [...ws.filter((w) => w.player !== e.player), { key: e.seq, player: e.player, from: from!, to: e.room }]);
              } else setArrive((a) => ({ ...a, [e.player]: e.seq }));
              setFlashRoom(e.room);
              playSound("move");
              later(() => setFlashRoom(null), 1000);
            },
          };
        }
        case "draw":
          return {
            seq: e.seq,
            ms,
            start: () => {
              gesture(e.player, { kind: "draw", key: e.seq, deck: e.deck }, DRAW_MS);
              setDrawn({ key: e.seq, deck: e.deck, card: e.card });
              playSound("draw");
            },
            end: () => setDrawn((d) => (d?.key === e.seq ? null : d)),
          };
        case "attack": {
          const hits: Extract<GameEvent, { kind: "damage" }>[] = [];
          for (const next of fresh.slice(i + 1)) {
            if (next.kind !== "damage" || next.player !== e.target) break;
            hits.push(next);
            struck.add(next.seq);
          }
          return announcing({ key: e.seq, ms, ok, kind: "attack", player: e.player, target: e.target, amount: e.amount, d6: e.d6, d4: e.d4 }, () => {
            playSound("attack");
            // Les dés d'attaque remplacent ceux du déplacement, avec l'écart et non la somme.
            setDice({ kind: "attack", d6: e.d6, d4: e.d4, amount: e.amount, rolling: false });
            // Le coup part pour tomber au moment où la cible encaisse.
            later(() => gesture(e.player, { kind: "attack", key: e.seq, target: e.target }, ATTACK_MS), Math.max(0, PACE.attackHit - ATTACK_MS / 2));
            later(() => {
              setHit((h) => ({ ...h, [e.target]: e.seq }));
              hits.forEach(wound);
            }, PACE.attackHit);
          });
        }
        case "say":
          return announcing({ key: e.seq, ms, ok, kind: "say", text: e.text });
        case "damage":
        case "heal":
          return struck.has(e.seq) ? null : { seq: e.seq, ms, start: () => wound(e) };
        case "reveal":
        case "ko": {
          let shown = false;
          return {
            seq: e.seq,
            ms,
            ...rankOf(e),
            start: () => {
              shown = true;
              if (e.kind === "ko") setKoShown(e.seq);
              setReveal({ key: e.seq, player: e.player, camp: e.camp, ko: e.kind === "ko" });
              playSound("draw");
              // Le son de révélation tombe pile au retournement de la carte.
              later(() => playSound(e.kind), 1100);
            },
            end: () => {
              if (!shown) return;
              setReveal((r) => (r?.key === e.seq ? null : r));
              setRevealedFx((m) => ({ ...m, [e.player]: e.seq }));
              later(() => setRevealedFx((m) => (m[e.player] === e.seq ? without(m, e.player) : m)), 3000);
            },
          };
        }
        case "win":
          return {
            seq: e.seq,
            ms,
            // L'écran de fin attend que la dernière action (attaque, KO…) ait été montrée.
            start: () => {
              setOverShown(true);
              later(() => playSound("win"), 300);
            },
          };
        case "turn":
          if (e.player !== view.you) return announcing({ key: e.seq, ms, ok, kind: "turn", player: e.player });
          return {
            seq: e.seq,
            ms,
            start: () => {
              setBanner(e.seq);
              playSound("turn");
            },
            end: () => setBanner((b) => (b === e.seq ? null : b)),
          };
        default:
          return null;
      }
    };
    queue.push(fresh.map(toStep).filter((s) => s !== null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.events, view.you, view.lastRoll]);

  // Après l'ajout des nouvelles étapes : une annonce validée par tous peut arriver dans le même état.
  // Un spectateur ne clique pas : son écran garde son rythme au lieu de sauter ce qu'il n'a pas vu.
  useEffect(() => {
    if (!view.spectator) queue.skip(view.skipped);
  }, [queue, view.skipped, view.spectator]);

  const endWalk = useCallback((w: Walk) => {
    setWalks((ws) => ws.filter((x) => x.key !== w.key));
    setArrive((a) => ({ ...a, [w.player]: w.key }));
  }, []);

  // Pions encore debout à l'écran : leur KO est arrivé mais son tour n'est pas venu. Calculé au rendu,
  // et non dans l'effet, pour que le pion ne disparaisse pas même le temps d'une image.
  const standing = new Set(view.events.flatMap((e) => (e.kind === "ko" && e.seq > koShown ? [e.player] : [])));
  // Dès l'arrivée d'un événement, avant même sa mise en file.
  const pending = busy || (last.current !== null && (view.events.at(-1)?.seq ?? 0) > last.current);
  return { pending, standing, gestures, walks, held, endWalk, floats, hit, healed, arrive, flashRoom, dice, drawn, reveal, banner, announce, overShown, revealedFx, dismiss: (seq: number) => queue.skip([seq]) };
}

export function Board({ view, onError, onLeave }: Props) {
  const { t, pawn: pawnOf, campColor, deckColor, icon } = useTheme();
  const cfg = view.config;
  const decor: BoardDecor = cfg.theme?.board ?? {};
  const fx = useEffects(view);
  // Un spectateur est traité comme un joueur hors jeu, sans aucun secret.
  const me: PlayerView = view.players.find((p) => p.id === view.you) ?? {
    id: view.you, name: "", characterId: null, pawnId: "", connected: true, bot: false, isHost: false, hp: 0, maxHp: 0, kept: [], damage: 0, room: null,
    ko: true, revealed: true, camp: null, objectiveId: null, items: [], hasPlayed: true, away: false, notArrived: false, shielded: false,
  };
  const current = view.players.find((p) => p.id === view.current);
  const myTurn = view.current === me.id && !me.ko && view.phase !== "over";
  // On ne joue pas par-dessus une annonce : les actions de son tour attendent qu'elle soit passée.
  const canAct = myTurn && !fx.pending;
  // Un choix peut être demandé à quelqu'un d'autre que le joueur actif : il a alors la main sur le panneau.
  const mine = myTurn || !!view.decision;
  const charOf = (p?: PlayerView) => cfg.characters.find((c) => c.id === p?.characterId);
  const label = (p?: PlayerView) => (p ? charOf(p)?.name ?? p.name : "");
  /** Les joueurs tels que le plateau les montre : un KO n'y paraît qu'après l'attaque qui le cause. */
  const shownPlayers = view.players.map((p) => (fx.standing.has(p.id) ? { ...p, ko: false } : p));
  const shownMe = shownPlayers.find((p) => p.id === me.id) ?? me;
  const roomOf = (id: string | null) => cfg.rooms.find((r) => r.id === id);
  const wingIdx = (room: string | null) => view.wings.findIndex((w) => room !== null && w.includes(room));
  /** Étiquette sous la figurine : « Toi », sinon le personnage s'il est connu, sinon le pseudo. L'article saute, faute de place. */
  const tagOf = (p: PlayerView) => (p.id === me.id ? t("youTag") : label(p).replace(/^(le |la |les |l['’])/i, ""));
  const deckName = (id: string) => cfg.decks.find((d) => d.id === id)?.name ?? id;

  const act = async (a: Action) => {
    const r = await send("act", a);
    if (!r.ok) onError(r.error);
  };

  const others = view.players.filter((p) => !p.ko && p.id !== me.id);
  const attackable = others.filter((p) => view.attackable.includes(p.id));
  // Piste des dégâts : tout le monde part de 0 et avance à chaque coup encaissé. Elle ne dit rien du
  // personnage (ses PV max restent secrets), et la dernière case est le KO.
  const trackTop = Math.max(...cfg.characters.map((c) => maxStartHp(c.hp) - 1), ...view.players.map((p) => p.damage), 1);

  // Ciblage en cours lancé depuis le panneau (espionnage, vol d'objet). Remis à zéro à chaque étape.
  // Le mode est rattaché à l'étape où il a été choisi : il disparaît dès qu'elle change, sans attendre un effet.
  const stepKey = `${view.current}-${view.phase}-${view.deciding ?? ""}`;
  const [pickState, setPickState] = useState<{ step: string; mode: PickMode }>({ step: "", mode: null });
  const stale = !view.offers.some((o) => o.index === pickState.mode);
  const pickMode: PickMode = pickState.step !== stepKey || stale ? null : pickState.mode;
  const setPickMode = (mode: PickMode) => setPickState({ step: stepKey, mode });
  const pick = view.decision
    ? (fx.pending ? null : decisionPick(view, label, act))
    : canAct && !view.deciding ? playerPick(view, me, others, attackable, pickMode, label, t, act, () => setPickMode(null)) : null;
  const pickable = (p: PlayerView) => !!pick && pick.ids.includes(p.id);
  // Étape « Tu as fait 7 » : les pièces du plateau se cliquent directement.
  const roomPickable = (rid: string) => canAct && !view.deciding && view.phase === "chooseRoom" && rid !== me.room;
  const chooseRoom = (rid: string) => act({ type: "chooseRoom", room: rid });

  // Panneau d'actions en bas de l'écran (téléphone) : repliable, et la page lui laisse la place qu'il occupe.
  const [fold, setFold] = useState({ step: "", folded: false });
  const sheetFolded = fold.step === stepKey && fold.folded;
  const sheetRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = sheetRef.current;
    const root = document.documentElement;
    if (!el || !mine) return void root.style.removeProperty("--sheet-h");
    const update = () => {
      const fixed = getComputedStyle(el).position === "fixed";
      root.style.setProperty("--sheet-h", fixed ? `${Math.ceil(el.getBoundingClientRect().height) + 8}px` : "0px");
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty("--sheet-h");
    };
  }, [mine, stepKey]);

  /** Pièce où le pion s'affiche : l'ancienne tant que son déplacement n'a pas été montré. */
  const shownRoom = (p: PlayerView) => fx.held[p.id]?.room ?? p.room;
  const walking = (id: string) => fx.walks.some((w) => w.player === id);
  const floorsRef = useRef<HTMLDivElement>(null);

  /** La cible est-elle à droite de l'attaquant ? Même pièce : d'après leur rang dans la pièce. */
  const toTheRight = (from: PlayerView, id: string) => {
    const to = view.players.find((p) => p.id === id);
    if (!to) return false;
    const order = view.wings.flatMap((w) => w);
    const rank = (p: PlayerView) => order.indexOf(shownRoom(p) ?? "") * 100 + view.players.findIndex((x) => x.id === p.id);
    return rank(to) > rank(from);
  };

  const pawn = (p: PlayerView) => {
    const gesture = fx.gestures[p.id];
    const look = pawnOf(p.pawnId);
    const acting = gesture && look.gesture(gesture.kind, gesture.key, gesture.kind === "draw" ? deckColor(gesture.deck) : undefined);
    // Les images de geste regardent à gauche : on les retourne si la cible est de l'autre côté.
    const flip = !!acting && gesture?.kind === "attack" && toTheRight(p, gesture.target);
    const target = pickable(p);
    const name = charOf(p) ? `${label(p)} (${p.name})` : p.name;
    // Toujours un bouton (désactivé hors ciblage) : changer de balise remonterait le pion et rejouerait ses animations.
    return (
      <button
        type="button"
        disabled={!target}
        key={`${p.id}-${fx.arrive[p.id] ?? 0}-${fx.hit[p.id] ?? 0}`}
        data-pawn={p.id}
        title={target ? pick!.verb(p) : name}
        aria-label={target ? pick!.verb(p) : name}
        className={`piece ${p.id === view.current ? "piece--active" : ""} ${fx.arrive[p.id] ? "piece--arrive" : ""} ${fx.hit[p.id] ? "piece--hit" : ""} ${target ? `piece--target ${pick!.danger ? "piece--danger" : ""}` : ""} ${walking(p.id) ? "piece--walking" : ""}`}
        onClick={target ? (e) => (e.stopPropagation(), pick!.run(p)) : undefined}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <span className={flip ? "piece-art piece-art--flip" : "piece-art"}>
          <Figurine look={look} acting={acting} />
        </span>
        <PawnTag color={look.color} name={tagOf(p)} />
        {fx.hit[p.id] && <span className="impact" />}
      </button>
    );
  };

  // Mode révélation : animation de distribution au lancement (reprise au bon endroit après un rechargement).
  const [dealing, setDealing] = useState(() => (view.dealRemainingMs ?? 0) > 0);

  // Échap ferme la révélation.
  useEffect(() => {
    const key = fx.reveal?.key;
    if (key === undefined || !view.spectator) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && fx.dismiss(key);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fx.reveal, fx.dismiss, view.spectator]);

  // Les autres joueurs, autour de la table, dans l'ordre du tour (tout le monde pour un spectateur).
  const seats = view.order.map((id) => shownPlayers.find((x) => x.id === id)!).filter((p) => p && p.id !== me.id);

  return (
    <div className="game">
      <div className="game-head">
        <section className="seats" aria-label={t("otherPlayers")}>
          {seats.map((p) => (
            <Seat key={`${p.id}-${fx.hit[p.id] ?? 0}-${fx.healed[p.id] ?? 0}`} view={view} p={p} label={label} pick={pickable(p) ? pick : null}
              floats={fx.floats.filter((f) => f.player === p.id)} hit={!!fx.hit[p.id]} healed={!!fx.healed[p.id]} revealedFx={!!fx.revealedFx[p.id]} />
          ))}
        </section>
        <div className="game-tools">
          <GameMenu name={cfg.name} code={view.code} onLeave={onLeave} />
          {view.phase !== "over" && view.turnRemainingMs !== null && (
            <TurnClock ms={view.turnRemainingMs} frozen={view.waitingFor.length > 0 || view.decisionRemainingMs !== null} mine={myTurn} />
          )}
        </div>
      </div>

      <div className="layout">
        <div className="main-col">
          <div className={`board ${decor.top === "snowyRoof" ? "board--snow" : ""}`}>
            <div className="board-top">
              <div className="house">
                <BoardTop decor={decor} />
                <div className={`floors ${decor.floor === "planks" ? "floors--planks" : ""}`} ref={floorsRef}>
                  {view.wings.map((wing, wi) => (
                    <div key={wi} className={`floor floor--${decor.walls?.[wi] ?? "plain"} ${wingIdx(me.room) === wi && !shownMe.ko ? "floor--mine" : ""}`}>
                      <div className="floor-name"><span>{cfg.wings?.[wi] ?? `${wi + 1}`}</span></div>
                      {wing.map((rid) => {
                        const r = roomOf(rid)!;
                        const deck = r.effect.type === "draw" ? r.effect.deck : null;
                        const clickable = roomPickable(rid);
                        const img = safeUrl(r.image);
                        return (
                          <div
                            key={rid}
                            data-room={rid}
                            className={`room ${me.room === rid ? "room--here" : ""} ${fx.flashRoom === rid ? "room--flash" : ""} ${clickable ? "room--pick" : ""}`}
                            {...(clickable && {
                              role: "button",
                              tabIndex: 0,
                              "aria-label": t("goTo", { room: r.name }),
                              title: t("goTo", { room: r.name }),
                              onClick: () => chooseRoom(rid),
                              onKeyDown: (e: React.KeyboardEvent) =>
                                e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), chooseRoom(rid)),
                            })}
                          >
                            <div className="room-body">
                              {img && <img className="room-art" src={img} alt="" />}
                              <div className="room-text">
                                <div className="room-top">
                                  <h5>{r.name}</h5>
                                  <span className="room-dice" aria-label={t("diceToRoom", { dice: r.dice.join(", ") })}>{r.dice.join("–")}</span>
                                </div>
                                <p>{r.text}</p>
                                {deck && (
                                  <span className="room-deck" style={{ background: deckColor(deck) }}>
                                    <Icon src={icon("decks", deck)} size={12} />
                                    {deckName(deck)}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="room-floor">{shownPlayers.filter((p) => shownRoom(p) === rid && !p.ko).map(pawn)}</div>
                          </div>
                        );
                      })}
                      <WingLink wing={wi} kind={decor.links} />
                    </div>
                  ))}
                  {fx.walks.map((w) => {
                    const p = view.players.find((x) => x.id === w.player);
                    return p && <Walker key={w.key} walk={w} area={floorsRef} wingOf={wingIdx} pawnId={p.pawnId} name={tagOf(p)} onDone={fx.endWalk} />;
                  })}
                </div>
              </div>
              <DeckPiles config={cfg} counts={view.deckCounts} drawn={fx.drawn} />
            </div>

            <div className="track" style={{ gridTemplateColumns: `repeat(${trackTop + 2}, 1fr)` }} aria-label={t("damageTrack")}>
              {Array.from({ length: trackTop + 2 }, (_, d) => {
                const ko = d === trackTop + 1;
                const here = shownPlayers.filter((p) => (ko ? p.ko : !p.ko && Math.min(p.damage, trackTop) === d));
                return (
                  <div key={d} className={`track-cell ${ko ? "track-cell--ko" : ""}`}>
                    <b>{ko ? t("ko") : d}</b>
                    <span className="track-pawns">
                      {here.map((p) => (
                        <PawnDot key={p.id} id={p.pawnId} label={`${label(p)} : ${t("damageTaken", { n: p.damage })}`} />
                      ))}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {view.spectator ? (
            <section className="panel">
              <span className="label">{t("youWatch")}</span>
              {view.spectators.length > 0 && <span className="muted small">{t("spectatorsList", { names: view.spectators.join(", ") })}</span>}
            </section>
          ) : (
            <MyCard key={`${fx.hit[me.id] ?? 0}-${fx.healed[me.id] ?? 0}`} view={view} me={shownMe} floats={fx.floats.filter((f) => f.player === me.id)}
              hit={!!fx.hit[me.id]} healed={!!fx.healed[me.id]} myTurn={myTurn} />
          )}
        </div>

        <aside className="side-col">
          <section ref={sheetRef} className={`panel actions ${mine ? "actions--mine" : ""} ${mine && sheetFolded ? "actions--folded" : ""}`} key={stepKey}>
            {mine && (
              // Sur téléphone, le panneau d'actions recouvre le bas de l'écran : on peut le replier pour voir le plateau.
              <button type="button" className="btn btn--ghost btn--small sheet-toggle" aria-expanded={!sheetFolded} onClick={() => setFold({ step: stepKey, folded: !sheetFolded })}>
                {t(sheetFolded ? "sheetShow" : "sheetHide")}
              </button>
            )}
            {mine ? (
              <>
              <fieldset className="action-lock" disabled={fx.pending}>
                {view.decision ? (
                  <DecisionPanel view={view} label={label} act={act} boardPick={!!pick} />
                ) : view.deciding ? (
                  <Waiting view={view} label={label} />
                ) : (
                  <ActionPanel view={view} me={me} others={others} attackable={attackable} label={label} act={act} dice={fx.dice} pickMode={pickMode} setPickMode={setPickMode} boardPick={!!pick || view.phase === "chooseRoom"} />
                )}
              </fieldset>
              {fx.pending && <span className="muted small">{t("waitReading")}</span>}
              </>
            ) : (
              <>
                <span className="label">{view.phase === "over" ? view.winText : t("turnOf", { name: label(current) })}</span>
                {view.deciding && <Waiting view={view} label={label} />}
                {fx.dice && <Dice dice={fx.dice} />}
              </>
            )}
            {/* Hors du verrou des annonces : on peut se révéler à tout moment. */}
            {!me.revealed && !me.ko && view.phase !== "over" && <RevealButton view={view} act={act} />}
          </section>
          <Log view={view}>
            {fx.announce && !dealing && (
              <AnnounceBox key={fx.announce.key} a={fx.announce} view={view} label={label} paused={!!fx.reveal}>
                {fx.announce.ok && !view.spectator && <OkButton seq={fx.announce.key} />}
              </AnnounceBox>
            )}
          </Log>
        </aside>
      </div>

      {fx.drawn && <DrawnCard key={fx.drawn.key} deck={fx.drawn.deck} deckName={deckName(fx.drawn.deck)} card={fx.drawn.card}>
        {fx.drawn.card && !view.spectator && <OkButton seq={fx.drawn.key} onOk={() => fx.dismiss(fx.drawn!.key)} />}
      </DrawnCard>}
      {fx.reveal && (
        <RevealAnimation key={fx.reveal.key} view={view} player={fx.reveal.player} camp={fx.reveal.camp} ko={fx.reveal.ko} onClose={view.spectator ? () => fx.dismiss(fx.reveal!.key) : undefined}>
          {!view.spectator && <OkButton seq={fx.reveal.key} />}
        </RevealAnimation>
      )}
      {fx.banner && !fx.reveal && (
        <div className="overlay overlay--soft">
          <div className="turn-banner">{t("yourTurn")}</div>
        </div>
      )}
      {view.waitingFor.length > 0 && view.phase !== "over" && <PauseOverlay view={view} label={label} onError={onError} onLeave={onLeave} />}
      {dealing && (
        <DealOverlay view={view} me={view.spectator ? null : me} remainingMs={view.dealRemainingMs ?? 0} onDone={() => setDealing(false)} />
      )}
      {view.phase === "over" && fx.overShown && !fx.reveal && <EndScreen view={view} label={label} onLeave={onLeave} />}
    </div>
  );
}

/** Une info-bulle au survol (ou au focus clavier) : le nom reste visible, la description apparaît à côté. */
function Tip({ children, tip, className = "", up = false, style }: { children: ReactNode; tip: ReactNode; className?: string; up?: boolean; style?: CSSProperties }) {
  const id = useId();
  const tap = useTapTip<HTMLSpanElement>();
  return (
    <span ref={tap.ref} className={`tip ${tap.open ? "tip--open" : ""} ${className}`} style={style} tabIndex={0} aria-describedby={id} {...tap.props}>
      {children}
      <span className={`tip-box ${up ? "tip-box--up" : ""}`} role="tooltip" id={id}>{tip}</span>
    </span>
  );
}

/** Les cartes qu'un joueur garde, comptées par pioche : leur contenu reste secret. */
function KeptChips({ view, p, tappable }: { view: GameView; p: PlayerView; tappable: boolean }) {
  const { t, deckColor, icon } = useTheme();
  return view.config.decks.map((deck) => {
    const n = p.kept.filter((id) => id === deck.id).length;
    if (!n) return null;
    const cls = "chip chip--colored chip--tiny";
    const style = { background: deckColor(deck.id) };
    const chip = <><Icon src={icon("decks", deck.id)} size={11} />{deck.name}{n > 1 && ` × ${n}`}</>;
    // Sur une place qui se clique, pas d'aide au toucher : tout le bloc est déjà un bouton.
    if (!tappable) return <span key={deck.id} className={cls} style={style}>{chip}</span>;
    return <Tip key={deck.id} className={cls} style={style} tip={t("keptTip")}>{chip}</Tip>;
  });
}

/** Un autre joueur, assis autour de la table. Son rôle (une fois révélé) donne son pouvoir au survol. */
function Seat({ view, p, label, pick, floats, hit, healed, revealedFx }: {
  view: GameView; p: PlayerView; label: (p?: PlayerView) => string; pick: Pick | null;
  floats: Float[]; hit: boolean; healed: boolean; revealedFx: boolean;
}) {
  const { t, pawn: pawnOf, campColor, icon } = useTheme();
  const c = view.config.characters.find((x) => x.id === p.characterId);
  const awake = traitAwake(view, p);
  const cls = `seat ${pick ? `seat--target ${pick.danger ? "seat--danger" : ""}` : ""} ${p.ko ? "seat--ko" : ""} ${p.id === view.current ? "seat--turn" : ""} ${hit ? "seat--hit" : ""} ${healed ? "seat--healed" : ""} ${revealedFx ? "seat--revealed" : ""}`;
  const inner = (
    <>
      {floats.map((f) => <span key={f.id} className={`float float--${f.kind}`}>{f.kind === "damage" ? "−" : "+"}{f.amount}</span>)}
      {/* La figurine reste visible une fois le personnage connu : c'est elle qu'on cherche sur le plateau. */}
      <span className="seat-face">
        {c ? <Avatar c={c} color={pawnOf(p.pawnId).color} size={42} /> : <Pawn id={p.pawnId} size={42} />}
        {c && <Pawn id={p.pawnId} size={24} />}
      </span>
      <span className="seat-info">
        {c ? (
          pick || !powersOf(c, p.camp).length ? <span className="seat-role">{label(p)}</span> : (
            <Tip className="seat-role" tip={<><PowerTexts powers={powersOf(c, p.camp)} />{!awake && <em className="muted"><br />{t("traitAsleep")}</em>}</>}>
              {label(p)}
            </Tip>
          )
        ) : (
          <span className="seat-role seat-role--hidden">{t("hiddenCharacter")}</span>
        )}
        <span className="seat-who">{p.bot && "🤖 "}{p.name}{!p.connected && ` · ${p.away ? t("away") : t("disconnected")}`}</span>
        <span className="seat-extra">
          {p.hp !== null && p.maxHp !== null ? (
            <span className="small seat-hp">{p.hp} / {p.maxHp} {t("hp")}</span>
          ) : (
            <span className={`small seat-dmg ${p.damage ? "" : "muted"}`}>{p.damage ? t("damageTaken", { n: p.damage }) : t("unhurt")}</span>
          )}
          {p.camp && (
            <span className="chip chip--colored chip--tiny" style={{ background: campColor(p.camp) }}>
              <Icon src={icon("camps", p.camp)} size={11} />
              {view.config.camps[p.camp].name}
            </span>
          )}
          {p.shielded && <span className="chip chip--tiny">{t("shielded")}</span>}
          <KeptChips view={view} p={p} tappable={!pick} />
          {p.items.map((it, i) => (pick ? <span key={i} className="item">{it.name}</span> : <Tip key={i} className="item" tip={it.text}>{it.name}</Tip>))}
        </span>
      </span>
    </>
  );
  const style = p.camp && revealedFx ? ({ "--camp": campColor(p.camp) } as CSSProperties) : undefined;
  // Cible possible pendant son tour : la place se clique. Sinon elle ne fait rien, tout passe par le survol.
  return pick ? (
    <button type="button" className={cls} style={style} title={pick.verb(p)} aria-label={pick.verb(p)} onClick={() => pick.run(p)}>{inner}</button>
  ) : (
    <div className={cls} style={style}>{inner}</div>
  );
}

const PowerTexts = ({ powers }: { powers: PowerConfig[] }) => (
  <>{powers.map((x, i) => <Fragment key={i}>{i > 0 && <br />}<strong>{x.name}</strong><br />{x.text}</Fragment>)}</>
);

/** Ma carte joueur, en bas du plateau : portrait, PV, pouvoir personnel, camp secret et objets. */
function MyCard({ view, me, floats, hit, healed, myTurn }: {
  view: GameView; me: PlayerView; floats: Float[]; hit: boolean; healed: boolean; myTurn: boolean;
}) {
  const { t, pawn: pawnOf } = useTheme();
  const c = view.config.characters.find((x) => x.id === me.characterId);
  const awake = traitAwake(view, me);
  // Chaque pouvoir avec sa position, celle que désigne `view.spent` : les siens, puis les copiés.
  const own = c?.powers.length ?? 0;
  const powers = [
    ...powersOf(c, me.camp).map((x) => ({ ...x, index: c!.powers.indexOf(x) })),
    ...view.myPowers.slice(own).map((x, i) => ({ ...x, index: own + i })),
  ];
  return (
    <section className={`my-card ${myTurn ? "my-card--turn" : ""} ${hit ? "player--hit" : ""} ${healed ? "player--healed" : ""} ${me.ko ? "player--ko" : ""}`} aria-label={t("yourCard")}>
      {floats.map((f) => <span key={f.id} className={`float float--${f.kind}`}>{f.kind === "damage" ? "−" : "+"}{f.amount}</span>)}
      <div className="my-id">
        {c ? <Avatar c={c} color={pawnOf(me.pawnId).color} size={60} /> : <Pawn id={me.pawnId} size={60} />}
        <div className="my-id-text">
          <span className="label">{t("yourCard")} · {me.name}</span>
          <h3>{c?.name ?? me.name}</h3>
          {me.hp !== null && me.maxHp !== null && (
            <span className="hp-bar" role="img" aria-label={`${me.hp} / ${me.maxHp} ${t("hp")}`}>
              {Array.from({ length: me.maxHp }, (_, i) => <i key={i} className={i < me.hp! ? "" : "lost"} />)}
            </span>
          )}
          <span className="small muted">{me.hp ?? "?"} {t("hp")} · {t("damageTaken", { n: me.damage })}</span>
        </div>
      </div>
      {c && powers.length > 0 && (
        <div className="my-slot">
          <span className="label">{t("personalPower")}</span>
          <Tip className="my-power" up tip={<><PowerTexts powers={powers} />{!awake && <em className="muted"><br />{t("traitAsleepLong")}</em>}</>}>
            {powers.map((x) => (view.spent.includes(x.index) ? `${x.name} (${t("used")})` : x.name)).join(" · ")}
          </Tip>
          {!awake && <span className="asleep">{t("asleep")}</span>}
        </div>
      )}
      <CampCard view={view} me={me} />
      <div className="my-slot my-items">
        <span className="label">{t("items")}</span>
        {me.items.map((it, i) => <Tip key={i} className="item item--big" tip={it.text} up>{it.name}</Tip>)}
        {view.kept.map((card, i) => <KeptItem key={`kept-${i}`} view={view} card={card} />)}
        {!me.items.length && !view.kept.length && <span className="small muted">{t("noItems")}</span>}
      </div>
    </section>
  );
}

/** Une de mes cartes gardées, parmi mes objets ; sans nom si je l'ai prise à un autre. */
function KeptItem({ view, card }: { view: GameView; card: CardView }) {
  const { t, deckColor, icon } = useTheme();
  const deck = view.config.decks.find((d) => d.id === card.deck)?.name ?? card.deck;
  return (
    <Tip className="item item--big item--kept" style={{ borderColor: deckColor(card.deck) }} tip={card.text} up>
      <Icon src={icon("decks", card.deck)} size={13} /> {deck} : {card.id ? card.name : t("unknownCard")}
    </Tip>
  );
}

interface Walk { key: number; player: string; from: string; to: string }

/** Un pion qui marche d'une pièce à l'autre, en passant par les escaliers ou échelles du thème s'il change d'aile. */
function Walker({ walk, area, wingOf, pawnId, name, onDone }: {
  walk: Walk; area: React.RefObject<HTMLDivElement | null>; wingOf: (room: string | null) => number; pawnId: string; name: string; onDone: (w: Walk) => void;
}) {
  const { pawn } = useTheme();
  const look = pawn(pawnId);
  const ref = useRef<HTMLSpanElement>(null);
  const turnRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const box = area.current;
    const el = ref.current;
    const from = box?.querySelector<HTMLElement>(`[data-room="${CSS.escape(walk.from)}"] .room-floor`);
    const to = box?.querySelector<HTMLElement>(`[data-pawn="${CSS.escape(walk.player)}"]`);
    if (!box || !el || !from || !to) return void onDone(walk);
    const o = box.getBoundingClientRect();
    const mid = (r: DOMRect) => ({ x: r.left + r.width / 2 - o.left, y: r.top + r.height / 2 - o.top });
    const fr = from.getBoundingClientRect();
    // Les pieds sur le sol de la pièce : la figurine dépasse au-dessus.
    const start = { x: fr.left + 24 - o.left, y: fr.bottom - 3 - el.offsetHeight / 2 - o.top };
    const end = mid(to.getBoundingClientRect());
    const pts = [start];
    const [wa, wb] = [wingOf(walk.from), wingOf(walk.to)];
    const sa = box.querySelector(`[data-link="${wa}"]`);
    const sb = box.querySelector(`[data-link="${wb}"]`);
    // Sans escalier ni échelle (choix du thème, ou petit écran) : le pion va tout droit.
    const visible = (x: Element | null): x is Element => !!x && x.getBoundingClientRect().width > 0;
    if (wa !== wb && visible(sa) && visible(sb)) {
      pts.push({ x: mid(sa.getBoundingClientRect()).x, y: start.y }, { x: mid(sb.getBoundingClientRect()).x, y: end.y });
    }
    pts.push(end);
    const dist = [0];
    for (let i = 1; i < pts.length; i++) dist.push(dist[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    const total = dist.at(-1)! || 1;
    const ms = Math.min(3600, Math.max(1200, total * 3.6));
    const anim = el.animate(
      pts.map((p, i) => ({ transform: `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`, offset: dist[i] / total })),
      { duration: ms, easing: "ease-in-out", fill: "forwards" },
    );
    // Elle se tourne dans le sens de la marche (l'image de marche regarde vers la gauche).
    let dir = 1;
    const turn = turnRef.current?.animate(
      pts.map((p, i) => {
        const dx = (pts[i + 1]?.x ?? p.x) - p.x;
        if (Math.abs(dx) > 1) dir = Math.sign(dx);
        // Sans image de marche, on ignore de quel côté la figurine regarde : on ne la retourne pas.
        return { transform: `scaleX(${look.walkArt ? -dir : 1})`, offset: dist[i] / total, easing: "step-end" };
      }),
      { duration: ms, easing: "ease-in-out", fill: "forwards" },
    );
    anim.onfinish = () => onDone(walk);
    return () => {
      anim.cancel();
      turn?.cancel();
    };
    // L'animation part une seule fois, à l'apparition du marcheur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <span ref={ref} className="walker" aria-hidden="true">
      <span ref={turnRef} className="walker-turn">
        <span className={look.walkArt ? undefined : "walker-hop"}><Figurine look={look} walking /></span>
      </span>
      <PawnTag color={look.color} name={name} />
    </span>
  );
}

/** Compte à rebours local, recalé à chaque état reçu du serveur (qui seul décide de la fin du tour). */
function TurnClock({ ms, frozen, mine }: { ms: number; frozen: boolean; mine: boolean }) {
  const { t } = useTheme();
  const [left, setLeft] = useState(ms);
  useEffect(() => {
    setLeft(ms);
    if (frozen) return;
    const start = performance.now();
    const id = setInterval(() => setLeft(Math.max(0, ms - (performance.now() - start))), 250);
    return () => clearInterval(id);
  }, [ms, frozen]);
  const s = Math.ceil(left / 1000);
  const urgent = s <= 10;
  const lastTick = useRef(-1);
  useEffect(() => {
    if (mine && urgent && s > 0 && s !== lastTick.current && !frozen) {
      lastTick.current = s;
      playSound("click");
    }
  }, [s, mine, urgent, frozen]);
  return (
    <span className={`chip turn-clock ${urgent ? "turn-clock--urgent" : ""}`} title={t("timeLeft")} aria-label={t("timeLeft")}>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </span>
  );
}

function Dice({ dice }: { dice: DiceState }) {
  return (
    <div className="dice-row" aria-live="polite">
      {dice.d6 > 0 && <D6 value={dice.d6} rolling={dice.rolling} />}
      <D4 value={dice.d4} rolling={dice.rolling} />
      {!dice.rolling && <DiceResult dice={dice} />}
    </div>
  );
}

function DiceResult({ dice }: { dice: DiceState }) {
  const { t } = useTheme();
  if (dice.kind === "move") return <b className="flip-in dice-sum">= {moveTotal(dice.d6, dice.d4)}</b>;
  const base = attackBase(dice.d6, dice.d4);
  const miss = base === 0 && dice.amount === 0;
  return (
    <b className="flip-in dice-sum" aria-label={t("diceAttack", { base, amount: dice.amount })}>
      {miss ? t("announceMiss") : `= ${base}`}
      {!miss && dice.amount !== base && <small className="dice-dealt"> → −{dice.amount}</small>}
    </b>
  );
}

function CampCard({ view, me }: { view: GameView; me: PlayerView }) {
  const { t, icon, campColor } = useTheme();
  const [peek, setPeek] = useState(false);
  const show = peek || me.revealed || view.phase === "over";
  const camp = me.camp ? view.config.camps[me.camp] : null;
  const obj = view.config.objectives.find((o) => o.id === me.objectiveId);
  // But du camp (ex. nombre de KO visé par les méchants), quand le joueur n'a pas d'objectif personnel.
  const goal = me.camp ? campGoal(view.config, me.camp, view.players.length) : "";
  return (
    <div
      className={`camp-card ${show ? "flip-in" : "camp-card--hidden"}`}
      key={String(show)}
      style={show && me.camp ? { background: campColor(me.camp) } : undefined}
      onPointerDown={() => setPeek(true)}
      onPointerUp={() => setPeek(false)}
      onPointerLeave={() => setPeek(false)}
      onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), setPeek(true))}
      onContextMenu={(e) => e.preventDefault()}
      onKeyUp={() => setPeek(false)}
      tabIndex={0}
      role="button"
      aria-label={show ? undefined : t("holdToSeeCamp")}
    >
      {show && me.camp ? (
        <>
          <span className="camp-card-name"><Icon src={icon("camps", me.camp)} size={18} />{camp?.name}{me.revealed && <em> · {t("revealed")}</em>}</span>
          {/* Texte en clair : sur téléphone ou au clavier, la carte ne s'affiche que pendant l'appui, sans survol possible. */}
          {obj ? (
            <p><strong>{t("objective")} : {obj.name}</strong> · {obj.text}</p>
          ) : (
            goal && <p><strong>{t("objective")}</strong> · {goal}</p>
          )}
        </>
      ) : (
        <>
          <Icon src={icon("actions", "secret")} size={26} />
          <b>{t("campSecret")}</b>
          <span className="small">{t("holdToSeeCamp")}</span>
        </>
      )}
    </div>
  );
}

function CardFace({ deck, deckName, card, style }: { deck: string; deckName: string; card: CardView; style?: React.CSSProperties }) {
  const { deckColor, icon } = useTheme();
  return (
    <div className="card card--face" style={style}>
      <div className="card-band" style={{ background: deckColor(deck) }}>
        <span>{deckName}</span>
        <Icon src={icon("decks", deck)} size={16} />
      </div>
      <div className="card-body">
        <h4>{card.name}</h4>
        <p>{card.text}</p>
      </div>
    </div>
  );
}

/**
 * L'action en cours, mise en avant en tête du journal (« A attaque B », puis les dégâts) :
 * le plateau reste dégagé. Sur téléphone, elle s'affiche en bandeau en haut de l'écran.
 */
function AnnounceBox({ a, view, label, paused, children }: { a: Announce; view: GameView; label: (p?: PlayerView) => string; paused: boolean; children?: ReactNode }) {
  const { t, pawn: pawnOf } = useTheme();
  const p = (id: string) => view.players.find((x) => x.id === id);
  const who = (id: string) => {
    const pl = p(id);
    const c = view.config.characters.find((x) => x.id === pl?.characterId);
    return (
      <span className="announce-who">
        {c || !pl ? <Avatar c={c} color={pl ? pawnOf(pl.pawnId).color : "var(--accent)"} size={40} fallback={pl?.name} /> : <Pawn id={pl.pawnId} size={40} />}
        <b>{label(pl)}</b>
      </span>
    );
  };
  const style = { "--announce-ms": `${a.ms}ms` } as CSSProperties;
  return (
    // Le journal juste dessous est déjà lu par les lecteurs d'écran : pas de seconde lecture ici.
    <div className={`announce-slot ${paused ? "announce-slot--paused" : ""}`}>
      <div aria-hidden="true">
      {a.kind === "say" && <div className="announce announce--text" style={style}>{a.text}</div>}
      {a.kind === "turn" && <div className="announce announce--text" style={style}>{t("turnOf", { name: label(p(a.player)) })}</div>}
      {a.kind === "attack" && (
        <div className="announce announce--attack" style={style}>
          <div className="announce-duel">
            {who(a.player)}
            <span className="announce-verb">{t("announceAttacks")}</span>
            {who(a.target)}
          </div>
          <div className="announce-result">
            <span className="announce-dice">{a.d6 ? `${a.d6} · ${a.d4}` : a.d4}</span>
            {a.amount > 0 ? (
              <span className="announce-dmg">−{a.amount} {t("damageUnit")}</span>
            ) : (
              <span className="announce-miss">{a.d6 === a.d4 ? t("announceMiss") : t("announceNoDamage")}</span>
            )}
          </div>
        </div>
      )}
      </div>
      {children}
    </div>
  );
}

function DrawnCard({ deck, deckName, card, children }: { deck: string; deckName: string; card: CardView | null; children?: ReactNode }) {
  const { deckColor, icon } = useTheme();
  return (
    <div className="overlay overlay--soft">
      <div className={`card-fly ${card ? "" : "card-fly--back"}`}>
        <div className="card-inner">
          <div className="card card--back" style={{ background: deckColor(deck) }}>
            <Icon src={icon("decks", deck)} size={56} />
            <span className="card-name">{deckName}</span>
          </div>
          {card && <CardFace deck={deck} deckName={deckName} card={card} />}
        </div>
        {children}
      </div>
    </div>
  );
}

interface ActionProps {
  view: GameView;
  me: PlayerView;
  others: PlayerView[];
  attackable: PlayerView[];
  label: (p?: PlayerView) => string;
  act: (a: Action) => void;
  dice: DiceState | null;
  pickMode: PickMode;
  setPickMode: (m: PickMode) => void;
  /** Le plateau propose aussi des cibles cliquables. */
  boardPick: boolean;
}

/** Ciblage lancé depuis le panneau : la position du pouvoir personnel en cours d'utilisation. */
type PickMode = number | null;
interface Pick { ids: string[]; verb: (p: PlayerView) => string; run: (p: PlayerView) => void; danger: boolean }

/**
 * Qui peut être ciblé en cliquant sur le plateau ou les puces, et ce que fait le clic.
 * Mêmes listes que les boutons du panneau : le serveur reste seul juge.
 */
function playerPick(
  view: GameView,
  me: PlayerView,
  others: PlayerView[],
  attackable: PlayerView[],
  mode: PickMode,
  label: (p?: PlayerView) => string,
  t: ReturnType<typeof useTheme>["t"],
  act: (a: Action) => void,
  done: () => void,
): Pick | null {
  const mk = (list: PlayerView[], verb: Pick["verb"], run: Pick["run"], danger = false): Pick | null =>
    list.length ? { ids: list.map((p) => p.id), verb, run, danger } : null;
  if (mode !== null) {
    const targets = view.offers.find((o) => o.index === mode)?.targets ?? [];
    return mk(view.players.filter((p) => targets.includes(p.id)), (p) => targetVerb(view, me, mode, label(p), t),
      (p) => (done(), act({ type: "power", power: mode, target: p.id })));
  }
  const room = view.config.rooms.find((r) => r.id === me.room);
  switch (view.phase) {
    case "room": {
      const eff = room?.effect;
      if (eff?.type !== "hurtOrHeal") return null;
      return mk(others, (p) => t("hurtTarget", { amount: eff.damage, name: label(p) }), (p) => act({ type: "useRoom", mode: "hurt", target: p.id }), true);
    }
    case "attack":
      return mk(attackable, (p) => t("attack", { name: label(p) }), (p) => act({ type: "attack", target: p.id }), true);
  }
  return null;
}

/** Le choix en attente, pour cliquer directement les joueurs sur le plateau. */
function decisionPick(view: GameView, label: (p?: PlayerView) => string, act: (a: Action) => void): Pick | null {
  const ids = view.decision!.options.flatMap((o) => o.player ?? []);
  return ids.length ? { ids, verb: label, run: (p) => act({ type: "choose", option: p.id }), danger: false } : null;
}

function RevealButton({ view, act }: { view: GameView; act: (a: Action) => void }) {
  const { t, icon } = useTheme();
  return (
    <button className="btn btn--reveal btn--small reveal-button" onClick={() => confirm(t(view.settings.revealMode ? "confirmRevealTrait" : "confirmReveal")) && act({ type: "reveal" })}>
      <Icon src={icon("actions", "reveal")} size={16} />{t("reveal")}
    </button>
  );
}

function Waiting({ view, label }: { view: GameView; label: (p?: PlayerView) => string }) {
  const { t } = useTheme();
  return (
    <p className="muted small" style={{ margin: 0 }}>
      {t("waitingChoice", { name: label(view.players.find((p) => p.id === view.deciding)) })} <DecisionClock view={view} />
    </p>
  );
}

/** Le temps qu'il reste pour répondre hors de son tour. */
function DecisionClock({ view }: { view: GameView }) {
  return view.decisionRemainingMs === null ? null
    : <TurnClock ms={view.decisionRemainingMs} frozen={view.waitingFor.length > 0} mine={!!view.decision} />;
}

/** Cible d'une carte, pouvoir proposé, carte à donner ou détruire : ce que le serveur attend de moi. */
function DecisionPanel({ view, label, act, boardPick }: {
  view: GameView; label: (p?: PlayerView) => string; act: (a: Action) => void; boardPick: boolean;
}) {
  const { t } = useTheme();
  const { card, power, options, about } = view.decision!;
  const concerned = view.players.find((p) => p.id === about && p.id !== view.you);
  const question = view.decision!.question;
  const giving = options.some((o) => o.kind === "destroy");
  const text = (o: (typeof options)[number]) => {
    if (o.kind === "yes") return t("yes");
    if (o.kind === "no") return t("no");
    if (o.kind === "destroy") return t("destroyCard");
    if (o.kind === "camp") return view.config.camps[o.camp!].name;
    if (o.kind === "card") return o.card!.name;
    if (o.kind === "ok") return t("ok");
    if (o.kind === "keep") return t("keepCard");
    if (o.kind === "use") return t("useCard");
    const name = label(view.players.find((p) => p.id === o.player));
    return giving ? t("giveCardTo", { name }) : name;
  };
  return (
    <>
      <DecisionClock view={view} />
      {power && <span className="label">{t("useOptional", { power })}{concerned && ` (${label(concerned)})`}</span>}
      {card && (
        <CardFace
          deck={card.deck}
          deckName={view.config.decks.find((d) => d.id === card.deck)?.name ?? card.deck}
          card={card}
          style={{ width: "100%", height: "auto", boxShadow: "var(--piece-shadow)" }}
        />
      )}
      {question && <span className="label">{t(question)}{concerned && ` (${label(concerned)})`}</span>}
      {!question && !power && !giving && options.some((o) => o.player) && <span className="label">{t("chooseTarget")}</span>}
      <div className="targets">
        {options.map((o) => (
          <button key={o.id} className={`btn ${o.kind === "no" ? "btn--ghost" : ""}`} onClick={() => act({ type: "choose", option: o.id })}>
            {text(o)}
            {o.card && <small className="btn-note">{o.card.text}</small>}
          </button>
        ))}
      </div>
      {boardPick && <p className="muted small" style={{ margin: 0 }}>{t("boardPickHint")}</p>}
    </>
  );
}

/** Le pouvoir personnel à la position donnée (celui du joueur). */
function myPower(view: GameView, me: PlayerView, index: number) {
  return view.myPowers[index] as ActivePower;
}

function targetVerb(view: GameView, me: PlayerView, index: number, name: string, t: ReturnType<typeof useTheme>["t"]) {
  const power = myPower(view, me, index);
  // Le libellé parlant seulement si le pouvoir ne fait que ça : sinon le bouton cacherait le reste.
  const only = power.do.length === 1 ? power.do[0].type : null;
  if (only === "peekCamp") return t("spyOn", { name });
  return only === "stealItem" ? t("steal", { name }) : t("powerOn", { power: power.name, name });
}

function ActionPanel({ view, me, others, attackable, label, act, dice, pickMode, setPickMode, boardPick }: ActionProps) {
  const { t, icon, deckColor } = useTheme();
  const cfg = view.config;
  const room = cfg.rooms.find((r) => r.id === me.room);
  // Le serveur dit quels pouvoirs personnels sont utilisables maintenant, et sur qui.
  const offers = view.offers.map((o) => ({ ...o, power: myPower(view, me, o.index) }));
  const use = (o: PowerOffer) =>
    o.targets ? setPickMode(pickMode === o.index ? null : o.index) : act({ type: "power", power: o.index });
  const picked = offers.find((o) => o.index === pickMode);
  const endsTurnLabel = (power: ActivePower) => {
    const [heal] = power.do;
    return power.do.length === 1 && heal.type === "heal" && heal.who === "self" && typeof heal.amount !== "string"
      ? t("napButton", { trait: power.name, amount: amountFor(heal.amount, view.players.length) })
      : t("powerEndsTurn", { trait: power.name });
  };

  const targets = (list: PlayerView[], f: (p: PlayerView) => void, text: (p: PlayerView) => string, cls = "") =>
    list.length ? (
      <div className="targets">
        {list.map((p) => <button key={p.id} className={`btn ${cls}`} onClick={() => f(p)}>{text(p)}</button>)}
      </div>
    ) : (
      <p className="muted small" style={{ margin: 0 }}>{t("nobodyInRange")}</p>
    );

  let step = "";
  let main: ReactNode = null;
  switch (view.phase) {
    case "move":
      step = t("stepMove");
      main = (
        <>
          <button className="btn btn--primary btn--pulse" onClick={() => act({ type: "roll" })}>
            <Icon src={icon("actions", "roll")} />{t("roll")}
          </button>
          {offers.filter((o) => o.power.when === "insteadOfMove").map((o) => (
            <button key={o.index} className="btn btn--ghost" onClick={() => use(o)}>{endsTurnLabel(o.power)}</button>
          ))}
        </>
      );
      break;
    case "chooseRoom":
      step = t("stepMove");
      main = (
        <>
          <p style={{ margin: 0 }}>{t("chooseRoom")}</p>
          <div className="targets">
            {cfg.rooms.filter((r) => r.id !== me.room).map((r) => (
              <button key={r.id} className="btn" onClick={() => act({ type: "chooseRoom", room: r.id })}>{r.name}</button>
            ))}
          </div>
        </>
      );
      break;
    case "room": {
      step = t("stepRoom");
      const eff = room?.effect;
      const deck = eff?.type === "draw" ? eff.deck : null;
      main = (
        <>
          <p style={{ margin: 0 }}><strong>{room?.name}</strong> · {room?.text}</p>
          {eff?.type === "hurtOrHeal" ? (
            <>
              {targets(others, (p) => act({ type: "useRoom", mode: "hurt", target: p.id }), (p) => t("hurtTarget", { amount: eff.damage, name: label(p) }), "btn--attack")}
              <button className="btn" onClick={() => act({ type: "useRoom", mode: "heal" })}>{t("healMe", { amount: eff.heal })}</button>
            </>
          ) : (
            <button
              className="btn btn--primary"
              style={deck ? { background: deckColor(deck), color: "var(--on-color)" } : undefined}
              onClick={() => act({ type: "useRoom" })}
            >
              {deck && <Icon src={icon("decks", deck)} />}{t("useRoom")}
            </button>
          )}
          <button className="btn btn--ghost btn--small" onClick={() => act({ type: "skipRoom" })}>{t("doNothing")}</button>
        </>
      );
      break;
    }
    case "attack":
      step = t("stepAttack");
      main = (
        <>
          <p style={{ margin: 0 }}>
            {t("attackQuestion")}
            {view.attackFactor > 1 && <strong style={{ color: "var(--damage)" }}> {t("boosted", { factor: view.attackFactor })}</strong>}
            {view.attackBonus > 0 && <strong style={{ color: "var(--damage)" }}> {t("boostedBy", { amount: view.attackBonus })}</strong>}
          </p>
          {targets(attackable, (p) => act({ type: "attack", target: p.id }), (p) => t("attack", { name: label(p) }), "btn--attack")}
          {offers.filter((o) => o.power.when === "insteadOfAttack").map((o) => (
            <button key={o.index} className="btn btn--ghost" onClick={() => use(o)}>{t("powerEndsTurn", { trait: o.power.name })}</button>
          ))}
          <button className="btn btn--ghost" onClick={() => act({ type: "endTurn" })}>{t("endTurn")}</button>
        </>
      );
      break;
  }

  return (
    <>
      <span className="label">{step}</span>
      {dice && view.phase !== "move" && <Dice dice={dice} />}
      {main}
      {boardPick && <p className="muted small" style={{ margin: 0 }}>{t("boardPickHint")}</p>}
      {view.canDrink && view.kept.map((card, i) => (
        <button key={i} className="btn btn--ghost btn--small" onClick={() => act({ type: "drink", card: i })}>
          {t("drinkKept", { card: card.name })}
          <small className="btn-note">{card.text}</small>
        </button>
      ))}
      {view.designation?.picked && (
        <p className="muted small" style={{ margin: 0 }}>{t("designated", { name: label(view.players.find((p) => p.id === view.designation!.picked)) })}</p>
      )}
      {!!view.designation?.targets.length && (
        <>
          <span className="label">{t("designate")}</span>
          {targets(view.players.filter((p) => view.designation!.targets.includes(p.id)), (p) => act({ type: "designate", target: p.id }), (p) => label(p), "btn--small")}
        </>
      )}
      <div className="row power-row">
        {offers.filter((o) => o.power.when === "turn").map((o) => (
          <button key={o.index} className="btn btn--small" onClick={() => use(o)}>{t("usePower", { name: o.power.name })}</button>
        ))}
      </div>
      {picked?.targets &&
        targets(view.players.filter((p) => picked.targets!.includes(p.id)), (p) => { setPickMode(null); act({ type: "power", power: picked.index, target: p.id }); },
          (p) => targetVerb(view, me, picked.index, label(p), t))}
    </>
  );
}

function Log({ view, children }: { view: GameView; children?: ReactNode }) {
  const { t } = useTheme();
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: reduced() ? "auto" : "smooth" });
  }, [view.log.length]);
  return (
    <section className="panel" style={{ flex: 1 }}>
      <span className="label">{t("log")}</span>
      {children}
      <ul className="log" ref={ref} role="log" aria-live="polite">
        {view.log.map((l, i) => (
          <li key={`${l.t}-${i}`} className={l.private ? "secret" : ""}>{l.text}</li>
        ))}
      </ul>
    </section>
  );
}

interface PauseProps { view: GameView; label: (p?: PlayerView) => string; onError: (e: string) => void; onLeave: () => void }

function PauseOverlay({ view, label, onError, onLeave }: PauseProps) {
  const { t } = useTheme();
  const host = view.players.find((p) => p.isHost);
  const canDecide = !view.spectator && (host?.id === view.you || !host?.connected);
  const missing = view.players.filter((p) => view.waitingFor.includes(p.id));
  const skip = async (id: string) => {
    const r = await send("continueWithout", id);
    if (!r.ok) onError(r.error);
  };
  return (
    <div className="overlay overlay--pause" role="status">
      <div className="panel pause-box">
        <h2>{t("paused")}</h2>
        <p style={{ margin: 0 }}>{t("waitingFor", { names: missing.map((p) => `${label(p)} (${p.name})`).join(", ") })}</p>
        {canDecide && (
          <>
            <div className="targets">
              {missing.map((p) => (
                <button key={p.id} className="btn" onClick={() => skip(p.id)}>{t("continueWithout", { name: label(p) })}</button>
              ))}
            </div>
            <p className="muted small" style={{ margin: 0 }}>{t("continueHelp")}</p>
          </>
        )}
        <button className="btn btn--ghost btn--small" onClick={onLeave}>{t("leave")}</button>
      </div>
    </div>
  );
}

function EndScreen({ view, label, onLeave }: { view: GameView; label: (p?: PlayerView) => string; onLeave: () => void }) {
  const { t, campColor, icon } = useTheme();
  const win = [...view.events].reverse().find((e) => e.kind === "win") as Extract<GameEvent, { kind: "win" }> | undefined;
  const camp = win?.camp ?? "hero";
  const color = campColor(camp);
  const confetti = useMemo(
    () =>
      reduced()
        ? []
        : Array.from({ length: 70 }, (_, i) => ({
            left: Math.random() * 100,
            delay: Math.random() * 2.5,
            dur: 2.5 + Math.random() * 2.5,
            color: i % 3 === 0 ? "var(--accent)" : i % 3 === 1 ? color : "var(--text)",
          })),
    [color],
  );
  return (
    <div className="end" style={{ background: `color-mix(in srgb, ${color} 80%, var(--background))` }}>
      {confetti.map((c, i) => (
        <span key={i} className="confetti" style={{ left: `${c.left}%`, background: c.color, animationDelay: `${c.delay}s`, animationDuration: `${c.dur}s` }} />
      ))}
      <div className="end-box">
        <div className="row"><Icon src={icon("camps", camp)} size={48} /><h1>{view.winText}</h1></div>
        <span className="label">{t("winners")}</span>
        <div className="end-players">
          {view.players.map((p, i) => (
            <div
              key={p.id}
              className={`end-player ${view.winners?.includes(p.id) ? "" : "lost"}`}
              style={{ background: p.camp ? campColor(p.camp) : "var(--surface-high)", animationDelay: `${300 + i * 90}ms` }}
            >
              <strong>{label(p)}</strong>
              <span className="small">{p.name}</span>
              {p.camp && <span className="small">{view.config.camps[p.camp].name}</span>}
            </div>
          ))}
        </div>
        {view.stats && <EndStats view={view} stats={view.stats} label={label} />}
        <button className="btn btn--primary" onClick={onLeave}>{t("leave")}</button>
      </div>
    </div>
  );
}

function EndStats({ view, stats, label }: { view: GameView; stats: GameStats; label: (p?: PlayerView) => string }) {
  const { t } = useTheme();
  const byId = (id: string) => view.players.find((p) => p.id === id);
  const cols: [TextKey, keyof PlayerStats][] = [
    ["statTurns", "turns"], ["statDealt", "damageDealt"], ["statTaken", "damageTaken"],
    ["statHealed", "healed"], ["statKos", "kos"], ["statCards", "cardsDrawn"], ["statMisses", "misses"],
  ];
  return (
    <>
      {stats.awards.length > 0 && (
        <>
          <span className="label">{t("awardsTitle")}</span>
          <div className="awards">
            {stats.awards.map((a, i) => (
              <div key={a.id} className="award" style={{ animationDelay: `${900 + i * 120}ms` }}>
                <strong>{t(`award_${a.id}` as TextKey)}</strong>
                <span>{a.players.map((id) => label(byId(id))).join(", ")}</span>
                <span className="small">{t(`award_${a.id}_text` as TextKey, { value: a.value })}</span>
              </div>
            ))}
          </div>
        </>
      )}
      <details className="stats">
        <summary>
          <span className="label">{t("statsTitle")}</span>{" "}
          <span className="small">{t("statsSummary", { minutes: Math.max(1, Math.round(stats.durationMs / 60000)), turns: stats.turns })}</span>
        </summary>
        <div className="stats-scroll">
          <table>
            <thead>
              <tr><th>{t("statPlayer")}</th>{cols.map(([k]) => <th key={k}>{t(k)}</th>)}</tr>
            </thead>
            <tbody>
              {view.players.map((p) => (
                <tr key={p.id}>
                  <td>{label(p)}</td>
                  {cols.map(([k, f]) => <td key={k}>{stats.players[p.id]?.[f] ?? 0}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
