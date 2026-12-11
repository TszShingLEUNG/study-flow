export const MAX_TEXT_PAGES = 10;
export const MAX_PAGE_TEXT = 40000;
export const MAX_BATCH_TEXT = 120000;

export function needsImage(text, hasImages) {
  const compact = text.trim();
  return hasImages || compact.length < 40 || compact.length > MAX_PAGE_TEXT
    || /[=<>×÷∑∏∫√∂∇∞≈≠≤≥±∈∉⊂⊆∪∩λμσθπ]/u.test(compact)
    || /[\uFFFD\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(compact);
}

export async function processDocumentPages({ count, done, inspect, image, analyzeText, analyzeImage, save, onProgress }) {
  let pending = [];
  let pendingLength = 0;
  const imagePages = [];
  async function flush() {
    if (!pending.length) return;
    const pages = pending;
    onProgress(`Analyzing text pages ${pages.map((page) => page.number).join(', ')} of ${count}…`);
    let results;
    try { results = await analyzeText(pages); } catch (error) {
      throw new Error(`Text pages ${pages.map((page) => page.number).join(', ')}: ${error.message}`);
    }
    if (!Array.isArray(results) || results.length !== pages.length
      || results.some((result, index) => result?.number !== pages[index].number)) {
      throw new Error('AI did not return every requested page in order.');
    }
    await save(results);
    pending = [];
    pendingLength = 0;
  }
  for (let number = 1; number <= count; number++) {
    if (done.has(number)) continue;
    onProgress(`Inspecting page ${number} of ${count}…`);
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
  for (const number of imagePages) {
    onProgress(`Analyzing image page ${number} of ${count}…`);
    let result;
    try { result = await analyzeImage(await image(number)); } catch (error) {
      throw new Error(`Image page ${number}: ${error.message}`);
    }
    await save([{ ...result, number }]);
  }
}
