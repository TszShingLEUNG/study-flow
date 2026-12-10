alter table public.revision_material_versions
  drop constraint revision_material_versions_page_count_check,
  add constraint revision_material_versions_page_count_check
    check (page_count between 1 and 100);
