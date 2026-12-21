-- =============================================================================
-- CodeMate Database Schema Migration: 0001_initial_schema.sql
-- PostgreSQL / Supabase
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- ENUMS
-- -----------------------------------------------------------------------------
do $$ begin
  create type public.account_status as enum ('pending', 'approved', 'rejected', 'suspended');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.app_role as enum ('student', 'mentor', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.coding_platform as enum ('leetcode', 'codeforces', 'codechef', 'atcoder', 'custom');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.difficulty_level as enum ('easy', 'medium', 'hard');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_source as enum ('mentor', 'ai', 'daily', 'custom');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.submission_status as enum ('not_started', 'in_progress', 'completed', 'overdue');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.verification_status as enum ('pending', 'verified', 'review_required', 'unverified');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.mentorship_status as enum ('pending', 'active', 'ended');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.contest_status as enum ('upcoming', 'live', 'finished');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.announcement_scope as enum ('global', 'cohort', 'mentor_group', 'academic_year');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.recommendation_status as enum ('active', 'accepted', 'completed', 'dismissed', 'overridden');
exception when duplicate_object then null; end $$;

-- -----------------------------------------------------------------------------
-- UPDATED_AT TRIGGER HELPER
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. PROFILES
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null,
  avatar_url text,
  college_name text not null default '',
  academic_year smallint not null default 1 check (academic_year between 1 and 4),
  branch text not null default '',
  bio text not null default '',
  status public.account_status not null default 'pending',
  coding_streak integer not null default 0 check (coding_streak >= 0),
  longest_streak integer not null default 0 check (longest_streak >= 0),
  total_solved integer not null default 0 check (total_solved >= 0),
  total_points integer not null default 0 check (total_points >= 0),
  current_rating integer not null default 1000 check (current_rating >= 0),
  active_days integer not null default 0 check (active_days >= 0),
  preferred_language text not null default 'C++',
  daily_goal integer not null default 2 check (daily_goal between 1 and 20),
  notification_preferences jsonb not null default '{"assignments": true, "contests": true, "announcements": true, "deadlines": true}'::jsonb,
  is_demo boolean not null default false,
  last_active_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_status on public.profiles(status);
create index if not exists idx_profiles_academic_year on public.profiles(academic_year);
create index if not exists idx_profiles_points on public.profiles(total_points desc);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. USER ROLES
-- -----------------------------------------------------------------------------
create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null,
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

create index if not exists idx_user_roles_user_id on public.user_roles(user_id);
create index if not exists idx_user_roles_role on public.user_roles(role);

-- -----------------------------------------------------------------------------
-- 3. ACCESS REQUESTS
-- -----------------------------------------------------------------------------
create table if not exists public.access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles(id) on delete set null,
  full_name text not null,
  email text not null unique,
  college_name text not null,
  academic_year smallint not null check (academic_year between 1 and 4),
  branch text not null,
  reason text not null,
  codeforces_username text,
  leetcode_username text,
  codechef_username text,
  atcoder_username text,
  status public.account_status not null default 'pending',
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_access_requests_status on public.access_requests(status);
create index if not exists idx_access_requests_created_at on public.access_requests(created_at desc);

drop trigger if exists trg_access_requests_updated_at on public.access_requests;
create trigger trg_access_requests_updated_at
  before update on public.access_requests
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. MENTORS
-- -----------------------------------------------------------------------------
create table if not exists public.mentors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  title text not null default 'DSA & CP Mentor',
  bio text not null default '',
  expertise text[] not null default '{}',
  max_students integer not null default 20 check (max_students between 1 and 200),
  availability_status text not null default 'available' check (availability_status in ('available', 'busy', 'unavailable')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_mentors_updated_at on public.mentors;
create trigger trg_mentors_updated_at
  before update on public.mentors
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. MENTOR_STUDENTS
-- -----------------------------------------------------------------------------
create table if not exists public.mentor_students (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null references public.mentors(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  status public.mentorship_status not null default 'pending',
  request_message text,
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (mentor_id, student_id)
);

create index if not exists idx_mentor_students_mentor on public.mentor_students(mentor_id, status);
create index if not exists idx_mentor_students_student on public.mentor_students(student_id, status);

drop trigger if exists trg_mentor_students_updated_at on public.mentor_students;
create trigger trg_mentor_students_updated_at
  before update on public.mentor_students
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. COHORTS & 7. COHORT_MEMBERS
-- -----------------------------------------------------------------------------
create table if not exists public.cohorts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  academic_year smallint not null check (academic_year between 1 and 4),
  branch text,
  mentor_id uuid references public.mentors(id) on delete set null,
  join_code text not null unique,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_cohorts_academic_year on public.cohorts(academic_year);

drop trigger if exists trg_cohorts_updated_at on public.cohorts;
create trigger trg_cohorts_updated_at
  before update on public.cohorts
  for each row execute function public.set_updated_at();

create table if not exists public.cohort_members (
  id uuid primary key default gen_random_uuid(),
  cohort_id uuid not null references public.cohorts(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('member', 'lead')),
  joined_at timestamptz not null default now(),
  unique (cohort_id, student_id)
);

create index if not exists idx_cohort_members_cohort on public.cohort_members(cohort_id);
create index if not exists idx_cohort_members_student on public.cohort_members(student_id);

-- -----------------------------------------------------------------------------
-- 8. LEARNING PATHS (customizable academic-year curriculum)
-- -----------------------------------------------------------------------------
create table if not exists public.learning_paths (
  id uuid primary key default gen_random_uuid(),
  academic_year smallint not null check (academic_year between 1 and 4),
  topic text not null,
  slug text not null unique,
  description text not null default '',
  order_index integer not null default 0,
  difficulty public.difficulty_level not null default 'easy',
  prerequisites text[] not null default '{}',
  estimated_hours numeric(5,1) not null default 4,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_learning_paths_year on public.learning_paths(academic_year, order_index);

drop trigger if exists trg_learning_paths_updated_at on public.learning_paths;
create trigger trg_learning_paths_updated_at
  before update on public.learning_paths
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 9. ASSIGNMENTS
-- -----------------------------------------------------------------------------
create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  problem_slug text,
  problem_url text not null,
  platform public.coding_platform not null,
  difficulty public.difficulty_level not null,
  topic text not null,
  academic_year smallint check (academic_year between 1 and 4),
  source public.assignment_source not null default 'mentor',
  points integer not null default 100 check (points >= 0),
  description_summary text not null default '',
  created_by uuid references public.profiles(id) on delete set null,
  assigned_to uuid references public.profiles(id) on delete cascade,
  cohort_id uuid references public.cohorts(id) on delete cascade,
  deadline timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_assignments_platform on public.assignments(platform);
create index if not exists idx_assignments_difficulty on public.assignments(difficulty);
create index if not exists idx_assignments_topic on public.assignments(topic);
create index if not exists idx_assignments_assigned_to on public.assignments(assigned_to);
create index if not exists idx_assignments_cohort_id on public.assignments(cohort_id);
create index if not exists idx_assignments_deadline on public.assignments(deadline);

drop trigger if exists trg_assignments_updated_at on public.assignments;
create trigger trg_assignments_updated_at
  before update on public.assignments
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 10. ASSIGNMENT RESOURCES (video-first learning)
-- -----------------------------------------------------------------------------
create table if not exists public.assignment_resources (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid references public.assignments(id) on delete cascade,
  learning_path_id uuid references public.learning_paths(id) on delete cascade,
  topic text not null,
  resource_type text not null default 'video' check (resource_type in ('video', 'article', 'docs')),
  title text not null,
  channel_name text not null default '',
  url text not null,
  thumbnail_url text,
  duration_seconds integer,
  difficulty_level public.difficulty_level not null default 'easy',
  is_recommended_by_ai boolean not null default false,
  order_index integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_assignment_resources_assignment on public.assignment_resources(assignment_id);
create index if not exists idx_assignment_resources_topic on public.assignment_resources(topic);

create table if not exists public.video_watch_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  resource_id uuid not null references public.assignment_resources(id) on delete cascade,
  opened_at timestamptz,
  watched_confirmed boolean not null default false,
  confirmed_at timestamptz,
  unique (user_id, resource_id)
);

-- -----------------------------------------------------------------------------
-- 11. ASSIGNMENT SUBMISSIONS
-- -----------------------------------------------------------------------------
create table if not exists public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  status public.submission_status not null default 'not_started',
  verification_status public.verification_status not null default 'pending',
  submission_url text,
  proof_notes text,
  platform_submission_id text,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  completion_time_minutes integer,
  user_approach text,
  ai_feedback jsonb,
  submitted_at timestamptz,
  verified_at timestamptz,
  verified_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (assignment_id, student_id)
);

create index if not exists idx_submissions_student on public.assignment_submissions(student_id);
create index if not exists idx_submissions_assignment on public.assignment_submissions(assignment_id);
create index if not exists idx_submissions_verification on public.assignment_submissions(verification_status);

drop trigger if exists trg_submissions_updated_at on public.assignment_submissions;
create trigger trg_submissions_updated_at
  before update on public.assignment_submissions
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 12. PLATFORM ACCOUNTS (never stores passwords/tokens)
-- -----------------------------------------------------------------------------
create table if not exists public.platform_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform public.coding_platform not null check (platform in ('leetcode', 'codeforces', 'codechef', 'atcoder')),
  username text not null,
  verification_code text,
  ownership_verified boolean not null default false,
  verified_at timestamptz,
  rating integer,
  max_rating integer,
  rank_title text,
  total_solved integer,
  stats jsonb not null default '{}'::jsonb,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, platform)
);

create index if not exists idx_platform_accounts_user on public.platform_accounts(user_id);

drop trigger if exists trg_platform_accounts_updated_at on public.platform_accounts;
create trigger trg_platform_accounts_updated_at
  before update on public.platform_accounts
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 13. VERIFICATION RECORDS
-- -----------------------------------------------------------------------------
create table if not exists public.verification_records (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.assignment_submissions(id) on delete cascade,
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  platform public.coding_platform not null,
  method text not null check (method in ('codeforces_api', 'leetcode_api', 'manual_proof', 'mentor_override')),
  status public.verification_status not null,
  evidence jsonb not null default '{}'::jsonb,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewer_notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_verification_records_submission on public.verification_records(submission_id);
create index if not exists idx_verification_records_student on public.verification_records(student_id);

-- -----------------------------------------------------------------------------
-- 14. CODING ACTIVITY
-- -----------------------------------------------------------------------------
create table if not exists public.coding_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  activity_date date not null,
  problems_solved integer not null default 0 check (problems_solved >= 0),
  minutes_coded integer not null default 0 check (minutes_coded >= 0),
  submissions_count integer not null default 0 check (submissions_count >= 0),
  points_earned integer not null default 0 check (points_earned >= 0),
  platforms jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, activity_date)
);

