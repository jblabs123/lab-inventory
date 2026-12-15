# Lab Inventory API — Google Apps Script + Google Sheets

The website's data lives in one Google Sheet. This Apps Script project is the API in front of it.
**Login is still Supabase Auth** (accounts, invites, password reset). Every request carries the user's
Supabase access token; the script checks it with Supabase before it reads or writes anything.

```
Browser (React) ──POST {action, token, params}──▶ Apps Script Web App ──▶ Google Sheet
        │                                                │
        └── login only ──▶ Supabase Auth ◀── token check ┘
```

## Files

| File | What it does |
|---|---|
| `Code.gs` | The whole backend in one file. Sections, in order: Config (sheet definitions), Db (sheet read/write), Auth (Supabase token check), Api (router, validation, pagination/search), Reference, Items, History, Missing, Setup (`setup`, `seedDefaults`), Migration (`migrateFromSupabase`, `verifyMigration`) |
| `appsscript.json` | Optional manifest (time zone UTC+8, permissions, web app settings) |
| `tests/` | Node tests that run `Code.gs` against in-memory fake sheets (`node tests/test.js`). Not uploaded. |

## Sheet structure

One tab per old database table; row 1 is the header, exactly these columns in this order
(`setup()` writes them). All cells are plain text so serials like `000123` keep their zeros.

| Sheet | Columns |
|---|---|
| `locations` | id, code, name, type |
| `categories` | id, name, is_setup_part |
| `workstations` | id, location_id, pc_number, is_instructor, label, notes |
| `profiles` | id, full_name, created_at |
| `items` | id, category_id, brand, model, description, serial_no, property_tag, serial_key, tag_key, quantity, status, location_id, workstation_id, remarks, created_at, updated_at |
| `item_history` | id, item_id, action, from_location_id, to_location_id, from_workstation_id, to_workstation_id, old_status, new_status, old_quantity, new_quantity, remarks, performed_by, performed_at |
| `missing_items` | id, category_id, brand, model, description, serial_no, property_tag, serial_key, tag_key, last_known_location_id, last_known_pc, inventory_year, status, found_item_id, remarks, created_by, created_at, resolved_at, resolved_by |

IDs are the same as in Supabase (UUIDs for items/workstations/missing/profiles, numbers for
locations/categories/history), so every relationship carries over. Timestamps are ISO 8601 UTC.
Don't edit the sheet by hand while people are using the site: the script's rules (unique serials,
one part per PC, history) are only enforced for changes made through the website.

## Deploy

1. **Create the sheet.** In Google Drive: New → Google Sheets, name it e.g. *Lab Inventory DB*.
2. **Create the script.** In that sheet: Extensions → Apps Script. Select everything in `Code.gs`,
   delete it, and paste the whole of this folder's `Code.gs`. Save.
   Optional: Project Settings (⚙) → tick *Show "appsscript.json"* and paste `appsscript.json`
   (sets the time zone to UTC+8; otherwise set the time zone under Project Settings).
3. **Script Properties.** Project Settings → Script Properties → add:
   - `SUPABASE_URL` = `https://vfzbtezjjvmwudwgtrzh.supabase.co`
   - `SUPABASE_ANON_KEY` = the same anon key that is in `web/.env`
   - (`SPREADSHEET_ID` only if you made a standalone script instead of using Extensions → Apps Script)
4. **Create the tabs.** In the editor pick `setup` → Run. Approve the permissions (sheets + external requests).
5. **Load data** — either migrate (next section) or, for an empty system, run `seedDefaults`.
6. **Deploy.** Deploy → New deployment → type *Web app*. Execute as: **Me**. Who has access: **Anyone**.
   Copy the Web app URL (ends in `/exec`).
   "Anyone" is required because the website calls it from the browser; the script itself refuses
   every request without a valid Supabase login token.
7. **Website.** In `web/.env` set `VITE_GOOGLE_APPS_SCRIPT_URL=<that /exec URL>` and restart
   `npm run dev`. On Vercel add the same variable.

After changing any `.gs` file later: Deploy → Manage deployments → ✏ → Version: *New version* → Deploy
(the URL stays the same).

## Migrate the existing Supabase records

Supabase is not changed or deleted by any of this.

1. Script Properties → add `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API keys →
   `service_role` / secret key). It stays on Google's server and is never sent to the website.
2. Run `migrateFromSupabase`. It copies all 7 tables with their original IDs (1000 rows per request),
   then runs `verifyMigration`, which prints for every table: rows in Supabase, rows in the sheet,
   duplicate IDs, IDs missing or extra, and checks that every reference resolves (each history row's
   item, each item's category/PC, …). It ends with `MIGRATION VERIFIED` or lists the problems.
3. Re-running is safe: each run replaces the sheet contents, so nothing is duplicated.
4. When verified: delete `SUPABASE_SERVICE_ROLE_KEY` from Script Properties.
5. Do the cut-over when nobody is encoding: anything saved in the old site after step 2 is not copied
   (run the migration again right before switching if needed).
6. Keep the Supabase database as a backup until you have used the new backend for a while. Only
   Supabase **Auth** is still needed after that.

## API

POST the Web App URL with body (sent as `text/plain`, which avoids a CORS preflight that Apps Script
can't answer):

```json
{ "action": "history.list", "token": "<supabase access token>", "params": { "search": "c6 mouse", "page": 1, "pageSize": 10 } }
```

Response: `{ "ok": true, "data": ... }` or `{ "ok": false, "error": { "code": "duplicate", "message": "..." } }`.
List actions return `{ rows, total, page, pageSize, pages }`; searching, filtering and sorting run over
all records on the server, and only the requested page is sent back.

| Action | Params |
|---|---|
| `me` / `ref` / `dashboard.counts` | — |
| `profile.update` | `full_name` |
| `category.create` | `name` |
| `lab.parts` | `lab` (e.g. `C6`) |
| `items.get` | `id` |
| `items.byWorkstation` | `workstation_id` |
| `items.stock` | `page, pageSize, search, status, category_id, sort: {id, desc}` |
| `items.spares` | `category_id` |
| `items.search` | `q, page, pageSize` |
| `items.create` | `item: {...}` → `{ id, notice }` |
| `items.update` | `id, patch: {...}` → `{ id, notice }` |
| `items.replace` | `old_item_id, old_item_status, new_item_id` or `new_item, remarks` |
| `history.list` | `item_id?, action?, search?, page, pageSize` |
| `missing.list` | `filter (open/suggested/found/all), search, page, pageSize` → also `counts` |
| `missing.create` / `missing.update` | `record: {...}` (+ `id` for update) |
| `missing.confirmFound` | `id, remarks?` |

Write actions run one at a time (script lock), so uniqueness checks stay correct.
