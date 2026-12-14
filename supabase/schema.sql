-- ORBIT schema for Supabase Postgres.
-- Run this once in the Supabase SQL Editor, then restart the app.
-- The browser never talks to Supabase: the Node server reads and writes
-- with the service role key, so every table below keeps row level security
-- on with no policies (anon and publishable keys cannot touch the data).

create table if not exists public.orbit_tools (
  id           text primary key,
  name         text not null,
  url          text not null,
  description  text not null default '',
  category     text not null default 'Fun',
  tags         jsonb not null default '[]'::jsonb,
  clicks       integer not null default 0,
  week_clicks  integer not null default 0,
  week_start   bigint  not null default 0,
  saves        integer not null default 0,
  upvotes      integer not null default 0,
  featured     boolean not null default false,
  source       text    not null default 'curated',
  submitted_by text,
  created_at   bigint  not null,
  approved_at  bigint
);

-- Safe to run again on a project made before upvotes existed.
alter table public.orbit_tools add column if not exists upvotes integer not null default 0;

create index if not exists orbit_tools_created_idx on public.orbit_tools (created_at desc);
create index if not exists orbit_tools_week_idx on public.orbit_tools (week_clicks desc);
create unique index if not exists orbit_tools_url_idx on public.orbit_tools (lower(url));

create table if not exists public.orbit_requests (
  id           text primary key,
  name         text not null,
  url          text not null,
  description  text not null default '',
  category     text not null default 'Fun',
  submitted_by text,
  email        text,
  visitor      text,
  status       text not null default 'pending',
  note         text not null default '',
  created_at   bigint not null,
  reviewed_at  bigint
);

create index if not exists orbit_requests_status_idx on public.orbit_requests (status, created_at desc);

create table if not exists public.orbit_donations (
  id         text primary key,
  name       text not null default 'Anonymous',
  amount     numeric(10,2) not null,
  message    text not null default '',
  created_at bigint not null
);

create index if not exists orbit_donations_created_idx on public.orbit_donations (created_at desc);

create table if not exists public.orbit_sponsors (
  id    text primary key,
  name  text not null,
  url   text not null,
  tier  text not null default 'Signal',
  since bigint not null
);

create table if not exists public.orbit_visitors (
  id         text primary key,
  first_seen bigint not null default 0
);

-- Counters that are not tied to a single row, for example total page views.
create table if not exists public.orbit_meta (
  key   text primary key,
  value jsonb not null default 'null'::jsonb
);

alter table public.orbit_tools     enable row level security;
alter table public.orbit_requests  enable row level security;
alter table public.orbit_donations enable row level security;
alter table public.orbit_sponsors  enable row level security;
alter table public.orbit_visitors  enable row level security;
alter table public.orbit_meta      enable row level security;

-- The Node server uses the service role key, so that role needs table rights.
-- Row level security stays on and has no policies: anon still cannot read.
grant usage on schema public to service_role;
grant select, insert, update, delete on
  public.orbit_tools,
  public.orbit_requests,
  public.orbit_donations,
  public.orbit_sponsors,
  public.orbit_visitors,
  public.orbit_meta
  to service_role;
