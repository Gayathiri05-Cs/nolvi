import { afterEach, describe, expect, it, vi } from "vitest";

// Puppeteer simulé : on mesure combien de pages sont ouvertes en même temps, sans lancer de Chromium.
const state = vi.hoisted(() => ({ open: 0, peak: 0 }));

vi.mock("puppeteer", () => ({
  default: {
    launch: async () => ({
      newPage: async () => {
        state.open += 1;
        state.peak = Math.max(state.peak, state.open);
        return {
          setContent: async () => undefined,
          pdf: async () => {
            await new Promise((resolve) => setTimeout(resolve, 5));
            return new Uint8Array([0x25, 0x50, 0x44, 0x46]);
          },
          close: async () => {
            state.open -= 1;
          },
        };
      },
      close: async () => undefined,
    }),
  },
}));

import { PdfService } from "./pdf.service";

async function peakFor(env: string | undefined, renders: number): Promise<number> {
  if (env === undefined) delete process.env.PDF_MAX_CONCURRENCY;
  else process.env.PDF_MAX_CONCURRENCY = env;
  state.open = 0;
  state.peak = 0;
  const service = new PdfService();
  await service.onModuleInit();
  const pdfs = await Promise.all(Array.from({ length: renders }, () => service.renderHtmlPdf("<p>x</p>")));
  expect(pdfs.every((pdf) => pdf.subarray(0, 4).toString() === "%PDF")).toBe(true);
  return state.peak;
}

describe("PdfService : rendus simultanés bornés", () => {
  afterEach(() => {
    delete process.env.PDF_MAX_CONCURRENCY;
  });

  it("deux pages au plus par défaut", async () => {
    expect(await peakFor(undefined, 6)).toBe(2);
  });

  it("respecte PDF_MAX_CONCURRENCY", async () => {
    expect(await peakFor("1", 4)).toBe(1);
    expect(await peakFor("3", 6)).toBe(3);
  });
});
