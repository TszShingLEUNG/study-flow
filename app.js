import { dailyPlan, mastery, nextExam, readingProgress, sortPages } from './study.js';
import { setupStudyFeatures } from './revision-ui.js';

const $ = (id) => document.getElementById(id);
const config = window.STUDY_CONFIG;
let client;
let user = null;
let courses = [];
let pages = [];
let materials = [];
let versions = [];
let attempts = [];
let reviews = [];
let selectedCourse = null;
let editingPage = null;
let editingCourse = false;
let recovery = false;
let features;

function message(text, isError = false) {
  const notice = $('notice');
  notice.textContent = text;
  notice.classList.toggle('error', isError);
  notice.hidden = !text;
  document.querySelectorAll('dialog .dialog-status').forEach((item) => item.remove());
  const dialog = document.querySelector('dialog[open]');
  if (dialog && text) {
    const status = element('div', text, `notice dialog-status${isError ? ' error' : ''}`);
    status.setAttribute('role', 'status');
    dialog.querySelector('.dialog-body').prepend(status);
  }
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function setView(view) {
  $('auth-view').hidden = view !== 'auth';
  $('app-view').hidden = view !== 'app';
  $('recovery-view').hidden = view !== 'recovery';
  $('sign-out').hidden = view === 'auth';
}

async function action(button, callback) {
  button.disabled = true;
  message('');
  try {
    await callback();
  } catch (error) {
    message(error.message || 'An unexpected error occurred. Please try again.', true);
  } finally {
    button.disabled = false;
  }
}

function authorized(session) {
  return session?.user?.email?.toLowerCase() === config.allowedEmail
    && Boolean(session.user.email_confirmed_at);
}

async function useSession(session) {
  if (!session) {
    user = null;
    courses = [];
    pages = [];
    materials = [];
    versions = [];
    attempts = [];
    reviews = [];
    selectedCourse = null;
    features?.reset();
    recovery = false;
    setView('auth');
    return;
  }
  if (!authorized(session)) {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) throw error;
    setView('auth');
    message('This app is restricted to the verified authorised account.', true);
    return;
  }
  user = session.user;
  if (recovery) {
    setView('recovery');
    return;
  }
  setView('app');
  await refresh();
}

