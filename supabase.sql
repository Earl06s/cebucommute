-- CebuCommute (simple version): username + password accounts, no email.
-- Supabase -> SQL Editor -> New query -> paste ALL of this -> Run.
-- Safe to run again: it resets the CebuCommute tables first.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists http with schema extensions;   -- lets the database ask GitHub to check your key

-- ---------- Reset the older version ----------
drop function if exists public.handle_new_user() cascade;
drop function if exists public.is_admin() cascade;
drop table if exists public.reports, public.saved_routes, public.routes, public.profiles,
                     public.sessions, public.admin_sessions, public.users cascade;

-- ---------- Tables ----------
create table public.users (
  id uuid primary key default gen_random_uuid(),
  username text not null check (username ~ '^[A-Za-z0-9_.-]{3,20}$'),
  pass_hash text not null,
  created_at timestamptz not null default now()
);
create unique index users_username_key on public.users (lower(username));

create table public.sessions (
  token text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.admin_sessions (
  token text primary key,
  github_login text,
  expires_at timestamptz not null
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
  user_id uuid not null references public.users(id) on delete cascade,
  route_key text not null check (char_length(route_key) <= 400),
  label text not null check (char_length(label) <= 200),
  detail text not null check (char_length(detail) <= 200),
  created_at timestamptz not null default now(),
  unique (user_id, route_key)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id) on delete set null,
  username text not null default '',
  area text not null check (char_length(area) between 1 and 200),
  kind text not null check (kind in ('Route changed', 'Stop moved', 'Fare changed', 'Route no longer runs', 'Other')),
  details text not null default '' check (char_length(details) <= 2000),
  status text not null default 'new' check (status in ('new', 'resolved')),
  created_at timestamptz not null default now()
);

-- ---------- Security: the website can only READ routes. Everything else goes through the functions below. ----------
alter table public.users          enable row level security;
alter table public.sessions       enable row level security;
alter table public.admin_sessions enable row level security;
alter table public.routes         enable row level security;
alter table public.saved_routes   enable row level security;
alter table public.reports        enable row level security;

create policy "anyone reads routes" on public.routes for select using (true);

revoke all on public.users, public.sessions, public.admin_sessions, public.saved_routes, public.reports from anon, authenticated;
revoke insert, update, delete on public.routes from anon, authenticated;
grant usage on schema public to anon, authenticated;
grant select on public.routes to anon, authenticated;

