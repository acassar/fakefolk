/** Ce qu'un écran a encore à afficher : une annonce après l'autre, chacune pour sa durée ou jusqu'au « OK ». */
import type { Rank } from "../shared/pace";

export class Screen {
  private steps: ({ seq: number; ms: number } & Rank)[] = [];
  /** Début de l'annonce en tête de file. */
  private since = 0;

  push(seq: number, ms: number, now: number, rank: Rank = {}) {
    this.advance(now);
    const head = this.steps[0];
    if (!head) this.since = now;
    const step = { seq, ms, ...rank };
    if (!rank.urgent) return void this.steps.push(step);
    if (head && !head.full) {
      // L'annonce interrompue reprendra pour le temps qu'il lui restait.
      head.ms -= now - this.since;
      this.since = now;
      this.steps.unshift(step);
    } else {
      let i = head ? 1 : 0;
      while (this.steps[i]?.urgent) i++;
      this.steps.splice(i, 0, step);
    }
  }

  /** Retire une annonce ; si c'est celle affichée, la suivante commence tout de suite. */
  skip(seq: number, now: number) {
    this.advance(now);
    const i = this.steps.findIndex((s) => s.seq === seq);
    if (i < 0) return;
    this.steps.splice(i, 1);
    if (i === 0) this.since = now;
  }

  /** Instant où tout aura été affiché. */
  busyUntil(now: number) {
    this.advance(now);
    return this.steps.length ? this.steps.reduce((t, s) => t + s.ms, this.since) : now;
  }

  private advance(now: number) {
    while (this.steps.length && this.since + this.steps[0].ms <= now) this.since += this.steps.shift()!.ms;
  }
}
