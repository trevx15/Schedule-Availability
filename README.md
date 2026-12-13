# Common Time — shared availability website

A **mobile-friendly Vercel site** for three shared schedules, with optional **shared-passphrase access** and a **90-day rolling, secure cookie**. No individual accounts.

## Activate the passphrase (required Vercel setup)

Set the following two **sensitive, server-side environment variables** under **Vercel → schedule-availability → Settings → Environment Variables**:

- `COMMON_TIME_ACCESS_PASSPHRASE`: A memorable shared passphrase, at least **12 characters**.
- `COMMON_TIME_SESSION_SECRET`: A **separate random secret**, at least **32 characters**. Generate it on your own computer with:
  `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`

Select **Production** (and Preview only if desired), save both, then **Redeploy** the latest `main` commit. **Do not put secret values in GitHub or any frontend code.** Visitors enter the passphrase at the `/login.html` landing page once on each browser/device. Successful login sets a signed `HttpOnly; Secure; SameSite=Lax` cookie, valid for **90 days**, renewed after returning (at most once a day).

**Safe activation:** If neither variable is present, the existing public site continues working, preventing downtime while you configure Vercel. If only one variable is present or a value is too short, the site fails closed (503). Once both are valid, the page, static files and every availability API require login. Changing either variable invalidates all old cookies. Failed login attempts are limited using separate temporary Redis keys. User passphrases are never stored in a browser cookie.

The original Redis namespace `common-time:v2` and availability data are unchanged. Sessions are verified without a Redis lookup, so existing sessions work even when the database is temporarily unavailable; new logins rely on Upstash for rate limiting.

## Availability retention: 30 days

A Vercel Cron Job calls `GET /api/cron/cleanup` once daily at **09:00 UTC** (3 AM Central Standard Time or 4 AM Central Daylight Time; actual execution can vary). It deletes only **availability X fields** dated **more than 30 calendar days in the past**, using the `America/Chicago` calendar date. Marks exactly 30 days old and all future dates stay intact. All three groups are covered; group members and existing `common-time:v2` Redis keys are not renamed or reset.

**Required one-time security configuration:** In Vercel → Project Settings → Environment Variables, add `CRON_SECRET` as a **separate random value of at least 32 characters**, mark it Sensitive, and select **Production**. Vercel automatically sends this value in an `Authorization: Bearer ...` header with cron invocations. The cleanup endpoint will **refuse to delete anything** if the secret is missing, too short, or incorrect. After saving the variable, **redeploy Production** and verify the job in Vercel's Cron Jobs settings and function logs. Cron scheduling runs only for production deployments.

For an example secret-generation command: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Do not commit or share the value. This secret is distinct from `COMMON_TIME_SESSION_SECRET` used by the 90-day login cookie.

Cleanup is idempotent and uses batches of at most 100 fields. It reads only the three existing `:marks` hashes and deletes expired fields with `HDEL`; it does **not** delete Redis databases, members, full group hashes, or future marks. Records deleted by the job cannot be recovered without a Redis backup.

## Groups

- **Small Group (default):** Hartmans, Bowsers, Mitchells, Andersons.
- **The Boys:** Trevor, Gavin, Blake, Aaron (existing schedule retained).
- **The Girls:** Sophie, Hannah, Kate, Maddie (new separate schedule).

The **People** menu supports additional members (up to 24 per group).

### Internal group IDs

The API, share links, and Redis keys use URL-friendly IDs matching the tab names:
- **Small Group:** `small-group` (default; no `?group` needed)
- **The Boys:** `the-boys` (share link: `?group=the-boys`)
- **The Girls:** `the-girls` (share link: `?group=the-girls`)

Redis uses `common-time:v2:<group-id>:members` and `common-time:v2:<group-id>:marks`. Previous group IDs and availability data are not migrated. Old links using `?group=friends` or `?group=girls` no longer select those groups; reshare links after deploying.

Switch groups from the menu at the top of the page. The top section of each group shows matching time slots; the editable schedule is just below it.

## Original spreadsheet rules

- Start date: **Saturday, November 14, 2026**. Calendar weeks now run **Monday–Sunday**. The current week hides dates before today, while earlier and future browsed weeks retain their full date ranges. The original opening week contains November 14–15 only.
- Weekdays: **Evening**. Saturday and Sunday: **Morning, Afternoon, Evening**.
- Tap a person's date/time cell to add **X**; tap again to remove it. Blank is unavailable.
- **All three groups:** matching slots where 3 of 4 are available (yellow) or all 4 are available (green). With additional members, the summary shows time slots when all or all but one person is free.
- Tap a summary card to jump to the relevant schedule row.
- On phones, member columns use available width to display their full names on a single line. Narrower screens and larger groups can still scroll horizontally.

## Run locally

