import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "@/shared/i18n";
import { DemoAccountBox } from "./demo-account-box";

const ACCOUNT = { email: "demo@example.com", password: "NolviDemo2026" };

afterEach(async () => {
  await i18n.changeLanguage("fr");
});

describe("DemoAccountBox", () => {
  it("affiche l'e-mail, le mot de passe et deux boutons Copier en français", async () => {
    await i18n.changeLanguage("fr");
    const html = renderToStaticMarkup(<DemoAccountBox account={ACCOUNT} />);
    expect(html).toContain("Compte de démonstration");
    expect(html).toContain("demo@example.com");
    expect(html).toContain("NolviDemo2026");
    expect(html.match(/>Copier</g)).toHaveLength(2);
  });

  it("est en anglais sans lettre accentuée française", async () => {
    await i18n.changeLanguage("en");
    const html = renderToStaticMarkup(<DemoAccountBox account={ACCOUNT} />);
    expect(html).toContain("Demo account");
    expect(html.match(/>Copy</g)).toHaveLength(2);
    expect(html).not.toMatch(/[éèêàçùôî]/);
  });
});
