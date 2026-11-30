import { describe, expect, it } from "vitest";
import {
  DEFAULT_PDF_MAX_CONCURRENCY,
  RenderLimiter,
  RenderQueueFullError,
  resolvePdfMaxConcurrency,
} from "./render-limiter";

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("resolvePdfMaxConcurrency", () => {
  it("retombe sur 2 sans valeur ou avec une valeur invalide", () => {
    expect(resolvePdfMaxConcurrency(undefined)).toBe(DEFAULT_PDF_MAX_CONCURRENCY);
    expect(resolvePdfMaxConcurrency("")).toBe(2);
    expect(resolvePdfMaxConcurrency("beaucoup")).toBe(2);
    expect(resolvePdfMaxConcurrency("0")).toBe(2);
    expect(resolvePdfMaxConcurrency("-1")).toBe(2);
    expect(resolvePdfMaxConcurrency("1.5")).toBe(2);
  });

  it("lit une valeur entière positive", () => {
    expect(resolvePdfMaxConcurrency("1")).toBe(1);
    expect(resolvePdfMaxConcurrency(" 4 ")).toBe(4);
  });
});

describe("RenderLimiter", () => {
  it("refuse un maximum invalide", () => {
    expect(() => new RenderLimiter(0)).toThrow();
  });

  it("n'exécute jamais plus de max tâches à la fois et traite la file dans l'ordre", async () => {
    const limiter = new RenderLimiter(2);
    const gates = [deferred(), deferred(), deferred(), deferred()];
    const started: number[] = [];
    let running = 0;
    let peak = 0;
    const jobs = gates.map((gate, index) =>
      limiter.run(async () => {
        started.push(index);
        running += 1;
        peak = Math.max(peak, running);
        await gate.promise;
        running -= 1;
        return index;
      }),
    );

    await Promise.resolve();
    expect(started).toEqual([0, 1]);

    gates[0].resolve();
    await jobs[0];
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);

    gates[1].resolve();
    gates[2].resolve();
    gates[3].resolve();
    expect(await Promise.all(jobs)).toEqual([0, 1, 2, 3]);
    expect(started).toEqual([0, 1, 2, 3]);
    expect(peak).toBe(2);
  });

  it("libère le créneau quand la tâche échoue", async () => {
    const limiter = new RenderLimiter(1);
    await expect(limiter.run(() => Promise.reject(new Error("rendu en échec")))).rejects.toThrow("rendu en échec");
    await expect(limiter.run(async () => "suite")).resolves.toBe("suite");
  });

  it("refuse tout de suite un rendu quand la file d'attente est pleine", async () => {
    const limiter = new RenderLimiter(1, 1);
    const gate = deferred();
    const running = limiter.run(() => gate.promise);
    const queued = limiter.run(async () => "en file");
    await expect(limiter.run(async () => "de trop")).rejects.toBeInstanceOf(RenderQueueFullError);
    gate.resolve();
    await running;
    await expect(queued).resolves.toBe("en file");
    await expect(limiter.run(async () => "après")).resolves.toBe("après");
  });

  it("refuse une file d'attente invalide", () => {
    expect(() => new RenderLimiter(1, -1)).toThrow();
    expect(() => new RenderLimiter(1, 1.5)).toThrow();
  });
});
