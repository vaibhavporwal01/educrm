-- Marks rows written by the seed, so reviewer mode can keep the sample data fresh without touching anything a reviewer made.
alter table students add column if not exists seeded boolean not null default false;
alter table interactions add column if not exists seeded boolean not null default false;
alter table follow_ups add column if not exists seeded boolean not null default false;
alter table stage_history add column if not exists seeded boolean not null default false;
alter table documents add column if not exists seeded boolean not null default false;

-- The moment the seeded data currently represents. Moves forward when the data is refreshed.
create table if not exists demo_clock (
  id int primary key default 1 check (id = 1),
  anchor timestamptz not null
);
