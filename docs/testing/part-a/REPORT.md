# Part A testing report (Tester A: Shafey)

Checklist: `Yallaway-Testing-Part-A.pdf`, sections A, B, C, D, E, F and L (136 checks).
Tested on 6 December 2026 against `develop` at `3e03c4d`, running locally (backend `npm run start:dev` on :3000,
frontend `npm run dev` on :3001, the shared MongoDB Atlas database, Stripe test mode with `stripe listen` forwarding
webhooks).

- Every check, its result, its screenshot and a note: [Results.md](Results.md) (also [Results.html](Results.html)).
- Every screenshot is in [screenshots/](screenshots), named after the check: `A-C19.png`; a failed check ends in
  `-FAIL.png`; extra views are named `<id>-<what>.png` (for example `A-B29-post.png`).

## 1. Summary

| Section | Pass | Fail | Partial | Total |
|---|---|---|---|---|
| A. As a guest | 16 | 1 | 2 | 19 |
| B. Account | 28 | 1 | 0 | 29 |
| C. Flights | 31 | 1 | 1 | 33 |
| D. Hotels | 21 | 0 | 0 | 21 |
| E. Cancellations and refunds | 16 | 0 | 0 | 16 |
| F. Reviews | 5 | 0 | 0 | 5 |
| L. Everywhere | 12 | 0 | 1 | 13 |
| **Total** | **129** | **3** | **4** | **136** |

## 2. What does not work (bugs)

### Bug 1: a deactivated user's post and public itinerary pages are still shown (A-B29)

After deactivating the account, a guest who opens the post link `/blog/<id>` or the itinerary link
`/itineraries/<id>` still sees the whole post and the whole itinerary. This was checked in a fresh browser and again
about 4 minutes later. The API already answers 404 for both (`GET /api/posts/<id>`, `GET /api/itineraries/public/<id>`)
and the comments box on the same page says "Post not found", so the pages are served from the page cache. The backend
does send the author's post and itinerary tags to `POST /revalidate` on deactivation (`revalidation.service.ts`,
`author()`), and the `REVALIDATE_SECRET` values match, so the refresh is not taking effect for these pages.

Everything else in A-B29 works: deactivation is refused while there is an upcoming confirmed booking (with a clear
message), works after that booking is cancelled, logging in then says "This account has been deactivated", the post is
gone from the blog list and from the author page, and the comment shows "Deleted user".

| Post page after deactivation | Itinerary page after deactivation | Comment shows "Deleted user" |
|---|---|---|
| ![post](screenshots/A-B29-post.png) | ![itinerary](screenshots/A-B29-itinerary.png) | ![comment](screenshots/A-B29-FAIL.png) |

Other steps: [refused with an upcoming booking](screenshots/A-B29-refused.png),
[deactivated](screenshots/A-B29-deactivated.png), [login refused](screenshots/A-B29-login.png),
[author page](screenshots/A-B29-author.png), [post page ~4 minutes later](screenshots/A-B29-later-blog.png),
[itinerary page ~4 minutes later](screenshots/A-B29-later-itineraries.png).

### Bug 2: flight results are not in the order the Sort box shows (A-C06)

With no sort chosen, the Sort box says "Price: low to high", but the flights are listed by departure time. The
frontend default (`frontend/src/app/flights/(search)/flight-search.tsx:25`, price ascending) is shown but not sent to
the API, and the backend default is `departure_time` (`backend/src/flights/dto/search-flights-query.dto.ts:108`).
Example (CAI to DXB): the page shows AV265, AS142, AK226, AK192; by price it should be AK192, AK226, AS142, AV265.
Each sort option, once chosen, works and matches the API order.

![A-C06](screenshots/A-C06-FAIL.png)

### Bug 3: the airport list does not show the city (A-A03)

The guide asks for code, name and city. The drop-down shows "code · name" only. The city is missing for CDG (Paris),
HND (Tokyo), JFK (New York), LHR (London) and RUH (Riyadh) (`frontend/src/components/app/search/flight-search-form.tsx`).
Choosing only from the list, no free text, and refusing a made-up code all work.

![A-A03](screenshots/A-A03-FAIL.png)

