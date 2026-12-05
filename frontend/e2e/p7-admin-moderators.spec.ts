// Phase 7 browser pass, area admin: creating moderators (/admin/moderators/new). Sources: Requirements UPDATED.xlsx ACC-13
// ("create a hotel or airline moderator account (name, email, role) linked to exactly one hotel or airline, with a temporary
// password set by the admin. The moderator must change the password on first login"), GEN-02 (validation), GEN-01-B (01b);
// quoted in .claude/notes/full-audit/01a-mandatory-1.md / 01b-bonus.md. Scenario ids: 07-browser/admin.md. Desktop only.
// Every test creates its own hotel / airline (no moderator yet) and its own moderator email.
import { expect, test, type Page } from "@playwright/test";
import { loginAsAdmin } from "./support/login";
import { adminApi } from "./support/p7-hotels";
import { expectFieldError, submitLogin } from "./support/p7-shell-auth";
import { accountsApi, bareAirline, bareHotel, baseOf, deactivateProvider, escapeRegex, newModerator, stamp, tempPassword, type Paged } from "./support/p7-admin";

async function fillBasics(page: Page, o: { name: string; email: string; role: "Hotel moderator" | "Airline moderator" }): Promise<void> {
  await page.goto("/admin/moderators/new");
  await page.locator('input[name="name"]').fill(o.name);
  await page.locator('input[name="email"]').fill(o.email);
  await page.getByRole("combobox", { name: "Role", exact: true }).click();
  await page.getByRole("option", { name: o.role, exact: true }).click();
}

async function chooseProvider(page: Page, label: "Hotel" | "Airline", providerName: string): Promise<void> {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: new RegExp(`^${escapeRegex(providerName)}`) }).click();
}

