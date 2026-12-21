# CodeMate9
# CodeMate — AI-Powered Coding Community & LMS Platform

CodeMate is a full-stack coding community and learning management platform built for college students to improve Data Structures & Algorithms (DSA), competitive programming, and problem-solving skills.

## Architecture

- **Frontend (`client/`)**: React + TypeScript + Vite + Tailwind CSS + Lucide Icons + Recharts *(UI awaiting design reference screenshots)*
- **Backend (`server/`)**: Node.js + Express + TypeScript + Zod + Helmet + Rate Limiting
- **Database & Auth (`supabase/migrations/`)**: PostgreSQL + Supabase Auth + Row Level Security (RLS) + RBAC + Audit Logs
- **AI Mentor**: Configurable server-side LLM adapter (`gemini` | `openai` | `anthropic` | `disabled`) with transparent deterministic adaptive fallback when no API key is configured.

## Key Security Invariants

1. **Approval Gate**: Every signup starts with `status = 'pending'` and `role = 'student'` enforced by a PostgreSQL trigger (`handle_new_auth_user`) and backend middleware (`requireApproved`).
2. **No Self-Promotion / Self-Approval**: RLS policies and the `guard_profile_updates` trigger prevent non-admins from changing `status`, `roles`, `total_points`, `total_solved`, `coding_streak`, or `current_rating`.
3. **Mentor Isolation**: Mentors can only inspect or verify students actively assigned to them via `mentor_students` unless the caller holds the `admin` role.
4. **No Exposed Secrets**: `SUPABASE_SERVICE_ROLE_KEY` and `AI_API_KEY` live exclusively in server-side environment variables and are never sent to the frontend.
5. **Initial Admin Provisioning**: Run `npm run provision:admin` using `INITIAL_ADMIN_*` environment variables. Admin promotion is never exposed to unauthenticated or client requests.
6. **Honest External Integrations**:
   - **Codeforces**: Uses the official public API for user info, contests, ownership checks, and accepted-submission verification.
   - **LeetCode**: Clearly reports that full submission-history verification lacks a universally supported public API and uses the manual proof + mentor review fallback.
   - **Videos**: Tracks link opens separately from explicit student confirmation (`watched_confirmed`).

## Setup

### 1. Environment variables

Copy `.env.example` to `server/.env` (and configure `client/.env` once the frontend is built):

```env
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_ANON_KEY=YOUR_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY
INITIAL_ADMIN_EMAIL=admin@codemate.edu
INITIAL_ADMIN_PASSWORD=CHANGE_ME_STRONG_PASSWORD
AI_PROVIDER=disabled # gemini | openai | anthropic | disabled
AI_API_KEY=
```

### 2. Apply Supabase migrations

Run the SQL files in order inside your Supabase SQL Editor or via Supabase CLI:
1. `supabase/migrations/0001_initial_schema.sql`
2. `supabase/migrations/0002_rls_and_security.sql`
3. `supabase/migrations/0003_curriculum_seed.sql`

### 3. Provision the initial administrator

```bash
npm run provision:admin
```

### 4. Run the API server

```bash
npm run dev:server
```

Health & integration status endpoint: `GET http://localhost:4000/api/health`

## Testing & Verification

```bash
npm run typecheck --workspace=server
npm run build --workspace=server
npm run test --workspace=server
```
