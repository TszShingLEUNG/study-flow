export function readingProgress(pages) {
  if (!pages.length) return 0;
  return Math.round(pages.filter((page) => page.completed).length / pages.length * 100);
}

export function hongKongToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now);
}

export function nextExam(courses, today = hongKongToday()) {
  const dates = courses.map((course) => course.exam_date).filter((date) => date && date >= today).sort();
  return dates[0] || null;
}

export function sortPages(pages, mode) {
  return [...pages].sort((a, b) => {
    const compare = (key) => (a[key] || '').localeCompare(b[key] || '', undefined, { sensitivity: 'base' });
    return (mode === 'topic' ? compare('topic') : 0)
      || compare('source_name')
      || (a.source_page ?? Infinity) - (b.source_page ?? Infinity)
      || (mode === 'source' ? compare('topic') : 0)
      || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  });
}

export function addDays(date, days) {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function nextReview(previousInterval, score, today = hongKongToday()) {
  const interval = score < 0.6 ? 1 : previousInterval < 1 ? 1 : Math.min(365, Math.max(2, Math.round(previousInterval * 2)));
  return { interval_days: interval, due_date: addDays(today, interval) };
}

export function mastery(pages, attempts) {
  const eligible = pages.filter((page) => page.active !== false && page.completed);
  const latest = new Map();
  for (const attempt of attempts) {
    const previous = latest.get(attempt.page_id);
    if (!previous || Date.parse(attempt.created_at) > Date.parse(previous.created_at)) latest.set(attempt.page_id, attempt);
  }
  const scores = eligible.map((page) => {
    const attempt = latest.get(page.id);
    return attempt && (!page.practice_reset_at || Date.parse(attempt.created_at) >= Date.parse(page.practice_reset_at)) ? attempt.score : undefined;
  }).filter((score) => score !== undefined).map(Number);
  return {
    percentage: scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length * 100) : null,
    measured: scores.length,
    eligible: eligible.length
  };
}

export function dailyPlan(pages, reviews, examDate, today = hongKongToday()) {
  const unread = pages.filter((page) => !page.completed).length;
  const days = examDate ? Math.ceil((Date.parse(`${examDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000) + 1 : null;
  const reading = days && days > 0 ? Math.ceil(unread / days) : unread;
  const due = pages.filter((page) => {
    const review = reviews.find((item) => item.page_id === page.id);
    return page.completed && (!review || (page.practice_reset_at && Date.parse(review.updated_at) < Date.parse(page.practice_reset_at))
      || review.due_date <= today);
  }).length;
  return { reading, due, days, unread };
}
