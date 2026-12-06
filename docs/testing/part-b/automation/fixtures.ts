// Shared fixtures for the Tester B run.
// - `shot` (auto): after every test, one screenshot named after the checklist id ("A-C05 ..." -> A-C05.png,
//   or A-C05-FAIL.png when the test failed) in the Tester-A evidence folder.
// - `ev`: lets a test choose which page is photographed (ev.use(otherPage)) and add notes for the results table.
// - Accounts: the main "Tester B" traveler is created once (state file, git-excluded); the password is generated and
//   only kept in .state/, never printed.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";

export { expect };
export const OUT = join(__dirname, "..", "..", "..", "Tester-B");
const STATE = join(__dirname, ".state");
const NOTES = join(__dirname, ".results-notes");
for (const d of [OUT, STATE, NOTES]) mkdirSync(d, { recursive: true });

type Ev = { page: Page | null; use: (p: Page) => void; note: (s: string) => void; notes: string[] };

export const test = base.extend<{ ev: Ev; shot: void }>({
  ev: async ({}, use) => {
    const ev: Ev = { page: null, notes: [], use: (p) => (ev.page = p), note: (s) => void ev.notes.push(s) };
    await use(ev);
  },
  shot: [
    async ({ page, ev }, use, info) => {
      await use();
      const id = info.title.split(" ")[0];
      const failed = info.status !== info.expectedStatus;
      for (const n of [`${id}.png`, `${id}-FAIL.png`]) rmSync(join(OUT, n), { force: true });
      const p = ev.page && !ev.page.isClosed() ? ev.page : page;
      try {
        await p.waitForTimeout(400);
        await p.screenshot({ path: join(OUT, `${id}${failed ? "-FAIL" : ""}.png`), timeout: 15_000 });
      } catch (e) {
        ev.notes.push(`(screenshot failed: ${(e as Error).message.split("\n")[0]})`);
      }
      writeFileSync(join(NOTES, `${id}.json`), JSON.stringify({ id, failed, notes: ev.notes, error: info.error?.message?.split("\n").slice(0, 3).join(" ") ?? null }));
    },
    { auto: true },
  ],
});

// ---------- env / accounts ----------
function backendEnv(name: string): string {
  const env = readFileSync(join(__dirname, "..", "..", "backend", ".env"), "utf8");
  const line = env.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} missing in backend/.env`);
  return line.slice(name.length + 1).trim();
}
export const demoPassword = () => backendEnv("DEMO_PASSWORD");
export const TRAVELER1 = "demo.traveler1@yallaway.local";
export const strongPassword = () => `Tb${randomBytes(6).toString("hex")}9`;
export const uniq = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;

export type Account = { email: string; password: string; name: string };

/** Registers a new traveler through the API (does not log in). */
export async function register(request: APIRequestContext, tag: string): Promise<Account> {
  const acc = { email: `tester.b.${tag}.${uniq()}@yallaway.local`, password: strongPassword(), name: `Tester B ${tag}` };
  const res = await request.post("/api/auth/register", { data: { ...acc, acceptTerms: true } });
  expect(res.status(), `register ${acc.email}`).toBe(201);
  return acc;
}

export async function apiLogin(request: APIRequestContext, email: string, password: string): Promise<void> {
  const res = await request.post("/api/auth/login", { data: { email, password } });
  expect(res.status(), `login ${email}`).toBe(200);
}

/** The main Tester B traveler (one account for sections C, D, E, F, L); created on first use. */
export async function main(request: APIRequestContext): Promise<Account> {
  const file = join(STATE, "main.json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as Account;
  const acc = await register(request, "main");
  writeFileSync(file, JSON.stringify(acc));
  return acc;
}
export async function loginMain(page: Page): Promise<Account> {
  const acc = await main(page.request);
  await apiLogin(page.request, acc.email, acc.password);
  return acc;
}
export const loginTraveler1 = (page: Page) => apiLogin(page.request, TRAVELER1, demoPassword());

/** Types credentials into the /login form. */
export async function formLogin(page: Page, email: string, password: string): Promise<void> {
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

// ---------- backend log (dev-only email links) ----------
export function backendLog(): string {
  const f = process.env.BACKEND_LOG;
  if (!f) throw new Error("BACKEND_LOG not set");
  return readFileSync(f, "utf8").replace(/\u001b\[[0-9;]*m/g, "");
}
export async function linkFromLog(kind: "Verification" | "Password reset", email: string, after = 0): Promise<string> {
  let found: string | undefined;
  await expect
    .poll(() => {
      const lines = backendLog().split(/\r?\n/).slice(after);
      const line = lines.reverse().find((l) => l.includes(`${kind} link for ${email}: `));
      found = line?.split(`${kind} link for ${email}: `)[1]?.split(" ")[0];
      return found;
    }, { timeout: 20_000 })
    .toBeTruthy();
  const u = new URL(found!);
  return u.pathname + u.search;
}
// complete lines only (the file ends with a newline, so the last split item is empty)
export const logLines = () => backendLog().split(/\r?\n/).length - 1;

// ---------- dates ----------
export const DAY_MS = 86_400_000;
export const dayAt = (n: number) => new Date(Date.now() + n * DAY_MS).toISOString().slice(0, 10);
export const money = (cents: number) => (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
