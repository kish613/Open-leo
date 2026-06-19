-- Humphrey confirm-then-execute pending actions + audit + history.
create extension if not exists "pgcrypto";

create table if not exists leo_conversations (
  conversation_id uuid primary key default gen_random_uuid(),
  user_id text not null,
  context_screen text not null default '',
  title text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_leo_conversations_user on leo_conversations (user_id, updated_at desc);

create table if not exists leo_messages (
  message_id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references leo_conversations(conversation_id) on delete cascade,
  role text not null check (role in ('user','assistant','tool','system')),
  content text not null default '',
  tool_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists idx_leo_messages_conversation on leo_messages (conversation_id, created_at);

create table if not exists leo_pending_actions (
  pending_action_id uuid primary key default gen_random_uuid(),
  conversation_id uuid,
  user_id text not null,
  tool_name text not null,
  args_json jsonb not null default '{}'::jsonb,
  preview_json jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','executed','cancelled','expired')),
  result_json jsonb,
  created_at timestamptz not null default now(),
  executed_at timestamptz
);
create index if not exists idx_leo_pending_actions_user on leo_pending_actions (user_id, status, created_at desc);

create table if not exists leo_audit (
  audit_id uuid primary key default gen_random_uuid(),
  pending_action_id uuid,
  user_id text not null,
  tool_name text not null,
  args_json jsonb,
  result_json jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_leo_audit_user on leo_audit (user_id, created_at desc);