create index if not exists idx_coding_activity_user_date on public.coding_activity(user_id, activity_date desc);

drop trigger if exists trg_coding_activity_updated_at on public.coding_activity;
create trigger trg_coding_activity_updated_at
  before update on public.coding_activity
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 15. CONTESTS & 16. CONTEST PARTICIPATION
-- -----------------------------------------------------------------------------
create table if not exists public.contests (
  id uuid primary key default gen_random_uuid(),
  external_id text not null,
  platform public.coding_platform not null check (platform in ('leetcode', 'codeforces', 'codechef', 'atcoder')),
  name text not null,
  start_time timestamptz not null,
  end_time timestamptz not null,
  duration_seconds integer not null check (duration_seconds > 0),
  url text not null,
  status public.contest_status not null default 'upcoming',
  source_status text not null default 'live' check (source_status in ('live', 'cached', 'unavailable')),
  fetched_at timestamptz not null default now(),
  unique (platform, external_id)
);

create index if not exists idx_contests_start_time on public.contests(start_time);
create index if not exists idx_contests_platform_status on public.contests(platform, status);

create table if not exists public.contest_participation (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  rank integer,
  score numeric(10,2),
  rating_before integer,
  rating_after integer,
  rating_delta integer,
  problems_solved integer not null default 0,
  created_at timestamptz not null default now(),
  unique (contest_id, user_id)
);

