-- =============================================================================
-- CodeMate — PROPOSED MENTOR REQUEST SYSTEM MIGRATION (DO NOT EXECUTE YET)
--
-- Targets the EXISTING live Supabase schema:
--   profiles (id, display_name, avatar_url, bio, role, created_at, updated_at)
--   batches, batch_members, problems, assignments, assignment_problems,
--   leetcode_accounts, submissions, student_progress, announcements, leaderboard
--
-- Guarantees:
--   1. Preserves ALL existing tables, data, constraints, triggers, and RLS policies.
--   2. Allows 'mentor' role alongside 'student' and 'admin'.
--   3. Blocks self-promotion to 'mentor' or 'admin' via BEFORE INSERT/UPDATE triggers.
--   4. Enables student mentor requests (pending/approved/rejected) with admin-only review.
--   5. Scopes mentor read access strictly to assigned students in `mentor_students`.
--   6. Does NOT touch Question Assignment tables (already fully supported by live schema).
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- STEP 1: Allow 'mentor' in public.profiles.role (preserves 'student' and 'admin')
-- -----------------------------------------------------------------------------
do $$
declare
  v_udt_name text;
  v_conname text;
begin
  select c.udt_name into v_udt_name
  from information_schema.columns c
  where c.table_schema = 'public'
    and c.table_name = 'profiles'
    and c.column_name = 'role';

  if v_udt_name is null then
    raise exception 'Column public.profiles.role not found.';
  end if;

  if v_udt_name in ('text', 'varchar', 'bpchar') then
    select con.conname into v_conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'profiles'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ~* '\yrole\y';

    if v_conname is not null then
      execute format('alter table public.profiles drop constraint %I', v_conname);
    end if;

    alter table public.profiles
      add constraint profiles_role_check
      check (role in ('student', 'mentor', 'admin'));
  else
    execute format('alter type public.%I add value if not exists %L', v_udt_name, 'mentor');
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- STEP 2: SECURITY DEFINER role helper functions (locked search_path = public)
-- -----------------------------------------------------------------------------
create or replace function public.cm_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'admin'
  );
$$;

create or replace function public.cm_is_mentor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'mentor'
  );
$$;

-- -----------------------------------------------------------------------------
-- STEP 3: Prevent self-promotion / unauthorized role changes on public.profiles
-- -----------------------------------------------------------------------------
create or replace function public.cm_guard_profile_role_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('role', true) = 'service_role' or public.cm_is_admin() then
    return new;
  end if;

  new.role := 'student';
  return new;
end;
$$;

drop trigger if exists trg_cm_guard_profile_role_insert on public.profiles;
create trigger trg_cm_guard_profile_role_insert
  before insert on public.profiles
  for each row execute function public.cm_guard_profile_role_insert();

create or replace function public.cm_guard_profile_role_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('role', true) = 'service_role' or public.cm_is_admin() then
    return new;
  end if;

  if new.role is distinct from old.role then
    raise exception 'Only administrators can change user roles.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_cm_guard_profile_role_update on public.profiles;
create trigger trg_cm_guard_profile_role_update
  before update on public.profiles
  for each row execute function public.cm_guard_profile_role_update();

-- -----------------------------------------------------------------------------
-- STEP 4: Create public.mentor_requests
-- -----------------------------------------------------------------------------
create table if not exists public.mentor_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  goals text not null check (char_length(trim(goals)) >= 5),
  topics text[] not null default '{}',
  message text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewer_note text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_mentor_requests_user_id on public.mentor_requests(user_id);
create index if not exists idx_mentor_requests_status on public.mentor_requests(status);
-- Allow at most one active pending request per user
create unique index if not exists idx_mentor_requests_one_pending_per_user
  on public.mentor_requests(user_id)
  where status = 'pending';

-- -----------------------------------------------------------------------------
-- STEP 5: Create public.mentor_students (assigned mentor <-> student scope)
-- -----------------------------------------------------------------------------
create table if not exists public.mentor_students (
  mentor_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (mentor_id, student_id),
  check (mentor_id <> student_id)
);

create index if not exists idx_mentor_students_mentor on public.mentor_students(mentor_id);
create index if not exists idx_mentor_students_student on public.mentor_students(student_id);

create or replace function public.cm_is_mentor_of(target_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.cm_is_mentor() and exists (
    select 1
    from public.mentor_students ms
    where ms.mentor_id = auth.uid()
      and ms.student_id = target_student_id
  );
$$;

-- -----------------------------------------------------------------------------
-- STEP 6: Row Level Security Policies (additive only — nothing dropped!)
-- -----------------------------------------------------------------------------
alter table public.mentor_requests enable row level security;
alter table public.mentor_students enable row level security;

drop policy if exists mentor_requests_student_read_own on public.mentor_requests;
create policy mentor_requests_student_read_own on public.mentor_requests
  for select to authenticated
  using (auth.uid() = user_id or public.cm_is_admin());

drop policy if exists mentor_requests_student_insert_own on public.mentor_requests;
create policy mentor_requests_student_insert_own on public.mentor_requests
  for insert to authenticated
  with check (
    auth.uid() = user_id
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
  );

drop policy if exists mentor_requests_admin_update on public.mentor_requests;
create policy mentor_requests_admin_update on public.mentor_requests
  for update to authenticated
  using (public.cm_is_admin())
  with check (public.cm_is_admin());

drop policy if exists mentor_requests_admin_delete on public.mentor_requests;
create policy mentor_requests_admin_delete on public.mentor_requests
  for delete to authenticated
  using (public.cm_is_admin());

drop policy if exists mentor_students_read_scoped on public.mentor_students;
create policy mentor_students_read_scoped on public.mentor_students
  for select to authenticated
  using (
    public.cm_is_admin()
    or (auth.uid() = mentor_id and public.cm_is_mentor())
    or auth.uid() = student_id
  );

drop policy if exists mentor_students_admin_write on public.mentor_students;
create policy mentor_students_admin_write on public.mentor_students
  for all to authenticated
  using (public.cm_is_admin())
  with check (public.cm_is_admin());

-- Scoped read-only policies for approved mentors viewing their assigned students
drop policy if exists cm_mentor_read_assigned_profiles on public.profiles;
create policy cm_mentor_read_assigned_profiles on public.profiles
  for select to authenticated
  using (public.cm_is_mentor_of(id));

drop policy if exists cm_mentor_read_assigned_progress on public.student_progress;
create policy cm_mentor_read_assigned_progress on public.student_progress
  for select to authenticated
  using (public.cm_is_mentor_of(user_id));

drop policy if exists cm_mentor_read_assigned_submissions on public.submissions;
create policy cm_mentor_read_assigned_submissions on public.submissions
  for select to authenticated
  using (public.cm_is_mentor_of(user_id));

commit;
