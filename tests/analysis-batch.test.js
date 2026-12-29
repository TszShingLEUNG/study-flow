import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BATCH_TEXT, MAX_PAGE_TEXT, detectRepeatedImageNames, needsImage, processDocumentPages } from '../analysis-batch.js';

const plainText = 'This is a sufficiently long lecture note with ordinary words.';
const result = (number) => ({ number, title: 'Title', topic: '', content: 'Note', chinese_explanation: '' });

test('selects images for sparse, mathematical, damaged or oversized extracted text', () => {
  assert.equal(needsImage(plainText, false), false);
  assert.equal(needsImage(plainText, true), true);
  assert.equal(needsImage('short', false), true);
  assert.equal(needsImage(`${plainText} x = y`, false), true);
  assert.equal(needsImage(`${plainText}\uFFFD`, false), true);
  assert.equal(needsImage('x'.repeat(MAX_PAGE_TEXT + 1), false), true);
});

test('batches at most ten text pages, skips saved pages, and analyzes image fallbacks separately', async () => {
  const calls = [];
  const saved = [];
  await processDocumentPages({
    count: 25, done: new Set([1, 25]), onProgress() {},
    inspect: async (number) => ({ text: plainText, useImage: number === 14 }),
    image: async (number) => `image ${number}`,
    analyzeText: async (pages) => { calls.push(pages.map((page) => page.number)); return pages.map((page) => result(page.number)); },
    analyzeImage: async (image) => { calls.push(image); return result(14); },
    save: async (pages) => { saved.push(...pages.map((page) => page.number)); }
  });
  assert.deepEqual(calls, [[2,3,4,5,6,7,8,9,10,11], [12,13,15,16,17,18,19,20,21,22], [23,24], 'image 14']);
  assert.deepEqual(saved, [2,3,4,5,6,7,8,9,10,11,12,13,15,16,17,18,19,20,21,22,23,24,14]);
});

test('splits batches by text size without splitting or losing pages', async () => {
  const batches = [];
  await processDocumentPages({
    count: 5, done: new Set(), onProgress() {},
    inspect: async () => ({ text: 'a'.repeat(MAX_PAGE_TEXT), useImage: false }),
    image: async () => { throw new Error('unexpected image'); },
    analyzeText: async (pages) => { batches.push(pages); return pages.map((page) => result(page.number)); },
    analyzeImage: async () => { throw new Error('unexpected image'); },
    save: async () => {}
  });
  assert.deepEqual(batches.map((batch) => batch.length), [3, 2]);
  assert.ok(batches.every((batch) => batch.reduce((sum, page) => sum + page.text.length, 0) <= MAX_BATCH_TEXT));
});

test('rejects mismatched AI pages before saving, and preserves earlier batches on failure', async () => {
  const saved = [];
  await assert.rejects(processDocumentPages({
    count: 11, done: new Set(), onProgress() {},
    inspect: async () => ({ text: plainText, useImage: false }),
    image: async () => { throw new Error('unexpected image'); },
    analyzeText: async (pages) => pages.length === 10 ? pages.map((page) => result(page.number)) : [result(99)],
    analyzeImage: async () => { throw new Error('unexpected image'); },
    save: async (pages) => { saved.push(...pages.map((page) => page.number)); }
  }), /did not return every requested page/);
  assert.deepEqual(saved, [1,2,3,4,5,6,7,8,9,10]);
});

test('needsImage honors text and vision modes', () => {
  assert.equal(needsImage(`${plainText} x = y`, true, 'text'), false);
  assert.equal(needsImage('short', false, 'text'), true);
  assert.equal(needsImage(plainText, false, 'vision'), true);
});

test('detectRepeatedImageNames filters recurring logos while keeping unique figures', () => {
  assert.equal(detectRepeatedImageNames([['Im0'], ['Im0']]).size, 0);
  const repeated = detectRepeatedImageNames([
    ['ImLogo', 'ImLogo'],
    ['ImLogo', 'ImDiagram1'],
    ['ImLogo'],
    ['ImLogo', 'ImDiagram2'],
    ['ImDiagram3']
  ]);
  assert.equal(repeated.has('ImLogo'), true);
  assert.equal(repeated.has('ImDiagram1'), false);
  assert.equal(repeated.has('ImDiagram2'), false);
  assert.equal(repeated.has('ImDiagram3'), false);
});

test('processDocumentPages supports concurrency and continueOnError for image pages', async () => {
  const saved = [];
  let active = 0;
  let maxActive = 0;
  const outcome = await processDocumentPages({
    count: 4,
    done: new Set(),
    concurrency: 2,
    continueOnError: true,
    onProgress() {},
    inspect: async () => ({ text: '', useImage: true }),
    image: async (number) => `image-${number}`,
    analyzeText: async () => { throw new Error('unexpected text batch'); },
    analyzeImage: async (img) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active--;
      if (img === 'image-2') throw new Error('Empty AI response');
      const num = Number(img.split('-')[1]);
      return { ...result(num), has_figure: true };
    },
    save: async (pages) => { saved.push(...pages.map((p) => p.number)); }
  });
  assert.equal(maxActive, 2);
  assert.deepEqual(saved.sort((a, b) => a - b), [1, 3, 4]);
  assert.equal(outcome.completed, 3);
  assert.equal(outcome.failedPages.length, 1);
  assert.equal(outcome.failedPages[0].number, 2);
  assert.match(outcome.failedPages[0].error, /Empty AI response/);
});
