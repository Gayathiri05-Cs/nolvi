import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { sql } from "kysely";
import { startPostgres } from "../../../../tests/setup/testcontainers";

// Connexion inactive coupée par le serveur (redémarrage de Postgres : 57P01) — real Postgres, AUCUN mock.
// Sans écouteur `error` sur le pool Kysely, pg-pool émet un événement `error` non géré qui fait tomber le
// process (et rend api-tests instable au teardown). On prouve : l'erreur est journalisée avec son code, sans
// planter, et le pool rouvre une connexion pour la requête suivante.

type Db = typeof import("./client").db;
type CloseDb = typeof import("./client").closeDb;

describe("pool Kysely : une connexion inactive coupée par le serveur ne fait pas tomber le process (real Postgres)", () => {
  let container: { uri: string; stop: () => Promise<void> };
  let db: Db;
  let closeDb: CloseDb;

  beforeAll(async () => {
    container = await startPostgres();
    // Fixer DATABASE_URL AVANT d'importer le client (lu à la construction du module).
    process.env.DATABASE_URL = container.uri;
    ({ db, closeDb } = await import("./client"));
  }, 120_000);

  afterAll(async () => {
    await closeDb?.();
    await container?.stop();
  });

  it("journalise le 57P01 d'une connexion inactive puis répond à la requête suivante", async () => {
    // Arrange : une connexion du pool Kysely, revenue inactive après la requête.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await sql`select 1`.execute(db);
    const admin = new pg.Client({ connectionString: container.uri });
    await admin.connect();

    try {
      // Act : le serveur coupe les autres connexions client, comme à l'arrêt de Postgres.
      await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where pid <> pg_backend_pid() and datname = current_database() and backend_type = 'client backend'",
      );

      // Assert
      await vi.waitFor(() => {
        expect(warn).toHaveBeenCalledWith("Nolvi : connexion Postgres inactive perdue (pool Kysely)", "57P01");
      });
      const { rows } = await sql<{ one: number }>`select 1 as one`.execute(db);
      expect(rows).toEqual([{ one: 1 }]);
    } finally {
      await admin.end();
      warn.mockRestore();
    }
  });
});
