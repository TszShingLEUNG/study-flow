import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStudyImportPrompt, parseImportedNotes, tokenizeMath } from '../rich-notes.js';

test('tokenizes inline and display LaTeX math while leaving currency intact', () => {
  const tokens = tokenizeMath('Cost is $100 and formula is $E = mc^2$ plus $$\\sum_{i=1}^n i$$ end.');
  assert.deepEqual(tokens, [
    { type: 'text', value: 'Cost is $100 and formula is ' },
    { type: 'inline', value: 'E = mc^2' },
    { type: 'text', value: ' plus ' },
    { type: 'display', value: '\\sum_{i=1}^n i' },
    { type: 'text', value: ' end.' }
  ]);
  const parens = tokenizeMath('Inline \\(a^2 + b^2 = c^2\\) and block \\[x = \\frac{-b}{2a}\\]');
  assert.deepEqual(parens.filter((item) => item.type !== 'text'), [
    { type: 'inline', value: 'a^2 + b^2 = c^2' },
    { type: 'display', value: 'x = \\frac{-b}{2a}' }
  ]);
});

test('parses fenced Gemini/Antigravity JSON notes, skips cover slides, and deduplicates page numbers', () => {
  const raw = 'Here are your notes:\n```json\n' + JSON.stringify({
    pages: [
      { source_page: 1, title: 'Cover', content: 'Title', skip: true },
      { source_page: 2, title: 'Pipelining', topic: 'CPU', content: '- 5 stages\n$$CPI = 1$$', chinese_explanation: '管線化', has_figure: true },
      { source_page: 2, title: 'Hazards', content: '- Data hazard', has_figure: false }
    ]
  }) + '\n```';
  const pages = parseImportedNotes(raw);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].source_page, 2);
  assert.equal(pages[0].has_figure, true);
  assert.equal(pages[1].source_page, 3);
  assert.equal(pages[1].has_figure, false);

  assert.throws(() => parseImportedNotes('not json'), /Invalid JSON/);
  assert.throws(() => parseImportedNotes('{"pages":[]}'), /non-empty/);
});

test('builds Study Flow import prompt with LaTeX, diagram flag, and course metadata', () => {
  const prompt = buildStudyImportPrompt({ courseName: 'Computer Organisation', materialName: 'Lecture 3' });
  assert.match(prompt, /Computer Organisation/);
  assert.match(prompt, /Lecture 3/);
  assert.match(prompt, /LaTeX/);
  assert.match(prompt, /has_figure/);
});
