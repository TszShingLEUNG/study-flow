-- Run against the linked project after the deletion migration. Do not remove the final ROLLBACK.
begin;

select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', (select id from auth.users where lower(email) = '26206609@life.hkbu.edu.hk' and email_confirmed_at is not null),
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;

do $$
declare
  course_id uuid;
  other_course_id uuid;
  material_id uuid;
  version_id uuid;
  test_page_id uuid;
  manual_page_id uuid;
  expected text[];
begin
  if auth.uid() is null or not public.revision_is_authorized() then
    raise exception 'Authorized test account unavailable';
  end if;
  insert into public.revision_courses (name) values ('Deletion rollback test') returning id into course_id;
  insert into public.revision_courses (name) values ('Deletion untouched test') returning id into other_course_id;
  insert into public.revision_materials (course_id, name) values (course_id, 'Test material') returning id into material_id;
  insert into public.revision_material_versions (course_id, material_id, file_path, file_type, page_count)
    values (course_id, material_id, auth.uid()::text || '/delete-test/source', 'image/png', 1) returning id into version_id;
  insert into public.revision_pages (course_id, version_id, source_page, title, content, active, completed)
    values (course_id, version_id, 1, 'Test page', 'Test content', true, true) returning id into test_page_id;
  insert into public.revision_pages (course_id, title, content, active, completed)
    values (course_id, 'Manual page', 'Test content', true, true) returning id into manual_page_id;
  insert into public.revision_attempts (page_id, question_type, question, answer, score, feedback)
    values (test_page_id, 'short_answer', '{}'::jsonb, 'answer', 1, 'test'),
           (manual_page_id, 'short_answer', '{}'::jsonb, 'answer', 1, 'test');
  insert into public.revision_reviews (page_id, interval_days, due_date)
    values (test_page_id, 1, current_date), (manual_page_id, 1, current_date);

  begin
    perform public.revision_delete_data('material', material_id, array[]::text[]);
    raise exception 'Stale version list unexpectedly accepted';
  exception when raise_exception then
    if sqlerrm = 'Stale version list unexpectedly accepted' then raise; end if;
  end;
  if not exists (select 1 from public.revision_pages p where p.id = test_page_id)
    or not exists (select 1 from public.revision_attempts a where a.page_id = test_page_id) then
    raise exception 'Rejected deletion changed data';
  end if;
  select array_agg(v.id::text || ':' || v.file_path order by v.id::text) into expected
    from public.revision_material_versions v where v.id = version_id;
  perform public.revision_delete_data('material', material_id, expected);
  if exists (select 1 from public.revision_materials m where m.id = material_id)
    or exists (select 1 from public.revision_pages p where p.id = test_page_id)
    or exists (select 1 from public.revision_attempts a where a.page_id = test_page_id)
    or exists (select 1 from public.revision_reviews r where r.page_id = test_page_id)
    or not exists (select 1 from public.revision_pages p where p.id = manual_page_id) then
    raise exception 'Material deletion failed or affected the manual page';
  end if;
  perform public.revision_delete_data('course', course_id, array[]::text[]);
  if exists (select 1 from public.revision_courses c where c.id = course_id)
    or exists (select 1 from public.revision_pages p where p.id = manual_page_id)
    or exists (select 1 from public.revision_attempts a where a.page_id = manual_page_id)
    or exists (select 1 from public.revision_reviews r where r.page_id = manual_page_id)
    or not exists (select 1 from public.revision_courses c where c.id = other_course_id) then
    raise exception 'Course deletion failed or affected another course';
  end if;
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  begin
    perform public.revision_delete_data('course', other_course_id, array[]::text[]);
    raise exception 'Unauthorized deletion unexpectedly succeeded';
  exception when insufficient_privilege or raise_exception then
    if sqlerrm = 'Unauthorized deletion unexpectedly succeeded' then raise; end if;
  end;
end;
$$;

rollback;
