// Helpers for the Phase 7 shell-auth specs (p7-shell-auth-*.spec.ts). New accounts are created through the API
// (audit.<scenario>.<timestamp>@example.test) so the shared demo accounts are never changed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { loginAsAdmin } from "./login";

/** Password of the throwaway audit accounts (not a demo or admin password). Rule ACC-01: 8+ chars, letter + digit. */
export const NEW_PASSWORD = "Audit2026x";
export const OTHER_PASSWORD = "Audit2027y";

export type Account = { id: string; name: string; email: string; password: string };

export function auditEmail(tag: string): string {
  return `audit.${tag}.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.test`;
}

/** Registers a Registered User through POST /api/auth/register (ACC-01); does not log in. */
export async function registerAccount(request: APIRequestContext, tag: string): Promise<Account> {
  const email = auditEmail(tag);
  const name = `Audit ${tag}`;
  const res = await request.post("/api/auth/register", { data: { name, email, password: NEW_PASSWORD, acceptTerms: true } });
  expect(res.status(), `register ${email}`).toBe(201);
  const body = (await res.json()) as { id: string };
  return { id: body.id, name, email, password: NEW_PASSWORD };
}

export async function loginApi(request: APIRequestContext, email: string, password: string): Promise<number> {
  return (await request.post("/api/auth/login", { data: { email, password } })).status();
}

/** Types the credentials into the open /login form and submits. */
export async function submitLogin(page: Page, email: string, password: string): Promise<void> {
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

/** Expects the inline error under a form field: aria-invalid plus the linked error text (GEN-02). */
export async function expectFieldError(page: Page, name: string, text: RegExp = /\S/): Promise<void> {
  const input = page.locator(`input[name="${name}"]`);
  await expect(input).toHaveAttribute("aria-invalid", "true");
  const describedBy = (await input.getAttribute("aria-describedby")) ?? "";
  expect(describedBy, `aria-describedby of ${name}`).not.toBe("");
  await expect(page.locator(`[id="${describedBy.split(" ")[0]}"]`)).toContainText(text);
}

/** A separate browser context logged in as the seeded admin (ACC-18); close it when done. */
export async function adminContext(browser: Browser, baseURL: string | undefined): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await loginAsAdmin(page);
  await page.close();
  return context;
}

/** ADMIN_EMAIL from backend/.env (the password is never read here). */
export function adminEmail(): string {
  const env = readFileSync(join(__dirname, "..", "..", "..", "backend", ".env"), "utf8");
  const line = env.split(/\r?\n/).find((l) => l.startsWith("ADMIN_EMAIL="));
  if (!line) throw new Error("ADMIN_EMAIL missing in backend/.env");
  return line.slice("ADMIN_EMAIL=".length).trim();
}

export async function adminSuspend(admin: BrowserContext, id: string): Promise<void> {
  const res = await admin.request.patch(`/api/admin/accounts/${id}/suspend`, { data: { reason: "Phase 7 audit" } });
  expect(res.status(), "admin suspend").toBe(200);
}

export async function adminReactivate(admin: BrowserContext, id: string): Promise<void> {
  const res = await admin.request.patch(`/api/admin/accounts/${id}/reactivate`, { data: { reason: "Phase 7 audit" } });
  expect(res.status(), "admin reactivate").toBe(200);
}

export const SKIP_MOBILE = "creates or changes accounts on the shared database: desktop project only";

/** ADMIN_PASSWORD from backend/.env, only to type it into the login form of SA-13. */
export function adminPassword(): string {
  const env = readFileSync(join(__dirname, "..", "..", "..", "backend", ".env"), "utf8");
  const line = env.split(/\r?\n/).find((l) => l.startsWith("ADMIN_PASSWORD="));
  if (!line) throw new Error("ADMIN_PASSWORD missing in backend/.env");
  return line.slice("ADMIN_PASSWORD=".length).trim();
}
