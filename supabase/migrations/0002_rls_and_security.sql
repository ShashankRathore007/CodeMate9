-- =============================================================================
-- CodeMate Database Migration: 0002_rls_and_security.sql
-- Row Level Security (RLS), RBAC helpers, and privilege-escalation guards
-- =============================================================================

-- -----------------------------------------------------------------------------
-- SECURITY DEFINER HELPERS (locked search_path)
-- -----------------------------------------------------------------------------
create or replace function public.has_role(uid uuid, required_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = uid and role = required_role
  );
$$;

create or replace function public.is_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = uid
      and ur.role = 'admin'
      and p.status = 'approved'
  );
$$;

create or replace function public.is_approved_user(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = uid and status = 'approved'
  );
$$;

create or replace function public.is_mentor_of(mentor_uid uuid, student_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.mentor_students ms
    join public.mentors m on m.id = ms.mentor_id
    join public.profiles mp on mp.id = m.user_id
    where m.user_id = mentor_uid
      and mp.status = 'approved'
      and m.is_active = true
      and ms.student_id = student_uid
      and ms.status = 'active'
  );
$$;

create or replace function public.is_in_cohort(uid uuid, target_cohort_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.cohort_members cm
    where cm.student_id = uid and cm.cohort_id = target_cohort_id
  )
  or exists (
    select 1
    from public.cohorts c
    join public.mentors m on m.id = c.mentor_id
    where c.id = target_cohort_id and m.user_id = uid and m.is_active = true
  );
$$;

-- -----------------------------------------------------------------------------
-- AUTH SIGNUP TRIGGER (ALWAYS forces status = 'pending' and role = 'student')
-- Never trusts user-supplied metadata for role or approval status.
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_college text;
  v_branch text;
  v_year smallint;
begin
  v_name := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1));
  v_college := coalesce(trim(new.raw_user_meta_data->>'college_name'), '');
  v_branch := coalesce(trim(new.raw_user_meta_data->>'branch'), '');
  v_year := case
    when (new.raw_user_meta_data->>'academic_year') ~ '^[1-4]$'
      then (new.raw_user_meta_data->>'academic_year')::smallint
    else 1
  end;

  insert into public.profiles (id, email, full_name, college_name, branch, academic_year, status)
  values (new.id, lower(new.email), v_name, v_college, v_branch, v_year, 'pending')
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'student')
  on conflict (user_id, role) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- PROFILE SELF-MODIFICATION GUARD (prevents self-approval & stat tampering)
-- -----------------------------------------------------------------------------
create or replace function public.guard_profile_updates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- service_role (backend server) and approved admins may modify any field.
  if current_setting('role', true) = 'service_role' or public.is_admin(auth.uid()) then
    return new;
  end if;

  -- Non-admins cannot alter status, metrics, or demo flag.
  if new.status is distinct from old.status
     or new.coding_streak is distinct from old.coding_streak
     or new.longest_streak is distinct from old.longest_streak
     or new.total_solved is distinct from old.total_solved
     or new.total_points is distinct from old.total_points
     or new.current_rating is distinct from old.current_rating
     or new.active_days is distinct from old.active_days
     or new.is_demo is distinct from old.is_demo
     or new.email is distinct from old.email then
    raise exception 'Unauthorized modification of protected profile fields';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_updates on public.profiles;
create trigger trg_guard_profile_updates
  before update on public.profiles
  for each row execute function public.guard_profile_updates();

-- -----------------------------------------------------------------------------
-- ENABLE RLS ON ALL TABLES
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.access_requests enable row level security;
alter table public.mentors enable row level security;
alter table public.mentor_students enable row level security;
alter table public.cohorts enable row level security;
alter table public.cohort_members enable row level security;
alter table public.learning_paths enable row level security;
alter table public.assignments enable row level security;
alter table public.assignment_resources enable row level security;
alter table public.video_watch_progress enable row level security;
alter table public.assignment_submissions enable row level security;
alter table public.platform_accounts enable row level security;
alter table public.verification_records enable row level security;
alter table public.coding_activity enable row level security;
alter table public.contests enable row level security;
alter table public.contest_participation enable row level security;
alter table public.ai_recommendations enable row level security;
alter table public.student_skills enable row level security;
alter table public.learning_progress enable row level security;
alter table public.announcements enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;
alter table public.system_settings enable row level security;

-- -----------------------------------------------------------------------------
-- PROFILES POLICIES
-- -----------------------------------------------------------------------------
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select using (id = auth.uid());

drop policy if exists profiles_select_approved_community on public.profiles;
create policy profiles_select_approved_community on public.profiles
  for select using (public.is_approved_user(auth.uid()) and status = 'approved');