type Provider = { id: string; name: string; moderators: { id: string; email: string }[] };
async function providerOf(admin: Parameters<typeof accountsApi>[0], type: "airline" | "hotel", name: string, id: string): Promise<Provider | undefined> {
  const res = await admin.get(`/api/admin/providers?type=${type}&search=${encodeURIComponent(name)}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as Paged<Provider>).items.find((p) => p.id === id);
}

// AD-13. source: ACC-13 (linked to exactly one hotel, temporary password set by the admin).
test("AD-13 an admin creates a hotel moderator linked to one hotel from the form", async ({ page, playwright, baseURL }) => {
  const admin = await adminApi(playwright, baseOf(baseURL));
  const hotel = await bareHotel(admin, "ad13");
  const email = `audit.ad13.${stamp()}@example.test`;
  try {
    await loginAsAdmin(page);
    await fillBasics(page, { name: "Audit AD13 Moderator", email, role: "Hotel moderator" });
    await chooseProvider(page, "Hotel", hotel.name);
    await page.locator('input[name="temporaryPassword"]').fill(tempPassword());
    await page.getByRole("button", { name: "Create moderator" }).click();
    await expect(page.getByText("Moderator account created.")).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/accounts$/);

    const account = (await accountsApi(admin, { search: email })).items.find((a) => a.email === email);
    expect(account, "the account is in GET /api/admin/accounts").toBeDefined(); // tdd-allow: the row content is then compared field by field
    expect(account).toMatchObject({ role: "hotel_moderator", status: "active", name: "Audit AD13 Moderator" });
    const provider = await providerOf(admin, "hotel", hotel.name, hotel.id);
    expect(provider?.moderators.map((m) => m.email), "exactly this moderator is linked to the hotel").toEqual([email]);
    await page.goto(`/admin/accounts?search=${encodeURIComponent(email)}`);
    await expect(page.getByRole("table", { name: "Accounts" }).locator("tbody tr").filter({ hasText: email })).toContainText("Hotel moderator");
  } finally {
    await deactivateProvider(admin, "hotel", hotel.id);
    await admin.dispose();
  }
});

// AD-14. source: ACC-13 (airline moderator linked to one airline).
test("AD-14 an admin creates an airline moderator linked to one airline from the form", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const airline = await bareAirline(admin, "ad14");
  const email = `audit.ad14.${stamp()}@example.test`;
  const password = tempPassword();
  try {
    await loginAsAdmin(page);
    await fillBasics(page, { name: "Audit AD14 Moderator", email, role: "Airline moderator" });
    await chooseProvider(page, "Airline", airline.name);
    await page.locator('input[name="temporaryPassword"]').fill(password);
    await page.getByRole("button", { name: "Create moderator" }).click();
    await expect(page.getByText("Moderator account created.")).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/accounts$/);

    expect((await accountsApi(admin, { search: email })).items.find((a) => a.email === email)).toMatchObject({ role: "airline_moderator", status: "active" });
    expect((await providerOf(admin, "airline", airline.name, airline.id))?.moderators.map((m) => m.email)).toEqual([email]);
    // the moderator can log in with the temporary password and the account carries exactly this airline
    const mod = await playwright.request.newContext({ baseURL: base });
    try {
      const login = await mod.post("/api/auth/login", { data: { email, password } });
      expect(login.status()).toBe(200);
      const me = (await (await mod.get("/api/auth/me")).json()) as { role: string; airlineId?: string; hotelId?: string };
      expect(me).toMatchObject({ role: "airline_moderator", airlineId: airline.id });
      expect(me.hotelId).toBeUndefined();
    } finally {
      await mod.dispose();
    }
  } finally {
    await deactivateProvider(admin, "airline", airline.id);
    await admin.dispose();
  }
});

// AD-15. source: ACC-13 + GEN-02 (field-level errors next to the field). Status codes of the API refusals: not in source (Q0).
test("AD-15 the create form refuses a duplicate email, a weak temporary password, an empty name and a missing provider", async ({ page, playwright, baseURL }) => {
  const admin = await adminApi(playwright, baseOf(baseURL));
  const hotel = await bareHotel(admin, "ad15");
  const airline = await bareAirline(admin, "ad15");
  const existing = await newModerator(admin, "hotel_moderator", hotel.id, "ad15");
  const email = `audit.ad15.${stamp()}@example.test`;
  try {
    await loginAsAdmin(page);
    // duplicate email: error under the email field, nothing created
    await fillBasics(page, { name: "Audit AD15 Dup", email: existing.email, role: "Hotel moderator" });
    await chooseProvider(page, "Hotel", hotel.name);
    await page.locator('input[name="temporaryPassword"]').fill(tempPassword());
    await page.getByRole("button", { name: "Create moderator" }).click();
    await expectFieldError(page, "email");
    await expect(page).toHaveURL(/\/admin\/moderators\/new$/);
    expect((await accountsApi(admin, { search: existing.email })).total, "still one account with that email").toBe(1);

    // weak temporary password: error under the password field
    await fillBasics(page, { name: "Audit AD15 Weak", email, role: "Hotel moderator" });
    await chooseProvider(page, "Hotel", hotel.name);
    await page.locator('input[name="temporaryPassword"]').fill("abc");
    await page.getByRole("button", { name: "Create moderator" }).click();
    await expectFieldError(page, "temporaryPassword");
    expect((await accountsApi(admin, { search: email })).total).toBe(0);

    // no provider chosen: the button stays disabled
    await fillBasics(page, { name: "Audit AD15 None", email, role: "Airline moderator" });
    await page.locator('input[name="temporaryPassword"]').fill(tempPassword());
    await expect(page.getByRole("button", { name: "Create moderator" })).toBeDisabled();

    // empty name: the browser blocks the submit, nothing is sent
    await chooseProvider(page, "Airline", airline.name);
    await page.locator('input[name="name"]').fill("");
    await page.getByRole("button", { name: "Create moderator" }).click();
    await expect(page.locator('input[name="name"]:invalid')).toHaveCount(1);
    await expect(page).toHaveURL(/\/admin\/moderators\/new$/);
    expect((await accountsApi(admin, { search: email })).total).toBe(0);

    // API: an empty name, and an airline role with a hotel id, are refused (4xx) and create nothing
    const noName = await admin.post("/api/admin/moderators", { data: { name: "", email, role: "airline_moderator", providerId: airline.id, temporaryPassword: tempPassword() } });
    expect(noName.status()).toBe(400);
    const mismatch = await admin.post("/api/admin/moderators", { data: { name: "Audit AD15 Mismatch", email, role: "airline_moderator", providerId: hotel.id, temporaryPassword: tempPassword() } });
    expect(mismatch.status()).toBeGreaterThanOrEqual(400); // tdd-allow: the shared database size is not fixed; only "more than one page" matters
    expect(mismatch.status()).toBeLessThan(500); // tdd-allow: the exact refusal status is not in the source (Q0); only a 5xx would be a defect
    expect((await accountsApi(admin, { search: email })).total, "no user created by the refused requests").toBe(0);
  } finally {
    await Promise.all([deactivateProvider(admin, "hotel", hotel.id), deactivateProvider(admin, "airline", airline.id)]);
    await admin.dispose();
  }
});

// AD-16. source: ACC-13 "The moderator must change the password on first login" (same forced screen as ACC-07a, SA-28).
test("AD-16 a new airline moderator is forced to change the temporary password before anything else", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const airline = await bareAirline(admin, "ad16");
  const mod = await newModerator(admin, "airline_moderator", airline.id, "ad16");
  const next = `Bb2${tempPassword().slice(3)}`;
  try {
    await page.goto("/login");
    await submitLogin(page, mod.email, mod.password);
    await expect(page).toHaveURL(/\/account\/password$/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Set a new password" })).toBeVisible();
    expect(((await (await page.request.get("/api/auth/me")).json()) as { mustChangePassword: boolean }).mustChangePassword).toBe(true);
    await page.goto("/airline");
    await expect(page).toHaveURL(/\/account\/password$/); // nothing else opens first
    await page.locator('input[name="currentPassword"]').fill(mod.password);
    await page.locator('input[name="newPassword"]').fill(next);
    await page.locator('input[name="confirm"]').fill(next);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page).toHaveURL(/\/airline$/, { timeout: 20_000 }); // landing page after the change: not in source (Q0)
    expect(((await (await page.request.get("/api/auth/me")).json()) as { mustChangePassword: boolean }).mustChangePassword).toBe(false);
  } finally {
    await deactivateProvider(admin, "airline", airline.id);
    await admin.dispose();
  }
});

// AD-17. BLOCKED: GEN-01-B / ACC-13 invitation email needs a real SMTP inbox. The backend only logs the reset and verification
// links (support/backend-log.ts), not the moderator invitation, so there is nothing to read without a mailbox.
// Not written on purpose (a fake test would prove nothing); see results-admin.md.
