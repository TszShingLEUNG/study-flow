import { callAI } from './ai.js';
import { prepareBatch, processBatch } from './batch-upload.js';
import { analyzeVersion, openDocument } from './documents.js';
import { deleteRevisionData } from './delete-data.js';
import { hongKongToday, nextReview } from './study.js';

const $ = (id) => document.getElementById(id);
const typeNames = {
  multiple_choice: 'Multiple choice', true_false: 'True / false',
  short_answer: 'Short answer', long_answer: 'Long answer'
};

export function setupStudyFeatures(ctx) {
  let selectedVersion = null;
  let question = null;
  let questionPage = null;
  let questionType = null;
  let questionReset = null;
  let flashcard = null;
  let batchRunning = false;
  let deleting = false;
  const busyVersions = new Set();
  const button = (text, handler, primary = false) => {
    const node = ctx.element('button', text, `button ${primary ? 'primary' : 'subtle'}`);
    node.type = 'button';
    node.addEventListener('click', () => ctx.action(node, handler));
    return node;
  };
  const activePages = () => ctx.pages.filter((p) => p.course_id === ctx.selectedCourse && p.active);

  async function download(version) {
    const { data, error } = await ctx.client.storage.from('revision-materials').download(version.file_path);
    if (error) throw error;
    return data;
  }

  async function analyze(version, material, file, { onProgress = (progress) => ctx.message(progress), batch = false, user = ctx.user } = {}) {
    if (deleting) throw new Error('Wait for deletion to finish before analyzing.');
    if (busyVersions.has(version.id)) throw new Error('This version is already being analyzed.');
    busyVersions.add(version.id);
    try {
      await analyzeVersion({ client: ctx.client, user, version, material, file, onProgress });
      if (!batch) {
        selectedVersion = version.id;
        await ctx.refresh();
        ctx.message('Analysis complete. Review and edit the draft before activating it.');
      }
    } catch (error) {
      if (batch) throw new Error(`${error.message} Previously analyzed pages were saved; use Resume to continue.`);
      try { await ctx.refresh(); } catch (refreshError) {
        throw new Error(`${error.message} Could not refresh saved progress: ${refreshError.message}`);
      }
      throw new Error(`${error.message} Previously analyzed pages were saved; use Resume to continue.`);
    } finally {
      busyVersions.delete(version.id);
    }
  }

  async function uploadSource(item, user, courseId, existingMaterial) {
    const id = crypto.randomUUID();
    const path = `${user.id}/${id}/source`;
    let material = existingMaterial;
    let createdMaterial = false;
    let uploadAttempted = false;
    let versionAttempted = false;
    try {
      uploadAttempted = true;
      const upload = await ctx.client.storage.from('revision-materials').upload(path, item.file, { contentType: item.file.type });
      if (upload.error) throw upload.error;
      if (!material) {
        const result = await ctx.client.from('revision_materials').insert({ owner_id: user.id, course_id: courseId, name: item.name }).select('*').single();
        if (result.error) throw result.error;
        material = result.data;
        createdMaterial = true;
      }
      versionAttempted = true;
      const result = await ctx.client.from('revision_material_versions').insert({
        id, owner_id: user.id, course_id: courseId, material_id: material.id,
        file_path: path, file_type: item.file.type, page_count: item.pageCount
      }).select('*').single();
      if (result.error) throw result.error;
      return { version: result.data, material };
    } catch (error) {
      if (versionAttempted) {
        throw new Error(`${error.message} Version save may have succeeded; the source was preserved. Refresh the materials list before retrying.`);
      }
      const cleanupErrors = [];
      if (uploadAttempted) {
        try {
          const cleanup = await ctx.client.storage.from('revision-materials').remove([path]);
          if (cleanup.error) cleanupErrors.push(`Source cleanup failed: ${cleanup.error.message}`);
        } catch (cleanupError) {
          cleanupErrors.push(`Source cleanup failed: ${cleanupError.message}`);
        }
      }
      if (createdMaterial) {
        try {
          const cleanup = await ctx.client.from('revision_materials').delete().eq('id', material.id).eq('owner_id', user.id).select('id').single();
          if (cleanup.error) cleanupErrors.push(`Empty material cleanup failed: ${cleanup.error.message}`);
        } catch (cleanupError) {
          cleanupErrors.push(`Empty material cleanup failed: ${cleanupError.message}`);
        }
      }
      throw new Error([error.message, ...cleanupErrors].filter(Boolean).join(' '));
    }
  }

  async function schedule(pageId, score) {
    const old = ctx.reviews.find((review) => review.page_id === pageId);
    const page = ctx.pages.find((item) => item.id === pageId);
    const previous = old && (!page?.practice_reset_at || Date.parse(old.updated_at) >= Date.parse(page.practice_reset_at)) ? old.interval_days : 0;
    const next = nextReview(previous, score);
    const { error } = await ctx.client.from('revision_reviews').upsert({
      page_id: pageId, owner_id: ctx.user.id, ...next, updated_at: new Date().toISOString()
    });
    if (error) throw error;
  }

  async function deleteItem(kind, item) {
    if (deleting || batchRunning || busyVersions.size) {
      throw new Error('Wait for the current upload, analysis or deletion to finish.');
    }
    const description = kind === 'course'
      ? 'all its materials, original files, versions, knowledge pages and practice history'
      : 'all its original files, versions, knowledge pages and practice history';
    if (!confirm(`Permanently delete ${kind} "${item.name}" and ${description}?\n\nThis cannot be undone. Close other tabs using this account before continuing.`)) return;
    const user = ctx.user;
    if (!user) throw new Error('Sign in before deleting.');
    deleting = true;
    $('app-view').inert = true;
    try {
      ctx.message(`Deleting ${kind} and original files…`);
      try {
        await deleteRevisionData(ctx.client, user.id, kind, item.id);
      } catch (error) {
        try { await ctx.refresh(); } catch (refreshError) {
          throw new Error(`${error.message} Could not refresh the workspace: ${refreshError.message}`);
        }
        throw error;
      }
      selectedVersion = null;
      try { await ctx.refresh(); } catch (error) {
        throw new Error(`${kind === 'course' ? 'Course' : 'Material'} deleted, but the workspace could not refresh: ${error.message}`);
      }
      ctx.message(`${kind === 'course' ? 'Course' : 'Material'} deleted.`);
    } finally {
      deleting = false;
      $('app-view').inert = false;
    }
  }

  function render() {
    const list = $('material-list');
    list.replaceChildren();
    const materials = ctx.materials.filter((material) => material.course_id === ctx.selectedCourse);
    if (!materials.length) list.append(ctx.element('div', 'No materials yet. Upload a PDF or image to get started.', 'empty card'));
    for (const material of materials) {
      const card = ctx.element('article', undefined, 'material-row card');
      const heading = ctx.element('div', undefined, 'material-heading');
      const deleteButton = button('Delete material', async () => deleteItem('material', material));
      deleteButton.className = 'button danger';
      deleteButton.setAttribute('aria-label', `Delete material ${material.name}`);
      heading.append(ctx.element('strong', material.name), deleteButton);
      card.append(heading);
      const versions = ctx.versions.filter((version) => version.material_id === material.id);
      if (!versions.length) card.append(ctx.element('p', 'No uploaded versions. Choose this material when uploading to add one.'));
      for (const version of versions) {
        const row = ctx.element('div', undefined, 'material-version');
        const total = ctx.pages.filter((page) => page.version_id === version.id).length;
        row.append(ctx.element('p', `${version.status.toUpperCase()} · ${total}/${version.page_count} pages · ${new Date(version.created_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Hong_Kong' })}`));
        const toolbar = ctx.element('div', undefined, 'toolbar');
        toolbar.append(button('Download original', async () => {
          const blob = await download(version);
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `${material.name}.${version.file_type === 'application/pdf' ? 'pdf' : version.file_type.split('/')[1]}`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        }));
        if (version.status === 'draft') {
          toolbar.append(button('Review draft', async () => { selectedVersion = version.id; render(); }));
          if (total < version.page_count) toolbar.append(button('Resume analysis', async () => {
            const file = await download(version);
            await analyze(version, material, file);
          }));
        } else if (version.status === 'archived') {
          toolbar.append(button('View old version', async () => { selectedVersion = version.id; render(); }));
        }
        row.append(toolbar);
        card.append(row);
      }
      list.append(card);
    }
    const version = ctx.versions.find((item) => item.id === selectedVersion && item.course_id === ctx.selectedCourse && item.status !== 'active');
    $('draft-review').hidden = !version;
    if (version) {
      const material = materials.find((item) => item.id === version.material_id);
      const draftPages = ctx.pages.filter((page) => page.version_id === version.id).sort((a, b) => a.source_page - b.source_page);
      $('draft-title').textContent = `${material?.name || 'Material'} · ${version.status} · ${draftPages.length}/${version.page_count} pages`;
      $('draft-instructions').textContent = version.status === 'draft'
        ? 'Check and edit every page before activating this version. Old versions and attempts are retained.'
        : 'This is a read-only archived version. Its practice history is shown below each page.';
      $('activate-version').hidden = version.status !== 'draft';
      $('activate-version').disabled = draftPages.length !== version.page_count;
      const container = $('draft-pages');
      container.replaceChildren();
      if (!draftPages.length) container.append(ctx.element('div', 'No pages analyzed yet. Resume analysis above.', 'empty card'));
      for (const page of draftPages) {
        const card = ctx.element('article', undefined, 'knowledge-card card');
        card.append(ctx.element('h3', `${page.source_page}. ${page.title}`),
          ctx.element('p', page.topic || 'No topic'), ctx.element('p', page.content, 'page-content'));
        if (page.chinese_explanation) card.append(ctx.element('div', `中文解釋\n${page.chinese_explanation}`, 'chinese-note page-content'));
        if (version.status === 'draft') {
          card.append(button('Edit draft', async () => ctx.openPage(page)));
        } else {
          const history = ctx.attempts.filter((attempt) => attempt.page_id === page.id);
          card.append(ctx.element('p', `${history.length} saved practice attempts`));
          for (const attempt of history) {
            card.append(ctx.element('p', `${Math.round(Number(attempt.score) * 100)}% · ${attempt.question.question}\nYour answer: ${attempt.answer}\n${attempt.feedback}`, 'page-content'));
          }
        }
        container.append(card);
      }
    }
    const attemptList = $('attempt-list');
    attemptList.replaceChildren();
    const pageIds = new Set(activePages().map((page) => page.id));
    const recent = ctx.attempts.filter((attempt) => pageIds.has(attempt.page_id)).slice(0, 10);
    if (!recent.length) attemptList.append(ctx.element('div', 'Your practice attempts will appear here.', 'empty card'));
    for (const attempt of recent) {
      const card = ctx.element('article', undefined, 'material-row card');
      card.append(ctx.element('strong', `${Math.round(Number(attempt.score) * 100)}% · ${typeNames[attempt.question_type]}`),
        ctx.element('p', attempt.question.question));
      const sourcePage = activePages().find((item) => item.id === attempt.page_id);
      const current = !sourcePage?.practice_reset_at || Date.parse(attempt.created_at) >= Date.parse(sourcePage.practice_reset_at);
      if (!current) card.append(ctx.element('p', 'From before the latest note edit; retained for history.'));
      if (Number(attempt.score) < 1 && current) {
        card.append(button('Retry question', async () => {
          const page = activePages().find((item) => item.id === attempt.page_id && item.completed);
          if (!page) throw new Error('Review this page before retrying its question.');
          openPractice(page.id);
          showQuestion(attempt.question, page.id, attempt.question_type);
        }));
      }
      attemptList.append(card);
    }
  }

  function openPractice(pageId) {
    const available = activePages().filter((page) => page.completed);
    if (!available.length) throw new Error('Mark a knowledge page as reviewed before practicing.');
    const select = $('practice-page');
    select.replaceChildren();
    for (const page of available) {
      const option = ctx.element('option', `${page.title} · ${page.source_name || 'Manual page'}`);
      option.value = page.id;
      select.append(option);
    }
    if (pageId) select.value = pageId;
    const course = ctx.courses.find((item) => item.id === ctx.selectedCourse);
    $('practice-type').value = course?.question_types?.[0] || 'multiple_choice';
    question = null;
    $('answer-form').hidden = true;
    $('answer-feedback').hidden = true;
    $('practice-dialog').showModal();
  }

  function showQuestion(data, pageId, type) {
    question = data;
    questionPage = pageId;
    questionType = type;
    questionReset = activePages().find((page) => page.id === pageId)?.practice_reset_at || null;
    $('practice-page').value = pageId;
    $('practice-type').value = type;
    const area = $('question-area');
    area.replaceChildren(ctx.element('h3', data.question));
    if (data.options.length) {
      for (const option of data.options) {
        const label = ctx.element('label', undefined, 'question-choice');
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'answer-choice';
        input.value = option;
        input.required = true;
        label.append(input, document.createTextNode(option));
        area.append(label);
      }
    } else {
      const label = ctx.element('label', 'Your answer');
      label.htmlFor = 'written-answer';
      const answer = document.createElement('textarea');
      answer.id = 'written-answer';
      answer.rows = 5;
      answer.maxLength = 20000;
      answer.required = true;
      area.append(label, answer);
    }
    $('answer-feedback').hidden = true;
    $('answer-form').hidden = false;
  }

  function showNextFlashcard() {
    const today = hongKongToday();
    flashcard = activePages().find((page) => {
      const review = ctx.reviews.find((item) => item.page_id === page.id);
      return page.completed && (!review || (page.practice_reset_at && Date.parse(review.updated_at) < Date.parse(page.practice_reset_at)) || review.due_date <= today);
    });
    $('flashcard-prompt').textContent = flashcard ? `Recall: ${flashcard.title}` : 'No flashcards are due today.';
    $('reveal-flashcard').hidden = !flashcard;
    $('flashcard-answer').hidden = true;
    $('flashcard-ratings').hidden = true;
  }

  $('upload-button').addEventListener('click', () => {
    if (deleting) { ctx.message('Wait for deletion to finish.', true); return; }
    if (batchRunning) { ctx.message('A batch is already in progress.', true); return; }
    $('upload-form').reset();
    const select = $('upload-material');
    select.replaceChildren(new Option('New material', ''));
    for (const material of ctx.materials.filter((item) => item.course_id === ctx.selectedCourse)) {
      select.add(new Option(`New version of ${material.name}`, material.id));
    }
    $('upload-dialog').showModal();
  });
  $('upload-form').addEventListener('submit', (event) => {
    event.preventDefault();
    ctx.action(event.submitter, async () => {
      if (deleting || batchRunning) throw new Error('Wait for the current upload or deletion to finish.');
      const user = ctx.user;
      const courseId = ctx.selectedCourse;
      const course = ctx.courses.find((item) => item.id === courseId);
      if (!user || !course) throw new Error('Sign in and select a course first.');
      const materialId = $('upload-material').value;
      const existingMaterial = materialId ? ctx.materials.find((item) => item.id === materialId && item.course_id === courseId) : null;
      if (materialId && !existingMaterial) throw new Error('The selected material is no longer available.');
      batchRunning = true;
      $('upload-button').disabled = true;
      try {
        const items = await prepareBatch([...$('upload-file').files], {
          existingMaterial, customName: $('upload-name').value,
          inspect: async (file) => {
            ctx.message(`Checking ${file.name}…`);
            const document = await openDocument(file, file.type);
            try { return document.count; } finally { await document.close(); }
          }
        });
        const totalPages = items.reduce((sum, item) => sum + item.pageCount, 0);
        if (!confirm(`Upload ${items.length} file(s) to ${course.name} and analyze ${totalPages} page(s)?\n\nText is sent to OpenRouter in batches of up to 10 pages. Pages with sparse text, images or detected math are sent as images. Requests may incur costs; check the draft against the original. Files are uploaded first, then analyzed one at a time. Keep this page open.`)) { ctx.message('Upload cancelled.'); return; }
        if (ctx.user?.id !== user.id) throw new Error('Your session changed. Sign in again before uploading.');
        $('upload-dialog').close();
        const result = await processBatch(items, {
          isActive: () => ctx.user?.id === user.id,
          onProgress: (progress) => ctx.message(progress),
          upload: (item) => uploadSource(item, user, courseId, existingMaterial),
          analyze: ({ item, saved }, onProgress) => analyze(saved.version, saved.material, item.file, { onProgress, batch: true, user })
        });
        const lines = [`Uploaded ${result.uploaded}/${items.length} files; analyzed ${result.analyzed}/${result.uploaded}.`];
        if (result.failedUploads.length) {
          lines.push('Upload failures:', ...result.failedUploads.map((failure) => `• ${failure.name}: ${failure.error}`));
        }
        if (result.analysisFailure) lines.push(`Analysis stopped at ${result.analysisFailure.name}: ${result.analysisFailure.error}`);
        if (result.stopped) lines.push('The session changed, so the batch stopped.');
        if (result.remainingUploads) lines.push(`${result.remainingUploads} files were not uploaded; select them again.`);
        if (result.remainingAnalyses) lines.push(`${result.remainingAnalyses} uploaded drafts still need analysis. Use Resume analysis for each draft.`);
        if (ctx.user?.id === user.id) {
          try { await ctx.refresh(); } catch (error) { lines.push(`Could not refresh the workspace: ${error.message}`); }
        }
        const hasError = result.failedUploads.length > 0 || Boolean(result.analysisFailure) || result.stopped || lines.some((line) => line.startsWith('Could not refresh'));
        if (!hasError) lines.push('Review each draft before activating it.');
        ctx.message(lines.join('\n'), hasError);
      } finally {
        batchRunning = false;
        $('upload-button').disabled = false;
      }
    });
  });
  $('delete-course-button').addEventListener('click', (event) => ctx.action(event.currentTarget, async () => {
    const course = ctx.courses.find((item) => item.id === ctx.selectedCourse);
    if (!course) throw new Error('Select a course first.');
    await deleteItem('course', course);
  }));
  $('activate-version').addEventListener('click', (event) => ctx.action(event.currentTarget, async () => {
    if (!selectedVersion) throw new Error('Select a draft first.');
    if (!confirm('Activate this version? Existing active pages will be archived, and the new pages will start as not reviewed.')) return;
    const { error } = await ctx.client.rpc('revision_activate_version', { target_version: selectedVersion });
    if (error) throw error;
    selectedVersion = null;
    await ctx.refresh();
    ctx.message('Version activated. Review each new page before practicing.');
  }));
  $('practice-button').addEventListener('click', (event) => ctx.action(event.currentTarget, async () => openPractice()));
  $('generate-question').addEventListener('click', (event) => ctx.action(event.currentTarget, async () => {
    const pageId = $('practice-page').value;
    const type = $('practice-type').value;
    const result = await callAI(ctx.client, { action: 'question', page_id: pageId, question_type: type });
    showQuestion(result, pageId, type);
  }));
  $('answer-form').addEventListener('submit', (event) => {
    event.preventDefault();
    ctx.action(event.submitter, async () => {
      if (!question) throw new Error('Generate a question first.');
      const answer = question.options.length
        ? document.querySelector('input[name="answer-choice"]:checked')?.value
        : $('written-answer').value.trim();
      if (!answer) throw new Error('Enter an answer.');
      const currentPage = await ctx.client.from('revision_pages').select('active,completed,practice_reset_at').eq('id', questionPage).maybeSingle();
      if (currentPage.error) throw currentPage.error;
      if (!currentPage.data?.active || !currentPage.data.completed || currentPage.data.practice_reset_at !== questionReset)
        throw new Error('This page changed or is no longer reviewed. Generate a new question.');
      let score;
      let feedback;
      if (question.options.length) {
        score = answer === question.answer ? 1 : 0;
        feedback = `${score ? 'Correct.' : 'Not quite.'}\nCorrect answer: ${question.answer}\n${question.explanation}`;
      } else {
        const result = await callAI(ctx.client, { action: 'grade', page_id: questionPage, question: question.question, model_answer: question.answer, answer });
        score = result.score;
        feedback = `${result.feedback}\n\nModel answer: ${question.answer}\n\nAI marking can be imperfect.`;
      }
      const result = await ctx.client.from('revision_attempts').insert({
        owner_id: ctx.user.id, page_id: questionPage, question_type: questionType, question, answer, score, feedback
      });
      if (result.error) throw result.error;
      $('answer-feedback').textContent = `${Math.round(score * 100)}%\n${feedback}`;
      $('answer-feedback').hidden = false;
      $('answer-form').hidden = true;
      question = null;
      try { await schedule(questionPage, score); } catch (error) {
        await ctx.refresh();
        throw new Error(`Answer saved, but review scheduling failed: ${error.message}`);
      }
      await ctx.refresh();
    });
  });
  $('flashcard-button').addEventListener('click', (event) => ctx.action(event.currentTarget, async () => {
    showNextFlashcard();
    $('flashcard-dialog').showModal();
  }));
  $('ask-button').addEventListener('click', (event) => ctx.action(event.currentTarget, async () => {
    const available = activePages().filter((page) => page.completed);
    if (!available.length) throw new Error('Mark a knowledge page as reviewed before asking about it.');
    const select = $('ask-page');
    select.replaceChildren();
    for (const page of available) select.add(new Option(`${page.title} · ${page.source_name || 'Manual page'}`, page.id));
    $('ask-form').reset();
    $('ask-answer').hidden = true;
    $('ask-dialog').showModal();
  }));
  $('ask-form').addEventListener('submit', (event) => {
    event.preventDefault();
    ctx.action(event.submitter, async () => {
      const questionText = $('ask-question').value.trim();
      if (!questionText) throw new Error('Enter a question.');
      const result = await callAI(ctx.client, { action: 'ask', page_id: $('ask-page').value, question: questionText });
      $('ask-answer').textContent = result.answer;
      $('ask-answer').hidden = false;
    });
  });
  $('reveal-flashcard').addEventListener('click', () => {
    if (!flashcard) return;
    $('flashcard-answer').textContent = `${flashcard.content}${flashcard.chinese_explanation ? `\n\n中文解釋: ${flashcard.chinese_explanation}` : ''}`;
    $('flashcard-answer').hidden = false;
    $('flashcard-ratings').hidden = false;
  });
  document.querySelectorAll('[data-rating]').forEach((node) => node.addEventListener('click', () => ctx.action(node, async () => {
    if (!flashcard) throw new Error('No flashcard selected.');
    await schedule(flashcard.id, Number(node.dataset.rating));
    await ctx.refresh();
    showNextFlashcard();
  })));
  return {
    render,
    reset() {
      selectedVersion = null;
      question = null;
      flashcard = null;
      document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
    }
  };
}
