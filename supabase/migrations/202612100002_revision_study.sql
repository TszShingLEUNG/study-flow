-- Apply after 202612100001_revision_foundation.sql.
create table public.revision_materials (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  course_id uuid not null,
  name text not null check (char_length(trim(name)) between 1 and 160),
  created_at timestamptz not null default now(),
  foreign key (course_id, owner_id) references public.revision_courses(id, owner_id) on delete cascade,
  unique (id, course_id, owner_id)
);

create table public.revision_material_versions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  course_id uuid not null,
  material_id uuid not null,
  file_path text not null,
  file_type text not null check (file_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  page_count integer not null check (page_count between 1 and 50),
  status text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  created_at timestamptz not null default now(),
  foreign key (material_id, course_id, owner_id)
    references public.revision_materials(id, course_id, owner_id),
  unique (id, course_id, owner_id),
  unique (file_path)
);
create unique index revision_one_active_material_version
  on public.revision_material_versions(material_id) where status = 'active';

alter table public.revision_pages
  add column version_id uuid,
  add column active boolean not null default true,
  add column practice_reset_at timestamptz not null default now(),
  add constraint revision_page_version_fk foreign key (version_id, course_id, owner_id)
    references public.revision_material_versions(id, course_id, owner_id),
  add constraint revision_version_page_unique unique (version_id, source_page);

create table public.revision_attempts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  page_id uuid not null references public.revision_pages(id),
  question_type text not null check (question_type in ('multiple_choice', 'true_false', 'short_answer', 'long_answer')),
  question jsonb not null,
  answer text not null check (char_length(answer) between 1 and 20000),
  score numeric not null check (score between 0 and 1),
  feedback text not null check (char_length(feedback) <= 20000),
  created_at timestamptz not null default now()
);
create index revision_attempts_page_created_idx on public.revision_attempts(page_id, created_at desc);

create table public.revision_reviews (
  page_id uuid primary key references public.revision_pages(id),
  owner_id uuid not null default auth.uid() references auth.users(id),
  interval_days integer not null check (interval_days between 0 and 365),
  due_date date not null,
  updated_at timestamptz not null default now()
);

alter table public.revision_materials enable row level security;
alter table public.revision_material_versions enable row level security;
alter table public.revision_attempts enable row level security;
alter table public.revision_reviews enable row level security;
grant select, insert, update, delete on public.revision_materials, public.revision_material_versions,
  public.revision_attempts, public.revision_reviews to authenticated;

create policy revision_materials_owner on public.revision_materials for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.revision_is_authorized()))
  with check (owner_id = (select auth.uid()) and (select public.revision_is_authorized()));
create policy revision_versions_owner on public.revision_material_versions for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.revision_is_authorized()))
  with check (owner_id = (select auth.uid()) and (select public.revision_is_authorized()));
create policy revision_attempts_owner on public.revision_attempts for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.revision_is_authorized()))
  with check (
    owner_id = (select auth.uid()) and (select public.revision_is_authorized())
    and exists (select 1 from public.revision_pages p
      where p.id = page_id and p.owner_id = (select auth.uid()) and p.active and p.completed)
  );
create policy revision_reviews_owner on public.revision_reviews for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.revision_is_authorized()))
  with check (
    owner_id = (select auth.uid()) and (select public.revision_is_authorized())
    and exists (select 1 from public.revision_pages p
      where p.id = page_id and p.owner_id = (select auth.uid()) and p.active and p.completed)
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('revision-materials', 'revision-materials', false, 15728640,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy revision_material_files on storage.objects for all to authenticated
  using (bucket_id = 'revision-materials' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.revision_is_authorized()))
  with check (bucket_id = 'revision-materials' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.revision_is_authorized()));

create function public.revision_activate_version(target_version uuid)
returns void language plpgsql security invoker set search_path = ''
as $$
declare v public.revision_material_versions;
begin
  if not public.revision_is_authorized() then raise exception 'Not authorized'; end if;
  select * into v from public.revision_material_versions
    where id = target_version and owner_id = (select auth.uid()) for update;
  if not found or v.status <> 'draft' then raise exception 'Draft version not found'; end if;
  perform 1 from public.revision_materials where id = v.material_id for update;
  if (select count(*) from public.revision_pages
      where version_id = v.id and source_page between 1 and v.page_count) <> v.page_count then
    raise exception 'Analyze all pages before activating this version';
  end if;
  update public.revision_pages set active = false
    where version_id in (select id from public.revision_material_versions
      where material_id = v.material_id and status = 'active');
  update public.revision_material_versions set status = 'archived'
    where material_id = v.material_id and status = 'active';
  update public.revision_pages set active = true, completed = false where version_id = v.id;
  update public.revision_material_versions set status = 'active' where id = v.id;
end;
$$;
revoke all on function public.revision_activate_version(uuid) from public, anon;
grant execute on function public.revision_activate_version(uuid) to authenticated;
