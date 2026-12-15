-- =====================================================================
-- Lab Inventory System — Supabase (PostgreSQL) schema
-- Labs: C5, C6, C7, N301 (52 workstations each) + Office stock
--
-- How to use: Supabase Dashboard -> SQL Editor -> paste all -> Run
-- (run once on a fresh project)
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
create type location_type  as enum ('laboratory', 'office');
create type item_status    as enum ('in_use', 'good', 'defective', 'returned');
create type missing_status as enum ('missing', 'found');

-- ---------------------------------------------------------------------
-- Users (working scholars + staff, all same access)
-- ---------------------------------------------------------------------
create table profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  full_name  text not null default '',
  created_at timestamptz not null default now()
);

-- auto-create a profile when a user is added in Supabase Auth
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email, ''));
  return new;
end $$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function handle_new_user();

-- ---------------------------------------------------------------------
-- Locations: the 4 labs + office
-- ---------------------------------------------------------------------
create table locations (
  id   smallint generated always as identity primary key,
  code text not null unique,          -- 'C5', 'C6', 'C7', 'N301', 'OFFICE'
  name text not null,
  type location_type not null
);

-- ---------------------------------------------------------------------
-- Workstations: PC-01..PC-51 + Instructor in every lab
-- ---------------------------------------------------------------------
create table workstations (
  id            uuid primary key default gen_random_uuid(),
  location_id   smallint not null references locations(id),
  pc_number     smallint,                       -- null for instructor
  is_instructor boolean not null default false,
  label text generated always as (
    case when is_instructor then 'Instructor'
         else 'PC-' || lpad(pc_number::text, 2, '0') end
  ) stored,
  notes text,
  constraint pc_number_rule check (
    (is_instructor and pc_number is null) or
    (not is_instructor and pc_number between 1 and 99)
  ),
  unique (location_id, label)
);

-- ---------------------------------------------------------------------
-- Categories (setup parts + office equipment/tools)
-- ---------------------------------------------------------------------
create table categories (
  id            smallint generated always as identity primary key,
  name          text not null unique,
  is_setup_part boolean not null default false   -- CPU, AVR, Monitor, Keyboard, Mouse
);

-- ---------------------------------------------------------------------
-- Items: EVERY physical thing (installed parts, spares, tools)
--   - installed in a PC  -> workstation_id set, status = 'in_use'
--   - in stock (office)  -> workstation_id null, status good/defective/returned
--   - items with serial/property tag are tracked one by one (quantity = 1)
--   - items with no serial (e.g. small tools) can use quantity
-- ---------------------------------------------------------------------
create table items (
  id            uuid primary key default gen_random_uuid(),
  category_id   smallint not null references categories(id),
  brand         text,
  model         text,
  description   text,
  serial_no     text,
  property_tag  text,
  -- normalized copies for matching ("ab-12 3" == "AB123")
  serial_key text generated always as
    (nullif(upper(regexp_replace(serial_no, '[^A-Za-z0-9]', '', 'g')), '')) stored,
  tag_key text generated always as
    (nullif(upper(regexp_replace(property_tag, '[^A-Za-z0-9]', '', 'g')), '')) stored,
  quantity       integer not null default 1 check (quantity >= 0),
  status         item_status not null default 'good',
  location_id    smallint not null references locations(id),
  workstation_id uuid references workstations(id),
  remarks        text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint installed_means_in_use
    check ((workstation_id is not null) = (status = 'in_use')),
  constraint serialized_means_single
    check ((serial_no is null and property_tag is null) or quantity = 1)
);

create unique index items_serial_key_uq on items(serial_key) where serial_key is not null;
create unique index items_tag_key_uq    on items(tag_key)    where tag_key    is not null;
-- one CPU / one monitor / one mouse ... per workstation
create unique index items_one_part_per_category
  on items(workstation_id, category_id) where workstation_id is not null;
create index items_location_idx on items(location_id);

-- ---------------------------------------------------------------------
-- History: every add / install / remove / replace / status change
-- (written automatically by trigger; users can only read it)
-- ---------------------------------------------------------------------
create table item_history (
  id                  bigint generated always as identity primary key,
  item_id             uuid not null references items(id),
  action              text not null,
  from_location_id    smallint references locations(id),
  to_location_id      smallint references locations(id),
  from_workstation_id uuid references workstations(id),
  to_workstation_id   uuid references workstations(id),
  old_status          item_status,
  new_status          item_status,
  old_quantity        integer,
  new_quantity        integer,
  remarks             text,
  performed_by        uuid references profiles(id),
  performed_at        timestamptz not null default now()
);
create index item_history_item_idx on item_history(item_id, performed_at desc);

