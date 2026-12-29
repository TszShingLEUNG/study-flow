-- Adds optional per-page image attachment path, figure indicator, and allows
-- activating draft versions with skipped cover/blank/deleted pages (>= 1 page).
alter table public.revision_pages
  add column if not exists image_path text,
  add column if not exists has_figure boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'revision_pages_image_path_check'
      and conrelid = 'public.revision_pages'::regclass
  ) then
    alter table public.revision_pages
      add constraint revision_pages_image_path_check
      check (image_path is null or char_length(trim(image_path)) between 1 and 300);
  end if;
end $$;

create or replace function public.revision_activate_version(target_version uuid)
returns void language plpgsql security invoker set search_path = ''
as $$
declare v public.revision_material_versions;
begin
  if not public.revision_is_authorized() then raise exception 'Not authorized'; end if;
  select * into v from public.revision_material_versions
    where id = target_version and owner_id = (select auth.uid()) for update;
  if not found or v.status <> 'draft' then raise exception 'Draft version not found'; end if;
  perform 1 from public.revision_materials where id = v.material_id for update;
  if (select count(*) from public.revision_pages where version_id = v.id) < 1 then
    raise exception 'Analyze or import at least one page before activating this version';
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
