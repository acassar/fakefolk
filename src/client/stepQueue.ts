export interface Step {
  seq: number;
  /** Durée maximale à l'écran ; 0 pour un effet qui n'occupe pas de temps. */
  ms: number;
  start: () => void;
  /** Retire ce que l'étape affiche, à son terme ou quand on la passe. */
  end?: () => void;
}

/** Joue les annonces l'une après l'autre ; celles que tout le monde a validées finissent tout de suite. */
/** Retard au-delà duquel les plus vieilles annonces ne sont plus affichées (elles restent au journal). */
export const MAX_WAITING_MS = 60_000;

export class StepQueue {
  private waiting: Step[] = [];
  private current: Step | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private skipped = new Set<number>();

  constructor(private onBusy: (busy: boolean) => void) {}

  push(steps: Step[]) {
    this.waiting.push(...steps);
    // Écran resté en arrière (veille, coupure) : on revient vite au présent.
    let late = this.waiting.reduce((n, s) => n + s.ms, 0) - MAX_WAITING_MS;
    for (let i = 0; late > 0 && i < this.waiting.length; i++) {
      late -= this.waiting[i].ms;
      this.waiting[i] = { ...this.waiting[i], ms: 0 };
    }
    if (!this.current) this.next();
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
        this.timer = setTimeout(() => this.finish(), step.ms);
        return this.onBusy(true);
      }
      step.end?.();
    }
    this.onBusy(false);
  }
}