create index if not exists idx_contest_participation_user on public.contest_participation(user_id);

-- -----------------------------------------------------------------------------
-- 17. AI RECOMMENDATIONS
-- -----------------------------------------------------------------------------
create table if not exists public.ai_recommendations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  academic_year smallint not null check (academic_year between 1 and 4),
  weak_topics text[] not null default '{}',
  recommended_topic text not null,
  recommended_difficulty public.difficulty_level not null,
  problem_title text not null,
  problem_url text not null,
  platform public.coding_platform not null,
  reasoning text not null,
  prerequisite_topics text[] not null default '{}',
  videos jsonb not null default '[]'::jsonb,
  status public.recommendation_status not null default 'active',
  overridden_by uuid references public.profiles(id) on delete set null,
  override_reason text,
  provider text not null default 'rule_based',
  model_used text not null default 'adaptive-engine-v1',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ai_recommendations_user on public.ai_recommendations(user_id, created_at desc);

drop trigger if exists trg_ai_recommendations_updated_at on public.ai_recommendations;
create trigger trg_ai_recommendations_updated_at
  before update on public.ai_recommendations
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 18. STUDENT SKILLS
-- -----------------------------------------------------------------------------
create table if not exists public.student_skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  topic text not null,
  mastery_score smallint not null default 0 check (mastery_score between 0 and 100),
  problems_attempted integer not null default 0 check (problems_attempted >= 0),
  problems_solved integer not null default 0 check (problems_solved >= 0),
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  avg_time_minutes numeric(6,1),
  last_practiced_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, topic)
);