-- ---------------------------------------------------------------------
-- Missing items (encoded from the last paper inventory)
-- ---------------------------------------------------------------------
create table missing_items (
  id            uuid primary key default gen_random_uuid(),
  category_id   smallint references categories(id),
  brand         text,
  model         text,
  description   text,
  serial_no     text,
  property_tag  text,
  serial_key text generated always as
    (nullif(upper(regexp_replace(serial_no, '[^A-Za-z0-9]', '', 'g')), '')) stored,
  tag_key text generated always as
    (nullif(upper(regexp_replace(property_tag, '[^A-Za-z0-9]', '', 'g')), '')) stored,
  last_known_location_id smallint references locations(id),
  last_known_pc   text,              -- as written on the paper list, e.g. 'PC-12'
  inventory_year  smallint,
  status          missing_status not null default 'missing',
  found_item_id   uuid references items(id),
  remarks         text,
  created_by      uuid references profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  resolved_at     timestamptz,
  resolved_by     uuid references profiles(id),
  constraint missing_has_id check (serial_no is not null or property_tag is not null)
);
create index missing_serial_idx on missing_items(serial_key);
create index missing_tag_idx    on missing_items(tag_key);

-- ---------------------------------------------------------------------
-- Triggers on items
-- ---------------------------------------------------------------------
-- keep location in sync with workstation + updated_at
create or replace function items_before_write() returns trigger
language plpgsql as $$
begin
  if new.workstation_id is not null then
    select location_id into new.location_id
    from workstations where id = new.workstation_id;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger items_before_write
before insert or update on items
for each row execute function items_before_write();

-- write history automatically
-- (functions can pass a label/remarks with set_config('app.action'/'app.remarks'))
create or replace function items_log_history() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_action  text := nullif(current_setting('app.action',  true), '');
  v_remarks text := nullif(current_setting('app.remarks', true), '');
begin
  if tg_op = 'INSERT' then
    insert into item_history (item_id, action, to_location_id, to_workstation_id,
                              new_status, new_quantity, remarks, performed_by)
    values (new.id,
            coalesce(v_action, case when new.workstation_id is not null
                                    then 'installed' else 'added' end),
            new.location_id, new.workstation_id, new.status, new.quantity,
            coalesce(v_remarks, new.remarks), auth.uid());

  elsif (old.location_id, old.workstation_id, old.status, old.quantity,
         old.serial_no, old.property_tag, old.brand, old.model)
     is distinct from
        (new.location_id, new.workstation_id, new.status, new.quantity,
         new.serial_no, new.property_tag, new.brand, new.model) then
    insert into item_history (item_id, action,
                              from_location_id, to_location_id,
                              from_workstation_id, to_workstation_id,
                              old_status, new_status, old_quantity, new_quantity,
                              remarks, performed_by)
    values (new.id,
            coalesce(v_action, case
              when old.workstation_id is distinct from new.workstation_id
                   and new.workstation_id is null           then 'removed'
              when old.workstation_id is distinct from new.workstation_id then 'installed'
              when old.location_id    is distinct from new.location_id    then 'moved'
              when old.status         is distinct from new.status         then 'status_changed'
              when old.quantity       is distinct from new.quantity       then 'quantity_changed'
              else 'edited' end),
            old.location_id, new.location_id,
            old.workstation_id, new.workstation_id,
            old.status, new.status, old.quantity, new.quantity,
            v_remarks, auth.uid());
  end if;
  return null;
end $$;

create trigger items_log_history
after insert or update on items
for each row execute function items_log_history();

-- ---------------------------------------------------------------------
-- REPLACE BUTTON
--   Old part goes to stock with status good/defective/returned.
--   New part is EITHER picked from stock (p_new_item_id)
--   OR encoded right there (p_new_item json).
--   Everything happens in one transaction.
--
-- From React:
--   supabase.rpc('replace_item', {
--     p_old_item_id: oldId,
--     p_old_item_status: 'defective',
--     p_new_item: { brand: 'A4Tech', model: 'OP-720', serial_no: 'XYZ123', property_tag: 'PT-0456' },
--     p_remarks: 'Left click not working'
--   })
-- ---------------------------------------------------------------------
create or replace function replace_item(
  p_old_item_id         uuid,
  p_old_item_status     item_status,
  p_new_item_id         uuid  default null,
  p_new_item            jsonb default null,
  p_remarks             text  default null,
  p_stock_location_code text  default 'OFFICE'
) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_old      items%rowtype;
  v_new      items%rowtype;
  v_stock_id smallint;
  v_new_id   uuid;
