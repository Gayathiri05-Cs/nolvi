// Téléchargement d'un fichier partagé du portail, servi par l'API (pilote de stockage local, ou repli sans URL
// présignée). Deux fonctions pures, sans dépendance, pour pouvoir les tester sans base.

const FALLBACK_FILENAME = "file";

// Chemin same-origin du téléchargement : le portail est servi derrière un proxy qui route /portal/* vers l'API
// (Caddyfile), donc un lien relatif suffit et le cookie portal_session suit. L'identifiant est encodé pour qu'une
// valeur étrangère ne puisse pas changer de chemin.
export function portalFileDownloadPath(fileId: string): string {
  return `/portal/files/${encodeURIComponent(fileId)}/download`;
}

// RFC 5987 : encodeURIComponent laisse passer ' ( ) * que la grammaire des attr-char n'accepte pas.
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

// En-tête Content-Disposition d'un fichier envoyé par l'agence : le nom est libre (saisi par un tiers) et revient à
// un autre navigateur. Injection d'en-tête : aucun CR, LF ni guillemet ne passe dans le nom de repli ; les noms avec
// accents (fréquents chez les agences françaises) sont portés par filename*, que les navigateurs préfèrent.
export function attachmentContentDisposition(filename: string): string {
  const name = filename.trim() === "" ? FALLBACK_FILENAME : filename;
  // Tout sauf l'ASCII imprimable (0x20 à 0x7E), le guillemet, le backslash et le pourcent devient « _ ».
  const fallback = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeRfc5987(name)}`;
}
