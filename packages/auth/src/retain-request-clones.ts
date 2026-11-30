import type { BetterAuthPlugin } from "better-auth";

// Contournement du bug undici 6.x (Node 22) : https://github.com/nodejs/undici/issues/3353.
// `Request.clone()` enregistre le flux de la requête d'ORIGINE dans un FinalizationRegistry indexé par le
// clone. Quand un clone jeté est collecté (GC majeur), undici annule ce flux et le corps de l'originale
// devient inutilisable. better-call clone la requête pour lire le corps (clone jeté), puis sign-up, sign-in
// et email-verification re-clonent l'originale : `TypeError: unusable`, donc 500 intermittent.
// On garde une référence forte à chaque clone tant que la requête vit : le registre ne se déclenche plus.
// `onRequest` s'exécute dans le `handler` du routeur, avant le clone de better-call, sur la même instance.
// À retirer quand Node 22 (undici 6) ne sera plus accepté pour une installation depuis les sources ; les
// images tournent sur Node 24 (undici 7), où le plugin reste inoffensif même si le défaut est corrigé.
export const retainRequestClones = {
  id: "nolvi-retain-request-clones",
  onRequest: async (request: Request): Promise<void> => {
    if (Object.prototype.hasOwnProperty.call(request, "clone")) return;
    const kept: Request[] = [];
    const original = request.clone.bind(request);
    Object.defineProperty(request, "clone", {
      value: (): Request => {
        const clone = original();
        kept.push(clone);
        return clone;
      },
    });
  },
} satisfies BetterAuthPlugin;
