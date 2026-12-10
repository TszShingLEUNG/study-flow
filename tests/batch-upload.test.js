import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BATCH_FILES, MAX_FILE_BYTES, prepareBatch, processBatch } from '../batch-upload.js';

const pdf = (name, size = 100) => ({ name, size, type: 'application/pdf' });
const options = { existingMaterial: null, customName: 'Lecture', inspect: async () => 2 };

test('accepts 1, 10, 11 and 19 files, but rejects 0 and 20 before inspection', async () => {
  for (const count of [1, 10, 11, 19]) {
    const items = await prepareBatch(Array.from({ length: count }, (_, n) => pdf(`Lecture ${n}.pdf`)), options);
    assert.equal(items.length, count);
    assert.equal(items.reduce((sum, item) => sum + item.pageCount, 0), count * 2);
  }
  assert.equal(MAX_BATCH_FILES, 19);
  let inspections = 0;
  const inspect = async () => { inspections++; return 1; };
  await assert.rejects(prepareBatch([], { ...options, inspect }), /between 1 and 19/);
  await assert.rejects(prepareBatch(Array.from({ length: 20 }, (_, n) => pdf(`${n}.pdf`)), { ...options, inspect }), /between 1 and 19/);
  assert.equal(inspections, 0);
});

test('retains the single existing-material workflow and validates the whole selection', async () => {
  const material = { name: 'Existing lecture' };
  assert.equal((await prepareBatch([pdf('new.pdf')], { ...options, existingMaterial: material }))[0].name, material.name);
  await assert.rejects(prepareBatch([pdf('one.pdf'), pdf('two.pdf')], { ...options, existingMaterial: material }), /exactly one/);
  await assert.rejects(prepareBatch([pdf('one.pdf'), pdf('large.pdf', MAX_FILE_BYTES + 1)], options), /large.pdf/);
  await assert.rejects(prepareBatch([pdf('empty.pdf', 0)], options), /empty.pdf/);
  await assert.rejects(prepareBatch([{ name: 'slides.pptx', size: 2, type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }], options), /slides.pptx/);
});

test('names each batch file independently and includes filenames in inspection errors', async () => {
  const files = [pdf('Notes.pdf'), pdf('notes.pdf'), pdf('第三課.pdf')];
  const items = await prepareBatch(files, options);
  assert.deepEqual(items.map((item) => item.name), ['Notes', 'notes (2)', '第三課']);
  await assert.rejects(prepareBatch(files, { ...options, inspect: async (file) => {
    if (file.name === 'notes.pdf') throw new Error('Invalid PDF');
    return 1;
  } }), /notes.pdf: Invalid PDF/);
});

test('uploads all files first, records upload failures, and stops after the first analysis failure', async () => {
  const items = [pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf'), pdf('d.pdf')].map((file) => ({ file }));
  const calls = [];
  const result = await processBatch(items, {
    isActive: () => true,
    onProgress: () => {},
    upload: async (item) => {
      calls.push(`upload ${item.file.name}`);
      if (item.file.name === 'b.pdf') throw new Error('upload error');
      return item.file.name;
    },
    analyze: async ({ item }) => {
      calls.push(`analyze ${item.file.name}`);
      if (item.file.name === 'c.pdf') throw new Error('analysis error');
    }
  });
  assert.deepEqual(calls, ['upload a.pdf', 'upload b.pdf', 'upload c.pdf', 'upload d.pdf', 'analyze a.pdf', 'analyze c.pdf']);
  assert.equal(result.uploaded, 3);
  assert.equal(result.analyzed, 1);
  assert.equal(result.remainingAnalyses, 2);
  assert.deepEqual(result.failedUploads, [{ name: 'b.pdf', error: 'upload error' }]);
  assert.deepEqual(result.analysisFailure, { name: 'c.pdf', error: 'analysis error' });
});

test('stops cleanly if the user signs out during a batch', async () => {
  let active = true;
  const result = await processBatch([{ file: pdf('a.pdf') }, { file: pdf('b.pdf') }], {
    isActive: () => active,
    onProgress: () => {},
    upload: async () => { active = false; return {}; },
    analyze: async () => { throw new Error('should not run'); }
  });
  assert.equal(result.stopped, true);
  assert.equal(result.uploaded, 1);
  assert.equal(result.remainingUploads, 1);
  assert.equal(result.remainingAnalyses, 1);
});
