import type { Rank } from "../shared/pace";

export interface Step extends Rank {
  seq: number;
  /** Durée maximale à l'écran ; 0 pour un effet qui n'occupe pas de temps. */
  ms: number;
  start: () => void;
  /** Retire ce que l'étape affiche, à son terme ou quand on la passe. */
  end?: () => void;
}

/** Durée du plus long effet déclenché par une étape (un coup, une pioche). La marche d'un pion vit à part. */
const EFFECTS_MS = 2400;

/** Joue les annonces l'une après l'autre ; celles que tout le monde a validées finissent tout de suite. */
/** Retard au-delà duquel les plus vieilles annonces ne sont plus affichées (elles restent au journal). */
export const MAX_WAITING_MS = 60_000;

export class StepQueue {
  private waiting: Step[] = [];
  private current: Step | null = null;
  /** Début de l'étape en cours, pour savoir ce qu'il lui reste si on l'interrompt. */
  private since = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private skipped = new Set<number>();

  constructor(private onBusy: (busy: boolean) => void) {}

  push(steps: Step[]) {
    this.waiting.push(...steps.filter((s) => !s.urgent));
    // Écran resté en arrière (veille, coupure) : on revient vite au présent.
    let late = this.waiting.reduce((n, s) => n + s.ms, 0) - MAX_WAITING_MS;
    for (let i = 0; late > 0 && i < this.waiting.length; i++) {
      late -= this.waiting[i].ms;
      this.waiting[i] = { ...this.waiting[i], ms: 0 };
    }
    for (const step of steps) if (step.urgent) this.cut(step);
    if (!this.current) this.next();
  }

  /** Même règle que `Screen.push` côté serveur. L'étape interrompue reste affichée dessous, en attente. */
  private cut(step: Step) {
    const head = this.current;
    if (head && !head.full) {
      clearTimeout(this.timer);
      this.current = null;
      const shown = Date.now() - this.since;
      // Coupée pendant ses effets (un coup, une marche…), elle les rejoue à la reprise ; sinon rien à revoir.
      // Inutile de les rejouer pour une annonce que tout le monde a validée entre-temps.
      const start = () => void (shown < EFFECTS_MS && !this.skipped.has(head.seq) && head.start());
      this.waiting.unshift({ ...head, ms: Math.max(0, head.ms - shown), start });
    }
    let i = 0;
    while (this.waiting[i]?.urgent) i++;
    this.waiting.splice(i, 0, step);
  }

  skip(seqs: number[]) {
    for (const seq of seqs) this.skipped.add(seq);
    if (this.current && this.skipped.has(this.current.seq)) this.finish();
  }

  clear() {
    clearTimeout(this.timer);
    this.waiting = [];
    this.current = null;
  }

  private finish() {
    clearTimeout(this.timer);
    this.current?.end?.();
    this.current = null;
    this.next();
  }

  private next() {
    let step: Step | undefined;
    while ((step = this.waiting.shift())) {
      step.start();
      if (step.ms && !this.skipped.has(step.seq)) {
        this.current = step;
        this.since = Date.now();
        this.timer = setTimeout(() => this.finish(), step.ms);
        return this.onBusy(true);
      }
      step.end?.();
    }
    this.onBusy(false);
  }
}
