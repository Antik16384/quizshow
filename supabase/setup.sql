-- Einmal komplett im Supabase SQL Editor ausführen.

create table if not exists public.rooms (
  code text primary key check (code ~ '^[a-z0-9]{4,24}$'),
  owner uuid not null default auth.uid(),
  state jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.assets (
  room text not null references public.rooms(code) on delete cascade,
  id text not null,
  data text not null check (length(data) < 1500000),
  primary key (room, id)
);

create table if not exists public.actions (
  id bigint generated always as identity primary key,
  room text not null references public.rooms(code) on delete cascade,
  pid text not null,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists actions_room_idx on public.actions(room, id);

-- Optionales Passwort (gespeichert als SHA-256)
alter table public.rooms add column if not exists pass text;

-- Zugriff direkt auf die Tabellen: nur der Moderator, und nur auf seine Räume
alter table public.rooms enable row level security;
alter table public.assets enable row level security;
alter table public.actions enable row level security;

drop policy if exists rooms_owner on public.rooms;
create policy rooms_owner on public.rooms for all to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid());

drop policy if exists assets_owner on public.assets;
create policy assets_owner on public.assets for all to authenticated
  using (exists (select 1 from public.rooms r where r.code = room and r.owner = auth.uid()))
  with check (exists (select 1 from public.rooms r where r.code = room and r.owner = auth.uid()));

drop policy if exists actions_owner on public.actions;
create policy actions_owner on public.actions for all to authenticated
  using (exists (select 1 from public.rooms r where r.code = room and r.owner = auth.uid()))
  with check (exists (select 1 from public.rooms r where r.code = room and r.owner = auth.uid()));

grant select, insert, update, delete on public.rooms, public.assets, public.actions to authenticated;

-- Gäste kommen nur über diese drei Funktionen rein (Raumcode und ggf. Passwort)
drop function if exists public.get_state(text);
drop function if exists public.get_asset(text, text);
drop function if exists public.send_action(text, text, text, jsonb);
create or replace function public.get_state(p_room text, p_pass text default '')
returns jsonb language sql security definer set search_path = public stable as $$
  select case when r.pass is null or r.pass = encode(sha256(convert_to(p_pass, 'UTF8')), 'hex')
    then jsonb_build_object('state', r.state) else jsonb_build_object('locked', true) end
  from rooms r where r.code = p_room;
$$;

create or replace function public.get_asset(p_room text, p_id text, p_pass text default '')
returns text language sql security definer set search_path = public stable as $$
  select a.data from assets a join rooms r on r.code = a.room
  where a.room = p_room and a.id = p_id and (r.pass is null or r.pass = encode(sha256(convert_to(p_pass, 'UTF8')), 'hex'));
$$;

create or replace function public.send_action(p_room text, p_secret text, p_type text, p_payload jsonb, p_pass text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
  v_pid text;
begin
  if length(p_secret) < 16 or length(p_secret) > 100 then raise exception 'bad secret'; end if;
  if p_type not in ('join', 'buzz', 'pick') then raise exception 'bad type'; end if;
  if length(coalesce(p_payload, '{}'::jsonb)::text) > 500 then raise exception 'payload too big'; end if;
  if not exists (select 1 from rooms where code = p_room
      and (pass is null or pass = encode(sha256(convert_to(p_pass, 'UTF8')), 'hex'))) then
    raise exception 'Raum nicht gefunden oder falsches Passwort';
  end if;

  -- Die Spieler-ID wird aus dem Geheimnis berechnet, man kann sich nicht als jemand anderes ausgeben
  v_pid := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');

  -- Spam-Bremse
  if (select count(*) from actions where room = p_room and pid = v_pid and created_at > now() - interval '10 seconds') >= 20
     or (select count(*) from actions where room = p_room) >= 1000 then
    raise exception 'zu viele Anfragen';
  end if;

  insert into actions (room, pid, type, payload) values (p_room, v_pid, p_type, coalesce(p_payload, '{}'::jsonb));
end;
$$;

revoke all on function public.get_state(text, text), public.get_asset(text, text, text), public.send_action(text, text, text, jsonb, text) from public;
grant execute on function public.get_state(text, text), public.get_asset(text, text, text), public.send_action(text, text, text, jsonb, text) to anon, authenticated;

notify pgrst, 'reload schema';
