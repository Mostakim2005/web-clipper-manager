import { send } from '../lib/rpc.js';
import { getSettings, setSettings } from '../lib/settings.js';
import { marked } from '../vendor/marked.esm.js';

const $ = (id) => document.getElementById(id);

const ui = {
  sourceBadge: $('sourceBadge'),
  pageTitle: $('pageTitle'),
  idle: $('idle'),
  loading: $('loading'),
  error: $('error'),
  preview: $('preview'),
  errorText: $('errorText'),
  hostHint: $('hostHint'),
  notePath: $('notePath'),
  markdown: $('markdown'),
  stats: $('stats'),
  saved: $('saved'),
};

const state = {
  tabId: null,
  notePath: '',
  assetDir: '',
  assets: [],
  hasHost: false,
  vaultPath: '',
  xrefId: '',
  source: 'article',
  capabilities: { ytDlp: false, ragManager: false, secretsLoaded: false },
  allowTier2WhisperFallback: false,
  commentCandidates: [],
};

const SOURCE_LABEL = {
  facebook: 'Facebook',
  twitter: 'Twitter / X',
  reddit: 'Reddit',
  youtube: 'YouTube',
  telegram: 'Telegram',
  article: 'Article',
};

function detectSource(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname;
    if (/(^|\.)facebook\.com$/i.test(host)) return 'facebook';
    if (/(^|\.)(twitter|x)\.com$/i.test(host)) return 'twitter';
    if (/(^|\.)reddit\.com$/i.test(host)) return 'reddit';
    if (/(^|\.)(youtube\.com|youtu\.be)$/i.test(host)) return 'youtube';
    if (/(^|\.)t\.me$/i.test(host) && /^\/s\//i.test(parsed.pathname)) return 'telegram';
  } catch {
    /* ignore */
  }
  return 'article';
}

function show(pane) {
  ['idle', 'loading', 'error', 'preview'].forEach((id) => {
    $(id).classList.toggle('hidden', id !== pane);
  });
}

function notice(message, warn = false) {
  ui.saved.classList.remove('hidden');
  ui.saved.classList.toggle('warn', warn);
  ui.saved.textContent = message;
}

function clearNotice() {
  ui.saved.classList.add('hidden');
  ui.saved.classList.remove('warn');
}

function setBusy(busy) {
  document.querySelectorAll('#preview .actions button').forEach((btn) => {
    btn.disabled = busy;
  });
}

