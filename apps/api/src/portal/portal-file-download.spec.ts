import { describe, expect, it } from "vitest";
import { attachmentContentDisposition, portalFileDownloadPath } from "./portal-file-download";

describe("portalFileDownloadPath", () => {
  it("renvoie le chemin same-origin de téléchargement d'un fichier", () => {
    expect(portalFileDownloadPath("abc")).toBe("/portal/files/abc/download");
  });

  it("encode l'identifiant pour qu'il ne puisse pas changer de chemin", () => {
    expect(portalFileDownloadPath("a/b?c#d")).toBe("/portal/files/a%2Fb%3Fc%23d/download");
  });
});

describe("attachmentContentDisposition", () => {
  // Valeur du paramètre filename="..." (premier), sans les guillemets.
  const fallbackOf = (header: string): string => /filename="([^"]*)"/.exec(header)?.[1] ?? "";

  it("commence par attachment", () => {
    expect(attachmentContentDisposition("devis.pdf")).toMatch(/^attachment;/);
  });

  it("garde un nom ASCII simple tel quel", () => {
    const header = attachmentContentDisposition("devis.pdf");
    expect(fallbackOf(header)).toBe("devis.pdf");
    expect(header).toContain("filename*=UTF-8''devis.pdf");
  });

  it("n'émet ni CR, ni LF, ni guillemet non échappé pour un nom hostile", () => {
    const header = attachmentContentDisposition('a"b\r\nSet-Cookie: x=1\r\n.pdf');
    expect(header).not.toMatch(/[\r\n]/);
    // Les seuls guillemets sont ceux qui encadrent le nom de repli.
    expect(header.match(/"/g)).toHaveLength(2);
    expect(fallbackOf(header)).toBe("a_b__Set-Cookie: x=1__.pdf");
  });

  it("neutralise le backslash, le pourcent et les caractères hors ASCII imprimable dans le nom de repli", () => {
    const fallback = fallbackOf(attachmentContentDisposition("a\\b%c\u0000d\u007fé.pdf"));
    expect(fallback).toBe("a_b_c_d__.pdf");
    expect(fallback).toMatch(/^[\x20-\x7e]*$/);
  });

  it("encode le nom UTF-8 en RFC 5987", () => {
    const header = attachmentContentDisposition("Devis été.pdf");
    expect(header).toContain("filename*=UTF-8''Devis%20%C3%A9t%C3%A9.pdf");
    expect(fallbackOf(header)).toBe("Devis _t_.pdf");
  });

  it("encode aussi ' ( ) * dans filename*", () => {
    expect(attachmentContentDisposition("a'(b)*.txt")).toContain("filename*=UTF-8''a%27%28b%29%2A.txt");
  });

  it("encode CR et LF dans filename* sans les laisser passer", () => {
    expect(attachmentContentDisposition("x\r\ny")).toContain("filename*=UTF-8''x%0D%0Ay");
  });

  it("se replie sur file pour un nom vide", () => {
    const header = attachmentContentDisposition("");
    expect(fallbackOf(header)).toBe("file");
    expect(header).toContain("filename*=UTF-8''file");
  });

  it("se replie sur file pour un nom d'espaces ou de caractères de contrôle seuls", () => {
    expect(fallbackOf(attachmentContentDisposition("   "))).toBe("file");
  });
});
