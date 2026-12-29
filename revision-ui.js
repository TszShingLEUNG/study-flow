import { callAI } from './ai.js';
import { prepareBatch, processBatch } from './batch-upload.js';
import { analyzeVersion, openDocument, renderSourceSlide } from './documents.js';
import { deleteRevisionData } from './delete-data.js';
import { hongKongToday, nextReview } from './study.js';
import { buildStudyImportPrompt, parseImportedNotes, renderRichText } from './rich-notes.js';
import { t } from './i18n.js';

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
  let activeAbortController = null;
  const busyVersions = new Set();
  const downloadedVersionBlobs = new Map();

  const button = (text, handler, primary = false) => {
    const node = ctx.element('button', text, `button ${primary ? 'primary' : 'subtle'}`);
    node.type = 'button';
    node.addEventListener('click', () => ctx.action(node, handler));
    return node;
  };
  const activePages = () => ctx.pages.filter((p) => p.course_id === ctx.selectedCourse && p.active);

  function setUploadTab(tab) {
    const isFree = tab === 'free';
    $('upload-tab-free').classList.toggle('is-active', isFree);
    $('upload-tab-free').setAttribute('aria-selected', String(isFree));
    $('upload-tab-cloud').classList.toggle('is-active', !isFree);
    $('upload-tab-cloud').setAttribute('aria-selected', String(!isFree));
    $('free-import-form').hidden = !isFree;
    $('upload-form').hidden = isFree;
    if (isFree) refreshStudyPromptPreview();
  }

  function refreshStudyPromptPreview() {
    const course = ctx.courses.find((item) => item.id === ctx.selectedCourse);
    const materialName = $('free-material-name')?.value.trim() || '';
    const prompt = buildStudyImportPrompt({ courseName: course?.name || '', materialName });
    if ($('study-prompt-preview')) $('study-prompt-preview').value = prompt;
    return prompt;
  }

  function updateProgressCard(active, text = '', meta = null) {
    const card = $('analysis-progress-card');
    if (!card) return;
    card.hidden = !active;
    if (!active) return;
    $('analysis-progress-title').textContent = text || 'Analyzing…';
    if (meta && meta.total > 0) {
      const pct = Math.min(100, Math.round((meta.completed / meta.total) * 100));
      $('analysis-progress-bar').style.width = `${pct}%`;
      $('analysis-progress-meta').textContent =
        `${meta.completed} / ${meta.total} pages (${pct}%)${meta.failed ? ` · ${meta.failed} failed (skipped)` : ''}`;
    } else {
      $('analysis-progress-meta').textContent = '';
    }
  }

  async function download(version) {
    if (downloadedVersionBlobs.has(version.id)) return downloadedVersionBlobs.get(version.id);
    const { data, error } = await ctx.client.storage.from('revision-materials').download(version.file_path);
    if (error) throw error;
    if (downloadedVersionBlobs.size > 6) {
      const oldest = downloadedVersionBlobs.keys().next().value;
      downloadedVersionBlobs.delete(oldest);
    }
    downloadedVersionBlobs.set(version.id, data);
    return data;
  }

  async function loadSlideImage(versionId, pageNumber) {
    const version = ctx.versions.find((v) => v.id === versionId);
    if (!version) throw new Error('Original source file not found.');
    const blob = await download(version);
    return await renderSourceSlide(version.id, version.file_type, blob, pageNumber);
  }

  async function analyze(version, material, file, {
    onProgress = (progress, meta) => { ctx.message(progress); updateProgressCard(true, progress, meta); },
    batch = false,
    user = ctx.user,
    mode = 'smart'
  } = {}) {
    if (deleting) throw new Error('Wait for deletion to finish before analyzing.');
    if (busyVersions.has(version.id)) throw new Error('This version is already being analyzed.');
    busyVersions.add(version.id);
    const controller = new AbortController();
    activeAbortController = controller;
    updateProgressCard(true, `Analyzing ${material.name}…`, { completed: 0, total: version.page_count, failed: 0 });
    try {
      const outcome = await analyzeVersion({
        client: ctx.client, user, version, material, file, onProgress,
        mode, concurrency: 2, continueOnError: true, signal: controller.signal
      });
      if (!batch) {
        selectedVersion = version.id;
        await ctx.refresh();
        if (outcome?.failedPages?.length) {
          const list = outcome.failedPages.map((f) => `p.${f.number} (${f.error})`).join('; ');
          ctx.message(`Analysis finished with ${outcome.failedPages.length} skipped page(s): ${list}. You can click Resume analysis to retry failed pages, or activate the draft now.`, true);
        } else {
          ctx.message('Analysis complete. Review and edit the draft before activating it.');
        }
      }
      return outcome;
    } catch (error) {
      if (batch) throw new Error(`${error.message} Previously analyzed pages were saved; use Resume to continue.`);
      try { await ctx.refresh(); } catch (refreshError) {
        throw new Error(`${error.message} Could not refresh saved progress: ${refreshError.message}`);
      }
      throw new Error(`${error.message} Previously analyzed pages were saved; use Resume to continue.`);
    } finally {
      busyVersions.delete(version.id);
      if (activeAbortController === controller) activeAbortController = null;
      if (!batch) updateProgressCard(false);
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

  async function removePageImages(paths) {
    const clean = [...new Set((paths || []).filter((p) => typeof p === 'string' && p.startsWith(`${ctx.user.id}/page-images/`)))];
    for (let i = 0; i < clean.length; i += 100) {
      try { await ctx.client.storage.from('revision-materials').remove(clean.slice(i, i + 100)); } catch (_) {}
    }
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
      // Collect any attached per-page images before deleting DB rows
      const versionIds = new Set(ctx.versions
        .filter((v) => (kind === 'course' ? v.course_id === item.id : v.material_id === item.id))
        .map((v) => v.id));
      const attachedImagePaths = ctx.pages
        .filter((p) => (kind === 'course' ? p.course_id === item.id : versionIds.has(p.version_id)))
        .map((p) => p.image_path)
        .filter(Boolean);
      try {
        await deleteRevisionData(ctx.client, user.id, kind, item.id);
      } catch (error) {
        try { await ctx.refresh(); } catch (refreshError) {
          throw new Error(`${error.message} Could not refresh the workspace: ${refreshError.message}`);
        }
        throw error;
      }
      await removePageImages(attachedImagePaths);
      for (const vid of versionIds) downloadedVersionBlobs.delete(vid);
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
    if (!materials.length) list.append(ctx.element('div', 'No materials yet. Upload a PDF or import JSON from Gemini Pro / Antigravity.', 'empty card'));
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
            await analyze(version, material, file, { mode: $('upload-mode')?.value || 'smart' });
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
      const draftPages = ctx.pages.filter((page) => page.version_id === version.id).sort((a, b) => (a.source_page || 0) - (b.source_page || 0));
      $('draft-title').textContent = `${material?.name || 'Material'} · ${version.status} · ${draftPages.length}/${version.page_count} pages`;
      $('draft-instructions').textContent = version.status === 'draft'
        ? 'Check, edit, or delete unnecessary cover/blank pages before activating this version. Old versions and attempts are retained.'
        : 'This is a read-only archived version. Its practice history is shown below each page.';
      $('activate-version').hidden = version.status !== 'draft';
      $('activate-version').disabled = draftPages.length < 1;
      const container = $('draft-pages');
      container.replaceChildren();
      if (!draftPages.length) container.append(ctx.element('div', 'No pages analyzed yet. Resume analysis above.', 'empty card'));
      for (const page of draftPages) {
        const card = ctx.element('article', undefined, 'knowledge-card card');
        const h3 = ctx.element('h3', `${page.source_page ? `${page.source_page}. ` : ''}${page.title}`);
        card.append(h3, ctx.element('p', page.topic || 'No topic'));
        const contentNode = ctx.element('div', undefined, 'page-content');
        renderRichText(contentNode, page.content);
        card.append(contentNode);
        if (page.chinese_explanation) {
          const chinese = ctx.element('div', undefined, 'chinese-note');
          chinese.append(ctx.element('strong', t('chineseHeading')));
          const cnBody = ctx.element('div', undefined, 'page-content');
          renderRichText(cnBody, page.chinese_explanation);
          chinese.append(cnBody);
          card.append(chinese);
        }
        const mediaStrip = ctx.element('div', undefined, 'media-strip');
        card.append(mediaStrip);

        if (version.status === 'draft') {
          const controls = ctx.element('div', undefined, 'toolbar');
          controls.style.marginTop = '12px';
          if (page.source_page) {
            const slideBtn = button(t('viewSlideBtn', { n: page.source_page }), async () => {
              const existingImg = mediaStrip.querySelector('.slide-preview-img');
              if (existingImg) {
                existingImg.remove();
                slideBtn.textContent = t('viewSlideBtn', { n: page.source_page });
                return;
              }
              slideBtn.textContent = t('loadingSlide');
              const dataUrl = await loadSlideImage(version.id, page.source_page);
              const img = document.createElement('img');
              img.src = dataUrl;
              img.alt = `Slide ${page.source_page}`;
              img.className = 'media-card-img slide-preview-img';
              img.addEventListener('click', () => ctx.openLightbox?.(dataUrl, `${material?.name || 'Slide'} · p.${page.source_page}`));
              mediaStrip.append(img);
              slideBtn.textContent = t('hideSlideBtn');
            });
            controls.append(slideBtn);
          }
          controls.append(button('Edit draft', async () => ctx.openPage(page)));
          const delBtn = button(t('deleteDraftPage'), async () => {
            if (!confirm(`Delete draft page "${page.title}"?`)) return;
            const { error } = await ctx.client.from('revision_pages').delete().eq('id', page.id);
            if (error) throw error;
            if (page.image_path) await removePageImages([page.image_path]);
            await ctx.refresh();
          });
          delBtn.className = 'button danger';
          controls.append(delBtn);
          card.append(controls);
        } else {
          const history = ctx.attempts.filter((attempt) => attempt.page_id === page.id);
          card.append(ctx.element('p', `${history.length} saved practice attempts`));
          for (const attempt of history) {
            const p = ctx.element('div', undefined, 'page-content');
            renderRichText(p, `${Math.round(Number(attempt.score) * 100)}% · ${attempt.question.question}\nYour answer: ${attempt.answer}\n${attempt.feedback}`);
            card.append(p);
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
      const qNode = ctx.element('div', undefined, 'page-content');
      renderRichText(qNode, attempt.question.question);
      card.append(ctx.element('strong', `${Math.round(Number(attempt.score) * 100)}% · ${typeNames[attempt.question_type]}`), qNode);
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
      select.appendChild(option);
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
    const qHeading = ctx.element('h3');
    renderRichText(qHeading, data.question);
    area.replaceChildren(qHeading);
    if (data.options.length) {
      for (const option of data.options) {
        const label = ctx.element('label', undefined, 'question-choice');
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'answer-choice';
        input.value = option;
        input.required = true;
        const optSpan = document.createElement('span');
        renderRichText(optSpan, option);
        label.append(input, optSpan);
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
    renderRichText($('flashcard-prompt'), flashcard ? `Recall: ${flashcard.title}` : 'No flashcards are due today.');
    $('reveal-flashcard').hidden = !flashcard;
    $('flashcard-answer').hidden = true;
    $('flashcard-ratings').hidden = true;
  }

  $('upload-tab-free').addEventListener('click', () => setUploadTab('free'));
  $('upload-tab-cloud').addEventListener('click', () => setUploadTab('cloud'));
  $('free-material-name').addEventListener('input', refreshStudyPromptPreview);
  $('free-material-select').addEventListener('change', () => {
    const existing = ctx.materials.find((m) => m.id === $('free-material-select').value);
    if (existing) $('free-material-name').value = existing.name;
    refreshStudyPromptPreview();
  });

  $('copy-study-prompt-btn').addEventListener('click', async () => {
    const prompt = refreshStudyPromptPreview();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(prompt);
        ctx.message(t('promptCopied'));
        return;
      }
    } catch (_) {}
    const details = $('study-prompt-preview').closest('details');
    if (details) details.open = true;
    $('study-prompt-preview').select();
    ctx.message(t('promptSelectManual'));
  });

  $('cancel-analysis-button').addEventListener('click', () => {
    if (activeAbortController) {
      activeAbortController.abort();
      ctx.message('Stopping analysis after current step…');
    }
  });

  $('upload-button').addEventListener('click', () => {
    if (deleting) { ctx.message('Wait for deletion to finish.', true); return; }
    if (batchRunning) { ctx.message('A batch is already in progress.', true); return; }
    $('upload-form').reset();
    $('free-import-form').reset();
    $('free-activate-now').checked = true;
    const courseMaterials = ctx.materials.filter((item) => item.course_id === ctx.selectedCourse);
    for (const selectId of ['upload-material', 'free-material-select']) {
      const select = $(selectId);
      select.replaceChildren(new Option(t('newMaterialOpt'), ''));
      for (const material of courseMaterials) {
        select.add(new Option(material.name, material.id));
      }
    }
    setUploadTab('free');
    $('upload-dialog').showModal();
  });

  /* Free Zero-Cost Gemini Pro / Antigravity JSON Import Handler */
  $('free-import-form').addEventListener('submit', (event) => {
    event.preventDefault();
    ctx.action(event.submitter, async () => {
      if (deleting || batchRunning) throw new Error('Wait for the current upload or deletion to finish.');
      const user = ctx.user;
      const courseId = ctx.selectedCourse;
      if (!user || !courseId) throw new Error('Sign in and select a course first.');
      const materialName = $('free-material-name').value.trim();
      if (!materialName) throw new Error('Enter a material name.');
      const importedPages = parseImportedNotes($('free-json-input').value);
      const sourceFile = $('free-source-file').files?.[0] || null;
      const activateNow = $('free-activate-now').checked;
      const existingMaterialId = $('free-material-select').value;
      const existingMaterial = existingMaterialId
        ? ctx.materials.find((m) => m.id === existingMaterialId && m.course_id === courseId) : null;

      let versionId = null;
      let savedMaterialName = materialName;

      if (sourceFile) {
        if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(sourceFile.type)) {
          throw new Error('Attach a PDF, PNG, JPEG or WebP file.');
        }
        if (sourceFile.size > 15 * 1024 * 1024) throw new Error('Source file must be 15 MiB or smaller.');
        ctx.message(`Inspecting ${sourceFile.name}…`);
        const doc = await openDocument(sourceFile, sourceFile.type, { mode: 'text' });
        let pageCount;
        try { pageCount = doc.count; } finally { await doc.close(); }
        ctx.message(`Uploading original file (no AI cost)…`);
        const uploaded = await uploadSource({ file: sourceFile, name: materialName, pageCount }, user, courseId, existingMaterial);
        versionId = uploaded.version.id;
        savedMaterialName = uploaded.material.name;
      }

      const rows = importedPages.map((p) => ({
        owner_id: user.id,
        course_id: courseId,
        version_id: versionId,
        active: versionId ? false : true,
        completed: false,
        source_name: savedMaterialName,
        source_page: p.source_page,
        title: p.title,
        topic: p.topic,
        content: p.content,
        chinese_explanation: p.chinese_explanation,
        has_figure: Boolean(p.has_figure)
      }));

      const { error: insertErr } = await ctx.client.from('revision_pages').insert(rows);
      if (insertErr) throw insertErr;

      if (versionId && activateNow) {
        const { error: actErr } = await ctx.client.rpc('revision_activate_version', { target_version: versionId });
        if (actErr) throw actErr;
      } else if (versionId) {
        selectedVersion = versionId;
      }

      $('upload-dialog').close();
      await ctx.refresh();
      ctx.message(t('freeImportDone', { count: rows.length }));
    });
  });

  /* Cloud OpenRouter Analysis Handler */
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
      const mode = $('upload-mode').value || 'smart';
      batchRunning = true;
      $('upload-button').disabled = true;
      try {
        const items = await prepareBatch([...$('upload-file').files], {
          existingMaterial, customName: $('upload-name').value,
          inspect: async (file) => {
            ctx.message(`Checking ${file.name}…`);
            const document = await openDocument(file, file.type, { mode });
            try { return document.count; } finally { await document.close(); }
          }
        });
        const totalPages = items.reduce((sum, item) => sum + item.pageCount, 0);
        if (!confirm(`Upload ${items.length} file(s) to ${course.name} and analyze ${totalPages} page(s) in "${mode}" mode?\n\nOpenRouter requests may incur costs. Keep this page open.`)) { ctx.message('Upload cancelled.'); return; }
        if (ctx.user?.id !== user.id) throw new Error('Your session changed. Sign in again before uploading.');
        $('upload-dialog').close();
        const result = await processBatch(items, {
          isActive: () => ctx.user?.id === user.id,
          onProgress: (progress, meta) => { ctx.message(progress); updateProgressCard(true, progress, meta); },
          upload: (item) => uploadSource(item, user, courseId, existingMaterial),
          analyze: ({ item, saved }, onProgress) => analyze(saved.version, saved.material, item.file, { onProgress, batch: true, user, mode })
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
        updateProgressCard(false);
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
      renderRichText($('answer-feedback'), `${Math.round(score * 100)}%\n${feedback}`);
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
      renderRichText($('ask-answer'), result.answer);
      $('ask-answer').hidden = false;
    });
  });

  $('reveal-flashcard').addEventListener('click', () => {
    if (!flashcard) return;
    renderRichText($('flashcard-answer'), `${flashcard.content}${flashcard.chinese_explanation ? `\n\n中文解釋:\n${flashcard.chinese_explanation}` : ''}`);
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
    loadSlideImage,
    removePageImages,
    reset() {
      selectedVersion = null;
      question = null;
      flashcard = null;
      downloadedVersionBlobs.clear();
      updateProgressCard(false);
      document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
    }
  };
}
