# Musafir-Go API

Express backend for **Musafir-Go**, a Muslim-friendly travel planner. Handles authentication, trips, locations, timed activities, expenses & budget, prayer times, nearby mosques/Halal, activity recommendations, and admin reporting.

**Stack:** Express · Prisma 7 · PostgreSQL · Zod · Passport (Google/GitHub OAuth) · JWT sessions
**Places/geocoding:** Geoapify (recommended, free tier) or Google Maps (fallback)

## Prerequisites

- Node.js **≥ 20.19**
- PostgreSQL database (e.g. [Neon](https://neon.tech))
- A **Geoapify** API key (recommended, free tier) **or** a Google Cloud project with **Geocoding API** and **Places API** enabled

## Setup

1. Copy environment file:
   ```bash
   cp .env.example .env
   ```
2. Fill in `.env` (at minimum `DATABASE_URL`, `JWT_SECRET`, and any OAuth/API keys you need).
3. Install dependencies and generate Prisma client:
   ```bash
   npm install
   npm run db:generate
   ```
4. Push schema to the database:
   ```bash
   npm run db:push
   # or for migration-based workflows: npx prisma migrate dev
   ```
5. Start the dev server:
   ```bash
   npm run dev
   ```
   API runs at `http://localhost:4000` (or your `PORT`).

> **Prisma 7:** `DATABASE_URL` is read from `prisma.config.ts` at the project root, not from `schema.prisma`.

## Places provider

Set `GEOAPIFY_API_KEY` to use Geoapify for nearby mosques/halal, activity recommendations, autocomplete, geocoding, reverse geocoding, and travel-time routing. It has a free tier (3,000 credits/day, no credit card) and specific OSM categories such as `religion.place_of_worship.islam` and `halal`.

If `GEOAPIFY_API_KEY` is empty, the API falls back to the existing Google Places/Geocoding/Distance Matrix implementation. The active provider is shown in `GET /api/admin/settings`.

## Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Hot-reload dev server (`tsx watch`) |
| `npm run build` | `prisma generate` + TypeScript compile |
| `npm start` | Run compiled `dist/index.js` |
| `npm run db:generate` | Regenerate Prisma client |
| `npm run db:push` | Push schema without migration history (local experiments only) |
| `npm run db:migrate` | Apply committed migrations in staging/production (`prisma migrate deploy`) |
| `npm run db:migrate:dev` | Create and apply a migration during local development |
| `npm run db:migrate:status` | Show migration status |
| `npm run db:seed:demo` | Seed demo trips |
| `npm run db:studio` | Open Prisma Studio |
| `npm test` | Run API unit tests (`node:test`) |

## Database migrations

The repository includes a baseline migration
(`prisma/migrations/20261129000000_baseline`) that matches the current schema.
It has been marked applied against the existing database.

- **Production/staging:** run `npm run db:migrate` before starting a new API build.
- **Local changes:** use `npm run db:migrate:dev -- --name your_change` and commit the generated migration.
- Avoid `prisma db push` in production; it does not create deployable migration history.

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No | Server port (default `4000`) |
| `HOST` | No | Bind address (default `0.0.0.0`) |
| `API_URL` | Yes* | Public URL of this API (OAuth callback URLs) |
| `FRONTEND_URL` | Yes* | Next.js app URL (post-login redirects) |
| `CORS_ORIGINS` | No | Comma-separated extra allowed origins |
| `VERCEL_PREVIEW_ORIGIN_REGEX` | No | Regex to allow Vercel preview deploys |
| `TRUST_PROXY` | No | Reverse-proxy hops (or `true`) so `req.ip` is correct behind Render/Vercel/nginx |
| `JOB_WORKER_ENABLED` | No | Runs the in-process background worker; defaults to `true` |
| `JOB_POLL_INTERVAL_MS` | No | Queue poll interval; defaults to `1500` |
| `DATABASE_URL` | Yes | PostgreSQL connection string (use Neon's pooled URL in production) |
| `DATABASE_URL_UNPOOLED` | For migrations | Direct Neon URL; optional because `prisma.config.ts` derives it |
| `DATABASE_POOL_MAX` | No | Max Postgres connections per instance; defaults to `5` |
| `JWT_SECRET` | Yes | Secret for signing JWTs |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | For Google OAuth | From Google Cloud Console |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | For GitHub OAuth | From GitHub Developer Settings |
| `GOOGLE_MAPS_API_KEY` | For maps features | Geocoding + Places API fallback |
| `GEOAPIFY_API_KEY` | Recommended | When set, places, autocomplete, geocoding, and travel times use Geoapify (free tier, no card) |
| `ALADHAN_API_BASE` | No | Prayer times API (default `https://api.aladhan.com/v1`) |
| `ADMIN_EMAILS` | No | Comma-separated emails granted `ADMIN` role on signup/OAuth (empty disables admin bootstrap) |
| `SENTRY_DSN` | No | Sentry DSN for API error monitoring; disabled when empty |
| `SENTRY_ENVIRONMENT` | No | Sentry environment label |
| `SENTRY_TRACES_SAMPLE_RATE` | No | Trace sample rate, e.g. `0.1` |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | For uploads | Neon Object Storage branch credentials |
| `AWS_ENDPOINT_URL_S3` | For uploads | Neon Object Storage branch endpoint |
| `AWS_REGION` | For uploads | S3 region, e.g. `ap-southeast-1` |
| `NEON_OBJECT_STORAGE_BUCKET` | For uploads | Bucket name, default `uploads`; use `public_read` access |
| `RESEND_API_KEY` | For email delivery | Resend API key for verification and password-reset emails. Without it, links are logged to the API console and returned as `dev…Url` in non-production. |
| `EMAIL_FROM` | No | Sender, e.g. `Musafir-Go <no-reply@yourdomain.com>` |
| `COOKIE_DOMAIN` | Recommended for subdomains | Shared parent domain for auth cookies, e.g. `.example.com`, so the web app and API can read the same session |
| `COOKIE_SECURE` | No | `true`/`false`; defaults to `true` in production. Set `false` only for local HTTP testing. |

\*Required for OAuth and frontend integration in production.

**OAuth setup helper:** `GET /auth/setup` returns the exact callback URLs to register in Google/GitHub consoles.

**Deployment:** see `../DEPLOYMENT.md` for environments, secrets, migrations, health checks and the release flow.

## Authentication

All `/api/*` routes require a valid JWT via:

- an **HttpOnly `jwt` cookie** (the web app), or
- an `Authorization: Bearer <token>` header (mobile/native clients, scripts).

Auth cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` in production. The API also sets an HttpOnly `refresh` cookie. Password changes and password resets increment `User.tokenVersion`, which invalidates every previously issued access token immediately.

### Auth routes (`/auth`)

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/auth/signup` | Email/password registration; sends a verification email |
| `POST` | `/auth/login` | Email/password sign-in |
| `POST` | `/auth/verify-email` | Verify an email from a link token |
| `POST` | `/auth/resend-verification` | Resend verification (auth required) |
| `POST` | `/auth/forgot-password` | Request a reset link; always returns success |
| `POST` | `/auth/reset-password` | Set a new password and revoke all sessions |
| `GET` | `/auth/google` | Start Google OAuth |
| `GET` | `/auth/google/callback` | Google callback → sets auth cookies → frontend `/auth/callback` |
| `GET` | `/auth/github` | Start GitHub OAuth |
| `GET` | `/auth/github/callback` | GitHub callback → sets auth cookies |
| `POST` | `/auth/refresh` | Rotate refresh token and issue a new access JWT |
| `POST` | `/auth/logout` | Revoke this device's refresh session and clear cookies |
| `GET` | `/auth/setup` | Dev helper: OAuth URLs and config status |

### Profile (`/api/auth/me`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/auth/me` | Current user profile + trip stats |
| `GET` | `/api/auth/me/export` | Download a JSON copy of the account, trips, follows, comments, notifications, safety records and trust votes |
| `PATCH` | `/api/auth/me` | Update `name`, `username`, `homeCity`, `timezone`, `image` |
| `POST` | `/api/auth/me/password` | Change password (verifies current password; revokes other devices) |
| `DELETE` | `/api/auth/me` | Permanently delete the account; password + `confirm: "DELETE"` required for password accounts |

### Travelers (`/api/users`)

Usernames are public; emails are never returned by these endpoints. Public routes also
accept an optional access token so they can include the viewer's follow state.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/users/search?q=` | Signed-in search by username or display name (minimum 2 characters); only profiles with discovery enabled |
| `GET` | `/api/users/:username` | Public profile, follower/following counts and viewer relationship |
| `GET` | `/api/users/:username/followers` | Public follower list with viewer follow state |
| `GET` | `/api/users/:username/following` | Public following list with viewer follow state |
| `POST` | `/api/users/:username/follow` | Follow a traveler (one-way; mutual follows are friends) |
| `DELETE` | `/api/users/:username/follow` | Unfollow a traveler |
| `DELETE` | `/api/users/followers/:username` | Remove someone from your followers without blocking them |
| `GET` | `/api/users/suggestions` | Friends-of-friends the viewer may know, with mutual counts |
| `GET` | `/api/users/blocks` | Accounts the viewer has blocked |
| `POST` | `/api/users/:username/block` | Block a traveler and remove follows/notifications in both directions |
| `DELETE` | `/api/users/:username/block` | Unblock a traveler |
| `POST` | `/api/users/:username/report` | Privately report a traveler (`reason`, optional `details`) |
| `GET` | `/api/users/:username/trips` | Plans the owner shared with followers; requires a follow (self always allowed) |
| `GET` | `/api/users/:username/trips/:tripId` | Read-only follower itinerary; excludes expenses, budgets and suggestions |
| `POST` | `/api/users/:username/trips/:tripId/copy` | Copy a follower-shared plan into the viewer's account as a private trip |
| `GET` | `/api/users/:username/trips/:tripId/comments` | Follower-visible comments on a shared plan |
| `POST` | `/api/users/:username/trips/:tripId/comments` | Comment as a follower and alert the owner; optional `parentId` for a one-level reply |
| `PATCH` | `/api/users/:username/trips/:tripId/comments/:commentId` | Edit your own comment |
| `DELETE` | `/api/users/:username/trips/:tripId/comments/:commentId` | Delete your comment, or moderate as the owner/admin |

Existing accounts receive a generated username the next time they load their profile or
sign in. Users can claim or change their handle from `PATCH /api/auth/me`. Profiles can
opt out of search with `discoverable: false`; direct profile links still work.

### Feed (`/api/feed`) — auth required

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/feed/following` | Up to 40 plans shared by followed travelers; `scope=friends` and `when=upcoming\|past` filters; blocked accounts excluded |

### Notifications (`/api/notifications`) — auth required

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/notifications` | Latest 50 follow, trip-invite and shared-plan notifications plus the unread count |
| `GET` | `/api/notifications/unread-count` | Lightweight unread count for the navbar badge |
| `POST` | `/api/notifications/read` | Mark all notifications, or a list of `ids`, as read |

Following creates one notification per follower (re-following an account does not
duplicate it). Sharing a trip with followers notifies existing followers once per
trip, and turning sharing off removes those notifications. Adding a trip member
creates one trip-invite notification; role changes and owner removals notify the
affected member, and leaving the trip deletes the invite notification.
Unfollowing removes the matching follow and shared-plan notifications.
Notifications cascade when either account or the trip is deleted. Users can mute
new follower, shared-plan, trip-invite or trip-comment alerts from their profile;
existing notifications are unchanged. Replies notify the parent author and the trip
owner.

## Health and observability

| Endpoint | Purpose |
|---|---|
| `GET /health/live` | Process is running; no database check |
| `GET /health/ready` | Process and database are ready |
| `GET /health` | Alias for `/health/ready` |

Every response includes `X-Request-Id`. Requests with status >= 400 or duration >= 1.5s are logged as JSON with the request ID, method, path, status and duration. Query strings and bodies are not logged.

## API reference

### Trips (`/api/trips`) — auth required

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/trips` | List current user's trips |
| `GET` | `/api/trips/:id` | Trip with locations and activities |
| `POST` | `/api/trips/:id/duplicate` | Copy the plan and budget into your account (no expenses/photos) |
| `GET` | `/api/trips/:id/calendar.ics` | Download the trip as an ICS calendar |
| `POST` | `/api/trips/:id/import/calendar` | Import an `.ics` file into planner activities |
| `POST` | `/api/trips` | Create trip (`title`, `description`, `startDate`, `endDate`, optional `imageUrl`) |
| `PATCH` | `/api/trips/:id` | Update trip title, description, dates or cover image |
| `GET` | `/api/trips/:id/share` | Get the current view-only share token (owner/admin) |
| `GET` | `/api/trips/:id/members` | List trip members and roles |
| `POST` | `/api/trips/:id/members` | Owner adds an existing account by email or username (`role`: `EDITOR` or `VIEWER`) |
| `PATCH` | `/api/trips/:id/members/:memberId` | Owner changes a member's role |
| `DELETE` | `/api/trips/:id/members/:memberId` | Owner removes a member, or a member leaves |
| `GET` | `/api/trips/:id/photos` | Paginated trip photo gallery |
| `POST` | `/api/trips/:id/photos` | Save an uploaded photo (`url`, optional `key`, `caption`) |
| `PATCH` | `/api/trips/:id/photos/:photoId` | Edit a photo caption (uploader/owner) |
| `DELETE` | `/api/trips/:id/photos/:photoId` | Delete a photo (uploader/owner) |
| `PUT` | `/api/trips/:id/travelers` | Set the traveler names used for expense splitting |
| `POST` | `/api/trips/:id/share` | Enable sharing and return the token |
| `DELETE` | `/api/trips/:id/share` | Revoke the share link |
| `GET` | `/api/trips/:id/activity` | Recent membership, role, sharing, expense and activity changes |
| `GET` | `/api/trips/:id/comments` | Comments visible to trip members |
| `POST` | `/api/trips/:id/comments` | Comment as a trip member and alert the owner; optional `parentId` for a one-level reply |
| `PATCH` | `/api/trips/:id/comments/:commentId` | Edit your own comment |
| `DELETE` | `/api/trips/:id/comments/:commentId` | Delete your comment, or moderate as the owner/admin |
| `PATCH` | `/api/trips/:id/visibility` | Owner shares the plan with followers (`PRIVATE` or `FOLLOWERS`) |
| `GET` | `/api/trips/:id/suggestions` | Owner/admin suggestion inbox |
| `PATCH` | `/api/trips/:id/suggestions/:suggestionId` | Resolve or reopen a suggestion |
| `DELETE` | `/api/trips/:id/suggestions/:suggestionId` | Delete a suggestion |
| `DELETE` | `/api/trips/:id` | Delete trip (and related locations, activities, expenses, budget, suggestions) |
| `POST` | `/api/trips/:tripId/locations` | Add location (`address` and/or `latitude`/`longitude`, optional `locationTitle`) |
| `POST` | `/api/trips/:tripId/locations/sync-from-activities` | Sync saved places from activity coordinates |

### Locations (`/api/locations`) — auth required

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/locations` | All user locations (for globe view) |
| `DELETE` | `/api/locations/:id?tripId=` | Delete a location |
| `PATCH` | `/api/locations/reorder` | Reorder locations (`{ tripId, locationIds }`) |

### Muslim-friendly features (`/api/trips/:tripId`) — auth required

Requires at least one saved trip location (except recommendations, which uses all locations).

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/trips/:tripId/prayer-times?date=YYYY-MM-DD` | Prayer times for the first trip location using the user's method, Asr madhab and high-latitude rule; includes Hijri date |
| `GET` | `/api/trips/:tripId/nearby/mosques?radius=5000&latitude=&longitude=` | Nearby mosques (optional coords override trip center) |
| `GET` | `/api/trips/:tripId/nearby/halal?radius=5000&latitude=&longitude=` | Nearby Halal places (optional coords override trip center) |
| `GET` | `/api/trips/:tripId/nearby/activities?radius=5000&latitude=&longitude=` | Nearby food and attractions (optional coords override trip center) |
| `GET` | `/api/trips/:tripId/nearby/route?date=YYYY-MM-DD&buffer=500` | Today's mosques, halal places and attractions within a corridor around the day's stops |
| `GET` | `/api/trips/:tripId/activity-recommendations?radius=5000&exclude=&extended=` | Activity suggestions near each saved location |

### Activities (`/api/trips/:tripId/activities`) — auth required

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/trips/:tripId/activities` | List activities |
| `POST` | `/api/trips/:tripId/activities` | Create timed activity (auto-syncs trip location when possible) |
| `GET` | `/api/trips/:tripId/activities/travel-times?date=&mode=driving\|transit\|walking&order=` | Smart travel estimates between consecutive stops |
| `PATCH` | `/api/trips/:tripId/activities/:activityId` | Update activity |
| `DELETE` | `/api/trips/:tripId/activities/:activityId` | Delete activity |

### Expenses (`/api/trips/:tripId/expenses`) — auth required

Categories: `TRANSPORT`, `ACCOMMODATION`, `FOOD`, `ACTIVITIES`, `SHOPPING`, `OTHER`

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/trips/:tripId/expenses` | List expenses |
| `POST` | `/api/trips/:tripId/expenses` | Create expense (optional `activityId`, `paidBy`, `splitBetween`) |
| `PATCH` | `/api/trips/:tripId/expenses/:expenseId` | Update expense |
| `DELETE` | `/api/trips/:tripId/expenses/:expenseId` | Delete expense |

### Budget (`/api/trips/:tripId/budget`) — auth required

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/trips/:tripId/budget` | Get trip budget |
| `PUT` | `/api/trips/:tripId/budget` | Upsert total and/or per-category budgets |
| `DELETE` | `/api/trips/:tripId/budget` | Clear budget |

### Places (`/api/places`) — auth required

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/places/search?input=` | Places autocomplete (Geoapify or Google fallback) |
| `GET` | `/api/places/verifications?keys=key1,key2` | Community trust summaries for up to 50 mosques/Halal places |
| `POST` | `/api/places/verifications` | Upsert a user's `CONFIRMED` or `REPORTED` verdict for a place |
| `GET` | `/api/place-photo?query=Tokyo%20Tower` | Geocode a place and return a related photo, coordinates and attribution (Geoapify/Wikipedia) |
| `POST` | `/api/uploads/image` | Multipart image upload to Neon Object Storage; returns a public URL |

### Exchange rates (`/api/exchange-rate`) — auth required

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/exchange-rate?from=USD&to=MYR&date=YYYY-MM-DD` | Historical rate for expense conversion (free currency API, cached) |

### Trip cover (`/api/trip-cover`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/trip-cover?latitude=&longitude=` | Public Geoapify static map image; no key exposed to the browser |

### Public sharing (`/api/shared`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/shared/trips/:token` | Public read-only trip for a share link; no auth required |
| `GET` | `/api/shared/trips/:token/suggestions` | Public guest-visible suggestions for the shared trip |
| `POST` | `/api/shared/trips/:token/suggestions` | Leave a guest suggestion (name, note, optional activity/day; rate-limited, no account required) |

### Admin (`/api/admin`) — `ADMIN` role required

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/admin/summary` | Counts: users, trips, locations, activities, active sessions |
| `GET` | `/api/admin/users` | All users |
| `GET` | `/api/admin/trips` | Recent trips |
| `GET` | `/api/admin/locations` | Recent locations |
| `GET` | `/api/admin/prayer-facilities` | Mosques near recent user locations |
| `GET` | `/api/admin/halal-restaurants` | Halal restaurants near recent locations |
| `GET` | `/api/admin/reports` | Traveler safety reports, open first |
| `PATCH` | `/api/admin/reports/:reportId` | Resolve or reopen a report (`status`: `OPEN` or `RESOLVED`) |
| `GET` | `/api/admin/settings` | Integration and OAuth config status |

### Health

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | `{ ok: true, database: "up" }`, or `503` when Postgres is unreachable |

## Project structure

```
src/
├── app.ts              # Express app + route mounting
├── index.ts            # Server entry
├── config/passport.ts  # OAuth strategies
├── middleware/auth.ts  # JWT + session + admin guard
├── routes/             # Route handlers
├── services/           # aladhan, geocode, places, distance-matrix, password
└── lib/                # prisma, trip-utils
prisma/
└── schema.prisma       # Database models
```

## Related repos

- **Frontend:** [../travel-planner-web](../travel-planner-web) — Musafir-Go Next.js UI
- **Plan:** [../PROJECT_PLAN.md](../PROJECT_PLAN.md) — development timeline and module checklist