1. Install Node.js 20 or newer.
2. From this project's folder, run:

   ```bash
   npm run dev
   ```

3. Open <http://localhost:3000>.

Without database credentials, this runs in **preview mode**. Marks and added members are saved only in the browser's localStorage; **different devices do not sync in preview mode**. The app displays a visible warning to avoid confusion. Run `npm install` to install the Vercel middleware helper package. The simple `npm run dev` preview server does **not** emulate Vercel routing middleware; use `vercel dev` to test the full passphrase flow locally.

## Deploy to Vercel with shared live data

1. Create a **new GitHub repository** and upload the unzipped files **at the repository root** (not nested in another folder).
2. In [Vercel](https://vercel.com/), select **Add New → Project**, import that repository, and deploy. Keep the project as a plain static site with serverless functions; it doesn't need a framework or build command.
3. In your Vercel project's **Storage / Marketplace**, create and connect an **Upstash Redis** database. Connect it to this Vercel project.
4. Verify that Vercel has created server-side environment variables named:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
   - The site also recognizes Vercel-integration names `UPSTASH_REDIS_REST_KV_REST_API_URL` and `UPSTASH_REDIS_REST_KV_REST_API_TOKEN`.

   If the integration supplies `KV_REST_API_URL` and `KV_REST_API_TOKEN`, the website also recognizes those. If none are added automatically, copy the REST URL/token from Upstash into **Vercel → Project Settings → Environment Variables**. **Never put these values into app.js or any public files.**
5. **Redeploy** to apply the environment variables. Open your Vercel URL. The yellow preview warning should be gone and group marks will sync between devices (refresh immediately, or wait for the ~25-second refresh while the page is open).
6. Tap **Share** to copy the link; after access protection is enabled, visitors enter the shared passphrase once per browser.

The database REST token is a private technical credential that your Vercel server functions use to store changes. Site visitors never see or enter it. Vercel and Upstash have free or entry-level tiers, but check their current terms and limits.

## Vercel Web Analytics

This plain-HTML site includes Vercel's Web Analytics tracking script in `index.html`. It requires no npm package, login, cookies, or changes to the Upstash Redis database.

**Enable analytics once in the Vercel dashboard:**
1. Open [the schedule-availability Analytics page](https://vercel.com/trevor-hartmans-projects-dda2bcfe/schedule-availability/analytics?environment=all) and click **Enable** if you have not already.
2. Deploy the latest `main` commit (Git-connected Vercel projects typically deploy automatically). If analytics was enabled *after* the last deployment, redeploy so Vercel provisions the tracking endpoint.
3. Open the deployed website in a browser and check the Vercel **Analytics** dashboard for page-view data. It may take some time for initial traffic to appear.

The Vercel-provided endpoint `/_vercel/insights/script.js` is used directly, so local development may show a harmless 404 for that script. It will load on a Vercel deployment with Web Analytics enabled. The script tracks site pageviews and visitors, not people's X selections, usernames, or availability. All three group tabs share the same page URL path, so group selection is not reported as a separate page in the standard pageview dashboard. No per-person information is sent to Analytics by this integration.

## Access and privacy

- Once enabled, all three groups require the **same shared passphrase**. The cookie permits access to every tab, but does not establish a visitor's identity. Anyone who knows the passphrase can modify any group's availability. Use a strong phrase and share it with trusted people only.
- Cookies are tied to each browser, not shared automatically between devices. They expire after **90 days of inactivity**; returning to the site renews the expiry after at least 24 hours. Private browsing, clearing cookies, or changing the passphrase or secret requires signing in again.
- **Do not enter sensitive personal information.** 'Noindex' is only a search-engine request, not an access control.
- There is no connection to Google Sheets; this is a standalone website with its own Upstash database.

## Edit the design or schedule

- `index.html`: headings, menu, and layout.
- `styles.css`: desktop and mobile styling.
- `app.js`: interactive calendar, summary, and refresh.
- `lib/core.js`: dates, built-in group names, validation.
- `lib/server.js`: server-only Redis access, member and X storage.
- `lib/auth.js`: stateless cookie signing and verification, shared passphrase rules.
- `middleware.js`: Vercel request gate and rolling 90-day cookie renewal.
- `login.html`: mobile-friendly passphrase landing page.
- `api/auth/login.js`, `api/auth/logout.js`: login/logout and login attempt rate limiting.
- `api/status.js`, `api/group.js`, `api/mark.js`, `api/member.js`: Vercel functions.
- `.env.example`: sample database variable names.
- `scripts/preview-server.mjs`: local preview server.

## Tests

```bash
npm test
```

Vercel functions and Redis documentation:
- https://vercel.com/docs/functions/runtimes/node-js
- https://vercel.com/docs/redis
- https://upstash.com/docs/redis/features/restapi
