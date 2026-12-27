-- Seeded state of each demo persona, so reviewers can put a persona back the way it started.
create table if not exists demo_snapshots (
  persona text primary key,
  student_id uuid not null,
  seeded_at timestamptz not null,
  data jsonb not null
);