drop policy if exists profiles_select_admin on public.profiles;
create policy profiles_select_admin on public.profiles
  for select using (public.is_admin(auth.uid()));

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (id = auth.uid() and public.is_approved_user(auth.uid()))
  with check (id = auth.uid());

drop policy if exists profiles_update_admin on public.profiles;
create policy profiles_update_admin on public.profiles
  for update using (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- USER_ROLES POLICIES (ONLY ADMINS CAN MUTATE ROLES)
-- -----------------------------------------------------------------------------
drop policy if exists user_roles_select_own on public.user_roles;
create policy user_roles_select_own on public.user_roles
  for select using (user_id = auth.uid() or public.is_admin(auth.uid()));

drop policy if exists user_roles_admin_all on public.user_roles;
create policy user_roles_admin_all on public.user_roles
  for all using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- ACCESS_REQUESTS POLICIES
-- -----------------------------------------------------------------------------
drop policy if exists access_requests_select_own on public.access_requests;
create policy access_requests_select_own on public.access_requests
  for select using (user_id = auth.uid() or public.is_admin(auth.uid()));

drop policy if exists access_requests_admin_all on public.access_requests;
create policy access_requests_admin_all on public.access_requests
  for all using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- Note: Public access request submission goes through the validated backend API
-- using service_role so rate-limiting, deduplication, and validation are enforced.

-- -----------------------------------------------------------------------------
-- MENTORS & MENTOR_STUDENTS POLICIES
-- -----------------------------------------------------------------------------
drop policy if exists mentors_select_approved on public.mentors;
create policy mentors_select_approved on public.mentors
  for select using (public.is_approved_user(auth.uid()));

drop policy if exists mentors_admin_all on public.mentors;
create policy mentors_admin_all on public.mentors
  for all using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

drop policy if exists mentors_update_own on public.mentors;
create policy mentors_update_own on public.mentors
  for update using (user_id = auth.uid() and public.is_approved_user(auth.uid()))
  with check (user_id = auth.uid());

drop policy if exists mentor_students_select on public.mentor_students;
create policy mentor_students_select on public.mentor_students
  for select using (
    public.is_admin(auth.uid())
    or student_id = auth.uid()
    or exists (select 1 from public.mentors m where m.id = mentor_id and m.user_id = auth.uid())
  );

drop policy if exists mentor_students_insert_student on public.mentor_students;
create policy mentor_students_insert_student on public.mentor_students
  for insert with check (
    public.is_approved_user(auth.uid())
    and student_id = auth.uid()
    and status = 'pending'
  );

drop policy if exists mentor_students_admin_all on public.mentor_students;
create policy mentor_students_admin_all on public.mentor_students
  for all using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- COHORTS & COHORT_MEMBERS POLICIES
-- -----------------------------------------------------------------------------
drop policy if exists cohorts_select_approved on public.cohorts;
create policy cohorts_select_approved on public.cohorts
  for select using (public.is_approved_user(auth.uid()));

drop policy if exists cohorts_admin_all on public.cohorts;
create policy cohorts_admin_all on public.cohorts
  for all using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

drop policy if exists cohort_members_select on public.cohort_members;
create policy cohort_members_select on public.cohort_members
  for select using (public.is_approved_user(auth.uid()));

drop policy if exists cohort_members_admin_all on public.cohort_members;
create policy cohort_members_admin_all on public.cohort_members
  for all using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- LEARNING PATHS POLICIES
-- -----------------------------------------------------------------------------
drop policy if exists learning_paths_select on public.learning_paths;
create policy learning_paths_select on public.learning_paths
  for select using (public.is_approved_user(auth.uid()));

drop policy if exists learning_paths_manage on public.learning_paths;
create policy learning_paths_manage on public.learning_paths
  for all using (public.is_admin(auth.uid()) or (public.is_approved_user(auth.uid()) and public.has_role(auth.uid(), 'mentor')))
  with check (public.is_admin(auth.uid()) or (public.is_approved_user(auth.uid()) and public.has_role(auth.uid(), 'mentor')));

-- -----------------------------------------------------------------------------
-- ASSIGNMENTS & RESOURCES POLICIES
-- -----------------------------------------------------------------------------
drop policy if exists assignments_select on public.assignments;
create policy assignments_select on public.assignments
  for select using (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and (
      assigned_to = auth.uid()
      or (cohort_id is not null and public.is_in_cohort(auth.uid(), cohort_id))
      or created_by = auth.uid()
      or source = 'daily'
    ))
  );

drop policy if exists assignments_manage on public.assignments;
create policy assignments_manage on public.assignments
  for all using (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and public.has_role(auth.uid(), 'mentor') and created_by = auth.uid())
  )
  with check (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and public.has_role(auth.uid(), 'mentor') and created_by = auth.uid())
  );

