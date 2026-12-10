import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dailyPlan, hongKongToday, mastery, nextExam, nextReview, readingProgress, sortPages } from '../study.js';

test('reading progress counts completed pages only', () => {
  assert.equal(readingProgress([]), 0);
  assert.equal(readingProgress([{ completed: true }, { completed: false }, { completed: false }]), 33);
  assert.equal(readingProgress([{ completed: true }]), 100);
});

test('spaced reviews restart after failure and grow with successful recall', () => {
  assert.deepEqual(nextReview(8, 0.3, '2026-12-31'), { interval_days: 1, due_date: '2027-01-01' });
  assert.deepEqual(nextReview(2, 0.8, '2026-12-10'), { interval_days: 4, due_date: '2026-12-14' });
  assert.equal(nextReview(300, 1, '2026-12-10').interval_days, 365);
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
});

test('mastery uses latest attempt for each completed active page and resets after content changes', () => {
  const pages = [
    { id: 'a', completed: true, active: true, practice_reset_at: '2026-12-02T00:00:00Z' },
    { id: 'b', completed: true, active: true },
    { id: 'c', completed: false, active: true },
    { id: 'd', completed: true, active: false }
  ];
  const attempts = [
    { page_id: 'a', score: 1, created_at: '2026-12-01T00:00:00+00:00' },
    { page_id: 'b', score: 0.5, created_at: '2026-12-03T00:00:00+00:00' },
    { page_id: 'b', score: 1, created_at: '2026-12-02T00:00:00+00:00' },
    { page_id: 'c', score: 1, created_at: '2026-12-03T00:00:00+00:00' }
  ];
  assert.deepEqual(mastery(pages, attempts), { percentage: 50, measured: 1, eligible: 2 });
  assert.deepEqual(mastery(pages, []), { percentage: null, measured: 0, eligible: 2 });
});

test('daily plan spreads unread pages and includes due or reset reviews', () => {
  const pages = [
    { id: 'a', completed: false }, { id: 'b', completed: false }, { id: 'c', completed: false },
    { id: 'd', completed: true, practice_reset_at: '2026-12-10T00:00:00Z' },
    { id: 'e', completed: true }
  ];
  const reviews = [
    { page_id: 'd', due_date: '2027-01-01', updated_at: '2026-12-09T00:00:00Z' },
    { page_id: 'e', due_date: '2026-12-10', updated_at: '2026-12-09T00:00:00Z' }
  ];
  assert.deepEqual(dailyPlan(pages, reviews, '2026-12-11', '2026-12-10'), { reading: 2, due: 2, days: 2, unread: 3 });
  assert.equal(dailyPlan(pages, reviews, '2026-12-01', '2026-12-10').reading, 3);
});

test('exam dates use Hong Kong day and ignore past exams', () => {
  assert.equal(hongKongToday(new Date('2026-12-10T16:30:00Z')), '2026-12-11');
  assert.equal(nextExam([{ exam_date: '2026-12-10' }, { exam_date: '2026-12-13' }, { exam_date: '2026-12-11' }, { exam_date: null }], '2026-12-11'), '2026-12-11');
  assert.equal(nextExam([], '2026-12-11'), null);
});

test('source and topic views sort the same pages without mutation', () => {
  const pages = [
    { title: 'B', topic: 'A', source_name: 'Lecture 1', source_page: 2 },
    { title: 'A', topic: 'Z', source_name: 'Lecture 1', source_page: 1 }
  ];
  assert.deepEqual(sortPages(pages, 'source').map((p) => p.title), ['A', 'B']);
  assert.deepEqual(sortPages(pages, 'topic').map((p) => p.title), ['B', 'A']);
  assert.equal(pages[0].title, 'B');
});
