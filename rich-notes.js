/* Rich Notes Renderer (Safe KaTeX Math) & Zero-Cost Gemini/Antigravity JSON Import */

/**
 * Tokenizes plain text containing LaTeX math delimiters:
 * - Display: $$...$$ or \[...\]
 * - Inline: $...$ (non-empty, not starting/ending with space, avoiding "$100 " currency) or \(...\)
 */
export function tokenizeMath(input) {
  const text = String(input ?? '');
  if (!text) return [];
  const tokens = [];
  const pattern = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<![\\$])\$(?!\s)(?:\\.|[^$\\])+?(?<!\s)\$(?!\d))/g;
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('$$') && raw.endsWith('$$')) {
      tokens.push({ type: 'display', value: raw.slice(2, -2).trim() });
    } else if (raw.startsWith('\\[') && raw.endsWith('\\]')) {
      tokens.push({ type: 'display', value: raw.slice(2, -2).trim() });
    } else if (raw.startsWith('\\(') && raw.endsWith('\\)')) {
      tokens.push({ type: 'inline', value: raw.slice(2, -2).trim() });
    } else if (raw.startsWith('$') && raw.endsWith('$')) {
      tokens.push({ type: 'inline', value: raw.slice(1, -1).trim() });
    } else {
      tokens.push({ type: 'text', value: raw });
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return tokens;
}

/**
 * Safely renders prose + KaTeX math into a DOM element (zero innerHTML on untrusted text).
 */
export function renderRichText(container, text) {
  container.replaceChildren();
  const tokens = tokenizeMath(text);
  const katex = typeof window !== 'undefined' ? window.katex : null;
  for (const token of tokens) {
    if (token.type === 'text') {
      container.appendChild(document.createTextNode(token.value));
      continue;
    }
    const displayMode = token.type === 'display';
    const holder = document.createElement(displayMode ? 'div' : 'span');
    holder.className = displayMode ? 'math-block' : 'math-inline';
    if (katex && typeof katex.render === 'function') {
      try {
        katex.render(token.value, holder, { displayMode, throwOnError: false, strict: false });
      } catch (_) {
        holder.textContent = displayMode ? `$$${token.value}$$` : `$${token.value}$`;
      }
    } else {
      holder.textContent = displayMode ? `$$${token.value}$$` : `$${token.value}$`;
    }
    container.appendChild(holder);
  }
}

export function extractJsonString(raw) {
  const trimmed = String(raw || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) return trimmed.slice(first, last + 1);
  return trimmed;
}

export function buildStudyImportPrompt({ courseName = '', materialName = '' } = {}) {
  return [
    'You are creating structured university revision notes for Study Flow from the attached lecture PDF, slides, or photos.',
    courseName ? `Course: ${courseName}` : '',
    materialName ? `Material / Lecture: ${materialName}` : '',
    '',
    'Rules:',
    '- Process every meaningful study slide/page in original page order. Omit pure title covers, empty slides, agenda-only slides, or "Thank you / Questions?" slides (or set "skip": true).',
    '- Write concise, exam-ready English notes in "content" (use bullet points with "- " for key concepts, definitions, steps, and comparisons). Never invent facts not in the lecture.',
    '- Write clear Traditional Chinese explanations in "chinese_explanation" covering key terminology, core intuition, and easily confused concepts.',
    '- EQUATIONS: Write EVERY mathematical formula, equation, symbol, matrix, or Big-O notation in standard LaTeX: inline `$...$` and display `$$...$$` on its own line.',
    '- DIAGRAMS / PHOTOS: If a slide contains an important diagram, circuit, chart, table, or photo, set `"has_figure": true` and clearly explain the diagram components/flow in `"content"` so flashcards and quiz questions understand it.',
    '- Set `"source_page"` to the exact 1-indexed PDF page number so Study Flow can show the original slide image alongside the card.',
    '- Return ONLY valid JSON matching this exact schema (no extra commentary outside JSON):',
    '',
    '{"pages":[{"source_page":2,"title":"CPU Performance Equation","topic":"Performance","content":"- CPU execution time depends on instruction count, CPI, and clock cycle time.\\n$$\\\\text{CPU Time} = \\\\text{IC} \\\\times \\\\text{CPI} \\\\times T_{\\\\text{clk}}$$\\n- Lowering clock cycle time $T_{\\\\text{clk}}$ increases frequency $f = 1 / T_{\\\\text{clk}}$.","chinese_explanation":"CPU 執行時間由指令數（IC）、每指令平均時脈週期（CPI）與時脈週期時間相乘得出。","has_figure":false}]}'
  ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== '')).join('\n');
}

export function parseImportedNotes(raw) {
  let parsed;
  try {
    parsed = JSON.parse(extractJsonString(raw));
  } catch {
    throw new Error('Invalid JSON format. Copy the complete JSON output from Gemini Pro or Antigravity.');
  }
  const list = Array.isArray(parsed) ? parsed : parsed?.pages;
  if (!Array.isArray(list) || !list.length) {
    throw new Error('JSON must contain a non-empty "pages" array.');
  }
  const pages = [];
  const usedNumbers = new Set();
  for (let idx = 0; idx < list.length; idx++) {
    const item = list[idx];
    if (!item || typeof item !== 'object' || item.skip === true) continue;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 160) : '';
    const content = typeof item.content === 'string' ? item.content.trim().slice(0, 100000) : '';
    if (!title || !content) continue;
    const topic = typeof item.topic === 'string' ? item.topic.trim().slice(0, 120) : '';
    const chinese_explanation = typeof item.chinese_explanation === 'string'
      ? item.chinese_explanation.trim().slice(0, 100000) : '';
    const has_figure = Boolean(item.has_figure);
    const rawPage = item.source_page ?? item.number ?? item.page;
    let source_page = Number.isInteger(Number(rawPage)) && Number(rawPage) >= 1 && Number(rawPage) <= 100000
      ? Number(rawPage) : null;
    if (source_page !== null) {
      while (usedNumbers.has(source_page)) source_page++;
      usedNumbers.add(source_page);
    }
    pages.push({ source_page, title, topic, content, chinese_explanation, has_figure });
  }
  if (!pages.length) {
    throw new Error('No valid knowledge pages found in the JSON. Each page needs a title and content.');
  }
  if (pages.length > 200) {
    throw new Error('Too many pages in one import (maximum 200 pages). Split into two imports.');
  }
  return pages;
}
