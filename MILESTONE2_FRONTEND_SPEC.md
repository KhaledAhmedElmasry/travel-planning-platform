# Milestone 2: Frontend Spec + Design Brief (Travel Planning & Booking Platform)

> **Team copy, 23 Nov 2026.** Changes from the original: the "Questions to ask first" (Q1–Q15) are replaced by the decisions taken on 22 Nov (from `design-system/yallaway/MASTER.md`), §5 Brand is updated to match, and §5.1 describes So3ad's final look (hijab). Everything else is unchanged.
>
> **Sources of truth (only these):** `docs/milestone1/Project description updated.md` (the ".md") and `docs/requirements/Final_ SP1_Reviewed_Requirements UPDATED.xlsx` (the "Excel"; it is identical to the non-UPDATED copy), plus `Mock Data UPDATED.xlsx` for the reference data.
> Every item is tagged with its source: an Excel id (e.g. `FLT-11`) or a `.md §x.y` section.
> Items marked **[DESIGN DECISION]** come from the team leader, not from the sources.
> Items marked **[GAP]** are needed to build the UI but are not written in the sources. Decide them; don't treat them as requirements.
> Items marked **(Bonus)** are optional (Excel "Bonus" sheet). Do the mandatory ones first (.md §2, §12).

Deadline: **11 Dec 2026** (.md §7.2).
Stack: **Next.js App Router + React + TypeScript** (.md §1.1), integrated with the existing NestJS backend (Milestone 1).

## ⚠️ Instructions for the AI design/coding tool reading this file (UI UX Pro, Claude Code, Claude Design)

