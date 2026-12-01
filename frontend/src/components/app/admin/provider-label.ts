// Provider option label, shared by Create Moderator (ACC-13, client form) and Analytics (BON-01, server page)
// (a plain module: the server page cannot call a function exported from a "use client" file).

/** GET /api/admin/providers item (openapi ProviderListItem): code for airlines, cityId/countryCode for hotels. */
export type Provider =
  | { id: string; type: "airline"; name: string; code: string; active: boolean }
  | { id: string; type: "hotel"; name: string; cityId: string; countryCode: string; active: boolean };

/** code -> name from GET /api/countries and cityId -> name from GET /api/cities (full names, team leader 1 Dec). */
export type LocationNames = { countryNames: Record<string, string>; cityNames: Record<string, string> };

// "Name (code)" or "Name (City, Country)", "(inactive)" when deactivated (team leader 1 Dec).
// A name missing from the lists falls back to the raw id, as on the favourites list (team leader 24 Nov).
export function providerLabel(provider: Provider, { countryNames, cityNames }: LocationNames): string {
  const details =
    provider.type === "airline"
      ? provider.code
      : `${cityNames[provider.cityId] ?? provider.cityId}, ${countryNames[provider.countryCode] ?? provider.countryCode}`;
  return `${provider.name} (${details})${provider.active ? "" : " (inactive)"}`;
}
