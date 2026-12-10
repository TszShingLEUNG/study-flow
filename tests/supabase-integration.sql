-- Runs against the linked project inside a transaction and rolls back all test data.
-- Do not remove the final ROLLBACK.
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
  material_id uuid;
  version_id uuid;
  test_page_id uuid;
  next_version_id uuid;
  next_page_id uuid;
  test_path text;
  visible_count integer;
  boundary_page_count integer;
begin
  if auth.uid() is null or not public.revision_is_authorized() then
    raise exception 'The authorized account is unavailable';
  end if;

  insert into public.revision_courses (name) values ('Rollback integration test') returning id into course_id;
  insert into public.revision_materials (course_id, name) values (course_id, 'Rollback test') returning id into material_id;
  foreach boundary_page_count in array array[50, 51, 100] loop
    insert into public.revision_material_versions (course_id, material_id, file_path, file_type, page_count)
    values (course_id, material_id, auth.uid()::text || '/integration-test/boundary-' || boundary_page_count,
      'application/pdf', boundary_page_count);
  end loop;
  foreach boundary_page_count in array array[0, 101] loop
    begin
      insert into public.revision_material_versions (course_id, material_id, file_path, file_type, page_count)
      values (course_id, material_id, auth.uid()::text || '/integration-test/boundary-' || boundary_page_count,
        'application/pdf', boundary_page_count);
      raise exception 'Unexpectedly accepted page count %', boundary_page_count;
    exception when check_violation then
      null;
    end;
  end loop;
  insert into public.revision_material_versions (course_id, material_id, file_path, file_type, page_count)
  values (course_id, material_id, auth.uid()::text || '/integration-test/source', 'application/pdf', 1)
  returning id into version_id;
  insert into public.revision_pages (course_id, version_id, source_page, title, content, active)
  values (course_id, version_id, 1, 'Test page', 'Test content', false)
  returning id into test_page_id;

  begin
    insert into public.revision_attempts (page_id, question_type, question, answer, score, feedback)
    values (test_page_id, 'short_answer', '{}'::jsonb, 'answer', 1, 'test');
    raise exception 'An unreviewed page unexpectedly accepted an attempt';
  exception when insufficient_privilege then
    null;
  end;

  perform public.revision_activate_version(version_id);
  if not exists (select 1 from public.revision_pages p where p.id = test_page_id and p.active and not p.completed) then
    raise exception 'Version activation did not enable an unreviewed page';
  end if;
  update public.revision_pages p set completed = true where p.id = test_page_id;
  insert into public.revision_attempts (page_id, question_type, question, answer, score, feedback)
  values (test_page_id, 'short_answer', '{}'::jsonb, 'answer', 1, 'test');
  insert into public.revision_material_versions (course_id, material_id, file_path, file_type, page_count)
  values (course_id, material_id, auth.uid()::text || '/integration-test/source-2', 'application/pdf', 1)
  returning id into next_version_id;
  insert into public.revision_pages (course_id, version_id, source_page, title, content, active)
  values (course_id, next_version_id, 1, 'New test page', 'New test content', false)
  returning id into next_page_id;
  perform public.revision_activate_version(next_version_id);
  if exists (select 1 from public.revision_pages p where p.id = test_page_id and p.active)
    or not exists (select 1 from public.revision_pages p where p.id = next_page_id and p.active and not p.completed)
    or not exists (select 1 from public.revision_attempts a where a.page_id = test_page_id) then
    raise exception 'Replacing a version did not preserve the old page and attempt';
  end if;

  test_path := auth.uid()::text || '/integration-test/source';
  insert into storage.objects (bucket_id, name) values ('revision-materials', test_path);

  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  if public.revision_is_authorized() then
    raise exception 'An unauthorized account passed the allowlist';
  end if;
  select count(*) into visible_count from public.revision_courses c where c.id = course_id;
  if visible_count <> 0 then
    raise exception 'An unauthorized account could see a revision course';
  end if;
  select count(*) into visible_count from storage.objects o where o.bucket_id = 'revision-materials' and o.name = test_path;
  if visible_count <> 0 then
    raise exception 'An unauthorized account could see a revision file';
  end if;
  begin
    insert into public.revision_courses (name) values ('Unauthorized test');
    raise exception 'An unauthorized account unexpectedly created a course';
  exception when insufficient_privilege then
    null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('revision-materials', auth.uid()::text || '/integration-test/unauthorized');
    raise exception 'An unauthorized account unexpectedly created a file';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

rollback;