function safeName(extension) {
  const raw = (ui.notePath.value.split('/').pop() || state.notePath.split('/').pop() || 'clip').replace(
    /\.md$/i,
    ''
  );
  return `${raw}${extension}`.replace(/[<>:"/\\|?*]/g, '-');
}

async function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  await chrome.downloads.download({ url, filename, saveAs: true });
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function downloadDataUrl(dataUrl, filename) {
  await downloadBlob(await (await fetch(dataUrl)).blob(), filename);
}

async function init() {
  const settings = await getSettings();
  state.vaultPath = settings.vaultPath || '';
  state.allowTier2WhisperFallback = Boolean(settings.allowTier2WhisperFallback);
  if ($('quickSave')) $('quickSave').checked = settings.quickSave !== false;
  if ($('timestampsToggle')) $('timestampsToggle').checked = Boolean(settings.includeTranscriptTimestamps);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  state.tabId = tab?.id ?? null;

  const source = detectSource(tab?.url || '');
  state.source = source;
  ui.sourceBadge.textContent = SOURCE_LABEL[source];
  ui.pageTitle.textContent = tab?.title || '';

  try {
    const host = await send('HOST_STATUS');
    const usable = Boolean(host?.ok);
    state.capabilities = host?.capabilities || state.capabilities;
    ui.hostHint.classList.toggle('hidden', usable);
    $('reconnectBtn')?.classList.toggle('hidden', usable);
    if (!usable) {
      ui.hostHint.classList.add('warn');
      ui.hostHint.textContent =
        'Local service not detected. You can still preview and download Markdown, HTML, images and page PDFs, but vault writes and image downloads need it. Start it with local-service\\start.cmd.';
    }
  } catch {
    /* non-fatal */
  }
}

function selectedCommentIdsFromDom() {
  return [...document.querySelectorAll('#commentsList input[type="checkbox"]:checked')].map((el) => el.value);
}

function updateCommentsSummary() {
  const total = state.commentCandidates.length;
  const count = selectedCommentIdsFromDom().length;
  $('commentsSummary').textContent = total
    ? `Comments (${count} of ${total} selected)`
    : 'Comments (pick on page)';
}

function renderCommentsPanel(clip) {
  const panel = $('commentsPanel');
  const list = $('commentsList');
  const canPickComments = ['reddit', 'facebook', 'youtube'].includes(clip.source);
  state.commentCandidates = Array.isArray(clip.commentCandidates) ? clip.commentCandidates : [];

  if (!canPickComments) {
    panel.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  panel.classList.remove('hidden');
  list.innerHTML = '';
  for (const item of state.commentCandidates) {
    const label = document.createElement('label');
    label.className = 'check-item';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = item.id;
    input.checked = Boolean(item.selected);
    input.addEventListener('change', () => rebuildPreview());
    const text = document.createElement('span');
    const prefix = item.handle || item.author || 'Comment';
    const snippet = String(item.body || '').replace(/\s+/g, ' ').slice(0, 110);
    text.textContent = `${prefix}: ${snippet}`;
    label.append(input, text);
    list.appendChild(label);
  }
  updateCommentsSummary();
}

function renderTranscriptPanel(result) {
  const panel = $('transcriptPanel');
  const statusEl = $('transcriptStatus');
  const whisperBtn = $('whisperBtn');
  const clip = result.clip || {};

  if (!clip.media?.hasVideo && !clip.transcript) {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');
  const ts = result.transcriptStatus || 'skipped';
  if (clip.transcript) {
    const tierText = clip.transcript.tier === 2 ? 'Tier 2 · Groq Whisper v3' : 'Tier 1 · Native captions';
    statusEl.textContent = clip.transcript.language ? `${tierText} (${clip.transcript.language})` : tierText;
    whisperBtn.classList.add('hidden');
  } else if (ts === 'no_captions') {
    statusEl.textContent = 'No native subtitles found.';
    whisperBtn.classList.remove('hidden');
    whisperBtn.dataset.armed = '';
    whisperBtn.textContent = 'Transcribe via Groq Whisper (Tier 2)';
    const ragOk = Boolean((result.capabilities || state.capabilities)?.ragManager);
    whisperBtn.disabled = !state.allowTier2WhisperFallback || !ragOk;
    if (!state.allowTier2WhisperFallback) {
      whisperBtn.title = 'Enable Tier 2 Whisper fallback in Options first';
    } else if (!ragOk) {
      whisperBtn.title = 'RAG Manager (:27130) is offline';
    } else {
      whisperBtn.title = 'Last-resort transcription via RAG Manager Groq Whisper v3';
    }
  } else if (ts === 'offline') {
    statusEl.textContent = 'Local service offline — captions skipped.';
    whisperBtn.classList.add('hidden');
  } else {
    statusEl.textContent = `Transcript: ${ts}`;
    whisperBtn.classList.add('hidden');
  }
}

function renderTelegramBatchPanel(clip) {
  const panel = $('telegramBatchPanel');
  const list = $('telegramList');
  const messages = clip.extra?.telegramMessages;

  if (clip.source !== 'telegram' || !Array.isArray(messages) || messages.length <= 1) {
    panel.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  panel.classList.remove('hidden');
  $('telegramSummary').textContent = `Telegram messages (${messages.length} loaded)`;
  list.innerHTML = '';
  for (const msg of messages) {
    const label = document.createElement('label');
    label.className = 'check-item';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = msg.id;
    input.checked = msg.id === clip.extra?.telegramPostId;
    const text = document.createElement('span');
    text.textContent = `${msg.id}: ${msg.preview}`;
    label.append(input, text);
    list.appendChild(label);
  }
}

async function rebuildPreview() {
  updateCommentsSummary();
  try {
    const res = await send('REBUILD_PREVIEW', {
      tabId: state.tabId,
      selectedCommentIds: selectedCommentIdsFromDom(),
      includeTranscriptTimestamps: Boolean($('timestampsToggle')?.checked),
    });
    ui.markdown.value = res.markdown;
    if (!$('renderedPreview').classList.contains('hidden')) setPreviewMode(true);
  } catch (error) {
    notice(`Preview update failed: ${error.message}`, true);
  }
}

async function capture() {
  show('loading');
  try {
    const result = await send('BUILD', { tabId: state.tabId, options: {} });
    state.notePath = result.notePath;
    state.assetDir = result.assetDir || '';
    state.assets = result.assets || [];
    state.hasHost = Boolean(result.hasHost);
    state.xrefId = result.xrefId || '';
    if (result.capabilities) state.capabilities = result.capabilities;

    ui.notePath.value = result.notePath;
    ui.markdown.value = result.markdown;

    const clip = result.clip || {};
    state.source = clip.source || state.source;
    const bits = [
      SOURCE_LABEL[clip.source] || clip.source,
      `${(clip.imageCount ?? 0)} image(s)`,
      `${result.markdown.length.toLocaleString()} chars`,
    ];
    if (clip.completeness && clip.completeness.missing?.length) {
      bits.push(`${clip.completeness.missing.length} warning(s)`);
    }
    bits.push(`assets → ${state.assetDir || '.'}`);
    ui.stats.textContent = bits.join('  ·  ');

    renderTranscriptPanel(result);
    renderCommentsPanel(clip);
    renderTelegramBatchPanel(clip);

    const dupEl = $('duplicateBanner');
    if (dupEl) {
      if (result.existingNote) {
        const day = (result.existingNote.mtime || '').slice(0, 10) || 'previously';
        $('duplicateText').textContent = `Note already exists (modified ${day}) — saving will back up the old file.`;
        dupEl.classList.remove('hidden');
      } else {
        dupEl.classList.add('hidden');
      }
      if ($('overwriteToggle')) $('overwriteToggle').checked = false;
    }

    if (!state.hasHost) {
      notice('Preview only — local service unavailable, so the note has not been written to your vault.', true);
    } else {
      clearNotice();
    }

    show('preview');
  } catch (error) {
    ui.errorText.textContent = error.message;
    show('error');
  }
}

async function pickFolder() {
  if (!state.vaultPath) {
    notice('Set your vault path in Options first.', true);
    return;
  }
  try {
    const result = await send('PICK_FOLDER', { initial: state.vaultPath });
    if (!result || !result.path) return;
    const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '');
    const root = norm(state.vaultPath);
    const picked = norm(result.path);
    let rel = '';
    if (picked.toLowerCase() === root.toLowerCase()) rel = '';
    else if (picked.toLowerCase().startsWith(`${root.toLowerCase()}/`)) rel = picked.slice(root.length + 1);
    else {
      notice(`Picked folder must be inside ${state.vaultPath}.`, true);
      return;
    }
    const file = (ui.notePath.value.split('/').pop() || state.notePath.split('/').pop() || 'clip.md').trim();
    ui.notePath.value = rel ? `${rel}/${file}` : file;
    notice(`Destination set → ${rel || '(vault root)'}`);
  } catch (error) {
    notice(`Folder picker failed: ${error.message}`, true);
  }
}

async function save() {
  if ($('quickSave') && !$('quickSave').checked && ui.notePath.value.trim() === state.notePath && state.vaultPath) {
    await pickFolder();
  }
  setBusy(true);
  try {
    const result = await send('SAVE', {
      notePath: ui.notePath.value.trim() || state.notePath,
      markdown: ui.markdown.value,
      assets: state.assets,
      assetFolder: state.assetDir,
      overwrite: Boolean($('overwriteToggle')?.checked),
      ragMeta: state.xrefId ? { xrefId: state.xrefId } : null,
    });
    const ragBit = result.ragSync?.status === 'synced' ? ' · RAG indexed' : '';
    notice(
      `Saved → ${result.notePath}${result.assetsWritten ? ` · ${result.assetsWritten} image(s) saved` : ''}${ragBit}`
    );
  } catch (error) {
    notice(`Save failed: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

async function download() {
  try {
    await downloadBlob(
      new Blob([ui.markdown.value], { type: 'text/markdown;charset=utf-8' }),
      safeName('.md')
    );
    notice('Downloaded Markdown file.');
  } catch (error) {
    if (!/cancel/i.test(error?.message || '')) {
      notice(`Download failed: ${error.message}`, true);
    }
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(ui.markdown.value);
    notice('Markdown copied to clipboard.');
  } catch (error) {
    notice(`Copy failed: ${error.message}`, true);
  }
}

async function exportPdf() {
  setBusy(true);
  notice('Rendering note PDF…');
  try {
    const result = await send('EXPORT_PDF', {
      markdown: ui.markdown.value,
      notePath: ui.notePath.value.trim() || state.notePath,
      assetFolder: state.assetDir,
    });
    notice(`PDF written → ${result.pdfPath}`);
  } catch (error) {
    notice(`PDF failed: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

async function exportPagePdf() {
  setBusy(true);
  notice('Printing the live page…');
  try {
    const result = await send('EXPORT_PAGE_PDF', { tabId: state.tabId, notePath: ui.notePath.value.trim() || state.notePath });
    if (result.saved) {
      notice(`Page PDF written → ${result.pdfPath}`);
    } else {
      await downloadDataUrl(
        `data:application/pdf;base64,${result.base64}`,
        result.filename || safeName('.pdf')
      );
      notice('Page PDF downloaded.');
    }
  } catch (error) {
    notice(`Page PDF failed: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

async function exportImage() {
  setBusy(true);
  notice('Capturing the full page…');
  try {
    const result = await send('EXPORT_IMAGE', { tabId: state.tabId, notePath: ui.notePath.value.trim() || state.notePath });
    if (Array.isArray(result.tiles) && result.tiles.length) {
      const canvas = document.createElement('canvas');
      canvas.width = result.width;
      canvas.height = result.height;
      const ctx = canvas.getContext('2d');
      for (const tile of result.tiles) {
        const img = new Image();
        img.src = tile.dataUrl;
        await img.decode();
        ctx.drawImage(img, 0, tile.y);
      }
      const mime = result.format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.92));
      await downloadBlob(blob, result.filename || safeName(result.format === 'jpeg' ? '.jpg' : '.png'));
    } else {
      await downloadDataUrl(result.dataUrl, result.filename || safeName('.png'));
    }

    if (result.fallback) {
      notice(`Viewport screenshot only — full-page capture failed: ${result.reason}`, true);
    } else if (result.truncated) {
      notice(
        `Screenshot saved (${result.width}×${result.height}, cut from ${result.fullHeight}px). The page exceeded the capture limit.`,
        true
      );
    } else {
      notice(`Screenshot saved (${result.width}×${result.height}).`);
    }
  } catch (error) {
    notice(`Screenshot failed: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

async function exportHtml() {
  setBusy(true);
  notice('Building HTML archive…');
  try {
    const result = await send('EXPORT_HTML', { tabId: state.tabId, markdown: ui.markdown.value, notePath: ui.notePath.value.trim() || state.notePath });
    if (result.saved) {
      notice(`HTML archive written → ${result.htmlPath}`);
    } else {
      await downloadBlob(
        new Blob([result.html], { type: 'text/html;charset=utf-8' }),
        result.filename || safeName('.html')
      );
      notice(
        result.remoteImages
          ? 'HTML archive downloaded. Images load from their original URLs (start the service to inline them).'
          : 'HTML archive downloaded (images inlined).',
        Boolean(result.remoteImages)
      );
    }
  } catch (error) {
    notice(`HTML failed: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

$('capture').addEventListener('click', capture);
$('retry').addEventListener('click', capture);
$('save').addEventListener('click', save);
$('download').addEventListener('click', download);
$('pdf').addEventListener('click', exportPdf);
$('pagePdf').addEventListener('click', exportPagePdf);
$('img').addEventListener('click', exportImage);
$('html').addEventListener('click', exportHtml);
$('copy').addEventListener('click', copy);
$('pickFolder').addEventListener('click', pickFolder);
$('quickSave').addEventListener('change', (e) => setSettings({ quickSave: e.target.checked }));
$('timestampsToggle').addEventListener('change', () => rebuildPreview());
$('commentsTop5').addEventListener('click', () => {
  [...document.querySelectorAll('#commentsList input[type="checkbox"]')].forEach((el, idx) => {
    el.checked = idx < 5;
  });
  rebuildPreview();
});
$('commentsNone').addEventListener('click', () => {
  [...document.querySelectorAll('#commentsList input[type="checkbox"]')].forEach((el) => {
    el.checked = false;
  });
  rebuildPreview();
});
$('pickCommentsBtn').addEventListener('click', async () => {
  try {
    await send('START_COMMENT_PICKER', { tabId: state.tabId, source: state.source });
    notice('Click comments on the page, then click Capture again (or press Esc).');
  } catch (error) {
    notice(`Comment picker failed: ${error.message}`, true);
  }
});
$('whisperBtn').addEventListener('click', async () => {
  const btn = $('whisperBtn');
  if (btn.dataset.armed !== '1') {
    btn.dataset.armed = '1';
    btn.textContent = 'Click again to confirm Groq Whisper (uses quota)';
    return;
  }
  setBusy(true);
  btn.disabled = true;
  notice('Transcribing audio via RAG Manager Groq Whisper v3…');
  try {
    const res = await send('TRANSCRIPT_TIER2', { tabId: state.tabId });
    ui.markdown.value = res.markdown;
    if (!$('renderedPreview').classList.contains('hidden')) setPreviewMode(true);
    renderTranscriptPanel({
      transcriptStatus: 'ok',
      clip: { media: { hasVideo: true }, transcript: res.transcript },
    });
    notice('Tier 2 Groq Whisper transcript added to preview.');
  } catch (error) {
    btn.dataset.armed = '';
    btn.textContent = 'Transcribe via Groq Whisper (Tier 2)';
    btn.disabled = false;
    notice(`Whisper failed: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
});
$('saveBatchBtn').addEventListener('click', async () => {
  const selectedIds = [...document.querySelectorAll('#telegramList input[type="checkbox"]:checked')].map(
    (el) => el.value
  );
  if (!selectedIds.length) {
    notice('Select at least one Telegram message first.', true);
    return;
  }
  setBusy(true);
  notice(`Saving ${selectedIds.length} Telegram message(s) as separate notes…`);
  try {
    const built = await send('BUILD', { tabId: state.tabId, options: { telegramPostIds: selectedIds } });
    const res = await send('SAVE_BATCH', { items: built.batchItems || [] });
    const warn = res.failures?.length ? ` (${res.failures.length} failed)` : '';
    notice(`Batch saved ${res.savedCount} note(s)${warn}.`, Boolean(res.failures?.length));
  } catch (error) {
    notice(`Batch save failed: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
});
function setPreviewMode(rendered) {
  $('viewRaw').classList.toggle('active', !rendered);
  $('viewRendered').classList.toggle('active', rendered);
  ui.markdown.classList.toggle('hidden', rendered);
  const box = $('renderedPreview');
  box.classList.toggle('hidden', !rendered);
  if (rendered) {
    const byName = new Map((state.assets || []).map((a) => [a.name, a.url]));
    const body = ui.markdown.value
      .replace(/^---\n[\s\S]*?\n---\n/, '')
      .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, name) => `![${name}](${byName.get(name) || name})`);
    const rawHtml = marked.parse(body);
    const clean = rawHtml
      .replace(/<(script|iframe|object|embed|form|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    box.innerHTML = clean;
  }
}

$('viewRaw').addEventListener('click', () => setPreviewMode(false));
$('viewRendered').addEventListener('click', () => setPreviewMode(true));
$('reconnectBtn').addEventListener('click', () => init());
$('sidePanelBtn').addEventListener('click', async () => {
  try {
    const win = await chrome.windows.getCurrent();
    if (chrome.sidePanel?.open && win?.id) {
      await chrome.sidePanel.open({ windowId: win.id });
      window.close();
    }
  } catch (error) {
    notice(`Side panel unavailable: ${error.message}`, true);
  }
});
$('options').addEventListener('click', () => chrome.runtime.openOptionsPage());

init();
