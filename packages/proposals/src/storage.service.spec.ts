import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalDiskStorageBackend } from "./local-disk-storage.backend";
import { S3StorageBackend } from "./s3-storage.backend";
import { createStorageBackend, portalFileKey, StorageService } from "./storage.service";

// removeObjects (minio v8) rend les échecs PAR OBJET dans un tableau au lieu de lever : sans lecture de ce
// tableau, un objet non supprimé passerait pour supprimé (archive d'export expirée conservée à l'insu de l'org).

type RemoveObjects = (bucket: string, keys: string[]) => Promise<{ Code: string; Key: string }[]>;

function s3With(removeObjects: RemoveObjects): S3StorageBackend {
  const backend = new S3StorageBackend();
  (backend as unknown as { client: { removeObjects: RemoveObjects } }).client = { removeObjects };
  return backend;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("StorageService.putSignedPdf", () => {
  it("écrit chaque tentative sous sa propre clé : une signature concurrente n'écrase rien", async () => {
    const service = new StorageService();
    const putObject = vi.fn().mockResolvedValue(undefined);
    (service as unknown as { backend: { putObject: typeof putObject } }).backend = { putObject };

    const first = await service.putSignedPdf("p1", Buffer.from("a"));
    const second = await service.putSignedPdf("p1", Buffer.from("b"));

    expect(first).toMatch(/^proposals\/p1\/signed-[0-9a-f-]{36}\.pdf$/);
    expect(second).not.toBe(first);
    expect(putObject).toHaveBeenCalledWith("signed", first, Buffer.from("a"), "application/pdf");
  });
});

describe("S3StorageBackend.removeObjectKeys", () => {
  it("résout quand aucun objet n'est en erreur", async () => {
    const removeObjects = vi.fn<RemoveObjects>().mockResolvedValue([]);

    await expect(s3With(removeObjects).removeObjectKeys("signed", ["a", "b"])).resolves.toBeUndefined();

    expect(removeObjects).toHaveBeenCalledWith(expect.any(String), ["a", "b"]);
  });

  it("ne contacte pas le stockage pour une liste vide", async () => {
    const removeObjects = vi.fn<RemoveObjects>().mockResolvedValue([]);

    await s3With(removeObjects).removeObjectKeys("signed", []);

    expect(removeObjects).not.toHaveBeenCalled();
  });

  it("lève quand le stockage signale un échec par objet, avec le code et jamais la clé", async () => {
    const removeObjects = vi.fn<RemoveObjects>().mockResolvedValue([{ Code: "AccessDenied", Key: "exports/org/secret-key.zip" }]);

    const failure = await s3With(removeObjects)
      .removeObjectKeys("signed", ["exports/org/secret-key.zip"])
      .then(
        () => null,
        (error: unknown) => error as Error & { code?: string },
      );

    expect(failure).not.toBeNull();
    expect(failure?.code).toBe("AccessDenied");
    expect(failure?.message).not.toContain("secret-key");
  });
});

describe("createStorageBackend", () => {
  it.each([[undefined], [""], ["  "], ["s3"], [" s3 "]])("choisit S3 pour STORAGE_DRIVER=%j", (driver) => {
    const env = driver === undefined ? {} : { STORAGE_DRIVER: driver };

    expect(createStorageBackend(env)).toBeInstanceOf(S3StorageBackend);
  });

  it("choisit le disque pour local avec un dossier absolu, valeurs rognées", () => {
    const dir = join(tmpdir(), "nolvi-factory");

    expect(createStorageBackend({ STORAGE_DRIVER: " local ", STORAGE_LOCAL_DIR: ` ${dir} ` })).toBeInstanceOf(
      LocalDiskStorageBackend,
    );
  });

  it("refuse local sans dossier ou avec un dossier relatif, en nommant la variable", () => {
    expect(() => createStorageBackend({ STORAGE_DRIVER: "local" })).toThrow(/STORAGE_LOCAL_DIR/);
    expect(() => createStorageBackend({ STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: "  " })).toThrow(/STORAGE_LOCAL_DIR/);
    expect(() => createStorageBackend({ STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: "data/storage" })).toThrow(
      /STORAGE_LOCAL_DIR/,
    );
  });

  it("refuse toute autre valeur de pilote, en nommant la variable", () => {
    expect(() => createStorageBackend({ STORAGE_DRIVER: "disk" })).toThrow(/STORAGE_DRIVER/);
  });
});

describe("StorageService en mode local (tracer)", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "nolvi-service-"));
    vi.stubEnv("STORAGE_DRIVER", "local");
    vi.stubEnv("STORAGE_LOCAL_DIR", dir);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("écrit puis relit un fichier du portail sur le disque, sans URL présignée", async () => {
    const service = new StorageService();
    await service.onModuleInit();

    const key = await service.putPortalFile("org1", "contact1", "file1", "devis.pdf", Buffer.from("octets"), "application/pdf");
    const stream = await service.getPortalFileStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));

    expect(key).toBe("portal/org1/contact1/file1-devis.pdf");
    expect(Buffer.concat(chunks).toString()).toBe("octets");
    expect(await readdir(join(dir, "portal", "portal", "org1", "contact1"))).toEqual(["file1-devis.pdf"]);
    expect(await service.presignedGetObject(key)).toBeNull();
  });

  it("relaie PDF signé, facture, export et liste par préfixe sur le disque", async () => {
    const service = new StorageService();
    await service.onModuleInit();

    const signedKey = await service.putSignedPdf("p1", Buffer.from("signé"));
    const invoiceKey = await service.putInvoicePdf("org1", "inv1", Buffer.from("facture"));
    await service.putExportObject(service.exportObjectKey("org1", "e1"), Readable.from([Buffer.from("zip")]));

    expect((await service.getSignedPdf(signedKey)).toString()).toBe("signé");
    expect((await service.getInvoicePdf(invoiceKey)).toString()).toBe("facture");
    expect(await service.statObjectSize("exports/org1/e1.zip")).toBe(3);
    expect(await service.listObjectKeys("signed", "invoices/org1/")).toEqual([invoiceKey]);

    await service.removeObjectKeys("signed", [invoiceKey]);

    expect(await service.listObjectKeys("signed", "invoices/")).toEqual([]);
  });
});