begin
  if p_old_item_status = 'in_use' then
    raise exception 'Status of the removed item must be good, defective or returned';
  end if;
  if (p_new_item_id is null) = (p_new_item is null) then
    raise exception 'Give either p_new_item_id (from stock) or p_new_item (new encode), not both';
  end if;

  select * into v_old from items where id = p_old_item_id for update;
  if not found or v_old.workstation_id is null then
    raise exception 'The item to replace is not installed in any workstation';
  end if;

  select id into v_stock_id from locations where code = p_stock_location_code;
  if v_stock_id is null then
    raise exception 'Unknown stock location %', p_stock_location_code;
  end if;

  perform set_config('app.remarks', coalesce(p_remarks, ''), true);

  -- 1) old item -> stock
  perform set_config('app.action', 'replaced_out', true);
  update items
     set workstation_id = null, location_id = v_stock_id, status = p_old_item_status
   where id = p_old_item_id;

  -- 2) new item -> workstation
  if p_new_item_id is not null then
    select * into v_new from items where id = p_new_item_id for update;
    if not found then
      raise exception 'Replacement item not found';
    end if;
    if v_new.workstation_id is not null or v_new.status <> 'good' or v_new.quantity < 1 then
      raise exception 'Replacement must be a GOOD item that is in stock';
    end if;
    if v_new.category_id <> v_old.category_id then
      raise exception 'Replacement must be the same category as the old item';
    end if;

    if v_new.quantity > 1 then
      -- bulk spare (no serial): take 1 from the stock count
      perform set_config('app.action', 'taken_from_stock', true);
      update items set quantity = quantity - 1 where id = v_new.id;

      perform set_config('app.action', 'replaced_in', true);
      insert into items (category_id, brand, model, description, quantity, status,
                         location_id, workstation_id)
      values (v_new.category_id, v_new.brand, v_new.model, v_new.description, 1, 'in_use',
              v_old.location_id, v_old.workstation_id)
      returning id into v_new_id;
    else
      perform set_config('app.action', 'replaced_in', true);
      update items set workstation_id = v_old.workstation_id, status = 'in_use'
       where id = v_new.id;
      v_new_id := v_new.id;
    end if;
  else
    perform set_config('app.action', 'replaced_in', true);
    insert into items (category_id, brand, model, description, serial_no, property_tag,
                       status, location_id, workstation_id, remarks)
    values (v_old.category_id,
            nullif(p_new_item->>'brand', ''),
            nullif(p_new_item->>'model', ''),
            nullif(p_new_item->>'description', ''),
            nullif(p_new_item->>'serial_no', ''),
            nullif(p_new_item->>'property_tag', ''),
            'in_use', v_old.location_id, v_old.workstation_id,
            nullif(p_new_item->>'remarks', ''))
    returning id into v_new_id;
  end if;

  perform set_config('app.action',  '', true);
  perform set_config('app.remarks', '', true);
  return v_new_id;
end $$;

-- ---------------------------------------------------------------------
-- MISSING ITEMS PAGE
-- Live view: each missing record + where it is found now (if anywhere)
-- matched by serial number or property tag.
-- ---------------------------------------------------------------------
create or replace view missing_items_view with (security_invoker = true) as
select
  m.id, m.category_id, c.name as category_name,
  m.brand, m.model, m.description, m.serial_no, m.property_tag,
  ll.code as last_known_location, m.last_known_pc, m.inventory_year,
  m.status, m.remarks, m.created_at, m.resolved_at,
  hit.id as match_item_id,
  case when hit.id is null then null
       when m.serial_key is not null and hit.serial_key = m.serial_key then 'serial number'
       else 'property tag' end as matched_by,
  hl.code    as match_location,
  w.label    as match_pc,
  hit.status as match_status,
  case
    when m.status = 'found' then m.remarks
    when hit.id is null     then null
    when w.id is not null   then
      'Found in ' || hl.code || ' – ' || w.label
    else
      'Found in ' || hl.code || ' stock (status: ' || hit.status::text || ')'
  end as suggested_remark
from missing_items m
left join categories c  on c.id  = m.category_id
left join locations  ll on ll.id = m.last_known_location_id
left join lateral (
  select i.* from items i
  where (m.serial_key is not null and i.serial_key = m.serial_key)
     or (m.tag_key    is not null and i.tag_key    = m.tag_key)
  order by (m.serial_key is not null and i.serial_key = m.serial_key) desc
  limit 1
) hit on true
left join workstations w  on w.id  = hit.workstation_id
left join locations    hl on hl.id = hit.location_id;

