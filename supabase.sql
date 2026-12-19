-- CebuCommute database setup.
-- Supabase dashboard -> SQL Editor -> New query -> paste all of this -> Run.

-- ---------- Tables ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);

create table public.routes (
  id uuid primary key default gen_random_uuid(),
  code text not null default '',
  name text not null check (char_length(name) between 1 and 120),
  mode text not null check (mode in ('Modern PUV', 'Traditional jeepney', 'Bus')),
  fare numeric not null check (fare >= 0),
  minutes int not null check (minutes > 0),
  stops jsonb not null check (jsonb_typeof(stops) = 'array' and jsonb_array_length(stops) >= 2),
  created_at timestamptz not null default now()
);

create table public.saved_routes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  route_key text not null check (char_length(route_key) <= 400),
  label text not null check (char_length(label) <= 200),
  detail text not null check (char_length(detail) <= 200),
  created_at timestamptz not null default now(),
  unique (user_id, route_key)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  area text not null check (char_length(area) between 1 and 200),
  kind text not null check (kind in ('Route changed', 'Stop moved', 'Fare changed', 'Route no longer runs', 'Other')),
  details text not null default '' check (char_length(details) <= 2000),
  status text not null default 'new' check (status in ('new', 'resolved')),
  created_at timestamptz not null default now()
);

-- ---------- Create a profile row for every new account ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Admin check (used by the security rules below) ----------
create or replace function public.is_admin()
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- ---------- Security rules (Row Level Security) ----------
alter table public.profiles     enable row level security;
alter table public.routes       enable row level security;
alter table public.saved_routes enable row level security;
alter table public.reports      enable row level security;

-- profiles: read your own (admin reads all). Nobody can edit roles from the website.
create policy "read own profile"    on public.profiles for select using (id = auth.uid() or public.is_admin());

-- routes: anyone (even guests) can read; only the admin can add, edit, delete.
create policy "anyone reads routes" on public.routes for select using (true);
create policy "admin adds routes"   on public.routes for insert with check (public.is_admin());
create policy "admin edits routes"  on public.routes for update using (public.is_admin()) with check (public.is_admin());
create policy "admin deletes routes" on public.routes for delete using (public.is_admin());

-- saved routes: each user sees and manages only their own.
create policy "own saved routes" on public.saved_routes for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- reports: users send reports and see their own; the admin sees and manages all.
create policy "send report"        on public.reports for insert with check (user_id = auth.uid());
create policy "read reports"       on public.reports for select using (user_id = auth.uid() or public.is_admin());
create policy "admin updates reports" on public.reports for update using (public.is_admin()) with check (public.is_admin());
create policy "admin deletes reports" on public.reports for delete using (public.is_admin());

-- ---------- Sample routes (same as the demo data) ----------
insert into public.routes (name, mode, fare, minutes, stops) values
  ('Colon – IT Park (Modern PUV)', 'Modern PUV', 19, 29, '[{"name": "Colon", "lat": 10.2957, "lng": 123.9007}, {"name": "Fuente Osmeña", "lat": 10.311, "lng": 123.8913}, {"name": "Ayala Center Cebu", "lat": 10.3181, "lng": 123.9054}, {"name": "IT Park", "lat": 10.3277, "lng": 123.906}]'::jsonb),
  ('Colon – USC Talamban (Jeepney)', 'Traditional jeepney', 14, 27, '[{"name": "Colon", "lat": 10.2957, "lng": 123.9007}, {"name": "Fuente Osmeña", "lat": 10.311, "lng": 123.8913}, {"name": "USC Talamban", "lat": 10.353, "lng": 123.9117}]'::jsonb),
  ('USC Talamban – IT Park (Jeepney)', 'Traditional jeepney', 14, 20, '[{"name": "USC Talamban", "lat": 10.353, "lng": 123.9117}, {"name": "IT Park", "lat": 10.3277, "lng": 123.906}]'::jsonb),
  ('Carbon Market – SM City Cebu (Modern PUV)', 'Modern PUV', 21, 41, '[{"name": "Carbon Market", "lat": 10.2925, "lng": 123.8997}, {"name": "SM City Cebu", "lat": 10.3114, "lng": 123.918}]'::jsonb),
  ('Colon – Ayala Center Cebu (Jeepney)', 'Traditional jeepney', 15, 24, '[{"name": "Colon", "lat": 10.2957, "lng": 123.9007}, {"name": "Ayala Center Cebu", "lat": 10.3181, "lng": 123.9054}]'::jsonb);

-- ---------- Make yourself the admin ----------
-- 1) Create an account on the website first.
-- 2) Then run this with YOUR email:
--
-- update public.profiles set role = 'admin' where email = 'you@example.com';
