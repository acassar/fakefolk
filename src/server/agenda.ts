/**
 * Ce qui reste à faire dans la partie, dans l'ordre : effets, réactions, fin de tour.
 * Les étapes ajoutées par une étape passent juste après elle, dans l'ordre où elle les a ajoutées.
 */
export class Agenda {
  private steps: (() => void)[] = [];
  private added: (() => void)[] = [];

  /** Des étapes à faire tout de suite après ce qui est en cours. */
  next(...steps: (() => void)[]) {
    this.added.push(...steps);
  }

  /** Une étape à faire après tout le reste. */
  last(step: () => void) {
    this.steps.push(step);
  }

  clear() {
    this.steps = [];
    this.added = [];
  }

  get empty() {
    return !this.steps.length && !this.added.length;
  }

  /** Avance tant que `blocked` est faux. */
  run(blocked: () => boolean) {
    for (;;) {
      this.steps.unshift(...this.added.splice(0));
      if (!this.steps.length || blocked()) return;
      this.steps.shift()!();
    }
  }
}
