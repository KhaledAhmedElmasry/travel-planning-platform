// Phase 7, bookings area: access rules (BK-01, role x route access). Read-only.
import { expect, test } from "@playwright/test";
import { loginAsAdmin, loginAsDemo } from "./support/login";

// source: Excel ACC-10 / ACC-11 - a guest who opens a restricted page goes to login and comes back
for (const path of ["/bookings", "/bookings?type=hotels&tab=cancelled"]) {
  test(`BK-01 a guest who opens ${path} is sent to log in and returns afterwards`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL((u) => u.pathname === "/login" && u.searchParams.get("returnTo") === path);
  });
}

// source: 07-browser area file, role x route access: Admin, Airline and Hotel Moderator are forbidden on /bookings
for (const [role, login] of [
  ["admin", (p: import("@playwright/test").Page) => loginAsAdmin(p)],
  ["airline moderator", (p: import("@playwright/test").Page) => loginAsDemo(p, "demo.airline@yallaway.local")],
  ["hotel moderator", (p: import("@playwright/test").Page) => loginAsDemo(p, "demo.hotel.cairo@yallaway.local")],
] as const) {
  test(`BK-01 the ${role} cannot open /bookings or a checkout page (forbidden)`, async ({ page }) => {
    await login(page);
    for (const path of ["/bookings", "/checkout/flight/665f1c2a9b1e8a00123400a1"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/forbidden/);
    }
  });
}
