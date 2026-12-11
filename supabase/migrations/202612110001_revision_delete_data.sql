create function public.revision_delete_data(target_kind text, target_id uuid, expected_versions text[])
returns void language plpgsql security invoker set search_path = ''
as $$
declare actual_versions text[];
begin
  if not public.revision_is_authorized() then
    raise exception 'Not authorized';
  end if;
  if target_kind not in ('course', 'material') or target_kind is null or target_id is null or expected_versions is null then
    raise exception 'Invalid deletion request';
  end if;

  lock table public.revision_materials, public.revision_material_versions in share row exclusive mode;
  if target_kind = 'course' then
    perform 1 from public.revision_courses where id = target_id and owner_id = (select auth.uid()) for update;
  else
    perform 1 from public.revision_materials where id = target_id and owner_id = (select auth.uid()) for update;
  end if;
  if not found then raise exception 'Course or material not found'; end if;

  select coalesce(array_agg(v.id::text || ':' || v.file_path order by v.id::text), array[]::text[])
    into actual_versions
    from public.revision_material_versions v
    where v.owner_id = (select auth.uid())
      and ((target_kind = 'course' and v.course_id = target_id)
        or (target_kind = 'material' and v.material_id = target_id));
  if actual_versions is distinct from expected_versions then
    raise exception 'Material versions changed. Refresh and retry deletion';
  end if;

  delete from public.revision_attempts a where exists (
    select 1 from public.revision_pages p
    where p.id = a.page_id and p.owner_id = (select auth.uid())
      and ((target_kind = 'course' and p.course_id = target_id)
        or (target_kind = 'material' and p.version_id in
          (select v.id from public.revision_material_versions v where v.material_id = target_id)))
  );
  delete from public.revision_reviews r where exists (
    select 1 from public.revision_pages p
    where p.id = r.page_id and p.owner_id = (select auth.uid())
      and ((target_kind = 'course' and p.course_id = target_id)
        or (target_kind = 'material' and p.version_id in
          (select v.id from public.revision_material_versions v where v.material_id = target_id)))
  );
  delete from public.revision_pages p where p.owner_id = (select auth.uid())
    and ((target_kind = 'course' and p.course_id = target_id)
      or (target_kind = 'material' and p.version_id in
        (select v.id from public.revision_material_versions v where v.material_id = target_id)));
  delete from public.revision_material_versions v where v.owner_id = (select auth.uid())
    and ((target_kind = 'course' and v.course_id = target_id)
      or (target_kind = 'material' and v.material_id = target_id));
  delete from public.revision_materials m where m.owner_id = (select auth.uid())
    and ((target_kind = 'course' and m.course_id = target_id)
      or (target_kind = 'material' and m.id = target_id));
  if target_kind = 'course' then
    delete from public.revision_courses c where c.id = target_id and c.owner_id = (select auth.uid());
  end if;
end;
$$;
revoke all on function public.revision_delete_data(text, uuid, text[]) from public, anon;
grant execute on function public.revision_delete_data(text, uuid, text[]) to authenticated;