create index if not exists idx_student_skills_user on public.student_skills(user_id);

drop trigger if exists trg_student_skills_updated_at on public.student_skills;
create trigger trg_student_skills_updated_at
  before update on public.student_skills
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 19. LEARNING PROGRESS
-- -----------------------------------------------------------------------------
create table if not exists public.learning_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  learning_path_id uuid not null references public.learning_paths(id) on delete cascade,
  status text not null default 'not_started' check (status in ('locked', 'not_started', 'in_progress', 'completed')),
  progress_percent smallint not null default 0 check (progress_percent between 0 and 100),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, learning_path_id)
);

create index if not exists idx_learning_progress_user on public.learning_progress(user_id);

drop trigger if exists trg_learning_progress_updated_at on public.learning_progress;
create trigger trg_learning_progress_updated_at
  before update on public.learning_progress
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 20. ANNOUNCEMENTS
-- -----------------------------------------------------------------------------
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  scope public.announcement_scope not null default 'global',
  cohort_id uuid references public.cohorts(id) on delete cascade,
  mentor_id uuid references public.mentors(id) on delete cascade,
  academic_year smallint check (academic_year between 1 and 4),
  priority text not null default 'info' check (priority in ('info', 'important', 'urgent')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_announcements_created on public.announcements(created_at desc);

drop trigger if exists trg_announcements_updated_at on public.announcements;
create trigger trg_announcements_updated_at
  before update on public.announcements
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 21. NOTIFICATIONS
-- -----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  link_url text,
  is_read boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user_unread on public.notifications(user_id, is_read, created_at desc);

-- -----------------------------------------------------------------------------
-- 22. AUDIT LOGS
-- -----------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text,
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  ip_address text,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_created on public.audit_logs(created_at desc);
create index if not exists idx_audit_logs_actor on public.audit_logs(actor_id);

-- -----------------------------------------------------------------------------
-- 23. SYSTEM SETTINGS (NO SECRET API KEYS STORED HERE)
-- -----------------------------------------------------------------------------
create table if not exists public.system_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  description text not null default '',
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_system_settings_updated_at on public.system_settings;
create trigger trg_system_settings_updated_at
  before update on public.system_settings
  for each row execute function public.set_updated_at();
