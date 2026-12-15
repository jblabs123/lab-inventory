# Lab Inventory System — website

React + TypeScript + Tailwind (Vite). Data is stored in Google Sheets behind a Google Apps Script
Web App (`../apps-script/`, see its README for deploy and migration). Supabase is used only for
login (accounts, invites, password reset). The old Postgres schema is kept in `../lab_inventory_schema.sql`.

## Setup

1. **Data API.** Follow `../apps-script/README.md` to create the sheet, deploy the Web App and
   migrate the existing records.
2. **Auth.** In Supabase → Authentication → Sign In / Providers, turn off *Allow new users to sign up*.
   Under URL Configuration set the Site URL to the website's address (e.g. the Vercel URL), so invite
   and password-reset links come back to the site. Invite each scholar and staff member from
   Authentication → Users → Invite. When they open the invite link, the site asks them to set a name
   and password.
3. **Environment.** Copy `.env.example` to `.env` and fill in `VITE_SUPABASE_URL`,
   `VITE_SUPABASE_ANON_KEY` (Project Settings → API) and `VITE_GOOGLE_APPS_SCRIPT_URL` (the Web App
   `/exec` URL). Never put the service-role key here.
4. **Run.** `npm install`, then `npm run dev`.

## Deploy (Vercel)

Import this `web` folder as a Vercel project (framework: Vite), add the same three environment
variables and deploy. `vercel.json` makes page refreshes on routes like `/labs/C6` work.

## Pages

| Route | Page |
|---|---|
| `/` | Dashboard: counts and encoding progress per lab |
| `/labs/:lab` | 52-card grid, PC detail (Encode, Edit, Replace, History) |
| `/stock` | Office stock table (10 per page, server-side search/filter/sort), Add item, New category |
| `/missing` | Missing list with live suggested matches, Confirm found (10 per page) |
| `/history` | All history or `?item=<id>`; search + action filter, 10 per page |
| `/search` | Serial no. / property tag → where it is now (10 per page) |
| `/account` | Name and password |
