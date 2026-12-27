-- EduCRM core tables. Run with `npm run migrate`.

create table if not exists teams (
  id uuid primary key,
  name text not null
);

create table if not exists users (
  id uuid primary key,
  name text not null,
  email text not null unique,
  password_hash text not null,
  role text not null check (role in ('counsellor', 'lead', 'manager')),
  team_id uuid references teams(id),
  languages text[] not null default '{}',
  active boolean not null default true,
  availability text not null default 'available' check (availability in ('available', 'on_break', 'on_leave')),
  failed_logins int not null default 0,
  locked_until timestamptz,
  last_assigned_at timestamptz
);

create table if not exists devices (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  public_key_jwk jsonb not null,
  status text not null default 'active' check (status in ('pending', 'active', 'revoked')),
  registered_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

create table if not exists office_networks (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  cidr text not null,
  expires_at timestamptz,
  active boolean not null default true,
  added_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  id_hash text primary key,
  user_id uuid not null references users(id),
  device_id uuid references devices(id),
  simulated_outside boolean not null default false,
  locked_at timestamptz,
  locked_reason text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_user on sessions(user_id);

create table if not exists request_nonces (
  nonce text primary key,
  expires_at timestamptz not null
);
create index if not exists request_nonces_exp on request_nonces(expires_at);

create table if not exists students (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  course text not null,
  language text not null default 'English',
  city text,
  source text not null,
  interest text check (interest in ('high', 'medium', 'low')),
  stage text not null default 'new' check (stage in ('new', 'contacted', 'counselling', 'applied', 'enrolled', 'lost')),
  team_id uuid references teams(id),
  owner_id uuid references users(id),
  assigned_reason text,
  consent_status text not null default 'given' check (consent_status in ('given', 'withdrawn', 'none')),
  consent_at timestamptz,
  consent_channels text[] not null default '{}',
  notice_version text,
  under_18 boolean not null default false,
  guardian_name text,
  guardian_relation text,
  preferred_channel text,
  best_time text,
  intake text,
  last_exam text,
  lost_reason text check (lost_reason in ('Fee too high', 'Chose another college', 'Not eligible', 'Location', 'No response', 'Not interested')),
  next_step text,
  next_step_at timestamptz,
  waiting_since timestamptz,
  last_contact_at timestamptz,
  last_contact_channel text,
  created_at timestamptz not null default now(),
  is_demo_persona boolean not null default false
);
create index if not exists students_owner on students(owner_id);
create index if not exists students_team on students(team_id);
create index if not exists students_stage on students(stage);
create index if not exists students_created on students(created_at);
create index if not exists students_name_lower on students(lower(name));

create table if not exists contact_points (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references students(id) on delete cascade,
  kind text not null check (kind in ('phone', 'email')),
  label text not null default 'Mobile',
  enc_value text not null,
  value_hash text not null,
  masked text not null,
  last3 text,
  bad boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists contact_points_hash on contact_points(value_hash);
create index if not exists contact_points_student on contact_points(student_id);

create table if not exists interactions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references students(id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'sms', 'email', 'call', 'video', 'webchat', 'walkin', 'form', 'note')),
  direction text not null check (direction in ('in', 'out', 'internal')),
  author_user_id uuid references users(id),
  body_redacted text not null default '',
  meta jsonb not null default '{}',
  provider_msg_id text,
  created_at timestamptz not null default now(),
  unique (channel, provider_msg_id)
);
create index if not exists interactions_student on interactions(student_id, created_at);
create index if not exists interactions_created on interactions(created_at);

create table if not exists stage_history (
  id bigserial primary key,
  student_id uuid not null references students(id) on delete cascade,
  from_stage text,
  to_stage text not null,
  by_user uuid references users(id),
  reason text,
  at timestamptz not null default now()
);
create index if not exists stage_history_student on stage_history(student_id);

create table if not exists alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  severity text not null default 'warning' check (severity in ('info', 'warning', 'critical')),
  team_id uuid references teams(id),
  user_id uuid references users(id),
  detail text not null,
  created_at timestamptz not null default now(),
  seen_at timestamptz
);

-- No foreign keys on access_log: the register must outlive deleted records.
create table if not exists access_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_role text,
  device_id uuid,
  ip text,
  action text not null,
  student_id uuid,
  outcome text not null check (outcome in ('allowed', 'denied')),
  detail jsonb not null default '{}',
  prev_hash text not null,
  hash text not null
);
create index if not exists access_log_student on access_log(student_id);
create index if not exists access_log_actor_at on access_log(actor_id, at);

create table if not exists follow_ups (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references students(id) on delete cascade,
  owner_id uuid references users(id),
  due_at timestamptz not null,
  what text not null,
  channel text not null,
  done_at timestamptz
);
create index if not exists follow_ups_owner on follow_ups(owner_id, due_at);

create table if not exists documents (
  student_id uuid not null references students(id) on delete cascade,
  name text not null,
  status text not null default 'pending' check (status in ('pending', 'received', 'checked')),
  updated_by uuid references users(id),
  at timestamptz not null default now(),
  primary key (student_id, name)
);

create table if not exists templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  channel text not null,
  body text not null,
  language text not null default 'English'
);

create table if not exists ai_cache (
  student_id uuid primary key references students(id) on delete cascade,
  last_interaction_id uuid,
  result jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists receipt_tokens (
  token_hash text primary key,
  student_id uuid not null references students(id) on delete cascade,
  expires_at timestamptz not null
);

-- A viewId lets the desk poll an open record for 15 minutes without a new register entry each time.
create table if not exists record_views (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  session_hash text not null,
  student_id uuid not null references students(id) on delete cascade,
  expires_at timestamptz not null
);

-- Counts attempts for rate limits (login, reviewer code).
create table if not exists rate_events (
  id bigserial primary key,
  key text not null,
  at timestamptz not null default now()
);
create index if not exists rate_events_key on rate_events(key, at);