## 3. Partly working or not checkable

| Check | Result | Why |
|---|---|---|
| A-A06 hotel page | Partial | Name, stars, rating, amenities and map are shown. No hotel in the seed data has photos ("No photos available"), so the gallery could not be checked. [screenshot](screenshots/A-A06.png) |
| A-A12 reviews on a hotel page | Partial | Reviews are shown, but no hotel has more than one page of reviews, so review paging could not be seen. [screenshot](screenshots/A-A12.png) |
| A-C32 emails | Partial | The backend log shows each email was sent (booking confirmed, refund completed, flight changed, refund failed). The test accounts use `@yallaway.local` addresses, so no real inbox was opened. [screenshot](screenshots/A-C32.png) |
| A-L07 tablet and phone size | Partial | Tablet (768x1024): all pages fine. Phone (375x812): all pages work and the menu opens, but the Account page is 12 px wider than the screen because the long email address does not wrap, so the right edge of the form is cut off. [phone, Account page](screenshots/A-L07-phone-5.png), [tablet](screenshots/A-L07-tablet-1.png) |

## 4. Smaller findings (the checks pass)

| Check | Finding |
|---|---|
| Performance | Hotel search takes 6 to 9 seconds per request with no other load (flight search: under 1 second). With two browsers testing at the same time it went over 30 seconds; the frontend proxy then answered HTTP 500 and pages showed errors. Once, My Bookings showed "This page ran into a problem" (with Try again / Back to home) during such a slow spell; it was fine on every retry. Part of this may be the shared Atlas database. |
| A-C15 | The cancellation policy lists the 100%, 50% and 25% tiers but does not say that under 2 days there is no refund. [screenshot](screenshots/A-C15.png) |
| A-D08 | The hotel search error shows raw field names: "checkOut must be after checkIn". [screenshot](screenshots/A-D08.png) |
| A-D12 | Guests per room: "More children" stops at the room's maximum, "More adults" does not; too many guests are refused only when you press Continue. [screenshot](screenshots/A-D12.png) |
| A-C08 | The seat map is on the booking details page after payment, not inside the booking steps. [screenshot](screenshots/A-C08.png) |
| A-C23 | After a declined card the Pay button is renamed "Retry"; a new card then pays the same booking. [screenshot](screenshots/A-C23.png) |
| Sessions | Sessions depend on the PC clock: with the clock 64 minutes slow, the MongoDB TTL index removed new sessions at once and every request returned 401. Testers should sync their clock. |

## 5. What works

All other checks pass; the note for each one in [Results.md](Results.md) says what was seen. In short:

- **A, guest:** home page, flight and hotel search, flight and hotel details, public itineraries and their search,
  blog search (ordered by likes + comments), tags, author pages, guests sent to log in and brought back afterwards,
  /admin, /airline and /hotel closed to guests.
- **B, account:** sign-up with field rules, email verification link and resend (60 s cooldown), login and logout,
  lock after 5 wrong passwords for 15 minutes (still locked at 8 minutes, open again after 16), the counter resets
  after a good login, the same generic error for a wrong password and an unknown email, forgot and reset password
  (one use only, older link refused, refused after 30 minutes), profile edit, change password, logout after 30 idle
  minutes (a click at 5 minutes still works), another user's booking cannot be opened.
- **C, flights:** one-way and round trip, filters, sorting once chosen, child and infant fares, extra bags, seat map,
  holds with a 10-minute timer, policies checkbox kept after reload, payment with 4242, declined card 0002 then retry,
  3-D Secure card 3155, "Continue payment", expiry after 10 minutes (seats freed, no Continue payment, the checkout
  page says the booking can no longer be paid, the API refuses with 409), seats left goes down after paying and stays
  down, e-ticket PDF, notifications, My Bookings groups, flight change with fare difference or refund.
- **D, hotels:** search by city, dates, guests and rooms, filters and sorting, room list with type, beds, guests and
  price, one or several rooms per reservation, guests per room limits, holds and expiry (rooms freed), two users
  competing for a held room (the whole request is refused, the other room stays free), My Bookings.
