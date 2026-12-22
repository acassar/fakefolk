/** Ce qu'un écran a encore à afficher : une annonce après l'autre, chacune pour sa durée ou jusqu'au « OK ». */
export class Screen {
  private steps: { seq: number; ms: number }[] = [];
  /** Début de l'annonce en tête de file. */
  private since = 0;

  push(seq: number, ms: number, now: number) {
    this.advance(now);
    if (!this.steps.length) this.since = now;
    this.steps.push({ seq, ms });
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