1. **Read this whole file before you start.** It is the full scope. Don't add pages or features that aren't here, and don't drop any.
2. **Ask the team leader (Khaled) before you design or build anything that this file doesn't settle.** Never guess. Ask with multiple-choice popup questions when your tool has them (up to 4 per popup, with a "(Recommended)" option first), otherwise in plain text. Repeat any question he skipped.
3. **The decisions below (D1–D15) are settled.** Ask about anything new you find while working (for example a state, an edge case or a layout this file doesn't cover).
4. Keep every requirement id (e.g. `FLT-11`) next to the screen you make, so the work stays traceable.
5. Backend validation and authorization stay the real protection. The UI only mirrors them (GEN-13).
6. Mark every choice you made yourself as "[assumed]" in your output, so Khaled can confirm it.

### Decisions already taken (22 Nov 2026, details in `design-system/yallaway/MASTER.md`)
| # | Topic | Decision |
|---|---|---|
| D1 | Brand name | **Yallaway** (wordmark, header, footer, auth pages, SEO titles) |
| D2 | Font | **Plus Jakarta Sans** for everything, self-hosted with `next/font` |
| D3 | Icons | **Outline icons from Lucide** (`lucide-react`), one icon family |
| D4 | Corners | 8px inputs and buttons, 12px cards, full-round only for avatars and status pills |
| D5 | Imagery | Real photos for hotels and destinations; So3ad flat illustrations for empty, error, loading and success states |
| D6 | So3ad's name and voice | Spelled **"So3ad"**; English lines with an occasional yalla / mabrouk / habibi; funny and sassy, never mean |
| D7 | So3ad's look | "The Techie": fitted lilac hijab, loose hip-length purple hoodie, cyan joggers, lavender sneakers, phone always in hand (§5.1) |
| D8 | Motion | Subtle; everything respects `prefers-reduced-motion` |
| D9 | Traveler navigation | Top navbar only (hamburger drawer on mobile); moderators and admin use a left sidebar |
| D10 | Itinerary day reordering | Drag handle **and** up/down buttons |
| D11 | Booking wizard | One page with a stepper; the booking id is in the URL so a refresh resumes the right step |
| D12 | Charts | Bars everywhere (+ one line for revenue over time), always with a table alternative |
| D13 | Terms & Privacy text | Placeholder text written by us, clearly marked |
| D14 | Cloud deployment bonus | Decide around 5 Dec; keep it deployable (no local-only assets) |
| D15 | Tablet and mobile scope | Every page reflows; detailed mobile designs for public pages, search, booking, payment, My Bookings and the itinerary editor; dashboards reflow sensibly |

---

## 0. Milestone 2 deliverables (.md §7.2, §13.2)

- A complete Next.js frontend, integrated with the backend
- Working mandatory workflows for **all roles**: Guest, Registered User, Admin, Airline Moderator, Hotel Moderator
- Responsive public and authenticated pages
- Registration, login and profile management
- Flight and hotel search and booking workflows
- Payment and cancellation interfaces
- Itinerary creation, editing, budgeting and sharing
- Blog and community interfaces
- Airline and hotel moderator dashboards
- Admin management and moderation interfaces
- Loading, error and confirmation states everywhere
- Final README with setup instructions, updated `AI_PROMPTS.txt`, and a GitHub history showing contributions
- Frontend validation and route protection **must not replace** backend validation and authorization (.md §7.2, §14, GEN-13)
- Optional bonus: cloud deployment of both frontend and backend. If you claim it, only the deployed version is evaluated (.md §7.3)

---

## 1. Global rules every page must follow

| Rule | Source |
|---|---|
| Auth tokens live only in **httpOnly, Secure, SameSite cookies**. Never use localStorage, sessionStorage or any other JS-readable storage. The frontend gets the current user from `GET /api/auth/me`. | ACC-19, .md §8.1 |
| Session expires after **30 minutes with no authenticated request**. When that happens, send the user to login. On a 401 caused by an expired access token, call **`POST /api/auth/refresh`** once and retry; if refresh fails, go to login. | ACC-06, ACC-19 |
| A guest who tries a restricted action (book, review, post, and also like, comment, report) goes to login and **returns to that action** afterwards. | ACC-10, BLG-02 |
| **Field-level validation messages** on every form, shown inline under each field. | GEN-02, ACC-01 |
| **Confirmation dialog** before destructive actions (delete, cancel). | GEN-03, .md §6.7 |
| **Friendly empty states** whenever a list or search returns nothing. | GEN-04 |
| **Paginate** every list longer than 10 rows (page size 10). | GEN-05 |
| Flight times are shown in **each airport's local time zone**. | GEN-06, FLT-03, FLT-17 |
| Image upload rules: **JPG or PNG, ≤ 5 MB each, ≤ 5 images per post / activity / hotel, 1 logo per airline**. Reject anything else with an error. | GEN-08 |
| Clear **loading, success and error** feedback on every action. Responsive on **desktop, tablet and mobile**. Prevent common input errors and give recovery options. | GEN-16, .md §6.7 |
| Clear information architecture, logically grouped content, correctly structured menus and intuitive navigation. Users can go back or cancel without losing unrelated data. | GEN-14 |
| Visible actions, understandable labels, few steps. | GEN-15 |
| Consistent color palette, typography, spacing, alignment and component styling everywhere. | GEN-17 |
| All flight and hotel prices, payments and refunds are in **one platform currency**. Booking prices are never converted; only itinerary budgets are. | PAY-04, ITN-18 |
| Hidden content (hidden by an admin) is visible **only to its author and admins**. | GEN-10 |
| Content an admin hid shows a **"Hidden" badge** to its author and admins, and is gone for everyone else. | GEN-10 |
| Money from the backend is in **integer cents** of the platform currency (openapi). Always format it (e.g. 12000 → "$120.00"), show the currency code, and send cents back. Itinerary budgets are decimals. | PAY-04, openapi |
| A deactivated user's comments and reviews show the author as **"Deleted user"**. Their posts and public itineraries are hidden. | ACC-12 |
| Booking lifecycle shown in the UI: **Pending Payment → Confirmed → Completed**, plus **Pending Payment → Expired** and **Confirmed → Cancelled**. | GEN-11 |
| Public pages need **SEO metadata**. | .md §9 |
| Don't use a single rendering strategy for the whole app; justify each choice at evaluation (table in §9 below). | .md §9 |

Reference data (Mock Data, seeded by the backend, GEN-12, FLT-02). Read endpoints: `GET /api/airports`, `GET /api/countries`, `GET /api/cities`, `GET /api/currencies`, `GET /api/attractions` (all paginated, with search and filters):
- Airports: CAI, DXB, LHR, JFK, CDG, HND, RUH, FRA (IATA code, name, city, country, IANA time zone)
- Cities: cairo, dubai, london, new_york, paris, tokyo, riyadh, frankfurt
- Countries: EG, AE, GB, US, FR, DE, JP, SA
- Supported currencies (from Countries.csv): EGP, AED, GBP, USD, EUR, JPY, SAR
- Attractions att-1…att-8 exist in the dataset, but no requirement displays them. **Decision: show them only on the home page's popular destination cards** [DESIGN DECISION]

---

## 2. Roles, home pages and navigation

ACC-04: after login, each role **lands on its role's home page**. The content of each home page is a [GAP]. A suggestion is given per role below.

| Role | Home page after login | Main navigation |
|---|---|---|
| Guest | Public home [DESIGN DECISION]: **hero with So3ad + flight/hotel search box**, **featured public itineraries**, **popular destinations** (cards for the 8 seeded cities, each showing its attraction from Attractions.csv) | Flights, Hotels, Itineraries (public), Blog, Log in, Sign up |
| Registered User | User home [DESIGN DECISION]: **upcoming trips** (next flight and hotel bookings), **quick flight/hotel search**, **My itineraries shortcut**, **unread notifications preview** | Flights, Hotels, My Bookings, My Itineraries, Explore Itineraries, Blog, My Posts, Notifications bell, Profile menu |
| Airline Moderator | Airline dashboard [DESIGN DECISION]: **upcoming flights list with seats remaining**, **stat cards** (scheduled flights, bookings, seats left), **quick actions** (create flight, edit policies), **recent notifications** | My Airline (profile), Flights, Baggage Policy, Cancellation Policy, Notifications, Profile menu |
| Hotel Moderator | Hotel dashboard [DESIGN DECISION]: **today's check-ins and check-outs**, **stat cards** (rooms, occupancy, reservations), **quick actions** (add room, block dates, policies), **recent reservations** | My Hotel (profile), Rooms, Availability calendar, Policies, Reservations, Notifications, Profile menu |
| Admin | Admin dashboard [DESIGN DECISION]: **open reports count + list**, **account stats** (users, moderators, suspended), **recent audit log entries**, **quick actions** (create moderator, create airline/hotel) | Accounts, Create Moderator, Providers (airlines and hotels), Bookings, Reports, Audit Log, Notifications, Profile menu |

Admin accounts are seeded only. There is **no admin sign-up** (ACC-18).

---

## 3. Every page (with elements, rules, states, endpoints)

Endpoints come from .md §8. Routes the .md tables don't list (.md §8.10 allows extra endpoints) were checked in `docs/api/openapi.yaml` and are written in place. **Three routes exist nowhere and must be added to the backend: see §8.**

### 3.1 Auth & Account

**P-01 Sign up**: `ACC-01`, `POST /api/auth/register`
- Fields: name, email, password, terms-and-privacy consent checkbox (mandatory)
- Password rule: at least 8 characters, at least 1 letter and 1 digit. Show a live rule hint.
- Inline errors: invalid email, email already registered, password breaks the rules, consent not given
- Link to the **Terms & Privacy static page `/terms`** [DESIGN DECISION], also linked from the footer
- Link to Log in
- (Bonus ACC-02) after sign-up, show a "check your email to verify" banner
- States: submitting, error, success: **user is logged in and lands on the user home** [DESIGN DECISION]

**P-02 Log in**: `ACC-04`, `ACC-05`, `POST /api/auth/login`
- Fields: email, password, submit button, link to Sign up, (Bonus ACC-07) "Forgot password?" link
- Failure shows the generic message **"invalid email or password"**
- Suspended account shows an **"account suspended"** message
- After 5 consecutive failures, show a **lockout message (15 minutes)**
- On success, redirect to the role's home page, or back to the pending action (ACC-10)
- If the account must change its password (temporary password from ACC-07a or ACC-13), go to P-03 first

**P-03 Set new password (forced)**: `ACC-07a`, `ACC-13`
- Used by moderators on first login and by accounts the admin reset. Fields: new password, confirm. Same password rules as P-01.

**P-04 Change password**: `ACC-08`, `PATCH /api/auth/change-password`
- Fields: current password, new password (meets the rules), confirm. Field-level errors (e.g. current password wrong).

**P-05 Profile (view + edit)**: `ACC-09`, `ACC-11`, `GET/PATCH /api/users/me`
- Shows name, email, phone, preferred currency
- Editable: name, phone number, preferred currency (a select from the supported currencies). Saves only if all fields are valid.
- Links: Change password (P-04), Deactivate account (P-06)

**P-06 Deactivate my account**: `ACC-12`, `DELETE /api/users/me` (Registered User)
- Confirmation dialog explaining the consequences
- Blocked if the user has upcoming Confirmed bookings: show that error
- On success, log out

**P-07 Logout**: `ACC-06`, `POST /api/auth/logout` (menu action, not a page). Clears cookies, returns to the public home.

**Session expired screen or toast**: `ACC-06`. After it, go to login, then return to the previous page.

(Bonus) **P-08 Verify email** `ACC-02` `GET /api/auth/verify-email`: states success, expired or invalid link.
(Bonus) **P-09 Forgot password** `ACC-07` `POST /api/auth/forgot-password`: email field. The response never reveals whether the email exists.
(Bonus) **P-10 Reset password** `ACC-07` `POST /api/auth/reset-password`: new password form. States: link expired (30 min), link already used.

### 3.2 Notifications: `GEN-01` (`GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/{id}/read`, `PATCH /api/notifications/read-all`)
- **Bell in the header for every logged-in role**, with an **unread count** badge
- **Dropdown or page P-11 with the notification list** (paginated, GEN-05), each item has a **mark as read** action, plus a **"Mark all as read"** button [DESIGN DECISION]
- Notification types: booking confirmation, cancellation and refund, flight schedule change, account suspension, provider suspension or deactivation (also ACC-15, FLT-05, FLT-06, FLT-23, HTL-17, PAY-03)
- Empty state

### 3.3 Flights (Guest + Registered User)

**P-12 Flight search + results**: `FLT-11`, `FLT-12`, `FLT-15`, `GEN-06`, `GET /api/flights/search`. Rendering: Dynamic SSR.
- Search form:
  - Trip type toggle: one-way or round-trip
  - From airport and To airport (select only from the airports list; FLT-02)
  - Departure date (local date at the departure airport)
  - Return date (round trip only)
  - Passengers stepper: **adults (12+), children (2–11), infants (<2)**. At least 1 adult, infants ≤ adults.
  - Optional cabin class filter: Economy, Premium Economy, Business, First
  - Search button
- Results list: only Scheduled flights of active airlines with enough seats. Each result card shows airline, flight number, local departure and arrival times, duration, price, and a select button.
- Round trip shows **outbound options and return options**. The user picks one of each; they become one booking.
- Filters: min price and max price (inclusive). If min > max, show an error. The other criteria are kept.
- Sort: price, duration, departure time
- Empty state: **"no flights found"**
- From a result, choose **flight + cabin category** to continue

**P-13 Flight details**: `FLT-17`, `GET /api/flights/:id`
- Airline (name and logo), flight number, departure and arrival airports, **local** departure and arrival times, duration
- Each cabin category: price, **seats remaining**, baggage allowance (free bag count and max kg per bag)
- The airline's cancellation policy (tiers)
- "Book" button. A guest goes to login and comes back (ACC-10).

**P-14 Flight booking wizard (Registered User)**: `FLT-19`, `FLT-21`, `FLT-22`, `PAY-02`, `PAY-01`, `FLT-12`
The order follows the backend (checked in openapi): the summary is computed **before** the hold, and the policies belong to the held booking.
- Step 1, Passengers. One card per passenger: full name, date of birth, passport or ID number. The passenger type (adult 12+, child 2–11, infant <2) is validated against the date of birth. At least 1 adult, infants ≤ adults. Optional extra baggage per passenger (number of bags and weight) up to the airline's maximum; each extra bag has the same max weight as the free allowance (FLT-08). Fees are added to the total.
- Step 2, Booking summary (`POST /api/flight-bookings`, nothing is reserved yet): flight or flights (both segments for a round trip), passengers, baggage, **total** (adults and children pay the fare, infants pay 10%). Button: **Proceed to payment**.
- Hold (`POST /api/flight-bookings/hold`): seats are held for **10 minutes** and the booking becomes Pending Payment. If not enough seats remain, show the error and go back to the results. **From here on, show the countdown timer, with a So3ad warning near the end** [DESIGN DECISION].
- Step 3, Policies (`GET /api/bookings/flight/{id}/policies`): cancellation tiers and baggage policy, plus a **mandatory acceptance checkbox** (`POST /api/bookings/flight/{id}/accept-policies`). The Pay button stays disabled until it's accepted.
- Step 4, Payment (P-16)
- Step 5, Confirmation (P-17)

### 3.4 Hotels (Guest + Registered User)

**P-15 Hotel search + results**: `HTL-11`, `HTL-12`, `GET /api/hotels/search`. Rendering: Dynamic SSR.
- Form: city or country, check-in, check-out, number of guests, number of rooms (default 1)
- Validation: check-out after check-in, check-in not in the past
- Result card: photo, name, stars, city and country, price per night (the cheapest qualifying room), average rating
- Filters: min and max price per night (inclusive), minimum average rating 1–5 (unrated hotels are excluded when this filter is set)
- Sort: price or rating
- Empty state

**P-18 Hotel details**: `HTL-02`, `HTL-15`, `HTL-24`, `GET /api/hotels/:id`, `GET /api/hotels/:id/rooms/available`, `GET /api/hotels/:id/reviews`
- Profile: name, address, city and country, description, photo gallery, star class, amenities
- Check-in and check-out times, cancellation policy (tiers)
- Average rating, number of ratings, reviews list (newest first, paginated)
- When dates are provided, the free rooms list: type, beds, max occupancy, price per night, **total stay price**, with a multi-select checkbox per room and a "Book selected rooms" button
- Report button on reviews (GEN-09)

**P-19 Hotel booking wizard (Registered User)**: `HTL-16`, `HTL-18`, `PAY-02`, `PAY-01`, `HTL-09`
In the backend, `POST /api/hotel-bookings` creates the hold straight away (checked in openapi), so it is called only when the user proceeds to payment (HTL-18), after the summary. Same order as flights (team leader, 25 Nov 2026).
- Step 1, Guests per room: adults and children (ages 0–17, one age input per child) for each selected room. At least 1 adult per reservation; no room may exceed its max occupancy.
- Step 2, Summary (nothing is held yet; data from `GET /api/hotels/{id}?checkIn&checkOut`): hotel, rooms, dates, guests, nights × price per room, **total**, check-in and check-out times (HTL-09). Button: **Proceed to payment**.
- Hold (`POST /api/hotel-bookings`, on Proceed to payment): all rooms are held together for 10 minutes as one Pending Payment reservation. If any room conflicts, the whole request is rejected with an error and nothing is held; go back to the hotel's rooms. **Countdown timer starts here.**
- Step 3, Policies (`GET /api/bookings/hotel/{id}/policies`): cancellation tiers and check-in/out times, plus the acceptance checkbox (`POST .../accept-policies`)
- Step 4, Payment (P-16), then Confirmation (P-17)

### 3.5 Payment & confirmation (shared by flights and hotels)

**P-16 Payment**: `PAY-01`, `POST /api/payments`, `POST /api/payments/:id/retry`, `GET /api/payments/:id`
- Stripe Elements card form (test mode). Card data never reaches the backend.
- Amount in the platform currency, and the remaining hold time
- States: processing; waiting for confirmation (the booking is confirmed only after the webhook verifies payment); failed, with the error and a **Retry** button until the hold expires; **hold expired**, with the booking Expired and a "search again" action

**P-17 Booking confirmation**: `FLT-23`, `HTL-17`
- Unique booking reference, booking details
- Flights: **Download e-ticket (PDF)** (`GET /api/flight-bookings/:id/e-ticket`)
- Links to My Bookings and booking details. (An in-app notification is also sent.)

### 3.6 My bookings (Registered User), Dynamic SSR

**P-20 My flight bookings**: `FLT-25`, `GET /api/flight-bookings`
- Tabs: **Upcoming, Past, Cancelled**
- Row: reference, flight, date, passengers, cabin, status. Opens details.

**P-21 Flight booking details**: `FLT-25`, `FLT-26`, `PAY-03`, `GET /api/flight-bookings/:id`
- All details: segments, local times, passengers, baggage, total, status, payment status
- **Refund status: Pending, Refunded or Failed** (PAY-03)
- E-ticket download (Confirmed bookings)
- **Cancel booking**: only for a Confirmed booking before departure. A round trip is cancelled as a whole, using the **outbound** segment's tier (FLT-12). Shows the **refund amount from the airline's tiers**, then a confirmation dialog (`POST /api/flight-bookings/:id/cancel`). Blocked after departure.
- (Bonus FLT-27) **Change flight** (`PATCH /api/flight-bookings/{id}/change-flight`): pick another date or flight on the same route and cabin (reuse the search results UI), see the fare difference, then either **pay the difference with Stripe** (P-16) or **see the refund** of a lower fare. Shows a seat-availability error if needed.
- (Bonus FLT-28) **Seat selection** (`PATCH /api/flight-bookings/{id}/seat`): seat map per cabin (available, taken, selected), choose a seat per passenger.

**P-22 My hotel reservations**: `HTL-20`, `GET /api/hotel-bookings`
- Tabs: Upcoming, Past, Cancelled. Row: reference, hotel, rooms, dates, guests, total, status.

**P-23 Hotel reservation details**: `HTL-20`, `HTL-21`, `HTL-23`, `PAY-03`
- All details, payment status and refund status
- **Cancel reservation** (whole reservation only) before the check-in date. Shows the refund from the hotel's tiers on the full total, then a confirmation dialog. There is no partial cancellation.
- If Completed: **Write review** (rating 1–5 plus an optional review up to 1000 characters, one per reservation), then **edit or delete** it (`POST /api/hotel-bookings/:id/review`, `PATCH/DELETE /api/reviews/:id`)

### 3.7 Itineraries (Registered User unless noted)

**P-24 My itineraries**: `ITN-03`, `GET /api/itineraries`. Rendering: Dynamic SSR.
- List: title, countries, start date, number of days, visibility. Sorted by most recently updated. "New itinerary" button. Empty state.

**P-25 Create / edit itinerary basics**: `ITN-01`, `ITN-20`
- Title (required, max 100 characters), one or more countries (from the list), start date, visibility toggle (Public or Private; private by default)
- Delete itinerary, with a confirmation dialog

**P-26 Itinerary editor (private detail)**: `ITN-05/07/08/09/10/12/14/16/18`. Rendering: Dynamic SSR + Client Components.
- If the itinerary is a clone: show **"Cloned from <original title> by <original author>"** (ITN-21 attribution)
- Days list (ITN-05): each day shows its number and date (derived from the start date) and a **city** (required, from the city list) plus notes
- Add day (max 60 days, ITN-05), delete day (with confirmation; renumbers days and recalculates dates and budget; ITN-07), **move day to a new position** (drag or move controls; renumbers and regroups; ITN-08, `PATCH /api/itineraries/{id}/days/reorder`)
- **City groups**: consecutive days in the same city are shown as a group with its day count and **budget subtotal** (ITN-09)
- Activities per day: name, description, optional time, optional cost. Add, edit and delete. Images (attach or remove, GEN-08 rules) (ITN-10, ITN-12)
- Budget entries per day: category (food, accommodation, in-city transport, activities), non-negative amount, currency. Add, edit and delete (ITN-14).
- Transport costs (intercity): mode, from city, to city, amount, currency, day. Add, edit and delete (ITN-16).
- **Budget summary panel** (`GET /api/itineraries/:id/budget-summary`): total by category and by day. It includes activity costs (counted under Activities) and transport. Everything is **converted to the user's preferred currency**, with the **rate date** shown. If the exchange-rate API is down, show a notice that the last cached rates are used. Handle errors (ITN-14, ITN-18, .md §6.5).
- Per city group: **"Find hotels"** (ITN-25). Prefilled check-in is the group's first day and check-out is the day after its last day; the user enters guests and rooms. Results reuse the hotel search UI.
- **"Find flights"** (ITN-26): choose an origin airport. The destination is any airport in the first day's city. Outbound date defaults to the start date, return date to the last day. One-way or round trip. Reuses the flight search UI.
- (Bonus ITN-27) **Link a booking to a day**: a picker of the user's Confirmed flight and hotel bookings (`POST /api/itineraries/{id}/bookings`). Linked bookings appear on their day and in the budget (`grandTotalWithBookings`, never converted).
- (Bonus ITN-28) **Export PDF** button (`GET /api/itineraries/{id}/pdf`).

**P-27 Public itinerary search (Guest + User)**: `ITN-21`, `GET /api/itineraries/public/search`. Rendering: Dynamic SSR.
- Keyword (matches title, country or city). Filters: duration (min and max days), country or city. Paginated results, empty state.

**P-28 Public itinerary detail (read-only)**: `ITN-21`, `GET /api/itineraries/public/:id`. Rendering: ISR with SEO metadata.
- Author (links to the author page), days, activities, budget
- **Clone** button (Registered User; a guest goes to login first). The clone is private, credits the original author, and is independent of the original.
- Report button (GEN-09)

### 3.8 Blog & community

**P-29 Blog listing + search (Guest + User)**: `BLG-02`, `BLG-09`, `GET /api/posts`. Rendering: Dynamic SSR.
- Paginated published posts, filter by tag
- Keyword search (title, tags or author name). Result: title, author, date, excerpt. Ordered by interactions (likes + comments), newest first on ties. Empty state: **"no results"**.

**P-30 Post page**: `BLG-02`, `BLG-05`, `BLG-06`, `BLG-07`, `GET /api/posts/:id`. Rendering: ISR. Likes and comments are Client Components.
- Title, author (links to the author page), date, body, tags (clickable), images, like count
- **Like / unlike** (once per user) (BLG-06)
- **Comments** in chronological order. Add a comment (non-empty, max 500 characters); edit and delete your own (with confirmation) (BLG-05, BLG-07)
- Report post or comment (GEN-09)
- Liking, commenting and reporting need login (ACC-10)
- Author actions: Edit, Delete (BLG-04)

**P-31 Tag page**: `BLG-08`, `GET /api/tags/:tag/posts`. Lists posts with that tag.

**P-32 Author page (public)**: `BLG-12`, `GET /api/authors/:id`. Rendering: ISR. Shows the name, join date, published posts and public itineraries.

**P-33 My posts**: `BLG-03`, `GET /api/posts/mine`. Includes drafts. Shows title, status (Draft or Published), date, like count and comment count.

**P-34 Post editor (create / edit)**: `BLG-01`, `BLG-04`, `BLG-08`, `BLG-10`. Rendering: Dynamic SSR + Client Components.
- Title (required), body (required), up to 5 tags (max 30 characters each), images (GEN-08 rules; attach and remove)
- Buttons: **Save as Draft**, **Publish**. Delete (with confirmation).
- (Bonus BLG-13) **Attach itinerary**: a picker of the author's own itineraries (`PATCH /api/posts/{id}/itinerary`); the post page shows the attached itinerary as a card

**Report modal (shared)**: `GEN-09`, `POST /api/reports` (body: contentType, contentId, reason). Works for posts, comments, reviews and itineraries. Reason field, at most one report per item; show an "already reported" state.

### 3.9 Airline Moderator dashboard (Dynamic SSR)

**P-35 My airline profile**: `FLT-01`, `GET/PATCH /api/airlines/:id`. Edit name, code and logo (1 logo, GEN-08).

**P-36 Flights list**: ⚠️ **no endpoint exists** in the .md or openapi. Add `GET /api/airlines/{id}/flights` (see §8). Shows flight number, route, local times, status (Scheduled, Cancelled or Departed; FLT-30), and actions.

**P-37 Create flight**: `FLT-03`, `POST /api/flights`
- Flight number, departure and arrival airports (from the list), departure and arrival date-times **in each airport's local time**
- Errors: identical airports, arrival not after departure, departure in the past, duplicate flight number on the same date

**P-38 Flight manage / edit**: `FLT-04`, `FLT-05`, `FLT-06`, `FLT-30`
- Cabins (`POST /api/flights/:id/cabins`, `PATCH .../cabins/:cabinId`): category from {Economy, Premium Economy, Business, First}, each at most once per flight, seat count (integer > 0), price (> 0), free bag count, max kg per bag
- Edit (Scheduled flights only): departure and arrival times, cabin prices, seat counts. Airports are locked once the flight has any booking. Seat count can't go below booked + held. Show a note that time changes notify passengers.
- **Cancel flight** (Scheduled only), with a confirmation dialog explaining that all bookings are cancelled with a 100% refund

**P-39 Flight bookings + passengers**: `FLT-29`, `GET /api/flights/:id/bookings`, `GET /api/flights/:id/passengers/export`
- Bookings: reference, passenger names, cabin, seats, status (Confirmed or Cancelled)
- Seats remaining per category
- **Export passenger list as CSV** button

**P-40 Baggage policy**: `FLT-08`, `PUT /api/airlines/:id/baggage-policy`. Price per extra bag (> 0), max extra bags per passenger (≥ 0).

**P-41 Cancellation policy**: `FLT-09`, `PUT /api/airlines/:id/cancellation-policy`
- A tiers editor: rows of (days before departure, integer ≥ 0, unique) and (refund %, 0–100). Add and remove rows. Helper text: "the highest threshold not exceeding the days left applies; no tier means 0%".

### 3.10 Hotel Moderator dashboard (Dynamic SSR)

**P-42 My hotel profile**: `HTL-01`, `PATCH /api/hotels/:id`. Name, address, city and country, description, photos (up to 5), star class, amenities.

**P-43 Rooms list + add/edit**: `HTL-03`, `HTL-05`, `HTL-06`
- Add room (`POST /api/hotels/:id/rooms`): room number or name (unique in the hotel), type, beds, max occupancy (≥ 1), price per night (> 0)
- Edit (`PATCH .../rooms/:roomId`): beds, occupancy, price, availability
- Deactivate (excluded from search) and Delete (only if never reserved) (`DELETE .../rooms/:roomId`), with confirmation. Show the error when the action overlaps a Confirmed or Pending Payment reservation.
- ⚠️ **No endpoint lists all of a hotel's rooms.** `GET /api/hotels/{id}` only returns rooms free for given dates, and `GET /api/hotels/{id}/availability` only returns id + room number + day statuses. Add `GET /api/hotels/{id}/rooms` (see §8).

**P-44 Room availability & blocks**: `HTL-04`, `HTL-05`, `HTL-06`. Endpoints: `POST/PATCH /api/hotels/:id/rooms/:roomId/availability`
- Define bookable date ranges (`POST`, body from/to, both nights inclusive; they can't overlap). `PATCH` with `action`: **remove** bookable nights (409 if Confirmed or Pending Payment reservations exist), **block** nights (409 if overlapping a reservation), **unblock** nights.
- To show the room's current ranges, use the `availableRanges` and `blockedRanges` from the new `GET /api/hotels/{id}/rooms` (§8). There is no GET for the `RoomAvailability` schema today.

**P-45 Availability calendar / status view**: `HTL-08`, `GET /api/hotels/:id/availability`. Choose a date range; each room shows **Available**, **Booked (with reservation reference)** or **Blocked**.

**P-46 Hotel policies**: `HTL-09`, `HTL-10`, `PUT /api/hotels/:id/policies`. Check-in time, check-out time, and a cancellation tiers editor (same component as P-41).

**P-47 Reservations**: `HTL-22`, `GET /api/hotels/:id/reservations`. Guest, dates, status. Paginated.

(Bonus HTL-26) **Reviews page for the moderator**: the hotel's reviews (`GET /api/hotels/{id}/reviews`) with a **Reply** box (`POST /api/reviews/{id}/reply`). The reply is shown under the review on the public hotel page.

### 3.11 Admin dashboard (Dynamic SSR)

**P-48 Accounts**: `ACC-14`, `ACC-15`, `ACC-16`, `ACC-07a`, `GET /api/admin/accounts`
- Table: name, email, role, status, registration date. Search by name or email; filter by role and status. Paginated.
- Row actions: **Suspend / Reactivate** (users and moderators; `PATCH /api/admin/accounts/:id/suspend|reactivate`) with confirmation. **Reset password** to a temporary password (`POST /api/admin/users/:id/reset-password`).

**P-49 Create moderator**: `ACC-13`, `POST /api/admin/moderators`. Name, email, role (hotel or airline moderator), linked to **exactly one** hotel or airline (select), and a temporary password.

**P-50 Providers (airlines + hotels)**: `ACC-15`, `FLT-01`, `HTL-01`
- Create airline (`POST /api/airlines`) and create hotel (`POST /api/hotels`)
- **Deactivate / Reactivate** a provider (`PATCH /api/admin/providers/:type/:id/deactivate|reactivate`) with a confirmation dialog explaining that it's hidden from search and can't be booked, existing Confirmed bookings stay valid, and affected parties are notified
- ⚠️ **No endpoint lists airlines or hotels for the admin**, but the providers table and the Create Moderator `providerId` select both need one. Add `GET /api/admin/providers` (see §8).
- (Bonus BON-01) Analytics dashboard: bookings and revenue per provider over a period (`GET /api/admin/analytics`)

**P-51 All bookings (read-only)**: `ACC-17`, `GET /api/admin/bookings`. Reference, user, provider, dates, amount, status. Filters: type (flight or hotel), status, date range.

**P-52 Reports**: `GEN-09`, `GEN-10`, `GET /api/admin/reports`, `PATCH /api/admin/reports/:id`, `DELETE /api/admin/content/:type/:id`
- Open reports list: content type, content preview, reason, reporter, date
- Resolve: **Dismiss**, **Hide content**, **Delete content** (with confirmation)
- Also hide or delete any post, comment, review or itinerary directly (from the content pages when viewed as admin): `PATCH /api/admin/content/{type}/{id}/hide`, **`.../unhide`** (show an **Unhide** action on hidden content), `DELETE /api/admin/content/{type}/{id}`

**P-53 Audit log**: `GEN-07`, `GET /api/admin/audit-logs`. Admin actions (suspensions, deletions, etc.) with date, admin, action and target. Paginated, filterable.

### 3.12 Other pages
- **404 Not found** and **error page** (GEN-16) [GAP: not named, but needed]
- **403 / No access** page (ACC-11: 403/404 for unauthorised requests)
- **Terms & Privacy** static page `/terms` (linked from sign-up and the footer) [DESIGN DECISION]
- (Bonus BON-02) **Favourites**: save hotels and public itineraries, plus a list page (`POST /api/favourites`, `GET /api/favourites`, `DELETE /api/favourites/{id}`)

---

## 4. Rendering strategy (.md §9) to justify at evaluation

| Page | Strategy |
|---|---|
| Published blog post (P-30) | ISR / Static |
| Blog listing / search (P-29) | Dynamic SSR |
| Public author page (P-32) | ISR / Static |
| Blog editor / drafts (P-33, P-34) | Dynamic SSR + Client Components |
| Likes and comments | Client Components |
| Public itinerary detail (P-28) | ISR / Static |
| Public itinerary search (P-27) | Dynamic SSR |
| Private itinerary detail (P-26) | Dynamic SSR |
| Itinerary editor (P-26) | Dynamic SSR + Client Components |
| User booking pages (P-20–P-23) | Dynamic SSR |
| Flight / hotel search (P-12, P-15) | Dynamic SSR |
| Admin / moderator dashboards | Dynamic SSR |

---

## 5. Design direction [DESIGN DECISIONS from the team leader]

- **Theme:** dark mode only
- **Style:** modern and clean (minimal, lots of whitespace, Airbnb-like clarity)
- **Accent colors:** **purple and cyan blue** on dark backgrounds. Build a full token set from them (primary purple, secondary cyan, neutrals and surfaces for dark UI, plus success, warning, error and info) and check text contrast against WCAG AA.
- **Language:** English only, LTR
- **Layout:** desktop-first, fully responsive for tablet and mobile (GEN-16)
- **Brand:** **Yallaway** (D1)
- Consistent typography scale, spacing scale, radius and shadows (GEN-17)

### 5.1 Mascot: "So3ad" (سعاد), "The Techie" [DESIGN DECISION]
- An Egyptian woman in her **20s**, wearing a **hijab**. An original character: it must not resemble any existing character or brand.
- **Hijab:** soft lilac (`#B3A4DE`, folds and face edge `#9886C8`), fitted close around her face with a short drape at the neck (not oversized). **Skin:** light tan / wheat (`#D9A77E`), big expressive eyes, dark-brown eyebrows (`#3B2416`).
- **Outfit (modest and sporty):** loose, hip-length purple hoodie (`#6E56B8`, hem band and front pocket `#5F4AA3`), long sleeves, white drawstrings; loose cyan joggers (`#4FA9B7`, cuffs `#3D8E9B`) drawn as one piece; low sneakers in soft lavender-white (`#ECEAF4`) with a purple sole (`#5F4AA3`) and cyan laces. Nothing tight or cropped.
- **Same look in every image:** every pose, expression and size uses exactly this hijab, outfit and colors. Only the pose, the face and the prop in her hand change.
- **Signature item:** her phone (`#2B2D45` with a cyan screen), always in hand: she finds the deals online. No headphones.
- Personality: **funny and sassy**, with Egyptian humor in her short lines (keep it friendly, never mean). English with an occasional yalla / mabrouk / habibi.
- Style: **flat 2D vector**, matching the purple and cyan palette, and **animated** with simple loops (Lottie or CSS/SVG). Under reduced motion she shows a still pose.
- Appears **everywhere it helps**:

| Situation | Pose / animation | Example line (English) |
|---|---|---|
| Landing hero | Waving her phone, with a rolling suitcase | "Yalla! Where are we going?" |
| Searching flights/hotels (loading) | Scrolling fast on her phone | "Hold on, I'm haggling for you…" |
| Payment processing | Tapping her phone, waiting | "Don't blink, the bank is thinking." |
| Booking confirmed / payment success | Jumping and celebrating, confetti | "Mabrouk! Your trip is booked." |
| Empty search (no flights/hotels) | Shrugging with an empty map | "Nothing here… try other dates?" |
| Empty lists (no bookings, itineraries, posts, notifications) | Sitting on a suitcase | "So empty! Let's plan something." |
| Error / 404 | Lost, holding an upside-down map | "Even I got lost. Let's go home." |
| Hold expired | Looking at a watch, sighing | "Time's up! The seats ran away." |
| Session expired / login needed (ACC-10) | Holding a key | "Log in first, habibi." |
| Confirmation dialogs (delete/cancel) | Worried face, hands up | "Are you sure? No take-backs!" |
| Onboarding hints / tooltips | Small head avatar pointing | Short tips |

Deliver: a character sheet (front, side and 3/4 views, color palette, expressions: happy, sassy smirk, surprised, sad, thinking), the pose set above, and the animation loop specs (duration, easing, loop or once). The full art spec is in `design-system/yallaway/MASTER.md` §9.

---

## 6. Component inventory (build these as a consistent system)

**Foundations:** color tokens (dark surfaces, purple and cyan accents, semantic colors), typography scale, spacing, radius, elevation, icon set, motion tokens.

**Atoms:** Button (primary, secondary, ghost, destructive, icon; sizes; loading and disabled states) · Text input · Password input (show/hide, rule checklist) · Textarea with character counter (500 for comments, 1000 for reviews) · Select / searchable combobox (airports, cities, countries, currencies) · Multi-select chips (countries, tags ≤ 5) · Date picker / date-range picker · Date-time picker (with an airport time zone label) · Time picker (check-in/out) · Number stepper (passengers, guests, rooms, bags) · Checkbox (consent, policy acceptance, room selection) · Radio / segmented toggle (one-way or round-trip, Draft or Publish, Public or Private) · Switch · Badge / status pill (Pending Payment, Confirmed, Completed, Expired, Cancelled; Scheduled, Cancelled, Departed; Available, Booked, Blocked; Pending, Refunded, Failed; Active, Suspended; Draft, Published; Hidden) · Star rating (display and input 1–5) · Avatar · Tag chip (clickable) · Tooltip · Spinner / skeleton · Link · Divider · Currency amount display (with currency code) · Local-time display (time + airport code + zone).

**Molecules:** Form field (label, input, inline error, hint; GEN-02) · Search bar · Flight search form · Hotel search form · Filter panel (price min/max with a min>max error, rating, cabin, duration, country/city) · Sort dropdown · Pagination (page size 10) · Tabs (Upcoming, Past, Cancelled) · Notification bell with unread badge · Notification item (read/unread, mark as read) · Image uploader (JPG/PNG, ≤ 5 MB, max count, preview, remove, error) · Logo uploader (1) · Cancellation tiers editor (rows of days-before + %) · Passenger card (name, DOB, passport, type badge, extra bags) · Guests-per-room assigner (adults, children with ages 0–17) · Refund preview box · Policy acceptance block · Hold countdown timer · Stripe card element container · Budget entry row · Activity card · Transport cost row · Day card (number, date, city, notes, drag handle) · City group header (day count, subtotal) · Comment item (edit/delete own, "Deleted user") · Like button with count · Review card · Report button and modal · Toast (success, error, info) · Confirmation dialog (GEN-03) · Empty state with So3ad (GEN-04) · Error state with retry · Breadcrumbs / back link (GEN-14) · Stat card.

**Organisms:** Mobile navigation (hamburger drawer) · Public header (logo slot, nav, login/sign-up) · Logged-in header (nav per role, bell, profile menu) · Footer · Moderator/admin sidebar layout · Flight result card · Round-trip outbound/return selector · Flight details panel (cabins table) · Hotel result card · Hotel gallery · Room selection list with total · Booking wizard stepper · Booking summary card · Payment panel · Confirmation panel (reference, e-ticket download) · Booking list row / card · Booking details layout (with payment and refund status) · Itinerary editor layout (days column, budget sidebar) · Budget summary (by category, by day, converted currency, rate date, stale-rates notice) · Itinerary card · Post card · Post editor · Comments section · Author profile header · Data table (sortable, filterable, paginated) for admin and moderators · Availability calendar grid (rooms × dates: Available, Booked + ref, Blocked) · Cabins editor · Reports moderation list · Audit log table · Accounts table with row actions · CSV export button.

**Every page needs these states designed:** default, loading (skeleton or So3ad), empty (So3ad), error (with retry), success (toast or So3ad), plus the mobile and tablet layouts.

---

## 7. Decisions taken on gaps (not in the .md/Excel) + what is still open

Decided by the team leader:
1. Home pages for every role: see §2
2. Terms & Privacy: a separate static page `/terms` (its text is still to be written)
3. After sign-up: logged in, landing on the user home
4. Hold countdown: shown, with a So3ad warning near the end
5. "Mark all as read": added
6. Attractions: only on the home page's popular destination cards
7. **Bonus screens to design:** email verification + forgot/reset password (P-08–P-10), change flight + seat selection (FLT-27 change-flight flow with fare difference payment/refund; FLT-28 seat map), itinerary extras (ITN-27 link bookings to days, ITN-28 PDF export button, BLG-13 attach itinerary to post, HTL-26 moderator review replies), admin analytics dashboard (BON-01: bookings and revenue per provider over a period, charts) and favourites (BON-02: save button on hotels and public itineraries, plus a Favourites page). Email notifications (GEN-01-B) need no screen.

Still open:
- The 3 missing backend endpoints in §8: build them first
- (Q1–Q15 are answered: see D1–D15 at the top of this file)

---

## 8. Backend endpoints to ADD before the dashboards can work

Checked against `docs/api/openapi.yaml` (all 136 operations). Every other route the frontend needs already exists. These three exist **nowhere** but the requirements need them (.md §8 and §14 allow extra endpoints when justified). Add them to the backend and to openapi.yaml.

| # | New endpoint | Access | Needed by | Suggested query params | Suggested response (paginated `{items,page,pageSize,total,totalPages}`) |
|---|---|---|---|---|---|
| 1 | `GET /api/airlines/{id}/flights` | the airline moderator of this airline | P-36 Flights list, airline home (upcoming flights, stat cards); FLT-03/04/05/06/29/30 navigation | `status` (scheduled, cancelled, departed), `from`, `to` (departure date), `page` | flight id, flightNumber, departure/arrival airport (code, timeZone), departureLocal, arrivalLocal, status, cabins (cabinClass, total, booked, held, seatsRemaining, price), hasBookings (so the UI locks the airports, FLT-05) |
| 2 | `GET /api/hotels/{id}/rooms` | the hotel moderator of this hotel | P-43 Rooms list, P-44 availability editor, hotel home (room stat cards); HTL-03/04/05/06 | `active` (true/false), `page` | the full `Room` (id, roomNumber, type, beds, maxOccupancy, pricePerNight, currency, active) + `availableRanges` + `blockedRanges` (the existing `RoomAvailability` / `DateRange` schemas) + `everReserved` (so the UI only offers Delete when allowed, HTL-06) |
| 3 | `GET /api/admin/providers` | admin | P-50 Providers table, P-49 Create Moderator (`providerId` select), admin quick actions; ACC-13, ACC-15, FLT-01, HTL-01 | `type` (airline, hotel; required), `search` (name/code), `active`, `hasModerator`, `page` | id, type, name, code (airlines) or city/country (hotels), logo/photo, active, moderator (id, name, email) or null, createdAt |

Each one must check the role and ownership on the backend (ACC-11, GEN-13): a moderator asking for another provider's id gets 403/404.

Good to know (already exist, easy to miss): `POST /api/auth/refresh`, `PATCH /api/notifications/read-all`, `PATCH /api/admin/content/{type}/{id}/unhide`, `GET /api/flight-bookings?group=` and `GET /api/hotel-bookings?group=` (Upcoming, Past, Cancelled tabs), `GET /api/hotels/{id}/reservations?from=&to=` (today's check-ins and check-outs on the hotel home), `GET /api/admin/reports?status=` (open reports count on the admin home), `GET /api/admin/accounts?role=&status=` (`total` gives the admin account stats), `GET /api/auth/me` returns `airlineId` / `hotelId` / `mustChangePassword` (use it to route moderators to their provider and to force the password change).

---

## 9. Complete route → page map (every one of the 136 operations in openapi.yaml)

Use this when wiring the frontend: every backend route, and the page or component that calls it. The 3 routes from §8 still have to be added.

| Methods | Route | Used by |
|---|---|---|
| POST | `/api/auth/register` | P-01 |
| GET | `/api/auth/verify-email` | P-08 (Bonus) |
| POST | `/api/auth/login` | P-02 |
| POST | `/api/auth/logout` | P-07 (menu) |
| POST | `/api/auth/refresh` | Global (silent refresh on 401) |
| POST | `/api/auth/forgot-password` | P-09 (Bonus) |
| POST | `/api/auth/reset-password` | P-10 (Bonus) |
| POST | `/api/admin/users/{id}/reset-password` | P-48 |
| PATCH | `/api/auth/change-password` | P-04, P-03 |
| GET | `/api/auth/me` | Global (app shell, route guards) |
| GET, PATCH, DELETE | `/api/users/me` | P-05 (GET/PATCH), P-06 (DELETE) |
| POST | `/api/admin/moderators` | P-49 |
| GET | `/api/admin/accounts` | P-48, admin home |
| PATCH | `/api/admin/accounts/{id}/suspend` | P-48 |
| PATCH | `/api/admin/accounts/{id}/reactivate` | P-48 |
| PATCH | `/api/admin/providers/{type}/{id}/deactivate` | P-50 |
| PATCH | `/api/admin/providers/{type}/{id}/reactivate` | P-50 |
| GET | `/api/admin/bookings` | P-51 |
| GET | `/api/admin/analytics` | P-50 analytics (Bonus BON-01) |
| POST | `/api/reports` | Report modal |
| GET | `/api/notifications` | P-11, bell dropdown |
| GET | `/api/notifications/unread-count` | Bell badge |
| PATCH | `/api/notifications/read-all` | P-11 |
| PATCH | `/api/notifications/{id}/read` | P-11, bell dropdown |
| GET | `/api/admin/reports` | P-52, admin home |
| PATCH | `/api/admin/reports/{id}` | P-52 |
| DELETE | `/api/admin/content/{type}/{id}` | P-52, admin actions on content pages |
| PATCH | `/api/admin/content/{type}/{id}/hide` | P-52, admin actions on content pages |
| PATCH | `/api/admin/content/{type}/{id}/unhide` | P-52, admin actions on content pages |
| GET | `/api/admin/audit-logs` | P-53, admin home |
| POST | `/api/airlines` | P-50 (create airline) |
| GET, PATCH | `/api/airlines/{id}` | P-35 (GET/PATCH), P-40, P-41 (current values) |
| GET | `/api/airports` | P-12, P-37, ITN-26 origin picker |
| POST | `/api/flights` | P-37 |
| GET | `/api/flights/search` | P-12, home search, P-26 Find flights |
| GET, PATCH | `/api/flights/{id}` | P-13 (GET), P-38 (GET/PATCH) |
| POST | `/api/flights/{id}/cancel` | P-38 |
| POST | `/api/flights/{id}/cabins` | P-38 |
| PATCH | `/api/flights/{id}/cabins/{cabinId}` | P-38 |
| PUT | `/api/airlines/{id}/baggage-policy` | P-40 |
| PUT | `/api/airlines/{id}/cancellation-policy` | P-41 |
| GET | `/api/flights/{id}/bookings` | P-39 |
| GET | `/api/flights/{id}/passengers/export` | P-39 (CSV button) |
| POST | `/api/flight-bookings/hold` | P-14 |
| POST, GET | `/api/flight-bookings` | P-14 (POST summary), P-20 (GET list), user home |
| GET | `/api/flight-bookings/{id}` | P-21, P-17 |
| POST | `/api/flight-bookings/{id}/cancel` | P-21 |
| PATCH | `/api/flight-bookings/{id}/change-flight` | P-21 (Bonus FLT-27) |
| GET | `/api/flight-bookings/{id}/e-ticket` | P-17, P-21 |
| PATCH | `/api/flight-bookings/{id}/seat` | P-21 (Bonus FLT-28) |
| POST | `/api/hotels` | P-50 (create hotel) |
| GET | `/api/hotels/search` | P-15, home search |
| GET, PATCH | `/api/hotels/{id}` | P-18 (GET), P-19 (GET summary before the hold), P-42 (GET/PATCH) |
| POST | `/api/hotels/{id}/rooms` | P-43 (POST add room) |
| PATCH, DELETE | `/api/hotels/{id}/rooms/{roomId}` | P-43 (PATCH edit/deactivate, DELETE) |
| GET | `/api/hotels/{id}/rooms/available` | P-18 |
| POST, PATCH | `/api/hotels/{id}/rooms/{roomId}/availability` | P-44 (POST add range, PATCH remove/block/unblock) |
| GET | `/api/hotels/{id}/availability` | P-45, hotel home |
| PUT | `/api/hotels/{id}/policies` | P-46 |
| GET | `/api/hotels/{id}/reservations` | P-47, hotel home |
| POST, GET | `/api/hotel-bookings` | P-19 (POST book + hold), P-22 (GET list), user home |
| GET | `/api/hotel-bookings/{id}` | P-23, P-17 |
| POST | `/api/hotel-bookings/{id}/cancel` | P-23 |
| POST | `/api/hotel-bookings/{id}/review` | P-23 |
| PATCH, DELETE | `/api/reviews/{id}` | P-23 (edit/delete own review) |
| GET | `/api/hotels/{id}/reviews` | P-18, moderator reviews page (Bonus) |
| POST | `/api/reviews/{id}/reply` | Moderator reviews page (Bonus HTL-26) |
| GET | `/api/bookings/{type}/{id}/policies` | P-14 step 3, P-19 step 3 |
| POST | `/api/bookings/{type}/{id}/accept-policies` | P-14 step 3, P-19 step 3 |
| POST | `/api/payments` | P-16 |
| POST | `/api/payments/{id}/retry` | P-16 |
| GET | `/api/payments/{id}` | P-16 (poll status until webhook confirms) |
| POST | `/api/payments/webhook` | NOT frontend (Stripe calls it) |
| GET | `/api/refunds/{id}` | P-21, P-23 (refund status) |
| POST, GET | `/api/itineraries` | P-25 (POST create), P-24 (GET list), user home |
| GET, PATCH, DELETE | `/api/itineraries/{id}` | P-26 (GET), P-25 (PATCH edit/visibility, DELETE) |
| POST | `/api/itineraries/{id}/days` | P-26 add day |
| PATCH, DELETE | `/api/itineraries/{id}/days/{dayId}` | P-26 edit day city/notes (PATCH), delete day (DELETE) |
| PATCH | `/api/itineraries/{id}/days/reorder` | P-26 move day |
| POST | `/api/itineraries/{id}/days/{dayId}/activities` | P-26 add activity |
| PATCH, DELETE | `/api/activities/{id}` | P-26 edit/delete activity |
| POST | `/api/activities/{id}/images` | P-26 activity images |
| DELETE | `/api/activities/{id}/images/{imageId}` | P-26 remove activity image |
| POST | `/api/itineraries/{id}/days/{dayId}/budgets` | P-26 add budget entry |
| PATCH, DELETE | `/api/budgets/{id}` | P-26 edit/delete budget entry |
| POST | `/api/itineraries/{id}/transport-costs` | P-26 add transport cost |
| PATCH, DELETE | `/api/transport-costs/{id}` | P-26 edit/delete transport cost |
| GET | `/api/itineraries/{id}/budget-summary` | P-26 budget panel (?currency=) |
| GET | `/api/itineraries/public/search` | P-27, home featured itineraries |
| GET | `/api/itineraries/public/{id}` | P-28 |
| POST | `/api/itineraries/{id}/clone` | P-28 Clone button |
| GET | `/api/itineraries/{id}/hotels` | P-26 Find hotels (ITN-25) |
| GET | `/api/itineraries/{id}/flights` | P-26 Find flights (ITN-26) |
| POST | `/api/itineraries/{id}/bookings` | P-26 (Bonus ITN-27) |
| GET | `/api/itineraries/{id}/pdf` | P-26 (Bonus ITN-28) |
| POST, GET | `/api/posts` | P-34 (POST create), P-29 (GET list/search) |
| GET, PATCH, DELETE | `/api/posts/{id}` | P-30 (GET), P-34 (PATCH), P-30/P-33 delete |
| GET | `/api/posts/mine` | P-33 |
| POST | `/api/posts/{id}/comments` | P-30 add comment |
| PATCH, DELETE | `/api/comments/{id}` | P-30 edit/delete own comment |
| POST, DELETE | `/api/posts/{id}/like` | P-30 like (POST) / unlike (DELETE) |
| POST | `/api/posts/{id}/images` | P-34 add image |
| DELETE | `/api/posts/{id}/images/{imageId}` | P-34 remove image |
| GET | `/api/tags/{tag}/posts` | P-31 |
| GET | `/api/authors/{id}` | P-32 |
| PATCH | `/api/posts/{id}/itinerary` | P-34 (Bonus BLG-13) |
| GET | `/api/currencies` | P-05, P-26 currency selects |
| GET | `/api/countries` | P-15, P-25, P-27, P-42/P-50 hotel forms |
| GET | `/api/cities` | P-15, P-26 day city, P-27, home destinations, hotel forms |
| GET | `/api/attractions` | Home popular destinations |
| GET | `/api/health` | NOT frontend (optional status check) |
| POST, GET | `/api/favourites` | Favourites page, save buttons (Bonus BON-02) |
| DELETE | `/api/favourites/{id}` | Favourites page (Bonus BON-02) |
| GET | `/api/airlines/{id}/flights` ⚠️ NEW (§8) | P-36, airline home |
| GET | `/api/hotels/{id}/rooms` ⚠️ NEW (§8) | P-43, P-44, hotel home |
| GET | `/api/admin/providers` ⚠️ NEW (§8) | P-50, P-49, admin home |
