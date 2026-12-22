export interface Step {
  seq: number;
  /** Durée maximale à l'écran ; 0 pour un effet qui n'occupe pas de temps. */
  ms: number;
  start: () => void;
  /** Retire ce que l'étape affiche, à son terme ou quand on la passe. */
  end?: () => void;
}

/** Joue les annonces l'une après l'autre ; celles que tout le monde a validées finissent tout de suite. */
export class StepQueue {
  private waiting: Step[] = [];
  private current: Step | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private skipped = new Set<number>();

  constructor(private onBusy: (busy: boolean) => void) {}

  push(steps: Step[]) {
    this.waiting.push(...steps);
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
