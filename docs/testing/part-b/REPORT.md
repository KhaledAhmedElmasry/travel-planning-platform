# Part B testing report (Tester B: Shafey)

Checklist: `Yallaway-Testing-Part-B.pdf`, sections S, G, H, I, J, K and L (140 checks).
Tested on 6 December 2026 against `develop` at `3e03c4d`, running locally (backend `npm run start:dev` on :3000,
frontend `npm run dev` on :3001, the shared MongoDB Atlas database, Stripe test mode with `stripe listen` forwarding
webhooks). `develop` has moved on since then (for example #494, #495, #496); those changes were not part of this run.

- Every check, its result, its screenshot and a note: [Results.md](Results.md) (also [Results.html](Results.html)).
- Every screenshot is in [screenshots/](screenshots), named after the check: `B-G07.png`; extra views are named
  `<id>-<what>.png` (for example `B-K18-author.png`). No check failed in the final run, so there are no `-FAIL.png` files.

## 1. Summary

| Section | Pass | Fail | Partial | Total |
|---|---|---|---|---|
| S. Before you start | 1 | 0 | 0 | 1 |
| G. Itineraries | 28 | 0 | 0 | 28 |
| H. Blog and community | 19 | 0 | 0 | 19 |
| I. Airline moderator | 34 | 0 | 0 | 34 |
| J. Hotel moderator | 22 | 0 | 0 | 22 |
| K. Admin | 22 | 0 | 1 | 23 |
| L. Everywhere | 13 | 0 | 0 | 13 |
| **Total** | **139** | **0** | **1** | **140** |

## 2. What does not work

No check of Part B failed. Every first failure was looked at against its screenshot; each one turned out to be a
mistake in the test script, not in the app (see section 6), and passed once the script was corrected.

The smaller problems the checks did show are in section 4.

## 3. Partly working or not checkable

| Check | Result | Why |
|---|---|---|
| B-K12 invitation email | Partial | The backend log shows both invitation emails were sent ("[Travel Platform] You have been invited as Airline Moderator" and "... Hotel Moderator"). The moderators were created with test addresses (`@yallaway.local`), so no real inbox was opened. [screenshot](screenshots/B-K12.png) |

## 4. Smaller findings (the checks pass)

### 4.1 The last amenity of a hotel cannot be removed (B-J02)

In the hotel profile form, removing the last amenity is refused: "Keep at least one amenity. An empty list cannot be
saved." So once a hotel has amenities it cannot go back to having none from the UI. Everything else in the profile
(name, address, city and country, description, photos, stars) saves and shows on the hotel page. To set Demo Hotel
Cairo back to its seed values (no amenities) I had to use the API.

| Removing the last amenity | Profile saved | Hotel page |
|---|---|---|
| ![amenity](screenshots/B-J02-amenity-refused.png) | ![saved](screenshots/B-J02.png) | ![page](screenshots/B-J02-hotel-page.png) |

### 4.2 A negative budget amount is refused by the browser, not by the app (B-G11)

Typing -5 as a budget amount is refused, but only by the browser's own number check (a browser tooltip "Value must be
greater than or equal to 0."). The other fields show the app's own field messages under the field.

![B-G11 negative amount](screenshots/B-G11-negative.png)

### 4.3 A deactivated airline still sees "Create flight" (B-K15)

When the admin deactivates an airline, its moderator's Flights page says "Your airline is deactivated. This page is
not available while your airline is deactivated." The "Create flight" button is still shown above the message.
Everything else in B-K15 works: the flight leaves search, a new booking is refused (409 "The flight belongs to an
inactive airline."), the existing booking stays Confirmed, and after reactivating the flight is back in search.

![B-K15 moderator page](screenshots/B-K15-moderator.png)

### 4.4 Other notes

| Check | Finding |
|---|---|
| B-I02 (uploads) | Uploaded files are saved on each developer's own disk (`backend/uploads`, not in git), but the database is shared. Demo Air's original logo file (`/uploads/airlines/011d6198-...png`) did not exist on this PC (404), so it could not be uploaded again after the logo test. Demo Air now points to the test logo file, which exists only on this PC; other PCs show no logo for Demo Air, as this PC did before. Name and code were set back. [screenshot](screenshots/B-I02.png) |
| B-K06 | During a forced password change, typing another address (for example `/bookings`) opens that page; the API refuses the other calls with 403 "You must change your temporary password before continuing". [screenshot](screenshots/B-K06.png) |
| B-H14 | Public pages are cached (ISR, up to 60 s): a new post took about 11 s to appear on the author page. [screenshot](screenshots/B-H14.png) |
| B-K22 | Unhiding content is not written to the audit log (hiding is). This matches the documented list of audit actions (`AuditAction` in `openapi.yaml`). [screenshot](screenshots/B-K22.png) |
| B-K21 | The register API accepts an extra `"role": "admin"` field without an error and ignores it: the new account is a normal user. Safe, but the field could be refused. [screenshot](screenshots/B-K21.png) |

## 5. What works

All checks pass except B-K12 (partial); the note for each one in [Results.md](Results.md) says what was seen. In
short:

- **S, setup:** sign-up and email verification (link from the backend's development log, see section 7).
- **G, itineraries:** create with title, countries and start date (private by default; empty title, a title over
  100 characters and no country refused), edit, list ordered by last change, days with a city from a list (no free
  text), moving the start date moves every day, activities with time, cost, currency and up to 5 JPG/PNG photos of at
  most 5 MB, budget items in four categories and any currency (edit, delete), intercity transport costs, budget
  summary by category and by day, city groups, deleting and reordering days, conversion to the account currency,
  hotel and flight search from a day, linked bookings in the budget, PDF download, public and private, another user's
  itinerary cannot be edited or opened when private, cloning (credit to the author, all days, activities and budget),
  a clone is independent of its original, deleting with a confirm pop-up, the 60-day limit.
- **H, blog:** drafts and publishing, tags (5 at most, 30 characters each), images (5 at most, JPG/PNG, 5 MB),
  drafts hidden from the blog and search, my posts list, attached itinerary, edit and delete (confirm pop-up), no
  edit/delete on other people's posts, comments (add, edit, delete, 500 characters, in order), author page, likes
  (one per user), reporting posts, comments, itineraries and reviews (a reason is required), favourites,
  notifications (mark one or all as read, the bell count follows).
- **I, airline moderator:** airline profile and logo (JPG/PNG, 5 MB), own profile, create flight (field messages,
  airports from a list, no same airport twice, no past dates, arrival after departure compared in UTC, flight number
  format and no duplicate on the same day), local airport times, one cabin per category, seats and prices, baggage
  per cabin, editing with bookings (airports locked, seats not below those used or held), a time change notifies the
  passengers, a price change does not change existing bookings, seats left and holds hide the flight from searches
  for too many passengers, baggage policy and cancellation tiers (duplicates and out-of-range values refused),
  bookings list and passenger CSV, departed and cancelled flights cannot be edited, cancelling a flight refunds 100%
  and notifies, another airline's flights are closed (403).
- **J, hotel moderator:** hotel profile and photos, rooms (add, edit, no duplicate number, field rules), bookable
  dates (overlap refused), reserved nights cannot be removed or blocked (also not while a traveler holds them),
  price changes do not change existing reservations, blocked nights are not offered, availability calendar,
  a room with reservations cannot be deactivated or deleted, deactivated rooms are not offered, check-in/out times and
  cancellation tiers (shown on the hotel page and in the booking steps), reservations list and dashboard, replies to
  reviews, another hotel is closed (403).
- **K, admin:** accounts list (search, role and status filters, 10 per page), suspend and reactivate (login refused
  while suspended, bookings and posts kept, notification and email), temporary password with a forced change
  (a password without a digit refused), create airline, hotel and moderators (a moderator without its airline or
  hotel refused), moderators must change the temporary password and see only their own airline or hotel, provider
  deactivate and reactivate with notifications, bookings list (read only, filters), reports (dismiss, hide, delete;
  hidden content seen only by its author and admins), hiding and deleting directly, no admin sign-up, audit log,
  analytics by date range.
- **L, everywhere:** paging by 10, friendly empty states, confirm pop-ups, field messages, busy buttons, 404 page
  with a way out, tablet and phone sizes (11 pages each, nothing wider than the screen, menus open), pickers instead
  of typing, clear titles and menus, Back keeps the search, same look and the plane icon on every page, local airport
  times, USD everywhere (itinerary budgets keep their own currency by design).

## 6. What I changed

**No application code was changed.** The findings above are reported, not fixed. The only changes in this branch
are this report, the results table, the screenshots (plus the downloaded itinerary PDF and passenger CSV), the test
scripts used (for reference) and the `AI_PROMPTS.txt` entry.

### 6.1 Test scripts corrected (the app was right)

When a check failed, I looked at its screenshot before deciding. Each of these was the test's mistake, not the app's:

| Check | What the test assumed | What the app actually does (correct) |
|---|---|---|
| Date pickers in G and I | Any calendar on the page can be used | Only the calendar that is open; the test's date picker was rewritten to use it |
| I03, J03 | The file picker works as soon as the page opens | The page must finish loading first; the test waits and tries again |
| I07 | Choosing CAI twice shows an error | CAI is not offered in the arrival list once it is the departure |
| I08 | Past days are disabled at once | They are disabled once a departure airport is chosen |
| H01, H16 | My posts list has tags, images and comment ids | The list is short; the full post (`GET /api/posts/{id}`) has them |
| H14 | The author page updates at once | It is cached up to 60 s; the test reloads until the post shows (about 11 s) |
| J02 | The last amenity can be removed in the form | It is refused (finding 4.1); the seed value was put back through the API |
| J14 | The button is called "Cancel" | It is "Cancel reservation" |
| J15 | The room is free right after B-J12 | The test waits for the B-J12 hold to expire (10 minutes) |
| J17 | The booking summary can be opened as the hotel moderator | It is a traveler page (403 for moderators); the test opens it as the traveler and goes through the Summary and Policies steps; it also waits for the form to be ready before typing |
| K02, K17 | Column headers are written as "Name", "Reference" | They are shown in capitals |
| K07, K11 | The password box label is exactly "New password" | The label also holds the hidden "*"; the test finds the box by its role |
| K10 | The form can be sent without a hotel | The Create button stays disabled until one is chosen (that is the refusal) |
| K15 | The "deactivated" message is the first line of the page | It is below the page header |
| K18 | Comments are in the page when it opens | They are loaded right after; the test waits for them |
| K20 | A toast confirms the delete on the same page | The page goes to /itineraries; the test checks the delete through the API |
| K21 | Registering with `role: "admin"` is refused | It is accepted as a normal user; the test checks the role |
| K22 | My suspend action is on the first audit page | Newer actions push it further; the test goes through the pages |
| L03 | The cancel button is "Cancel" | It is "Go back" |

### 6.2 Shared demo data changed by the checks and set back

| Data | Changed by | Set back to |
|---|---|---|
| Demo Air name, code | B-I02 | "Demo Air", "DA" (the original logo file was not on this PC, see 4.4) |
| Demo Airline moderator's own profile | B-I04 | its previous name, phone and currency |
| Demo Air baggage policy | B-I22 | 50.00 USD, 2 bags |
| Demo Air cancellation tiers | B-I24 to B-I26 | 14 days 100%, 7 days 50%, 2 days 25% |
| Demo Hotel Cairo profile | B-J02 | name, address, Cairo / EG, 4 stars, description, no amenities, no photos |
| Demo Hotel Cairo policies | B-J17 | check-in 14:00, check-out 12:00, 14 days 100%, 7 days 50%, 2 days 25% |
| A seed review of Demo Hotel Cairo | B-K18, B-K20 | report dismissed; hidden, then visible again |

Some first runs stopped halfway and left a changed value (the Demo Air tiers, the Demo Hotel Cairo policies, the
test airline left deactivated); each one was put back through the API right away and checked again afterwards.
Only my own traveler account was suspended or had its password reset.

## 7. Method and what was not done

- The checks were run with Playwright in Microsoft Edge, one screenshot per check; the reruns ran in visible windows.
  The guide asks for testing by hand without AI tools; this run was automated with Claude Code instead. The scripts
  are in [automation/](automation) so every result can be reproduced (copy the folder to `frontend/tester-b/`, then
  from `frontend/`: `npx playwright test -c tester-b/tester-b.config.ts`; screenshots go to a `Tester-B` folder next
  to the repository). Some sections change shared demo data and set it back (section 6.2).
- No screen recordings were made; the evidence is the screenshots.
- Emails: B-S01 used a test address (`tester.b.*@yallaway.local`) instead of a real one, and its verification link
  was taken from the backend's development log. The emails of B-I19, B-K05, B-K12 and B-K16 were checked in the
  backend log ("Email sent: ..."), not in an inbox (B-K12 is Partial for this reason).
- B-G28: days 1 to 59 were added through the API to save time; day 60 and the refusal of a 61st were checked in the
  editor.
- Test data left in the shared database: accounts `tester.b.*@yallaway.local`, the airline "Tester B Air 33856" and
  the hotel "Tester B Hotel 10652" (both active) with their moderators, Demo Air flights `TB####`, Demo Hotel Cairo
  rooms `TB#####`, itineraries and posts named "Tester B ...". Unpaid holds expire by themselves. Their ids are kept
  locally and can be removed on request.
