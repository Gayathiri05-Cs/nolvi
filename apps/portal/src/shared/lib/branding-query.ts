// Clé de la requête de branding de l'org (logo + couleur), partagée par le shell qui la lit et par l'échange
// de magic-link qui l'invalide : avant l'échange, la requête échoue en 401 et rien ne la relançait.
export const BRANDING_QUERY_KEY = ["portal-branding"] as const;
