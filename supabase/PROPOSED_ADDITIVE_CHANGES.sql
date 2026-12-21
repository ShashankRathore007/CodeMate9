-- =============================================================================
-- CodeMate — FINAL REVIEWED ADDITIVE SCHEMA CHANGES (DO NOT EXECUTE YET)
--
-- Targets your EXISTING Supabase schema:
--   profiles (display_name, bio, avatar_url, role)
--   batches, batch_members, assignments (due_at), assignment_problems,
--   problems, submissions, announcements, student_progress (status),
--   leaderboard (view), leetcode_accounts (username, profile_url)
--
-- Guarantees:
--   1. Preserves ALL existing tables, data, triggers, and permissive RLS policies.
--   2. Keeps ALL existing users 'approved' (backfilled before flipping default).
--   3. Forces ALL new signups to start as 'pending' and role = 'student'.
--   4. Prevents students (and mentors) from changing their own role or approval status.
--   5. Supports separate 'mentor' permissions alongside 'student' and 'admin'.
--   6. Blocks pending, rejected, and suspended users across all protected tables
--      using PostgreSQL AS RESTRICTIVE policies (additive — nothing dropped!).
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- STEP 1: Allow 'mentor' in public.profiles.role (works for CHECK or ENUM)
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
    -- Drop ONLY the CHECK constraint constraining the role column, then replace it.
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
    -- role is a PostgreSQL ENUM type: safely add 'mentor' if missing.
    execute format('alter type public.%I add value if not exists %L', v_udt_name, 'mentor');
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- STEP 2: Add account_status to public.profiles
--   - Existing rows are created with 'approved' so nobody gets locked out.
--   - Immediately afterward, flip column DEFAULT to 'pending' for new signups.
-- -----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists account_status text not null default 'approved';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_account_status_check'
  ) then
    alter table public.profiles
      add constraint profiles_account_status_check
      check (account_status in ('pending', 'approved', 'rejected', 'suspended'));
  end if;
end $$;

-- Ensure all pre-existing profiles are explicitly approved
update public.profiles
set account_status = 'approved'
where account_status is null;

-- Flip default so EVERY NEW signup defaults to 'pending'
alter table public.profiles
  alter column account_status set default 'pending';

-- Optional audit columns for admin approval history
alter table public.profiles
  add column if not exists approved_by uuid references public.profiles(id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists review_notes text;

create index if not exists idx_profiles_account_status
  on public.profiles(account_status);

create index if not exists idx_profiles_role
  on public.profiles(role);

-- -----------------------------------------------------------------------------
-- STEP 3: Separate SECURITY DEFINER helpers (locked search_path = public)
--   These safely read profiles without causing RLS recursion.
-- -----------------------------------------------------------------------------
create or replace function public.current_user_is_approved()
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
      and p.account_status = 'approved'
  );
$$;

create or replace function public.current_user_is_admin()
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
      and p.account_status = 'approved'
  );
$$;

create or replace function public.current_user_is_mentor()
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
      and p.account_status = 'approved'
  );
$$;

create or replace function public.current_user_is_mentor_or_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_user_is_admin() or public.current_user_is_mentor();
$$;

-- -----------------------------------------------------------------------------
-- STEP 4: Privilege-escalation guard triggers (PRESERVES existing triggers!)
--   - On INSERT: non-service_role inserts are forced to role='student' and
--     account_status='pending' (cannot trust client signup metadata).
--   - On UPDATE: students AND mentors CANNOT change their own role,
--     account_status, approved_by, or approved_at. Only approved admins or
--     service_role may change them.
-- -----------------------------------------------------------------------------
create or replace function public.guard_profile_insert_defaults()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('role', true) = 'service_role' or public.current_user_is_admin() then
    return new;
  end if;

  new.role := 'student';
  new.account_status := 'pending';
  new.approved_by := null;
  new.approved_at := null;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_insert_defaults on public.profiles;
create trigger trg_guard_profile_insert_defaults
  before insert on public.profiles
  for each row execute function public.guard_profile_insert_defaults();

create or replace function public.guard_profile_role_and_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('role', true) = 'service_role' or public.current_user_is_admin() then
    return new;
  end if;

  if new.role is distinct from old.role then
    raise exception 'Only approved administrators can change user roles.';
  end if;

  if new.account_status is distinct from old.account_status
     or new.approved_by is distinct from old.approved_by
     or new.approved_at is distinct from old.approved_at
     or new.review_notes is distinct from old.review_notes then
    raise exception 'Only approved administrators can change account approval status.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_role_and_status on public.profiles;
create trigger trg_guard_profile_role_and_status
  before update on public.profiles
  for each row execute function public.guard_profile_role_and_status();

-- -----------------------------------------------------------------------------
-- STEP 5: RESTRICTIVE Approval Gate Policies
--   IMPORTANT: AS RESTRICTIVE policies are AND-ed with your existing permissive
--   policies — zero existing policies are dropped, overwritten, or weakened!
--   Pending, rejected, and suspended users remain blocked from ALL protected
--   tables, while still able to read their OWN row in public.profiles to check
--   their approval status.
-- -----------------------------------------------------------------------------
do $$
declare
  v_table text;
  v_tables text[] := array[
    'batches',
    'batch_members',
    'assignments',
    'assignment_problems',
    'problems',
    'submissions',
    'announcements',
    'student_progress',
    'leetcode_accounts'
  ];
begin
  foreach v_table in array v_tables loop
    if exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = v_table
    ) then
      execute format('alter table public.%I enable row level security', v_table);
      execute format('drop policy if exists %I on public.%I', 'restrict_approved_only_' || v_table, v_table);
      execute format(
        'create policy %I on public.%I as restrictive for all to authenticated using (public.current_user_is_approved()) with check (public.current_user_is_approved())',
        'restrict_approved_only_' || v_table,
        v_table
      );
    end if;
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- STEP 6: Separate Mentor Write Policies (additive, approved mentors/admins only)
--   NOTE: Adjust batch/mentor scoping if you add a mentor_id column on batches.
--   Students remain read-only on assignments/problems/announcements.
-- -----------------------------------------------------------------------------
drop policy if exists mentor_manage_assignments on public.assignments;
create policy mentor_manage_assignments on public.assignments
  for all to authenticated
  using (public.current_user_is_mentor_or_admin())
  with check (public.current_user_is_mentor_or_admin());

drop policy if exists mentor_manage_announcements on public.announcements;
create policy mentor_manage_announcements on public.announcements
  for insert to authenticated
  with check (public.current_user_is_mentor_or_admin());

commit;

-- =============================================================================
-- NOTE ON EXISTING SIGNUP TRIGGER:
-- Your existing auth.users signup trigger will continue to run cleanly.
-- Because account_status DEFAULT is flipped to 'pending' above AND
-- trg_guard_profile_insert_defaults forces role='student' and
-- account_status='pending' for non-admin/non-service_role inserts,
-- every new signup automatically lands as 'pending' student even without
-- rewriting your existing trigger body.
--
-- NOTE ON leaderboard VIEW:
-- If public.leaderboard is a VIEW with security_invoker = true, the restrictive
-- policies on underlying tables automatically protect it. If it runs as owner,
-- ensure the view filters WHERE p.account_status = 'approved'.
-- =============================================================================
