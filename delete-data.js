const PAGE_SIZE = 200;
const STORAGE_BATCH_SIZE = 100;

export async function deleteRevisionData(client, userId, kind, id) {
  if (!userId || !id || !['course', 'material'].includes(kind)) {
    throw new Error('Select a course or material to delete.');
  }
  const versions = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error, count } = await client.from('revision_material_versions')
      .select('id,file_path', { count: 'exact' })
      .eq(kind === 'course' ? 'course_id' : 'material_id', id)
      .order('id', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    versions.push(...data);
    if (count !== null && versions.length >= count) break;
    if (data.length < PAGE_SIZE) {
      if (count !== null && versions.length < count) throw new Error('Could not load every material version.');
      break;
    }
  }
  if (versions.some((version) => version.file_path !== `${userId}/${version.id}/source`)) {
    throw new Error('A source file has an unexpected path. No files were deleted; contact the administrator.');
  }
  const expectedVersions = versions.map((version) => `${version.id}:${version.file_path}`).sort();
  try {
    for (let offset = 0; offset < versions.length; offset += STORAGE_BATCH_SIZE) {
      const paths = versions.slice(offset, offset + STORAGE_BATCH_SIZE).map((version) => version.file_path);
      const { error } = await client.storage.from('revision-materials').remove(paths);
      if (error) throw error;
    }
    const { error } = await client.rpc('revision_delete_data', {
      target_kind: kind, target_id: id, expected_versions: expectedVersions
    });
    if (error) throw error;
  } catch (error) {
    throw new Error(`Deletion did not finish. Some original files may already have been removed; refresh and retry. ${error.message}`);
  }
}
