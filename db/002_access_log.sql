-- The access register: append-only, hash-chained.

create or replace function access_log_row_text(
  p_id bigint, p_at timestamptz, p_actor uuid, p_role text, p_device uuid, p_ip text,
  p_action text, p_student uuid, p_outcome text, p_detail jsonb
) returns text language sql immutable as $$
  select concat_ws('|',
    p_id::text,
    to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    coalesce(p_actor::text, ''), coalesce(p_role, ''), coalesce(p_device::text, ''), coalesce(p_ip, ''),
    p_action, coalesce(p_student::text, ''), p_outcome, coalesce(p_detail, '{}'::jsonb)::text)
$$;

create or replace function append_access_log(
  p_actor uuid, p_role text, p_device uuid, p_ip text, p_action text,
  p_student uuid, p_outcome text, p_detail jsonb default '{}'::jsonb, p_at timestamptz default null
) returns bigint language plpgsql as $$
declare
  v_prev text;
  v_id bigint;
  v_at timestamptz := coalesce(p_at, clock_timestamp());
begin
  -- One writer at a time, so the chain never forks.
  perform pg_advisory_xact_lock(72710401);
  select hash into v_prev from access_log order by id desc limit 1;
  v_prev := coalesce(v_prev, repeat('0', 64));
  v_id := nextval(pg_get_serial_sequence('access_log', 'id'));
  insert into access_log (id, at, actor_id, actor_role, device_id, ip, action, student_id, outcome, detail, prev_hash, hash)
  values (v_id, v_at, p_actor, p_role, p_device, p_ip, p_action, p_student, p_outcome, coalesce(p_detail, '{}'::jsonb), v_prev,
    encode(sha256(convert_to(v_prev || access_log_row_text(v_id, v_at, p_actor, p_role, p_device, p_ip, p_action, p_student, p_outcome, coalesce(p_detail, '{}'::jsonb)), 'UTF8')), 'hex'));
  return v_id;
end $$;

create or replace function verify_access_log()
returns table (ok boolean, checked bigint, first_bad_id bigint) language plpgsql as $$
declare
  r record;
  v_prev text := repeat('0', 64);
  v_n bigint := 0;
begin
  for r in select * from access_log order by id loop
    v_n := v_n + 1;
    if r.prev_hash <> v_prev or r.hash <> encode(sha256(convert_to(v_prev || access_log_row_text(r.id, r.at, r.actor_id, r.actor_role, r.device_id, r.ip, r.action, r.student_id, r.outcome, r.detail), 'UTF8')), 'hex') then
      return query select false, v_n, r.id;
      return;
    end if;
    v_prev := r.hash;
  end loop;
  return query select true, v_n, null::bigint;
end $$;

create or replace function access_log_refuse_change() returns trigger language plpgsql as $$
begin
  raise exception 'The access register is append-only. % is not allowed.', tg_op using errcode = 'insufficient_privilege';
end $$;

drop trigger if exists access_log_no_update on access_log;
create trigger access_log_no_update before update or delete on access_log
  for each row execute function access_log_refuse_change();

drop trigger if exists access_log_no_truncate on access_log;
create trigger access_log_no_truncate before truncate on access_log
  for each statement execute function access_log_refuse_change();
