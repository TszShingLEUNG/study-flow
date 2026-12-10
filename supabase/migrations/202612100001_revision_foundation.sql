-- This migration only adds revision-specific objects. It does not change
-- Travel-planner tables, authentication settings, or other users' accounts.
create or replace function public.revision_is_authorized()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users
    where id = (select auth.uid())
      and lower(email) = '26206609@life.hkbu.edu.hk'
      and email_confirmed_at is not null
  );
$$;
revoke all on function public.revision_is_authorized() from public, anon;
grant execute on function public.revision_is_authorized() to authenticated;

create table public.revision_courses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  name text not null check (char_length(trim(name)) between 1 and 120),
  exam_date date,
  question_types text[] not null default array['multiple_choice', 'true_false', 'short_answer', 'long_answer']::text[],
  created_at timestamptz not null default now(),
  constraint revision_course_question_types check (
    cardinality(question_types) > 0 and
    question_types <@ array['multiple_choice', 'true_false', 'short_answer', 'long_answer']::text[]
  ),
  unique (id, owner_id)
);

create table public.revision_pages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  course_id uuid not null,
  title text not null check (char_length(trim(title)) between 1 and 160),
  topic text not null default '' check (char_length(topic) <= 120),
  source_name text not null default '' check (char_length(source_name) <= 160),
  source_page integer check (source_page between 1 and 100000),
  content text not null check (char_length(trim(content)) between 1 and 100000),
  chinese_explanation text not null default '' check (char_length(chinese_explanation) <= 100000),
  completed boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (course_id, owner_id) references public.revision_courses(id, owner_id) on delete cascade
);
create index revision_pages_course_id_idx on public.revision_pages(course_id);

alter table public.revision_courses enable row level security;
alter table public.revision_pages enable row level security;
grant select, insert, update, delete on public.revision_courses to authenticated;
grant select, insert, update, delete on public.revision_pages to authenticated;

create policy revision_courses_owner on public.revision_courses for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.revision_is_authorized()))
  with check (owner_id = (select auth.uid()) and (select public.revision_is_authorized()));
create policy revision_pages_owner on public.revision_pages for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.revision_is_authorized()))
  with check (owner_id = (select auth.uid()) and (select public.revision_is_authorized()));