- **E, cancellations:** flight refund tiers at 20, 10, 4 and 1 days (100%, 50%, 25%, 0%), round trip refunded by the
  outbound date, departed flights and stays starting today cannot be cancelled, hotel tiers, confirm pop-up with
  the refund amount, refund Pending then Refunded, notifications, a cancelled seat or room can be booked again,
  card 5126 refund shows "Refund failed".
- **F, reviews** (on demo.traveler1's Completed stays, as the guide allows): rating and review update the hotel
  average (2.5 from 2 reviews to 2.33 from 3), text can be removed, edit and delete update the average, a stay that
  is not completed cannot be reviewed, one review per stay even with two rooms (second one: 409), over 1000
  characters refused. Every review written was deleted again.
- **L, everywhere:** paging by 10, friendly empty states, confirm pop-ups, field errors, loading buttons and
  messages, 404 page with a way out, pickers instead of typing, clear page titles and menu, Back keeps search and
  filters, same look and the plane icon, local airport times, USD everywhere.

## 6. What I changed

**No application code was changed.** The bugs above are reported, not fixed. The only changes in this branch are
this report, the results table, the screenshots, the test scripts used (for reference) and the `AI_PROMPTS.txt` entry.

While testing, I corrected my own test scripts when a failure turned out to be the test's mistake and not the
app's. Each one was checked against the screenshot before calling it a test problem:

| Check | What the test assumed | What the app actually does (correct) |
|---|---|---|
| A-A03 | The airport field is typed into | It is a drop-down list |
| A-A06 | Any hotel shows amenities | Picked a hotel that has amenities |
| A-B09 | Resend works at once | There is a 60 s cooldown (429); the test waits 62 s |
| A-B19 | The reset page shows a success text | It goes straight to /login |
| A-C06, A-D07 | The list updates as soon as the URL changes | It updates up to a few seconds later; the test now compares with the API order |
| A-C15 | Summary and policies on one screen | Summary is one step, policies the next |
| A-C17 | The checkbox is still shown after reload | After reload it goes straight to the card form (acceptance kept) |
| A-C23 | The button is still "Pay" after a decline | It becomes "Retry" |
| A-C26 | The checkout page goes quiet on the network | It keeps a connection open; the test waits for the "can no longer be paid" text |
| A-D12 | "More adults" is disabled at the maximum | Only "More children" is; Continue refuses the extra guest |
| A-D19 | The second user reaches the payment step | The booking page refuses earlier |
| A-D21 | Hotel bookings are a table | They are cards |
| A-E16 | The text says "Failed" | It says "Refund failed" |
| A-F01 | The booking has `hotelId` | It has `hotel: { id, name }` |
| A-L05 | (slowed the request to see the spinner) | Slowing it produced a fake 500; now it only watches the button |

Environment fixes (not code): synced the PC clock (see Sessions above); installed the Stripe CLI for webhooks; raised
the test time limits because Stripe's card box took up to 30 s to appear on this network and hotel search was slow.

## 7. Method and what was not done

- The checks were run with Playwright in Microsoft Edge, in visible windows, one screenshot per check. The guide asks
  for testing by hand without AI tools; this run was automated with Claude Code instead. The scripts are in
  [automation/](automation) so every result can be reproduced (copy the folder to `frontend/tester-a/`, then from
  `frontend/`: `npx playwright test -c tester-a/tester-a.config.ts`; screenshots go to a `Tester-A` folder next to
  the repository).
- No screen recordings (such as `A-C-payment.mp4`) were made; the evidence is the screenshots.
- Emails: A-B01 used a test address (`tester.a.*@yallaway.local`) instead of a real one, and the links of A-B08,
  A-B09, A-B19 and A-B21 were taken from the backend's development log (`[dev only] Verification link ...`,
  `Password reset link ...`) instead of an inbox. The links themselves were tested in the browser; email delivery to
  a real inbox was not.
- A-B29 optional part (review shows "Deleted user"): optional, not done (no own Completed stay is possible in one day).
- Test data left in the shared database: Demo Air test flights named `TA####`, rooms named `T######` in Demo Hotel
  Cairo, and accounts `tester.a.*@yallaway.local`. Their ids are kept locally and can be removed on request.
