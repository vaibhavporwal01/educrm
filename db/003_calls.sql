-- Simulated calls and video calls. The timeline entry is written when the call ends and its outcome is saved.
create table if not exists calls (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references students(id) on delete cascade,
  user_id uuid references users(id),
  kind text not null check (kind in ('call', 'video')),
  direction text not null default 'out' check (direction in ('out', 'in')),
  state text not null default 'ringing' check (state in ('ringing', 'active', 'ended')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  ended_by text,
  outcome text check (outcome in ('Connected', 'No answer', 'Busy', 'Switched off', 'Wrong number', 'Call later')),
  note text,
  interaction_id uuid
);
create index if not exists calls_student on calls(student_id, created_at desc);
