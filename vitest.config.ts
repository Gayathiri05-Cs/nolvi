import { defineConfig } from "vitest/config";

// Configuration vitest racine multi-package (Wave 0).
// Liste les configs vitest des packages + les tests d'infra racine (tests/).
// Vitest 4 : `projects` remplace l'ancien fichier vitest.workspace.ts (defineWorkspace supprimé).
export default defineConfig({
  test: {
    projects: [
      "apps/*/vitest.config.ts",
      "packages/*/vitest.config.ts",
      "packages/shared/*/vitest.config.ts",
      {
        test: {
          name: "root",
          include: ["tests/**/*.spec.ts"],
        },
      },
    ],
    coverage: { provider: "v8" },
  },
});