-- ---------- Helpers (not callable from the website) ----------
create or replace function public.app_uid(p_token text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid;
begin
  select user_id into uid from public.sessions
   where token = p_token and created_at > now() - interval '7 days';
  if uid is null then raise exception 'Please log in again'; end if;
  return uid;
end; $$;

create or replace function public.admin_ok(p_admin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from public.admin_sessions where token = p_admin and expires_at > now()) then
    raise exception 'Admin session expired. Open #owner again.';
  end if;
end; $$;

-- ---------- User accounts ----------
create or replace function public.app_register(p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid; tok text; uname text := coalesce(trim(p_username), '');
begin
  if uname !~ '^[A-Za-z0-9_.-]{3,20}$' then
    raise exception 'Username must be 3-20 characters: letters, numbers, _ . or -';
  end if;
  if char_length(coalesce(p_password, '')) < 6 then raise exception 'Password must be at least 6 characters'; end if;
  if char_length(p_password) > 72 then raise exception 'Password is too long (max 72)'; end if;
  if exists (select 1 from public.users where lower(username) = lower(uname)) then
    raise exception 'That username is taken. Try another one.';
  end if;
  insert into public.users (username, pass_hash) values (uname, crypt(p_password, gen_salt('bf')))
    returning id into uid;
  tok := encode(gen_random_bytes(32), 'hex');
  insert into public.sessions (token, user_id) values (tok, uid);
  return jsonb_build_object('token', tok, 'username', uname);
end; $$;

create or replace function public.app_login(p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u public.users; tok text;
begin
  select * into u from public.users where lower(username) = lower(trim(coalesce(p_username, '')));
  if u.id is null or u.pass_hash <> crypt(coalesce(p_password, ''), u.pass_hash) then
    perform pg_sleep(0.5);
    raise exception 'Wrong username or password';
  end if;
  delete from public.sessions where created_at < now() - interval '7 days';
  tok := encode(gen_random_bytes(32), 'hex');
  insert into public.sessions (token, user_id) values (tok, u.id);
  return jsonb_build_object('token', tok, 'username', u.username);
end; $$;

create or replace function public.app_logout(p_token text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin delete from public.sessions where token = p_token; end; $$;

create or replace function public.app_saved_list(p_token text) returns setof public.saved_routes
language plpgsql security definer set search_path = public, extensions as $$
begin
  return query select * from public.saved_routes where user_id = public.app_uid(p_token) order by created_at desc;
end; $$;

create or replace function public.app_saved_add(p_token text, p_key text, p_label text, p_detail text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  insert into public.saved_routes (user_id, route_key, label, detail)
  values (public.app_uid(p_token), p_key, p_label, p_detail)
  on conflict (user_id, route_key) do nothing;
end; $$;

create or replace function public.app_saved_remove(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin delete from public.saved_routes where id = p_id and user_id = public.app_uid(p_token); end; $$;

create or replace function public.app_report_add(p_token text, p_area text, p_kind text, p_details text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := public.app_uid(p_token); uname text;
begin
  select username into uname from public.users where id = uid;
  insert into public.reports (user_id, username, area, kind, details)
  values (uid, coalesce(uname, ''), coalesce(p_area, ''), p_kind, coalesce(p_details, ''));
end; $$;

-- ---------- Admin: unlocked with a GitHub key ----------
-- The database asks GitHub if the key can WRITE to the repo below. If yes, an admin session
-- lasting 2 hours is created. The key itself is never stored.
create or replace function public.admin_login(p_key text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  repo text := 'Earl06s/cebucommute';       -- <-- your GitHub username/repository
  r extensions.http_response; info jsonb; tok text;
begin
  perform pg_sleep(0.5);
  if coalesce(p_key, '') = '' then raise exception 'Enter your GitHub key'; end if;
  r := extensions.http((
    'GET', 'https://api.github.com/repos/' || repo,
    array[
      extensions.http_header('Authorization', 'Bearer ' || trim(p_key)),
      extensions.http_header('User-Agent', 'cebucommute'),
      extensions.http_header('Accept', 'application/vnd.github+json')
    ], null, null)::extensions.http_request);
  if r.status <> 200 then raise exception 'That GitHub key was not accepted'; end if;
  info := r.content::jsonb;
  if (info->'permissions'->>'push') is distinct from 'true' then
    raise exception 'This key does not have write access to the repository';
  end if;
  delete from public.admin_sessions where expires_at < now();
  tok := encode(gen_random_bytes(32), 'hex');
  insert into public.admin_sessions (token, github_login, expires_at)
  values (tok, info->'owner'->>'login', now() + interval '2 hours');
  return tok;
end; $$;

create or replace function public.admin_reports(p_admin text) returns setof public.reports
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.admin_ok(p_admin);
  return query select * from public.reports order by created_at desc;
end; $$;

create or replace function public.admin_report_status(p_admin text, p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin perform public.admin_ok(p_admin); update public.reports set status = p_status where id = p_id; end; $$;

create or replace function public.admin_report_delete(p_admin text, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin perform public.admin_ok(p_admin); delete from public.reports where id = p_id; end; $$;

create or replace function public.admin_route_save(
  p_admin text, p_id uuid, p_name text, p_code text, p_mode text, p_fare numeric, p_minutes int, p_stops jsonb
) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.admin_ok(p_admin);
  if p_id is null then
    insert into public.routes (name, code, mode, fare, minutes, stops)
    values (p_name, coalesce(p_code, ''), p_mode, p_fare, p_minutes, p_stops);
  else
    update public.routes set name = p_name, code = coalesce(p_code, ''), mode = p_mode,
           fare = p_fare, minutes = p_minutes, stops = p_stops where id = p_id;
  end if;
end; $$;

create or replace function public.admin_route_delete(p_admin text, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin perform public.admin_ok(p_admin); delete from public.routes where id = p_id; end; $$;

-- ---------- Who can call what ----------
revoke execute on function public.app_uid(text), public.admin_ok(text) from public, anon, authenticated;
grant execute on function
  public.app_register(text, text), public.app_login(text, text), public.app_logout(text),
  public.app_saved_list(text), public.app_saved_add(text, text, text, text), public.app_saved_remove(text, uuid),
  public.app_report_add(text, text, text, text), public.admin_login(text), public.admin_reports(text),
  public.admin_report_status(text, uuid, text), public.admin_report_delete(text, uuid),
  public.admin_route_save(text, uuid, text, text, text, numeric, integer, jsonb), public.admin_route_delete(text, uuid)
to anon, authenticated;

-- ---------- Sample routes ----------
insert into public.routes (name, mode, fare, minutes, stops) values
  ('Colon – IT Park (Modern PUV)', 'Modern PUV', 19, 29, '[{"name": "Colon", "lat": 10.2957, "lng": 123.9007}, {"name": "Fuente Osmeña", "lat": 10.311, "lng": 123.8913}, {"name": "Ayala Center Cebu", "lat": 10.3181, "lng": 123.9054}, {"name": "IT Park", "lat": 10.3277, "lng": 123.906}]'::jsonb),
  ('Colon – USC Talamban (Jeepney)', 'Traditional jeepney', 14, 27, '[{"name": "Colon", "lat": 10.2957, "lng": 123.9007}, {"name": "Fuente Osmeña", "lat": 10.311, "lng": 123.8913}, {"name": "USC Talamban", "lat": 10.353, "lng": 123.9117}]'::jsonb),
  ('USC Talamban – IT Park (Jeepney)', 'Traditional jeepney', 14, 20, '[{"name": "USC Talamban", "lat": 10.353, "lng": 123.9117}, {"name": "IT Park", "lat": 10.3277, "lng": 123.906}]'::jsonb),
  ('Carbon Market – SM City Cebu (Modern PUV)', 'Modern PUV', 21, 41, '[{"name": "Carbon Market", "lat": 10.2925, "lng": 123.8997}, {"name": "SM City Cebu", "lat": 10.3114, "lng": 123.918}]'::jsonb),
  ('Colon – Ayala Center Cebu (Jeepney)', 'Traditional jeepney', 15, 24, '[{"name": "Colon", "lat": 10.2957, "lng": 123.9007}, {"name": "Ayala Center Cebu", "lat": 10.3181, "lng": 123.9054}]'::jsonb);
