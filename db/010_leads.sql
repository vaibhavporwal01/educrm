-- Fast track B: who owned a student before, and why it changed. Reassigning keeps the old owner here.
create table if not exists assignment_history (
  id bigserial primary key,
  student_id uuid not null references students(id) on delete cascade,
  from_user uuid references users(id),
  to_user uuid references users(id),
  by_user uuid references users(id),
  reason text not null,
  at timestamptz not null default now()
);
create index if not exists assignment_history_student on assignment_history(student_id, at);
create index if not exists stage_history_to_stage on stage_history(to_stage, student_id);
