-- =====================================================================
-- Maroc Propre : installation de la base Supabase
-- À coller une seule fois dans Supabase > SQL Editor > New query > Run.
-- Le site n'a aucun back-office : ces règles font tout le travail
-- (qui peut écrire quoi, limites d'envoi, masquage automatique).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Villes autorisées ----------
create table if not exists public.cities (slug text primary key);
insert into public.cities (slug) values
  ('casablanca'),
  ('rabat'),
  ('sale'),
  ('temara'),
  ('skhirat'),
  ('kenitra'),
  ('mohammedia'),
  ('bouznika'),
  ('benslimane'),
  ('berrechid'),
  ('had-soualem'),
  ('settat'),
  ('eljadida'),
  ('azemmour'),
  ('sidi-bennour'),
  ('safi'),
  ('youssoufia'),
  ('essaouira'),
  ('marrakech'),
  ('benguerir'),
  ('kelaa-sraghna'),
  ('beni-mellal'),
  ('fquih-ben-salah'),
  ('khouribga'),
  ('oued-zem'),
  ('khenifra'),
  ('khemisset'),
  ('tiflet'),
  ('meknes'),
  ('ifrane'),
  ('azrou'),
  ('fes'),
  ('sefrou'),
  ('taza'),
  ('sidi-kacem'),
  ('sidi-slimane'),
  ('souk-larbaa'),
  ('ouazzane'),
  ('ksar-el-kebir'),
  ('larache'),
  ('asilah'),
  ('tanger'),
  ('tetouan'),
  ('martil'),
  ('mdiq'),
  ('fnideq'),
  ('chefchaouen'),
  ('alhoceima'),
  ('nador'),
  ('berkane'),
  ('oujda'),
  ('taourirt'),
  ('guercif'),
  ('midelt'),
  ('errachidia'),
  ('tinghir'),
  ('ouarzazate'),
  ('zagora'),
  ('agadir'),
  ('inezgane'),
  ('dcheira'),
  ('ait-melloul'),
  ('taroudant'),
  ('tiznit'),
  ('guelmim'),
  ('tan-tan'),
  ('smara'),
  ('laayoune'),
  ('boujdour'),
  ('dakhla'),
  ('autre')
on conflict do nothing;

-- ---------- Signalements ----------
create table if not exists public.reports (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  taken_at      timestamptz not null,
  lat           double precision not null check (lat between 20.7 and 36.0),
  lng           double precision not null check (lng between -17.2 and -0.95),
  city          text not null references public.cities(slug),
  category      text not null check (category in ('dechets','voirie','eclairage','eau','espaces_verts','mobilier','autre')),
  description   text check (char_length(description) <= 280),
  photo_path    text not null,
  device        text not null check (char_length(device) between 8 and 64),
  on_site       boolean not null default false,
  status        text not null default 'open' check (status in ('open','resolved')),
  resolved_at   timestamptz,
  confirmations integer not null default 0,
  hidden        boolean not null default false,
  check (photo_path = 'r/' || id::text || '.jpg'),
  check (taken_at > '2000-01-01' and taken_at < created_at + interval '1 day')
);
create index if not exists reports_device_idx on public.reports (device, created_at);
create index if not exists reports_created_idx on public.reports (created_at);

-- ---------- Photos « réglé » ----------
create table if not exists public.resolutions (
  id          uuid primary key default gen_random_uuid(),
  report_id   uuid not null references public.reports(id) on delete cascade,
  created_at  timestamptz not null default now(),
  taken_at    timestamptz not null,
  photo_path  text not null,
  device      text not null check (char_length(device) between 8 and 64),
  on_site     boolean not null default false,
  rejected    boolean not null default false,
  check (photo_path = 'f/' || id::text || '.jpg'),
  check (taken_at > '2000-01-01' and taken_at < created_at + interval '1 day')
);
create index if not exists resolutions_report_idx on public.resolutions (report_id, created_at);
create index if not exists resolutions_device_idx on public.resolutions (device, created_at);

-- ---------- Confirmations (« je confirme ») ----------
create table if not exists public.confirmations (
  report_id  uuid not null references public.reports(id) on delete cascade,
  device     text not null check (char_length(device) between 8 and 64),
  created_at timestamptz not null default now(),
  primary key (report_id, device)
);

-- ---------- Alertes citoyennes ----------
-- pas_regle : « ce n'est pas réglé » sur un endroit marqué réglé
create table if not exists public.flags (
  report_id  uuid not null references public.reports(id) on delete cascade,
  device     text not null check (char_length(device) between 8 and 64),
  reason     text not null check (reason in ('inapproprie','prive','doublon','faux','pas_regle')),
  created_at timestamptz not null default now(),
  round      integer not null default 0,
  primary key (report_id, device, reason, round)
);

-- =====================================================================
-- Règles automatiques
-- =====================================================================

-- Limites d'envoi : par appareil et pour tout le site
create or replace function public.mp_rate_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if tg_table_name = 'reports' then
    select count(*) into n from reports where device = new.device and created_at > now() - interval '1 hour';
    if n >= 10 then raise exception 'rate_limit'; end if;
    select count(*) into n from reports where created_at > now() - interval '1 minute';
    if n >= 60 then raise exception 'rate_limit'; end if;
  elsif tg_table_name = 'resolutions' then
    select count(*) into n from resolutions where device = new.device and created_at > now() - interval '1 hour';
    if n >= 20 then raise exception 'rate_limit'; end if;
  elsif tg_table_name in ('flags','confirmations') then
    execute format('select count(*) from %I where device = $1 and created_at > now() - interval ''1 hour''', tg_table_name)
      into n using new.device;
    if n >= 60 then raise exception 'rate_limit'; end if;
  end if;
  return new;
end $$;

-- Un signalement doit avoir sa photo déjà envoyée
create or replace function public.mp_photo_exists() returns trigger
language plpgsql security definer set search_path = public, storage as $$
begin
  if not exists (select 1 from storage.objects where bucket_id = 'photos' and name = new.photo_path) then
    raise exception 'photo_missing';
  end if;
  return new;
end $$;

-- Valeurs imposées par le serveur à la création
create or replace function public.mp_report_defaults() returns trigger
language plpgsql as $$
begin
  new.created_at := now();
  new.status := 'open';
  new.resolved_at := null;
  new.confirmations := 0;
  new.hidden := false;
  return new;
end $$;

-- Marquer réglé : seulement si l'endroit est encore ouvert
create or replace function public.mp_before_resolution() returns trigger
language plpgsql security definer set search_path = public as $$
declare r reports%rowtype;
begin
  select * into r from reports where id = new.report_id for update;
  if not found or r.hidden then raise exception 'not_found'; end if;
  if r.status <> 'open' then raise exception 'not_open'; end if;
  if new.taken_at < r.taken_at then new.taken_at := now(); end if;
  new.created_at := now();
  new.rejected := false;
  return new;
end $$;

create or replace function public.mp_after_resolution() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update reports set status = 'resolved', resolved_at = new.taken_at where id = new.report_id;
  return null;
end $$;

-- Confirmation : compteur
create or replace function public.mp_after_confirmation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update reports set confirmations = confirmations + 1 where id = new.report_id;
  return null;
end $$;

-- Alertes : 3 alertes = masqué ; 2 « pas réglé » = redevient rouge
create or replace function public.mp_before_flag() returns trigger
language plpgsql security definer set search_path = public as $$
declare k int;
begin
  new.created_at := now();
  if new.reason = 'pas_regle' then
    -- une « manche » par résolution : on peut redire « pas réglé » après une nouvelle résolution
    select count(*) into k from resolutions where report_id = new.report_id;
    new.round := k;
  else
    new.round := 0;
  end if;
  return new;
end $$;

create or replace function public.mp_after_flag() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int; r reports%rowtype;
begin
  select * into r from reports where id = new.report_id for update;
  if new.reason = 'pas_regle' then
    if r.status = 'resolved' then
      select count(*) into n from flags where report_id = new.report_id and reason = 'pas_regle' and round = new.round;
      if n >= 2 then
        update resolutions set rejected = true where report_id = new.report_id and not rejected;
        update reports set status = 'open', resolved_at = null where id = new.report_id;
      end if;
    end if;
  else
    select count(distinct device) into n from flags where report_id = new.report_id and reason <> 'pas_regle';
    if n >= 3 then update reports set hidden = true where id = new.report_id; end if;
  end if;
  return null;
end $$;

drop trigger if exists t_rate on public.reports;
create trigger t_rate before insert on public.reports for each row execute function public.mp_rate_limit();
drop trigger if exists t_defaults on public.reports;
create trigger t_defaults before insert on public.reports for each row execute function public.mp_report_defaults();
drop trigger if exists t_photo on public.reports;
create trigger t_photo before insert on public.reports for each row execute function public.mp_photo_exists();

drop trigger if exists t_rate on public.resolutions;
create trigger t_rate before insert on public.resolutions for each row execute function public.mp_rate_limit();
drop trigger if exists t_before on public.resolutions;
create trigger t_before before insert on public.resolutions for each row execute function public.mp_before_resolution();
drop trigger if exists t_photo on public.resolutions;
create trigger t_photo before insert on public.resolutions for each row execute function public.mp_photo_exists();
drop trigger if exists t_after on public.resolutions;
create trigger t_after after insert on public.resolutions for each row execute function public.mp_after_resolution();

drop trigger if exists t_rate on public.confirmations;
create trigger t_rate before insert on public.confirmations for each row execute function public.mp_rate_limit();
drop trigger if exists t_after on public.confirmations;
create trigger t_after after insert on public.confirmations for each row execute function public.mp_after_confirmation();

drop trigger if exists t_rate on public.flags;
create trigger t_rate before insert on public.flags for each row execute function public.mp_rate_limit();
drop trigger if exists t_before on public.flags;
create trigger t_before before insert on public.flags for each row execute function public.mp_before_flag();
drop trigger if exists t_after on public.flags;
create trigger t_after after insert on public.flags for each row execute function public.mp_after_flag();

-- =====================================================================
-- Droits du public (clé anonyme) : lire et ajouter, jamais modifier ni supprimer
-- =====================================================================
alter table public.cities        enable row level security;
alter table public.reports       enable row level security;
alter table public.resolutions   enable row level security;
alter table public.confirmations enable row level security;
alter table public.flags         enable row level security;

revoke all on public.cities, public.reports, public.resolutions, public.confirmations, public.flags from anon, authenticated;

grant select on public.cities to anon, authenticated;
-- l'identifiant d'appareil n'est jamais lisible
grant select (id, created_at, taken_at, lat, lng, city, category, description, photo_path, on_site, status, resolved_at, confirmations)
  on public.reports to anon, authenticated;
grant insert (id, taken_at, lat, lng, city, category, description, photo_path, device, on_site)
  on public.reports to anon, authenticated;
grant select (report_id, created_at, taken_at, photo_path, on_site) on public.resolutions to anon, authenticated;
grant insert (id, report_id, taken_at, photo_path, device, on_site) on public.resolutions to anon, authenticated;
grant insert (report_id, device) on public.confirmations to anon, authenticated;
grant insert (report_id, device, reason) on public.flags to anon, authenticated;

drop policy if exists p_read on public.cities;
create policy p_read on public.cities for select using (true);
drop policy if exists p_read on public.reports;
create policy p_read on public.reports for select using (not hidden);
drop policy if exists p_add on public.reports;
create policy p_add on public.reports for insert with check (true);
drop policy if exists p_read on public.resolutions;
create or replace function public.mp_visible(rid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from reports where id = rid and not hidden)
$$;
create policy p_read on public.resolutions for select using (not rejected and public.mp_visible(report_id));
drop policy if exists p_add on public.resolutions;
create policy p_add on public.resolutions for insert with check (true);
drop policy if exists p_add on public.confirmations;
create policy p_add on public.confirmations for insert with check (true);
drop policy if exists p_add on public.flags;
create policy p_add on public.flags for insert with check (true);

-- =====================================================================
-- Stockage des photos : public en lecture, ajout seulement, 1,5 Mo max, JPEG
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 1572864, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 1572864, allowed_mime_types = array['image/jpeg'];

drop policy if exists "mp photos add" on storage.objects;
create policy "mp photos add" on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'photos'
    and name ~ '^(r|f)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
  );
-- (aucune règle de mise à jour ni de suppression : les photos ne peuvent pas être remplacées)