drop policy if exists assignment_resources_select on public.assignment_resources;
create policy assignment_resources_select on public.assignment_resources
  for select using (public.is_approved_user(auth.uid()));

drop policy if exists video_watch_progress_own on public.video_watch_progress;
create policy video_watch_progress_own on public.video_watch_progress
  for all using (user_id = auth.uid() and public.is_approved_user(auth.uid()))
  with check (user_id = auth.uid() and public.is_approved_user(auth.uid()));

-- -----------------------------------------------------------------------------
-- SUBMISSIONS & VERIFICATION RECORDS POLICIES
-- -----------------------------------------------------------------------------
drop policy if exists submissions_select on public.assignment_submissions;
create policy submissions_select on public.assignment_submissions
  for select using (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and student_id = auth.uid())
    or public.is_mentor_of(auth.uid(), student_id)
  );

drop policy if exists submissions_upsert_own on public.assignment_submissions;
create policy submissions_upsert_own on public.assignment_submissions
  for insert with check (
    public.is_approved_user(auth.uid())
    and student_id = auth.uid()
    and verification_status in ('pending', 'review_required')
  );

drop policy if exists verification_records_select on public.verification_records;
create policy verification_records_select on public.verification_records
  for select using (
    public.is_admin(auth.uid())
    or student_id = auth.uid()
    or public.is_mentor_of(auth.uid(), student_id)
  );

-- -----------------------------------------------------------------------------
-- PLATFORM ACCOUNTS, CODING ACTIVITY, SKILLS, LEARNING PROGRESS, AI RECS
-- -----------------------------------------------------------------------------
drop policy if exists platform_accounts_select on public.platform_accounts;
create policy platform_accounts_select on public.platform_accounts
  for select using (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and user_id = auth.uid())
    or public.is_mentor_of(auth.uid(), user_id)
  );

drop policy if exists coding_activity_select on public.coding_activity;
create policy coding_activity_select on public.coding_activity
  for select using (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and user_id = auth.uid())
    or public.is_mentor_of(auth.uid(), user_id)
  );

drop policy if exists student_skills_select on public.student_skills;
create policy student_skills_select on public.student_skills
  for select using (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and user_id = auth.uid())
    or public.is_mentor_of(auth.uid(), user_id)
  );

drop policy if exists learning_progress_select on public.learning_progress;
create policy learning_progress_select on public.learning_progress
  for select using (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and user_id = auth.uid())
    or public.is_mentor_of(auth.uid(), user_id)
  );

drop policy if exists ai_recommendations_select on public.ai_recommendations;
create policy ai_recommendations_select on public.ai_recommendations
  for select using (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and user_id = auth.uid())
    or public.is_mentor_of(auth.uid(), user_id)
  );

-- -----------------------------------------------------------------------------
-- CONTESTS & PARTICIPATION
-- -----------------------------------------------------------------------------
drop policy if exists contests_select on public.contests;
create policy contests_select on public.contests
  for select using (public.is_approved_user(auth.uid()));

drop policy if exists contest_participation_select on public.contest_participation;
create policy contest_participation_select on public.contest_participation
  for select using (public.is_approved_user(auth.uid()));

-- -----------------------------------------------------------------------------
-- ANNOUNCEMENTS & NOTIFICATIONS
-- -----------------------------------------------------------------------------
drop policy if exists announcements_select on public.announcements;
create policy announcements_select on public.announcements
  for select using (
    public.is_admin(auth.uid())
    or (public.is_approved_user(auth.uid()) and (
      scope = 'global'
      or (scope = 'cohort' and cohort_id is not null and public.is_in_cohort(auth.uid(), cohort_id))
      or (scope = 'academic_year' and academic_year = (select p.academic_year from public.profiles p where p.id = auth.uid()))
      or (scope = 'mentor_group' and mentor_id is not null and exists (
        select 1 from public.mentor_students ms
        where ms.mentor_id = announcements.mentor_id
          and ms.student_id = auth.uid()
          and ms.status = 'active'
      ))
      or created_by = auth.uid()
    ))
  );

drop policy if exists notifications_own on public.notifications;
create policy notifications_own on public.notifications
  for select using (user_id = auth.uid());

drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications
  for update using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- AUDIT LOGS & SYSTEM SETTINGS (ADMIN ONLY)
-- -----------------------------------------------------------------------------
drop policy if exists audit_logs_admin_select on public.audit_logs;
create policy audit_logs_admin_select on public.audit_logs
  for select using (public.is_admin(auth.uid()));

drop policy if exists system_settings_admin_all on public.system_settings;
create policy system_settings_admin_all on public.system_settings
  for all using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));
