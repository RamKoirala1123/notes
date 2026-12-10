-- Run this in Supabase Dashboard -> SQL Editor

-- 1. Notes table
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slug text not null,
  title text not null,
  content text not null default '',
  tags text[] not null default '{}',
  folder text,
  is_published boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists notes_user_id_idx on public.notes(user_id);
create unique index if not exists notes_user_slug_idx on public.notes(user_id, slug) where deleted_at is null;
create index if not exists notes_published_slug_idx on public.notes(slug) where is_published = true and deleted_at is null;

-- 2. Todo Lists table
create table if not exists public.todo_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  color text,
  icon text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists todo_lists_user_id_idx on public.todo_lists(user_id);

-- 3. Todos table
create table if not exists public.todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  list_sync_id uuid references public.todo_lists(id) on delete set null,
  title text not null,
  description text,
  completed boolean not null default false,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  due_date text,
  tags text[] not null default '{}',
  sort_order integer not null default 0,
  source_note_sync_id uuid references public.notes(id) on delete set null,
  source_task_index integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists todos_user_id_idx on public.todos(user_id);

-- 4. Artifacts (pasted/uploaded images metadata)
create table if not exists public.artifacts (
  sha256 text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  mime_type text not null,
  storage_path text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, sha256)
);

-- Enable Row Level Security (RLS)
alter table public.notes enable row level security;
alter table public.todo_lists enable row level security;
alter table public.todos enable row level security;
alter table public.artifacts enable row level security;

-- Owner policies
create policy "Users can manage own notes"
  on public.notes for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Public read policy for published notes
create policy "Anyone can view published notes"
  on public.notes for select
  using (is_published = true and deleted_at is null);

create policy "Users can manage own todo_lists"
  on public.todo_lists for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can manage own todos"
  on public.todos for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can manage own artifacts"
  on public.artifacts for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Storage bucket for images
insert into storage.buckets (id, name, public)
values ('note-images', 'note-images', true)
on conflict (id) do nothing;

create policy "Authenticated users can upload note images"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "Anyone can view note images"
  on storage.objects for select
  using (bucket_id = 'note-images');

create policy "Users can delete own note images"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);