async function fetchAll(table, sort = 'created_at', ascending = false) {
  const rows = [];
  const batchSize = 200;
  for (let offset = 0; ; offset += batchSize) {
    let query = client.from(table).select('*', { count: 'exact' }).order(sort, { ascending });
    if (sort !== 'page_id') query = query.order('id', { ascending: true });
    const { data, error, count } = await query.range(offset, offset + batchSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (count !== null && rows.length >= count) return rows;
    if (data.length < batchSize) {
      if (count !== null && rows.length < count) throw new Error('Supabase API row limit must be at least 200.');
      return rows;
    }
  }
}

async function refresh() {
  [courses, pages, materials, versions, attempts, reviews] = await Promise.all([
    fetchAll('revision_courses'),
    fetchAll('revision_pages', 'created_at', true),
    fetchAll('revision_materials'),
    fetchAll('revision_material_versions'),
    fetchAll('revision_attempts'),
    fetchAll('revision_reviews', 'page_id', true)
  ]);
  if (selectedCourse && !courses.some((course) => course.id === selectedCourse)) selectedCourse = null;
  render();
}

function render() {
  $('course-count').textContent = String(courses.length);
  $('page-count').textContent = String(pages.filter((page) => page.active && page.completed).length);
  $('next-exam').textContent = nextExam(courses) || '—';
  const list = $('course-list');
  list.replaceChildren();
  if (!courses.length) {
    const empty = element('div', undefined, 'empty card');
    empty.append(element('strong', 'Your learning starts here'), element('p', 'Create your first course to organise your revision.'));
    list.append(empty);
  }
  for (const course of courses) {
    const coursePages = pages.filter((page) => page.course_id === course.id && page.active);
    const card = element('button', undefined, 'course-card card');
    card.type = 'button';
    card.setAttribute('aria-pressed', String(course.id === selectedCourse));
    const top = element('div', undefined, 'course-card-top');
    top.append(element('span', '▤', 'course-icon'), element('span', '↗', 'course-arrow'));
    const heading = element('h3', course.name);
    const exam = course.exam_date ? `Exam ${course.exam_date}` : 'Exam date not set';
    const badge = element('div', `${coursePages.length} pages  ·  ${readingProgress(coursePages)}% reviewed`, 'course-foot');
    card.append(top, heading, element('p', exam), badge);
    card.addEventListener('click', () => {
      selectedCourse = course.id;
      render();
      $('course-detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    list.append(card);
  }
  const course = courses.find((item) => item.id === selectedCourse);
  $('course-detail').hidden = !course;
  if (!course) return;
  const coursePages = pages.filter((page) => page.course_id === course.id && page.active);
  const complete = coursePages.filter((page) => page.completed).length;
  $('detail-title').textContent = course.name;
  const plan = dailyPlan(coursePages, reviews, course.exam_date);
  let countdown = '';
  if (plan.days !== null) {
    const remaining = plan.days - 1;
    countdown = remaining < 0 ? ' (past)' : remaining === 0 ? ' (today)' : ` (${remaining} days to go)`;
  }
  const exam = course.exam_date ? `Exam: ${course.exam_date}${countdown}` : 'No exam date set';
  $('detail-meta').textContent = `${exam} · ${complete} of ${coursePages.length} pages reviewed`;
  const percentage = readingProgress(coursePages);
  $('reading-progress').textContent = `${percentage}%`;
  $('progress-bar').style.width = `${percentage}%`;
  const progress = mastery(coursePages, attempts);
  $('mastery-progress').textContent = progress.percentage === null
    ? 'Mastery: not enough practice data yet.'
    : `Estimated mastery: ${progress.percentage}% · ${progress.measured} of ${progress.eligible} reviewed pages assessed.`;
  $('today-plan').textContent = `Read ${plan.reading} of ${plan.unread} remaining pages · ${plan.due} pages due for review.`
    + (plan.days !== null && plan.days <= 0 ? ' Exam date has passed; update it in course settings.' : '');
  features.render();
  const pageList = $('page-list');
  pageList.replaceChildren();
  if (!coursePages.length) {
    pageList.append(element('div', 'No pages yet. Add a knowledge page to start.', 'empty card'));
  }
  for (const page of sortPages(coursePages, $('page-sort').value)) {
    const card = element('article', undefined, 'knowledge-card card');
    const header = element('div', undefined, 'knowledge-header');
    const title = element('div');
    title.append(element('h3', page.title));
    const info = [page.topic || 'No topic', page.source_name || 'No source', page.source_page ? `Page ${page.source_page}` : null].filter(Boolean).join(' · ');
    title.append(element('p', info));
    header.append(title, element('span', page.completed ? 'Reviewed' : 'To review', page.completed ? 'badge done' : 'badge'));
    card.append(header, element('p', page.content, 'page-content'));
    if (page.chinese_explanation) {
      const chinese = element('div', undefined, 'chinese-note');
      chinese.append(element('strong', '中文解釋'), element('p', page.chinese_explanation, 'page-content'));
      card.append(chinese);
    }
    const controls = element('div', undefined, 'page-actions');
    const edit = element('button', 'Edit', 'button subtle');
    edit.type = 'button';
    edit.addEventListener('click', () => openPage(page));
    const completeButton = element('button', page.completed ? 'Mark as not reviewed' : '✓ Mark as reviewed', page.completed ? 'button subtle' : 'button primary');
    completeButton.type = 'button';
    completeButton.addEventListener('click', () => action(completeButton, async () => {
      const { error } = await client.from('revision_pages').update({ completed: !page.completed }).eq('id', page.id).select('id').single();
      if (error) throw error;
      await refresh();
    }));
    controls.append(edit, completeButton);
    card.append(controls);
    pageList.append(card);
  }
}

function openPage(page = null) {
  editingPage = page;
  $('page-form').reset();
  $('page-dialog-title').textContent = page ? 'Edit page' : 'Add a page';
  $('page-title').value = page?.title || '';
  $('page-topic').value = page?.topic || '';
  $('page-source').value = page?.source_name || '';
  $('page-number').value = page?.source_page || '';
  $('page-content').value = page?.content || '';
  $('page-chinese').value = page?.chinese_explanation || '';
  $('page-dialog').showModal();
}

function setupTheme() {
  const stored = localStorage.getItem('study-flow-theme');
  if (stored === 'light' || stored === 'dark') document.documentElement.dataset.theme = stored;
  $('theme-button').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('study-flow-theme', next);
  });
}

function setupEvents() {
  $('login-form').addEventListener('submit', (event) => {
    event.preventDefault();
    action(event.submitter, async () => {
      if ($('email').value.trim().toLowerCase() !== config.allowedEmail) throw new Error('Only the authorised account may sign in.');
      const { data, error } = await client.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
      if (error) throw error;
      $('password').value = '';
      await useSession(data.session);
    });
  });
  $('reset-request').addEventListener('click', (event) => action(event.currentTarget, async () => {
    if ($('email').value.trim().toLowerCase() !== config.allowedEmail) throw new Error('Enter the authorised email address first.');
    const redirect = new URL('./', window.location.href);
    const { error } = await client.auth.resetPasswordForEmail(config.allowedEmail, { redirectTo: redirect.href });
    if (error) throw error;
    message('If this account exists, check your email for a password reset link.');
  }));
  $('recovery-form').addEventListener('submit', (event) => {
    event.preventDefault();
    action(event.submitter, async () => {
      const { error } = await client.auth.updateUser({ password: $('new-password').value });
      if (error) throw error;
      $('new-password').value = '';
      recovery = false;
      const sessionResult = await client.auth.getSession();
      if (sessionResult.error) throw sessionResult.error;
      await useSession(sessionResult.data.session);
      message('Password updated for your shared account.');
    });
  });
  $('sign-out').addEventListener('click', (event) => action(event.currentTarget, async () => {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) throw error;
    await useSession(null);
    message('Signed out.');
  }));
  $('new-course-button').addEventListener('click', () => {
    editingCourse = false;
    $('course-form').reset();
    $('course-dialog-title').textContent = 'Create a course';
    $('course-dialog').showModal();
  });
  $('edit-course-button').addEventListener('click', () => {
    const course = courses.find((item) => item.id === selectedCourse);
    if (!course) return;
    editingCourse = true;
    $('course-dialog-title').textContent = 'Edit course';
    $('course-name').value = course.name;
    $('exam-date').value = course.exam_date || '';
    document.querySelectorAll('input[name="question-type"]').forEach((input) => { input.checked = course.question_types.includes(input.value); });
    $('course-dialog').showModal();
  });
  $('new-page-button').addEventListener('click', () => openPage());
  $('page-sort').addEventListener('change', render);
  document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => $(button.dataset.close).close()));
  $('course-form').addEventListener('submit', (event) => {
    event.preventDefault();
    action(event.submitter, async () => {
      const name = $('course-name').value.trim();
      const questionTypes = [...document.querySelectorAll('input[name="question-type"]:checked')].map((input) => input.value);
      if (!name) throw new Error('Enter a course name.');
      if (!questionTypes.length) throw new Error('Select at least one default question type.');
      const values = { name, exam_date: $('exam-date').value || null, question_types: questionTypes };
      const query = editingCourse
        ? client.from('revision_courses').update(values).eq('id', selectedCourse)
        : client.from('revision_courses').insert({ ...values, owner_id: user.id });
      const { data, error } = await query.select('id').single();
      if (error) throw error;
      selectedCourse = data.id;
      $('course-dialog').close();
      await refresh();
      message(editingCourse ? 'Course updated.' : 'Course created.');
    });
  });
  $('page-form').addEventListener('submit', (event) => {
    event.preventDefault();
    action(event.submitter, async () => {
      const title = $('page-title').value.trim();
      const content = $('page-content').value.trim();
      if (!title || !content) throw new Error('Enter a title and English notes.');
      const values = {
        title, content, topic: $('page-topic').value.trim(), source_name: $('page-source').value.trim(),
        source_page: $('page-number').value ? Number($('page-number').value) : null,
        chinese_explanation: $('page-chinese').value.trim()
      };
      let result;
      let resetReview = false;
      if (editingPage) {
        const contentChanged = values.content !== editingPage.content || values.chinese_explanation !== editingPage.chinese_explanation;
        resetReview = editingPage.completed && contentChanged;
        result = await client.from('revision_pages').update({
          ...values, completed: resetReview ? false : editingPage.completed,
          ...(contentChanged ? { practice_reset_at: new Date().toISOString() } : {})
        }).eq('id', editingPage.id).select('id').single();
      } else {
        result = await client.from('revision_pages').insert({ ...values, owner_id: user.id, course_id: selectedCourse }).select('id').single();
      }
      if (result.error) throw result.error;
      $('page-dialog').close();
      await refresh();
      message(resetReview ? 'Page saved. Review status was reset because the notes changed.' : 'Page saved.');
    });
  });
}

async function start() {
  setupTheme();
  if (!window.supabase?.createClient || !config?.supabaseUrl || !config?.supabasePublishableKey) {
    message('Could not load Supabase. Check your connection and configuration, then reload.', true);
    return;
  }
  client = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { storageKey: 'study-flow-auth', detectSessionInUrl: true }
  });
  features = setupStudyFeatures({
    get client() { return client; }, get user() { return user; }, get courses() { return courses; },
    get pages() { return pages; }, get materials() { return materials; }, get versions() { return versions; },
    get attempts() { return attempts; }, get reviews() { return reviews; }, get selectedCourse() { return selectedCourse; },
    action, message, refresh, openPage, element
  });
  setupEvents();
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      recovery = true;
      setTimeout(() => useSession(session).catch((error) => message(error.message, true)), 0);
    } else if (event === 'SIGNED_OUT') {
      setTimeout(() => useSession(null).catch((error) => message(error.message, true)), 0);
    }
  });
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (!recovery) await useSession(data.session);
}

start().catch((error) => message(error.message || 'Failed to start the app.', true));
