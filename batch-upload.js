export const MAX_BATCH_FILES = 19;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

export async function prepareBatch(files, { existingMaterial, customName, inspect }) {
  if (!files.length || files.length > MAX_BATCH_FILES) {
    throw new Error(`Select between 1 and ${MAX_BATCH_FILES} files.`);
  }
  if (existingMaterial && files.length !== 1) {
    throw new Error('To update an existing material, select exactly one file.');
  }
  for (const file of files) {
    if (!allowedTypes.has(file.type)) throw new Error(`${file.name}: select a PDF, PNG, JPEG or WebP image.`);
    if (!file.size || file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: each file must be non-empty and no larger than 15 MiB.`);
  }
  if (!existingMaterial && files.length === 1 && !customName.trim()) {
    throw new Error('Enter a name for the new material.');
  }
  const names = new Set();
  const items = [];
  for (const file of files) {
    let name = existingMaterial?.name || (files.length === 1 ? customName.trim() : file.name.replace(/\.[^.]+$/, '').trim());
    if (!name) throw new Error(`${file.name}: could not determine a material name.`);
    if (files.length > 1) {
      const base = name.slice(0, 160);
      name = base;
      let suffix = 2;
      while (names.has(name.toLocaleLowerCase())) {
        const ending = ` (${suffix++})`;
        name = base.slice(0, 160 - ending.length) + ending;
      }
      names.add(name.toLocaleLowerCase());
    } else if (name.length > 160) {
      throw new Error(`${file.name}: material name must not exceed 160 characters.`);
    }
    let pageCount;
    try { pageCount = await inspect(file); } catch (error) {
      throw new Error(`${file.name}: ${error.message}`);
    }
    items.push({ file, name, pageCount });
  }
  return items;
}

export async function processBatch(items, { upload, analyze, onProgress, isActive }) {
  const uploaded = [];
  const failedUploads = [];
  let analyzed = 0;
  let analysisFailure = null;
  let stopped = false;
  for (const [index, item] of items.entries()) {
    if (!isActive()) { stopped = true; break; }
    onProgress(`Uploading ${index + 1}/${items.length}: ${item.file.name}`);
    try {
      uploaded.push({ item, saved: await upload(item) });
    } catch (error) {
      failedUploads.push({ name: item.file.name, error: error.message });
    }
  }
  if (!stopped) {
    for (const [index, entry] of uploaded.entries()) {
      if (!isActive()) { stopped = true; break; }
      try {
        await analyze(entry, (progress) => onProgress(`File ${index + 1}/${uploaded.length} (${entry.item.file.name}): ${progress}`));
        analyzed++;
      } catch (error) {
        analysisFailure = { name: entry.item.file.name, error: error.message };
        break;
      }
    }
  }
  return {
    uploaded: uploaded.length,
    analyzed,
    failedUploads,
    analysisFailure,
    remainingUploads: items.length - uploaded.length - failedUploads.length,
    remainingAnalyses: uploaded.length - analyzed,
    stopped
  };
}
