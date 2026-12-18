# Sheets CRM for claude.ai

An MCP server that turns a Google Sheet into a simple CRM. Once it is connected in claude.ai,
you can ask Claude to find a contact or add a new one, and it does so directly in the sheet.

## What it does

| Tool              | What it does                                                                   |
| ----------------- | ------------------------------------------------------------------------------ |
| `search_contacts` | Finds contacts by part of the name, email or company name (up to 20 results). |
| `add_contact`     | Adds a contact as a new row at the end of the sheet.                           |

The server **cannot** change or delete existing rows: it has no such function at all.

Before adding a contact, the server checks that:

- a name is given, plus at least an email or a phone number;
- the email is not already in the sheet (ignoring case and spaces);
- the email and phone number are well-formed (phone: digits, spaces, brackets, hyphens and a
  leading `+`, for example `+1 210 555 0101`);
- no value starts with `=`, `+`, `-` or `@` — a "formula trap" that Google Sheets or Excel could
  execute. On top of that, every value is written as plain text, so formulas never run anyway.

## The sheet

The tab is called **«Контакты»** by default (change it with `SHEET_NAME`, see "Settings").
Row 1 holds the headers; data starts at row 2:

| A    | B     | C     | D       | E    | F          |
| ---- | ----- | ----- | ------- | ---- | ---------- |
| Name | Email | Phone | Company | Note | Date added |

Share the sheet with the service account (the "robot") as an **Editor**:
Share → add the robot's address, which looks like `…@….iam.gserviceaccount.com`.

## Who can sign in

Only people who sign in with Google using an address listed in `ALLOWED_EMAILS` can connect
to the CRM. The address is checked both at sign-in and on every request: remove an address from
the list and access stops immediately, even for a claude.ai that is already connected.

## How long a connection lasts

**Google's 7-day limit for apps in "Testing" mode does not affect the connector.**
In Testing mode, Google limits to 7 days only its own long-lived keys (refresh tokens), which an
app gets in order to keep working with Google on a person's behalf. This server neither requests
nor stores such keys: it needs Google only once, at sign-in, to learn the person's email address.
After that, the server gives claude.ai **its own** pass.

Testing mode only means that just the people listed under "Test users" in Google Cloud can sign
in (up to 100). To give a new team member access, add them both there and to `ALLOWED_EMAILS`.

The server's pass:

| What                    | Lifetime                            | What happens next                                         |
| ----------------------- | ----------------------------------- | --------------------------------------------------------- |
| Request pass            | 1 hour                              | claude.ai renews it silently — nothing to do.             |
| Sign-in (authorization) | 30 days **from the last renewal**   | As long as the connector is in use, it never expires.     |

Every renewal pushes the sign-in expiry another 30 days ahead. You only need to reconnect if the
connector **has not been used for 30 days in a row**: Settings → Connectors → this connector →
**Connect**. The same "Allow access to the CRM?" page and Google sign-in appear; it takes half a
minute. The data in the sheet is not affected.

### How to revoke someone's access

Remove their address from `ALLOWED_EMAILS` (see "Settings"). Then:

1. **Immediately**, the server rejects all of their requests, because the address is checked on every request.
2. **At the next renewal** (within an hour at most), the server checks the address again, sees
   that it is no longer listed, and **revokes the sign-in completely**. Even if the address is put
   back on the list later, the old connection will not come back: the person has to sign in again.

Both rules are covered by automated tests (`test/renewal.test.ts`, which runs against the real
sign-in library).

## Settings

Secrets live **only** in Cloudflare (and in the `.dev.vars` file for testing on your own computer).
They are not in the code or in git.

| Name                         | What it is                                                                 |
| ---------------------------- | -------------------------------------------------------------------------- |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | The Google service account ("robot") JSON key, on one line. Secret.        |
| `SPREADSHEET_ID`             | The sheet ID — the part of its address between `/d/` and `/edit`. Secret.  |
| `GOOGLE_OAUTH_CLIENT_ID`     | "Sign in with Google": the Client ID from Google Cloud. Secret.            |
| `GOOGLE_OAUTH_CLIENT_SECRET` | "Sign in with Google": the Client secret from Google Cloud. Secret.        |
| `ALLOWED_EMAILS`             | Who may sign in: Google addresses, separated by commas. Secret.            |
| `PUBLIC_URL`                 | The server's address, without a trailing `/`. In `wrangler.jsonc`.         |
| `SHEET_NAME`                 | The name of the tab with contacts (default «Контакты»). In `wrangler.jsonc`. |

Upload the secrets to Cloudflare with `npx wrangler secret put <NAME>` (or `npx wrangler secret bulk`).
To deploy your own copy, change `PUBLIC_URL` in `wrangler.jsonc` to your server's address, and add
`<PUBLIC_URL>/callback` to "Authorized redirect URIs" of the OAuth client in Google Cloud.

## For developers

```sh
npm install
npm test             # automated tests (no internet needed)
npm run type-check   # type check
npm run setup-local -- "path\to\robot-key.json" "sheet link"
npm run dev          # server at http://localhost:8787
npx wrangler deploy  # publish to Cloudflare
```
