import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DemoAccountDto } from "@nolvi/shared";

// Encadré du compte de démonstration, affiché sur l'onglet de connexion seulement quand l'instance le déclare
// (DEMO_ACCOUNT_EMAIL et DEMO_ACCOUNT_PASSWORD, réglage d'exécution lu via la config publique).
const COPIED_FEEDBACK_MS = 2000;
const COPY_BUTTON_CLASS =
  "inline-flex min-h-6 items-center rounded border border-slate-200 px-2 text-xs text-slate-900 hover:bg-slate-50";

interface CopyRowProps {
  label: string;
  value: string;
}

function CopyRow({ label, value }: CopyRowProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
    } catch {
      // Presse-papiers indisponible (contexte non sécurisé) : la valeur reste visible et sélectionnable.
      setCopied(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="min-w-0">
        <span className="block text-slate-500">{label}</span>
        <code className="break-all font-mono text-slate-900">{value}</code>
      </span>
      <button type="button" onClick={() => void handleCopy()} className={COPY_BUTTON_CLASS}>
        {copied ? t("auth:login.demo.copied") : t("auth:login.demo.copy")}
      </button>
    </div>
  );
}

export function DemoAccountBox({ account }: { account: DemoAccountDto }) {
  const { t } = useTranslation();
  return (
    <section
      aria-label={t("auth:login.demo.title")}
      className="mb-6 flex flex-col gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600"
    >
      <p className="font-semibold text-slate-900">{t("auth:login.demo.title")}</p>
      <p>{t("auth:login.demo.hint")}</p>
      <CopyRow label={t("auth:login.demo.email")} value={account.email} />
      <CopyRow label={t("auth:login.demo.password")} value={account.password} />
    </section>
  );
}