describe("portalFileKey", () => {
  it("garde exactement la clé historique pour un nom de fichier normal (parité S3)", () => {
    expect(portalFileKey("org1", "c1", "f1", "Devis été.pdf")).toBe("portal/org1/c1/f1-Devis été.pdf");
  });

  it("raccourcit un nom trop long, garde l'extension et le préfixe", () => {
    const filename = `${"é".repeat(300)}.pdf`;

    const key = portalFileKey("org1", "c1", "f1", filename);
    const lastSegment = key.split("/").at(-1) ?? "";

    expect(key.startsWith("portal/org1/c1/f1-")).toBe(true);
    expect(Buffer.byteLength(lastSegment)).toBeLessThanOrEqual(200);
    expect(lastSegment.endsWith(".pdf")).toBe(true);
    expect(lastSegment).not.toContain("�");
  });

  it("raccourcit sans extension quand celle-ci dépasse 16 caractères", () => {
    const filename = `${"a".repeat(300)}.${"b".repeat(40)}`;

    const lastSegment = portalFileKey("org1", "c1", "f1", filename).split("/").at(-1) ?? "";

    expect(Buffer.byteLength(lastSegment)).toBeLessThanOrEqual(200);
  });

  it("ne coupe jamais au milieu d'un point de code", () => {
    const filename = "😀".repeat(100);

    const lastSegment = portalFileKey("org1", "c1", "f1", filename).split("/").at(-1) ?? "";

    expect(Buffer.byteLength(lastSegment)).toBeLessThanOrEqual(200);
    expect(Array.from(lastSegment.slice("f1-".length)).every((c) => c === "😀")).toBe(true);
  });
});
