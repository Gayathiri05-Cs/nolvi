// Limiteur de concurrence en processus : au plus `max` tâches en cours, les autres attendent dans l'ordre d'arrivée.
// Sert à borner les rendus Chromium simultanés (mémoire du conteneur) sans dépendance supplémentaire.

export const DEFAULT_PDF_MAX_CONCURRENCY = 2;

/** Lit PDF_MAX_CONCURRENCY ; une valeur absente, non entière ou < 1 retombe sur le défaut. */
export function resolvePdfMaxConcurrency(raw: string | undefined): number {
  const value = (raw ?? "").trim();
  if (!/^\d+$/.test(value)) return DEFAULT_PDF_MAX_CONCURRENCY;
  const parsed = Number(value);
  return parsed >= 1 ? parsed : DEFAULT_PDF_MAX_CONCURRENCY;
}

// File d'attente bornée : au-delà, le rendu est refusé tout de suite au lieu de garder une requête HTTP
// ouverte pendant une rafale (chaque attente retient une connexion jusqu'au délai du proxy).
export const DEFAULT_PDF_MAX_QUEUE = 50;

/** Levée quand la file d'attente des rendus est pleine : à traduire en 503 côté HTTP. */
export class RenderQueueFullError extends Error {
  constructor() {
    super("RenderLimiter: file d'attente des rendus PDF pleine.");
    this.name = "RenderQueueFullError";
  }
}

export class RenderLimiter {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly max: number,
    private readonly maxQueue: number = DEFAULT_PDF_MAX_QUEUE,
  ) {
    if (!Number.isInteger(max) || max < 1) throw new Error("RenderLimiter: max doit être un entier >= 1.");
    if (!Number.isInteger(maxQueue) || maxQueue < 0) {
      throw new Error("RenderLimiter: maxQueue doit être un entier >= 0.");
    }
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) {
      if (this.waiting.length >= this.maxQueue) throw new RenderQueueFullError();
      // Le créneau est transmis directement au suivant : `active` ne redescend pas entre les deux.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.active += 1;
    }
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active -= 1;
    }
  }
}
