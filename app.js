import { dailyPlan, mastery, nextExam, readingProgress, sortPages } from './study.js';
import { setupStudyFeatures } from './revision-ui.js';
import { applyStaticTranslations, getLang, setLang, t } from './i18n.js';

const LAST_EMAIL_KEY = 'study-flow-last-email';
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
let activeWorkspaceTab = 'pages';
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

function setWorkspaceTab(tab) {
  activeWorkspaceTab = tab;
  document.querySelectorAll('[data-ws-tab]').forEach((btn) => {
    const active = btn.dataset.wsTab === tab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  for (const name of ['pages', 'materials', 'attempts']) {
    const panel = $(`ws-panel-${name}`);
    if (panel) panel.hidden = name !== tab;
  }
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

/* Server-side RLS RPC check — avoids exposing private emails in public source code */
async function checkAuthorized(session) {
  if (!session?.user?.email_confirmed_at) return false;
  const { data, error } = await client.rpc('revision_is_authorized');
  if (error) return false;
  return data === true;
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
  const ok = await checkAuthorized(session);
  if (!ok) {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) throw error;
    setView('auth');
    message(t('msgUnauthorized'), true);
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
    empty.append(element('strong', t('emptyCoursesTitle')), element('p', t('emptyCoursesDesc')));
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
    const exam = course.exam_date ? t('examPrefix', { date: course.exam_date }) : t('examNotSet');
    const badge = element('div', t('pagesReviewedFoot', { count: coursePages.length, pct: readingProgress(coursePages) }), 'course-foot');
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
  const courseMaterials = materials.filter((item) => item.course_id === course.id);
  const courseAttempts = attempts.filter((item) => item.course_id === course.id);
  $('tab-count-pages').textContent = String(coursePages.length);
  $('tab-count-materials').textContent = String(courseMaterials.length);
  $('tab-count-attempts').textContent = String(courseAttempts.length);
  setWorkspaceTab(activeWorkspaceTab);

  const complete = coursePages.filter((page) => page.completed).length;
  $('detail-title').textContent = course.name;
  const plan = dailyPlan(coursePages, reviews, course.exam_date);
  let countdown = '';
  if (plan.days !== null) {
    const remaining = plan.days - 1;
    countdown = remaining < 0 ? t('past') : remaining === 0 ? t('today') : t('daysToGo', { n: remaining });
  }
  const exam = course.exam_date ? `${t('examPrefix', { date: course.exam_date })}${countdown}` : t('examNotSet');
  $('detail-meta').textContent = t('detailMeta', { exam, done: complete, total: coursePages.length });
  const percentage = readingProgress(coursePages);
  $('reading-progress').textContent = `${percentage}%`;
  $('progress-bar').style.width = `${percentage}%`;
  const progress = mastery(coursePages, attempts);
  $('mastery-progress').textContent = progress.percentage === null
    ? t('masteryNone')
    : t('masteryValue', { pct: progress.percentage, measured: progress.measured, eligible: progress.eligible });
  $('today-plan').textContent = t('todayPlanText', { reading: plan.reading, unread: plan.unread, due: plan.due })
    + (plan.days !== null && plan.days <= 0 ? t('examPassedHint') : '');
  features.render();

  const pageList = $('page-list');
  pageList.replaceChildren();
  if (!coursePages.length) {
    pageList.append(element('div', t('noPagesYet'), 'empty card'));
  }
  for (const page of sortPages(coursePages, $('page-sort').value)) {
    const card = element('article', undefined, 'knowledge-card card');
    const header = element('div', undefined, 'knowledge-header');
    const title = element('div');
    title.append(element('h3', page.title));
    const info = [
      page.topic || t('noTopic'),
      page.source_name || t('noSource'),
      page.source_page ? t('pageNumPrefix', { n: page.source_page }) : null
    ].filter(Boolean).join(' · ');
    title.append(element('p', info));
    header.append(title, element('span', page.completed ? t('badgeReviewed') : t('badgeToReview'), page.completed ? 'badge done' : 'badge'));
    card.append(header, element('p', page.content, 'page-content'));
    if (page.chinese_explanation) {
      const chinese = element('div', undefined, 'chinese-note');
      chinese.append(element('strong', t('chineseHeading')), element('p', page.chinese_explanation, 'page-content'));
      card.append(chinese);
    }
    const controls = element('div', undefined, 'page-actions');
    const edit = element('button', t('editBtn'), 'button subtle');
    edit.type = 'button';
    edit.addEventListener('click', () => openPage(page));
    const completeButton = element('button', page.completed ? t('markNotReviewed') : t('markReviewed'), page.completed ? 'button subtle' : 'button primary');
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
  $('page-dialog-title').textContent = page ? t('editPageTitle') : t('addPageTitle');
  $('page-title').value = page?.title || '';
  $('page-topic').value = page?.topic || '';
  $('page-source').value = page?.source_name || '';
  $('page-number').value = page?.source_page || '';
  $('page-content').value = page?.content || '';
  $('page-chinese').value = page?.chinese_explanation || '';
  $('page-dialog').showModal();
}

function syncThemeIcon() {
  const effective = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  $('theme-button').textContent = effective === 'dark' ? '☀' : '☾';
}

function setupTheme() {
  const stored = localStorage.getItem('study-flow-theme');
  if (stored === 'light' || stored === 'dark') document.documentElement.dataset.theme = stored;
  syncThemeIcon();
  $('theme-button').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('study-flow-theme', next);
    syncThemeIcon();
  });
}

function setupEvents() {
  $('lang-button').addEventListener('click', () => {
    setLang(getLang() === 'zh-Hant' ? 'en' : 'zh-Hant');
    if (user) render();
  });

  document.querySelectorAll('[data-ws-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setWorkspaceTab(btn.dataset.wsTab));
  });

  try {
    const savedEmail = localStorage.getItem(LAST_EMAIL_KEY);
    if (savedEmail && !$('email').value) $('email').value = savedEmail;
  } catch (_) {}

  $('login-form').addEventListener('submit', (event) => {
    event.preventDefault();
    action(event.submitter, async () => {
      const email = $('email').value.trim();
      try { localStorage.setItem(LAST_EMAIL_KEY, email); } catch (_) {}
      const { data, error } = await client.auth.signInWithPassword({ email, password: $('password').value });
      if (error) throw error;
      $('password').value = '';
      await useSession(data.session);
    });
  });

  $('reset-request').addEventListener('click', (event) => action(event.currentTarget, async () => {
    const email = $('email').value.trim();
    if (!email) throw new Error(t('msgEnterEmail'));
    const redirect = new URL('./', window.location.href);
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: redirect.href });
    if (error) throw error;
    message(t('msgResetSent'));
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
      message(t('msgPasswordUpdated'));
    });
  });

  $('sign-out').addEventListener('click', (event) => action(event.currentTarget, async () => {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) throw error;
    await useSession(null);
    message(t('msgSignedOut'));
  }));

  $('new-course-button').addEventListener('click', () => {
    editingCourse = false;
    $('course-form').reset();
    $('course-dialog-title').textContent = t('createCourseTitle');
    $('course-dialog').showModal();
  });

  $('edit-course-button').addEventListener('click', () => {
    const course = courses.find((item) => item.id === selectedCourse);
    if (!course) return;
    editingCourse = true;
    $('course-dialog-title').textContent = t('editCourseTitle');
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
      if (!name) throw new Error(t('msgEnterCourseName'));
      if (!questionTypes.length) throw new Error(t('msgSelectQuestionType'));
      const values = { name, exam_date: $('exam-date').value || null, question_types: questionTypes };
      const query = editingCourse
        ? client.from('revision_courses').update(values).eq('id', selectedCourse)
        : client.from('revision_courses').insert({ ...values, owner_id: user.id });
      const { data, error } = await query.select('id').single();
      if (error) throw error;
      selectedCourse = data.id;
      $('course-dialog').close();
      await refresh();
      message(editingCourse ? t('msgCourseUpdated') : t('msgCourseCreated'));
    });
  });

  $('page-form').addEventListener('submit', (event) => {
    event.preventDefault();
    action(event.submitter, async () => {
      const title = $('page-title').value.trim();
      const content = $('page-content').value.trim();
      if (!title || !content) throw new Error(t('msgEnterTitleContent'));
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
      message(resetReview ? t('msgPageSavedReset') : t('msgPageSaved'));
    });
  });
}

async function start() {
  setupTheme();
  applyStaticTranslations();
  if (window.SuiteSwitcher) window.SuiteSwitcher.setLang(getLang());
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
