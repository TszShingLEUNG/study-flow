import { callAI } from './ai.js';
import { detectRepeatedImageNames, needsImage, processDocumentPages } from './analysis-batch.js';

const pdfVersion = '4.10.38';
let pdfLibrary;
const slideRenderCache = new Map();

async function loadPdf() {
  if (!pdfLibrary) {
    pdfLibrary = await import(`https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfVersion}/build/pdf.min.mjs`);
    pdfLibrary.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfVersion}/build/pdf.worker.min.mjs`;
  }
  return pdfLibrary;
}

function getImageOps(pdfjs) {
  return new Set([
    pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject,
    pdfjs.OPS.paintImageMaskXObject, pdfjs.OPS.paintImageXObjectRepeat,
    pdfjs.OPS.paintImageMaskXObjectRepeat, pdfjs.OPS.paintInlineImageXObjectGroup,
    pdfjs.OPS.paintImageMaskXObjectGroup
  ].filter((operation) => operation !== undefined));
}

function extractPageImageInfo(operations, pdfjs, imageOps) {
  const names = [];
  let hasInlineOrAnonymous = false;
  for (let i = 0; i < operations.fnArray.length; i++) {
    const fn = operations.fnArray[i];
    if (!imageOps.has(fn)) continue;
    const arg0 = operations.argsArray?.[i]?.[0];
    if (fn === pdfjs.OPS.paintImageXObject && typeof arg0 === 'string') {
      names.push(arg0);
    } else {
      hasInlineOrAnonymous = true;
    }
  }
  return { names, hasInlineOrAnonymous };
}

export async function openDocument(file, type, { mode = 'smart' } = {}) {
  if (type === 'application/pdf') {
    const pdfjs = await loadPdf();
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    if (pdf.numPages < 1 || pdf.numPages > 100) {
      await pdf.destroy();
      throw new Error('PDF must contain between 1 and 100 pages. Split larger PDFs first.');
    }
    const imageOps = getImageOps(pdfjs);
    let repeatedLogoNames = null;

    async function ensureRepeatedLogos() {
      if (repeatedLogoNames !== null) return repeatedLogoNames;
      if (mode !== 'smart' || pdf.numPages < 3) {
        repeatedLogoNames = new Set();
        return repeatedLogoNames;
      }
      const perPageNames = [];
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        try {
          const ops = await page.getOperatorList();
          perPageNames.push(extractPageImageInfo(ops, pdfjs, imageOps).names);
        } finally {
          page.cleanup();
        }
      }
      repeatedLogoNames = detectRepeatedImageNames(perPageNames);
      return repeatedLogoNames;
    }

    return {
      count: pdf.numPages,
      async inspect(number) {
        const ignoredLogos = await ensureRepeatedLogos();
        const page = await pdf.getPage(number);
        try {
          const content = await page.getTextContent();
          const text = content.items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
          const operations = await page.getOperatorList();
          const info = extractPageImageInfo(operations, pdfjs, imageOps);
          const hasNonLogoImage = info.hasInlineOrAnonymous
            || info.names.some((name) => !ignoredLogos.has(name));
          return { text, useImage: needsImage(text, hasNonLogoImage, mode) };
        } finally {
          page.cleanup();
        }
      },
      async image(number) {
        const page = await pdf.getPage(number);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2, 1600 / Math.max(base.width, base.height)) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d', { alpha: false });
        await page.render({ canvasContext: context, viewport }).promise;
        const image = canvas.toDataURL('image/jpeg', 0.82);
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
        return image;
      },
      close: () => pdf.destroy()
    };
  }
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) {
    throw new Error('Upload a PDF, PNG, JPEG or WebP image. Export PowerPoint to PDF first.');
  }
  const bitmap = await createImageBitmap(file);
  return {
    count: 1,
    async inspect() { return { text: '', useImage: true }; },
    async image() {
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d', { alpha: false });
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL('image/jpeg', 0.82);
      canvas.width = 0;
      canvas.height = 0;
      return image;
    },
    close: async () => bitmap.close()
  };
}

/**
 * Renders a specific 1-indexed slide from a stored PDF/image Blob into a JPEG data URL (cached).
 */
export async function renderSourceSlide(versionId, fileType, blob, pageNumber) {
  const cacheKey = `${versionId}:${pageNumber}`;
  if (slideRenderCache.has(cacheKey)) return slideRenderCache.get(cacheKey);
  const doc = await openDocument(blob, fileType, { mode: 'vision' });
  try {
    const safePage = Math.max(1, Math.min(doc.count, Number(pageNumber) || 1));
    const dataUrl = await doc.image(safePage);
    if (slideRenderCache.size > 40) {
      const oldest = slideRenderCache.keys().next().value;
      slideRenderCache.delete(oldest);
    }
    slideRenderCache.set(cacheKey, dataUrl);
    return dataUrl;
  } finally {
    await doc.close();
  }
}

/**
 * Compresses an uploaded or pasted image File/Blob into a JPEG Blob (max 1600px, q=0.84).
 */
export async function compressImageToJpegBlob(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('Could not encode image.'))), 'image/jpeg', 0.84);
    });
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  } finally {
    bitmap.close();
  }
}

export async function analyzeVersion({
  client, user, version, material, file, onProgress,
  mode = 'smart', concurrency = 2, continueOnError = true, signal = null
}) {
  const document = await openDocument(file, version.file_type, { mode });
  try {
    if (document.count !== version.page_count) throw new Error('Source page count has changed; upload a new version.');
    const existing = await client.from('revision_pages').select('source_page').eq('version_id', version.id);
    if (existing.error) throw existing.error;
    const done = new Set(existing.data.map((page) => page.source_page));
    return await processDocumentPages({
      count: document.count, done, onProgress, concurrency, continueOnError, signal,
      inspect: (number) => document.inspect(number),
      image: (number) => document.image(number),
      analyzeText: async (pages) => (await callAI(client, { action: 'analyze_batch', pages })).pages,
      analyzeImage: (image) => callAI(client, { action: 'analyze', image }),
      async save(results) {
        const rows = results
          .filter((result) => result && !result.skip && result.title?.trim() && result.content?.trim())
          .map((result) => ({
            owner_id: user.id, course_id: version.course_id, version_id: version.id,
            active: false, completed: false, source_name: material.name, source_page: result.number,
            title: result.title.trim(), topic: (result.topic || '').trim(), content: result.content.trim(),
            chinese_explanation: (result.chinese_explanation || '').trim(),
            has_figure: Boolean(result.has_figure)
          }));
        if (!rows.length) return;
        const { error } = await client.from('revision_pages').insert(rows);
        if (error) throw error;
      }
    });
  } finally {
    await document.close();
  }
}
