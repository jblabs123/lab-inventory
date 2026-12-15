# Lab Inventory System — website

React + TypeScript + Tailwind (Vite), talking directly to Supabase. There is no API server: the
inventory rules (replace, missing-item matching, history) live in the database
(`../lab_inventory_schema.sql`).

## Setup

1. **Database.** Create a Supabase project, open the SQL Editor, paste all of
   `../lab_inventory_schema.sql` and run it once.
2. **Auth.** In Supabase → Authentication → Sign In / Providers, turn off *Allow new users to sign up*.
   Under URL Configuration set the Site URL to the website's address (e.g. the Vercel URL), so invite
   and password-reset links come back to the site. Invite each scholar and staff member from
   Authentication → Users → Invite. When they open the invite link, the site asks them to set a name
   and password.
3. **Environment.** Copy `.env.example` to `.env` and fill in `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_ANON_KEY` (Project Settings → API). Never put the service-role key here.
4. **Run.** `npm install`, then `npm run dev`.

## Deploy (Vercel)

Import this `web` folder as a Vercel project (framework: Vite), add the same two environment
variables and deploy. `vercel.json` makes page refreshes on routes like `/labs/C6` work.

## Optional: generated types

`src/lib/types.ts` is written by hand to match the schema. To generate types instead:
`npx supabase gen types typescript --project-id <ref> > src/lib/database.types.ts`.

## Pages

| Route | Page |
|---|---|
| `/` | Dashboard: counts and encoding progress per lab |
| `/labs/:lab` | 52-card grid, PC detail (Encode, Edit, Replace, History) |
| `/stock` | Office stock table, Add item, New category |
| `/missing` | Missing list with live suggested matches, Confirm found |
| `/history` | All history, or `?item=<id>` for one item |
| `/search` | Serial no. / property tag → where it is now |
| `/account` | Name and password |
