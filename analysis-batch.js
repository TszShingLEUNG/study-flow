export const MAX_TEXT_PAGES = 10;
export const MAX_PAGE_TEXT = 40000;
export const MAX_BATCH_TEXT = 120000;

export function needsImage(text, hasImages, mode = 'smart') {
  const compact = String(text || '').trim();
  if (mode === 'vision') return true;
  if (mode === 'text') return compact.length < 10;
  return hasImages || compact.length < 40 || compact.length > MAX_PAGE_TEXT
    || /[=<>×÷∑∏∫√∂∇∞≈≠≤≥±∈∉⊂⊆∪∩λμσθπ]/u.test(compact)
    || /[\uFFFD\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(compact);
}

/**
 * Identifies repeated template/logo image XObject names appearing on >= 40% of slides
 * (when document has >= 3 pages) so smart analysis ignores university logos/watermarks.
 */
export function detectRepeatedImageNames(pageImageNameLists) {
  const totalPages = pageImageNameLists.length;
  if (totalPages < 3) return new Set();
  const counts = new Map();
  for (const names of pageImageNameLists) {
    const uniqueOnPage = new Set(names);
    for (const name of uniqueOnPage) {
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  const threshold = Math.max(3, Math.ceil(totalPages * 0.4));
  const repeated = new Set();
  for (const [name, count] of counts.entries()) {
    if (count >= threshold) repeated.add(name);
  }
  return repeated;
}

export async function processDocumentPages({
  count,
  done,
  inspect,
  image,
  analyzeText,
  analyzeImage,
  save,
  onProgress,
  concurrency = 1,
  continueOnError = false,
  signal = null
}) {
  let pending = [];
  let pendingLength = 0;
  const imagePages = [];
  const failedPages = [];
  let completed = done.size;

  function report(message) {
    onProgress(message, {
      completed,
      total: count,
      failed: failedPages.length,
      imageQueued: imagePages.length
    });
  }

  function checkAbort() {
    if (signal?.aborted) throw new Error('Analysis cancelled by user.');
  }

  async function flush() {
    if (!pending.length) return;
    checkAbort();
    const pages = pending;
    pending = [];
    pendingLength = 0;
    report(`Analyzing text pages ${pages.map((page) => page.number).join(', ')} of ${count}…`);
    let results;
    try {
      results = await analyzeText(pages);
    } catch (error) {
      const msg = `Text pages ${pages.map((page) => page.number).join(', ')}: ${error.message}`;
      if (!continueOnError) throw new Error(msg);
      for (const p of pages) failedPages.push({ number: p.number, error: error.message });
      report(`Skipped failed text batch (${pages.map((p) => p.number).join(', ')}). Continuing…`);
      return;
    }
    if (!Array.isArray(results) || results.length !== pages.length
      || results.some((result, index) => result?.number !== pages[index].number)) {
      const err = 'AI did not return every requested page in order.';
      if (!continueOnError) throw new Error(err);
      for (const p of pages) failedPages.push({ number: p.number, error: err });
      return;
    }
    await save(results);
    completed += results.length;
    report(`Saved ${completed}/${count} pages…`);
  }

  for (let number = 1; number <= count; number++) {
    checkAbort();
    if (done.has(number)) continue;
    report(`Inspecting page ${number} of ${count}…`);
    const page = await inspect(number);
    if (page.useImage) {
      imagePages.push(number);
      continue;
    }
    if (pending.length === MAX_TEXT_PAGES || pendingLength + page.text.length > MAX_BATCH_TEXT) await flush();
    pending.push({ number, text: page.text });
    pendingLength += page.text.length;
  }
  await flush();

  const workers = Math.max(1, Math.min(concurrency, imagePages.length || 1));
  let cursor = 0;
  let fatalError = null;

  async function runImageWorker() {
    while (cursor < imagePages.length && !fatalError) {
      if (signal?.aborted) {
        fatalError = new Error('Analysis cancelled by user.');
        return;
      }
      const number = imagePages[cursor++];
      report(`Analyzing image page ${number} of ${count} (${completed}/${count} done)…`);
      try {
        const imgData = await image(number);
        const result = await analyzeImage(imgData);
        await save([{ ...result, number, has_figure: result.has_figure ?? true }]);
        completed++;
        report(`Saved image page ${number} (${completed}/${count} done)…`);
      } catch (error) {
        if (!continueOnError) {
          fatalError = new Error(`Image page ${number}: ${error.message}`);
          return;
        }
        failedPages.push({ number, error: error.message });
        report(`Image page ${number} failed (${error.message}). Continuing…`);
      }
    }
  }

  await Promise.all(Array.from({ length: workers }, () => runImageWorker()));
  if (fatalError) throw fatalError;
  return { completed, failedPages };
}
