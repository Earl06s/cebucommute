# CebuCommute

Plan commutes in Cebu on a real map. Runs entirely on **GitHub Pages** (static files).
Accounts and data live in **Supabase** (free tier). Map is **Leaflet + OpenStreetMap**.

| | Guest | Logged in | Admin |
|---|---|---|---|
| Plan a trip, search routes on the map | yes | yes | yes |
| Save favorite routes, report a change | no | yes | yes |
| Add / edit / delete routes, read and manage reports | no | no | yes |

Without Supabase connected, the site still works as a guest planner using the sample routes in `js/seed.js`.

## Setup (about 10 minutes)

### 1. Create the Supabase project
1. Go to https://supabase.com, sign up, **New project** (free plan is fine).
2. Open **SQL Editor -> New query**, paste all of `supabase.sql`, click **Run**.
   This creates the tables, the security rules, and the sample routes.

### 2. Connect the site
1. In Supabase: **Project Settings -> API**. Copy the **Project URL** and the **anon public** key.
2. Paste them into `config.js`.
   The anon key is safe to publish. The rules in `supabase.sql` protect the data.
   **Never** put the `service_role` key in this project.

### 3. Auth settings (Supabase -> Authentication)
- **URL Configuration:** set *Site URL* to your GitHub Pages address, e.g. `https://YOURNAME.github.io/cebucommute/`
- **Providers -> Email:** for a school project you can turn off *Confirm email* so new accounts work immediately. Leave it on for real use.

### 4. Publish on GitHub
1. Create a repository (e.g. `cebucommute`) and upload **all files in this folder** (keep `index.html` at the top level).
2. **Settings -> Pages -> Deploy from a branch -> `main` / root -> Save.**
3. After a minute the site is live at `https://YOURNAME.github.io/cebucommute/`.

### 5. Make yourself the admin
1. Open the live site and **create an account** with your email.
2. In Supabase **SQL Editor**, run (with your email):
   ```sql
   update public.profiles set role = 'admin' where email = 'you@example.com';
   ```
3. Log out and back in. An **Admin** tab appears.

There is no admin password in the code. Admin rights are a role stored in the database, and the database rules (not the website) enforce them.

## Admin panel
- **Routes:** add, edit, delete. In the editor, click the map to drop stops in the order the vehicle passes them, name each stop, reorder or remove them, set vehicle, fare, and whole-route time.
- **Reports:** see every user report with the sender's email, mark resolved, or delete.

## How route search works
- A route is an ordered list of stops. Riders can use it in either direction.
- Search finds direct routes and routes with **one transfer** at a stop shared by two routes. Stop names must match exactly (case-insensitive) for a transfer to be found, so use the same name for the same place.
- Time for part of a route is the whole-route time scaled by how many stops are covered. Fare is the route's flat fare. Both are estimates.
- The line on the map follows roads using the free public OSRM demo server. If it is busy or offline, a straight dashed line is drawn instead. For heavy traffic, host your own router.

## Notes
- Sample stop coordinates are approximate. Fix them in the admin editor.
- Route data is whatever the admin enters. OpenStreetMap has no complete jeepney route data for Cebu.
- Files: `index.html`, `css/style.css`, `js/app.js` (app), `js/finder.js` (route search), `js/seed.js` (sample data), `config.js`, `supabase.sql`.