-- "Confirm found" button on the missing items page
create or replace function confirm_missing_found(
  p_missing_id uuid,
  p_remarks    text default null
) returns void
language plpgsql security invoker set search_path = public as $$
declare
  v_row missing_items_view%rowtype;
begin
  select * into v_row from missing_items_view where id = p_missing_id;
  if not found or v_row.status <> 'missing' then
    raise exception 'Missing record not found or already resolved';
  end if;
  if v_row.match_item_id is null then
    raise exception 'No matching item found in the inventory yet';
  end if;

  update missing_items
     set status = 'found',
         found_item_id = v_row.match_item_id,
         remarks = coalesce(p_remarks, v_row.suggested_remark),
         resolved_at = now(),
         resolved_by = auth.uid()
   where id = p_missing_id;
end $$;

-- ---------------------------------------------------------------------
-- Lab page helper: every workstation x every setup part
-- (item_id null = that part is not encoded / empty slot)
-- ---------------------------------------------------------------------
create or replace view workstation_parts with (security_invoker = true) as
select
  w.id as workstation_id, l.code as lab, w.label, w.pc_number, w.is_instructor,
  c.id as category_id, c.name as category,
  i.id as item_id, i.brand, i.model, i.serial_no, i.property_tag, i.remarks
from workstations w
join locations l on l.id = w.location_id
cross join categories c
left join items i on i.workstation_id = w.id and i.category_id = c.id
where c.is_setup_part;

-- ---------------------------------------------------------------------
-- Row Level Security: any logged-in user (scholar or staff) has full
-- access; history is read-only (only the trigger writes it).
-- In Supabase Auth settings, turn OFF public sign-ups and invite users.
-- ---------------------------------------------------------------------
alter table profiles      enable row level security;
alter table locations     enable row level security;
alter table workstations  enable row level security;
alter table categories    enable row level security;
alter table items         enable row level security;
alter table item_history  enable row level security;
alter table missing_items enable row level security;

create policy "logged in: read profiles"  on profiles for select to authenticated using (true);
create policy "own profile: update"       on profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy "logged in: all" on locations     for all to authenticated using (true) with check (true);
create policy "logged in: all" on workstations  for all to authenticated using (true) with check (true);
create policy "logged in: all" on categories    for all to authenticated using (true) with check (true);
create policy "logged in: all" on items         for all to authenticated using (true) with check (true);
create policy "logged in: all" on missing_items for all to authenticated using (true) with check (true);
create policy "logged in: read history" on item_history for select to authenticated using (true);

revoke execute on function replace_item(uuid, item_status, uuid, jsonb, text, text) from public, anon;
revoke execute on function confirm_missing_found(uuid, text) from public, anon;
grant  execute on function replace_item(uuid, item_status, uuid, jsonb, text, text) to authenticated;
grant  execute on function confirm_missing_found(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Seed data
-- ---------------------------------------------------------------------
insert into locations (code, name, type) values
  ('C5',     'Computer Laboratory C5',   'laboratory'),
  ('C6',     'Computer Laboratory C6',   'laboratory'),
  ('C7',     'Computer Laboratory C7',   'laboratory'),
  ('N301',   'Computer Laboratory N301', 'laboratory'),
  ('OFFICE', 'Office',                   'office');

-- 51 student PCs + 1 instructor PC per lab (208 workstations total)
insert into workstations (location_id, pc_number, is_instructor)
select l.id, n, false
from locations l cross join generate_series(1, 51) as n
where l.type = 'laboratory'
union all
select l.id, null, true
from locations l
where l.type = 'laboratory';

insert into categories (name, is_setup_part) values
  ('CPU', true), ('AVR', true), ('Monitor', true), ('Keyboard', true), ('Mouse', true),
  ('Screwdriver', false), ('LAN Tester', false), ('Crimping Tool', false),
  ('Projector', false), ('Network Switch', false), ('Cable', false), ('Other', false);

-- ---------------------------------------------------------------------
-- Hardening (from the Supabase security advisor): trigger functions are
-- not API endpoints, and every function has a fixed search_path.
-- ---------------------------------------------------------------------
alter function items_before_write() set search_path = public;
revoke execute on function handle_new_user()    from public, anon, authenticated;
revoke execute on function items_log_history()  from public, anon, authenticated;
revoke execute on function items_before_write() from public, anon, authenticated;
