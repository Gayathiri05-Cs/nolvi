import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrandedShell } from "@/app/app";
import * as api from "@/shared/lib/api";
import { MagicLinkPage } from "./magic-link-page";

vi.mock("@/shared/lib/api", () => ({
  portalApi: { branding: vi.fn(), exchange: vi.fn() },
}));

afterEach(() => {
  window.history.replaceState({}, "", "/");
});

describe("MagicLinkPage : branding après l'échange", () => {
  it("affiche le logo de l'agence après l'échange réussi, sans recharger la page", async () => {
    // Arrange : avant l'échange, pas de session (401) ; après, le branding de l'org.
    window.history.replaceState({}, "", "/?token=jeton");
    vi.mocked(api.portalApi.branding)
      .mockRejectedValueOnce(new Error("401"))
      .mockResolvedValue({ orgName: "Agence", logo: "https://logos.example/l.png", brandColor: null });
    vi.mocked(api.portalApi.exchange).mockResolvedValue(new Response(null, { status: 200 }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    // Act
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <BrandedShell>
            <Routes>
              <Route path="/" element={<MagicLinkPage />} />
              <Route path="/dashboard" element={<p>tableau de bord</p>} />
            </Routes>
          </BrandedShell>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Assert
    expect(await screen.findByText("tableau de bord")).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: "Agence" })).toHaveAttribute("src", "https://logos.example/l.png");
    expect(api.portalApi.branding).toHaveBeenCalledTimes(2);
  });
});
