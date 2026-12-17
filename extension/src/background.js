import {
  renderNote,
  buildNoteFilename,
  buildXrefId,
  resolveBodyTokens,
  attachmentDir,
  relativeDir,
  assetName,
  normalizeImageLinks,
} from './lib/render.js';
import { getSettings } from './lib/settings.js';
import { marked } from './vendor/marked.esm.js';

const CONTENT_FILES = [
  'src/vendor/readability.js',
  'src/vendor/turndown.js',
  'src/vendor/turndown-plugin-gfm.js',
  'src/content/lib.js',
  'src/content/extract.js',
];

/* ------------------------------------------------------------------ service */

let hostCache = null;

const DEFAULT_SERVICE_URL = 'http://127.0.0.1:8787';

async function serviceCall(message, timeoutMs = 90_000) {
  const settings = await getSettings();
  const base = String(settings.serviceUrl || DEFAULT_SERVICE_URL).replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (settings.serviceToken) headers['X-Omni-Token'] = settings.serviceToken;
    const response = await fetch(`${base}/rpc`, {
      method: 'POST',
      headers,
      body: JSON.stringify(message),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Service replied HTTP ${response.status}`);
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || 'Service error');
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Service timed out');
    if (error instanceof TypeError) throw new Error(`Service not reachable at ${base}`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const HOST_CACHE_OK_TTL_MS = 10_000;
const HOST_CACHE_FAIL_TTL_MS = 2_000;

async function hostStatus(force = false) {
  const now = Date.now();
  if (!force && hostCache && now < hostCache.expiresAt) return hostCache;
  try {
    const response = await serviceCall({ op: 'ping' }, 4000);
    hostCache = {
      ok: true,
      reason: '',
      version: response.version,
      capabilities: response.capabilities || { ytDlp: false, ragManager: false, secretsLoaded: false },
      expiresAt: now + HOST_CACHE_OK_TTL_MS,
    };
  } catch (error) {
    hostCache = {
      ok: false,
      reason: error.message,
      capabilities: { ytDlp: false, ragManager: false, secretsLoaded: false },
      expiresAt: now + HOST_CACHE_FAIL_TTL_MS,
    };
  }
  return hostCache;
}

/* ------------------------------------------------------------------ tab io */

async function ensureContent(tabId) {
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { type: 'PING' });
    if (pong && pong.ok) return;
  } catch {
    /* not injected yet */
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
  await new Promise((resolve) => setTimeout(resolve, 150));
}

function sendToTab(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) return reject(new Error(err.message));
      if (!response) return reject(new Error('The page did not respond'));
      if (response.ok === false) return reject(new Error(response.error || 'Extraction failed'));
      if (response.clips !== undefined) return resolve(response.clips);
      if (response.clip !== undefined) return resolve(response.clip);
      return resolve(response);
    });
  });
}

const FETCH_JSON_ALLOWED_HOSTS = new Set([
  'api.fxtwitter.com',
  'www.reddit.com',
  'old.reddit.com',
  'reddit.com',
]);

async function fetchJson(url, headers) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid metadata URL');
  }
  if (parsed.protocol !== 'https:' || !FETCH_JSON_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Blocked metadata host: ${parsed.hostname}`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', ...(headers || {}) },
      signal: controller.signal,
      credentials: 'omit',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${new URL(url).host}`);
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Timed out fetching metadata');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ pipeline */

const buildCache = new Map();

async function setCachedBuild(tabId, built) {
  buildCache.set(tabId, built);
  if (chrome.storage?.session) {
    await chrome.storage.session.set({ [`build:${tabId}`]: built }).catch(() => {});
  }
}

async function getCachedBuild(tabId, expectedUrl) {
  let built = buildCache.get(tabId);
  if (!built && chrome.storage?.session) {
    const stored = await chrome.storage.session.get(`build:${tabId}`).catch(() => ({}));
    built = stored[`build:${tabId}`];
    if (built) buildCache.set(tabId, built);
  }
  if (built && expectedUrl && built.clip?.url && built.clip.url !== expectedUrl) {
    return null;
  }
  return built || null;
}

if (chrome.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    buildCache.delete(tabId);
    chrome.storage?.session?.remove(`build:${tabId}`).catch(() => {});
  });
}

function joinRel(...parts) {
  return parts
    .filter(Boolean)
    .map((part) => String(part).replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

function renderClipPackage(clip, settings, useLocalAssets) {
  const notePath = joinRel(settings.notesFolder, buildNoteFilename(clip, settings));
  const noteDir = notePath.includes('/') ? notePath.slice(0, notePath.lastIndexOf('/')) : '';
  const assetDir = attachmentDir(settings, notePath);

  const { body, assets } = resolveBodyTokens(clip, useLocalAssets, {
    embedStyle: settings.embedStyle,
    embedWidth: settings.embedWidth,
    relativePrefix: relativeDir(noteDir, assetDir),
  });

  const markdown = renderNote(clip, body, {
    includeId: settings.includeId,
    emitXrefId: settings.emitXrefId,
    includeSourceCallout: settings.includeSourceCallout,
    includeTranscriptTimestamps: settings.includeTranscriptTimestamps,
  });

  const archiveHtml = (clip.html || '').replace(/omniimg:(\d+)/g, (_match, index) => {
    const image = (clip.images || [])[Number(index)];
    return image ? `asset://${assetName(image.url)}` : '';
  });

  return {
    clip,
    markdown,
    notePath,
    assetDir,
    archiveHtml,
    assets,
    xrefId: buildXrefId(clip),
  };
}

async function buildNote(tab, options = {}) {
  if (!tab || !tab.id) throw new Error('No active tab');
  if (!/^https?:/i.test(tab.url || '')) {
    throw new Error('This page cannot be clipped. Open a normal website first.');
  }

  const settings = await getSettings();
  await ensureContent(tab.id);
  const clip = await sendToTab(tab.id, {
    type: 'EXTRACT',
    payload: { useFxTwitterMetadata: settings.useFxTwitterMetadata, ...options },
  });
  const host =
    settings.preferNativeHost && settings.vaultPath
      ? await hostStatus()
      : { ok: false, reason: 'not configured', capabilities: { ytDlp: false, ragManager: false, secretsLoaded: false } };
  const useLocalAssets = Boolean(host.ok && settings.vaultPath);

  let transcriptStatus = 'skipped';
  if (clip.media?.hasVideo && options.fetchTranscript !== false && settings.autoFetchNativeTranscript) {
    if (host.ok && clip.media.videoUrl) {
      try {
        const res = await serviceCall(
          {
            op: 'transcript',
            url: clip.media.videoUrl,
            languages: settings.transcriptLanguages,
            allowTier2: false,
            confirmQuota: false,
            maxMinutes: settings.whisperMaxMinutes,
          },
          55_000
        );
        if (res.status === 'ok') {
          clip.transcript = {
            tier: 1,
            provider: res.provider || 'yt-dlp-subs',
            language: res.language || '',
            isAutoGenerated: Boolean(res.isAutoGenerated),
            text: res.text || '',
            segments: res.segments || [],
          };
          if (res.durationSec && !clip.media.durationSec) clip.media.durationSec = res.durationSec;
          transcriptStatus = 'ok';
        } else {
          transcriptStatus = res.status || 'no_captions';
          if (res.status === 'no_captions') {
            clip.completeness.missing.push('No native subtitles found (Tier 2 Whisper available on demand)');
          } else if (res.reason) {
            clip.completeness.missing.push(res.reason);
          }
        }
      } catch (error) {
        transcriptStatus = 'error';
        clip.notes.push(`Transcript lookup failed (${error.message}).`);
      }
    } else if (!host.ok) {
      transcriptStatus = 'offline';
      clip.completeness.missing.push('Local service offline — native yt-dlp transcript unavailable');
    }
  }

  const rendered = renderClipPackage(clip, settings, useLocalAssets);

  let batchItems = null;
  if (Array.isArray(options.telegramPostIds) && options.telegramPostIds.length) {
    const clips = await sendToTab(tab.id, {
      type: 'EXTRACT_BATCH',
      payload: { telegramPostIds: options.telegramPostIds },
    });
    batchItems = (clips || []).map((itemClip) => {
      const pkg = renderClipPackage(itemClip, settings, useLocalAssets);
      return {
        notePath: pkg.notePath,
        markdown: pkg.markdown,
        assets: pkg.assets,
        assetFolder: pkg.assetDir,
        xrefId: pkg.xrefId,
        source: itemClip.source,
        canonicalUrl: itemClip.canonicalUrl || itemClip.url,
      };
    });
  }

  let existingNote = null;
  if (useLocalAssets) {
    try {
      const check = await serviceCall({ op: 'exists', vault: settings.vaultPath, notePath: rendered.notePath }, 4000);
      if (check.exists) existingNote = { mtime: check.mtime, size: check.size };
    } catch {
      /* non-fatal */
    }
  }

  const built = {
    ...rendered,
    hasHost: useLocalAssets,
    hostReason: host.reason || '',
    capabilities: host.capabilities || { ytDlp: false, ragManager: false, secretsLoaded: false },
    transcriptStatus,
    existingNote,
    batchItems,
    settings,
  };

  await setCachedBuild(tab.id, built);
  return built;
}

async function persist(notePath, markdown, assets, assetFolder, overwrite = false, ragMeta = null) {
  const settings = await getSettings();
  if (!settings.vaultPath) throw new Error('Set your vault path in Options before saving.');
  return serviceCall({
    op: 'save',
    vault: settings.vaultPath,
    notePath,
    content: markdown,
    assetFolder: assetFolder || attachmentDir(settings, notePath),
    overwrite: Boolean(overwrite),
    syncToRag: Boolean(settings.syncToRagOnSave),
    ragMeta,
    assets: (assets || []).map((asset) => ({ name: asset.name, url: asset.url })),
  });
}

/* --------------------------------------------------------------- full page */

const MAX_SINGLE_SHOT_HEIGHT = 16_000;
const MAX_STITCHED_HEIGHT = 48_000;
const TILE_HEIGHT = 8_000;

/**
 * Attach the DevTools protocol for one operation, then always detach. The
 * debugger is the only way to screenshot past the viewport and to print the
 * live page to PDF instead of re-rendering Markdown.
 */
const debuggerLocks = new Map();

async function withDebugger(tabId, fn) {
  const prev = debuggerLocks.get(tabId) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  debuggerLocks.set(tabId, chained);

  await prev;
  const target = { tabId };
  try {
    try {
      await chrome.debugger.attach(target, '1.3');
    } catch (error) {
      throw new Error(`Full-page capture could not attach the debugger: ${error.message}`);
    }
    try {
      return await fn(target);
    } finally {
      await chrome.debugger.detach(target).catch(() => {});
    }
  } finally {
    release();
    if (debuggerLocks.get(tabId) === chained) debuggerLocks.delete(tabId);
  }
}

async function captureFullPage(tabId, format = 'png', quality = 90) {
  return withDebugger(tabId, async (target) => {
    await chrome.debugger.sendCommand(target, 'Page.enable');
    const metrics = await chrome.debugger.sendCommand(target, 'Page.getLayoutMetrics');
    const size = metrics.cssContentSize || metrics.contentSize || { width: 1280, height: 900 };

    const width = Math.max(1, Math.ceil(size.width));
    const fullHeight = Math.max(1, Math.ceil(size.height));

    if (fullHeight <= MAX_SINGLE_SHOT_HEIGHT) {
      const shot = await chrome.debugger.sendCommand(target, 'Page.captureScreenshot', {
        format,
        quality: format === 'jpeg' ? quality : undefined,
        captureBeyondViewport: true,
        fromSurface: true,
        clip: { x: 0, y: 0, width, height: fullHeight, scale: 1 },
      });
      return {
        dataUrl: `data:image/${format};base64,${shot.data}`,
        width,
        height: fullHeight,
        fullHeight,
        truncated: false,
        format,
      };
    }

    const cappedHeight = Math.min(fullHeight, MAX_STITCHED_HEIGHT);
    const tiles = [];
    for (let y = 0; y < cappedHeight; y += TILE_HEIGHT) {
      const h = Math.min(TILE_HEIGHT, cappedHeight - y);
      const shot = await chrome.debugger.sendCommand(target, 'Page.captureScreenshot', {
        format,
        quality: format === 'jpeg' ? quality : undefined,
        captureBeyondViewport: true,
        fromSurface: true,
        clip: { x: 0, y, width, height: h, scale: 1 },
      });
      tiles.push({ y, height: h, dataUrl: `data:image/${format};base64,${shot.data}` });
    }

    return {
      tiles,
      width,
      height: cappedHeight,
      fullHeight,
      truncated: fullHeight > cappedHeight,
      format,
    };
  });
}

async function printPagePdf(tabId) {
  return withDebugger(tabId, async (target) => {
    await chrome.debugger.sendCommand(target, 'Page.enable');
    const result = await chrome.debugger.sendCommand(target, 'Page.printToPDF', {
      printBackground: true,
      preferCSSPageSize: false,
      paperWidth: 8.27,
      paperHeight: 11.69,
      marginTop: 0.55,
      marginBottom: 0.55,
      marginLeft: 0.5,
      marginRight: 0.5,
    });
    return { base64: result.data };
  });
}

/* ------------------------------------------------------------------- export */

const escapeHtml = (value) =>
  String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const PRINT_CSS = `
  :root { color-scheme: light; }
  body {
    margin: 0;
    font: 11.5pt/1.6 -apple-system, "Segoe UI", Roboto, Georgia, serif;
    color: #1b1f26;
  }
  article { max-width: 46em; }
  h1 { font-size: 20pt; line-height: 1.25; margin: 0 0 .6em; }
  h2 { font-size: 14pt; margin: 1.4em 0 .4em; }
  h3 { font-size: 12pt; margin: 1.2em 0 .3em; }
  p { margin: 0 0 .8em; }
  a { color: #1a4f8a; text-decoration: none; }
  img { max-width: 100%; height: auto; border-radius: 4px; margin: .4em 0; }
  blockquote {
    margin: .8em 0;
    padding: .5em .9em;
    border-left: 3px solid #d0a24a;
    background: #faf7f0;
    color: #3a3f47;
  }
  blockquote p:last-child { margin-bottom: 0; }
  code { font: 10pt ui-monospace, Consolas, monospace; background: #f3f4f6; padding: .1em .3em; border-radius: 3px; }
  pre { background: #f3f4f6; padding: .8em; border-radius: 6px; overflow-x: auto; }
  pre code { background: none; padding: 0; }
  hr { border: none; border-top: 1px solid #e2e5ea; margin: 1.4em 0; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #e2e5ea; padding: .4em .6em; text-align: left; }
  ul, ol { margin: 0 0 .8em 1.2em; padding: 0; }
`;

const ARCHIVE_CSP =
  "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline';";

/**
 * Strip executable markup from untrusted HTML before embedding into PDF or
 * standalone HTML archives. Pair with vendored DOMPurify if rich SVG/MathML
 * allowlisting is later required.
 */
function sanitizeHtml(html) {
  return String(html || '')
    .replace(/<(script|iframe|object|embed|form|base|meta|link|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|form|base|meta|link)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|action|formaction)\s*=\s*(["'])\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"']*\2/gi, '$1=$2#$2');
}

function renderPdfHtml(markdown) {
  const body = normalizeImageLinks(markdown);

  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${ARCHIVE_CSP}"><style>${PRINT_CSS}</style></head><body><article>${sanitizeHtml(
    marked.parse(body)
  )}</article></body></html>`;
}

/**
 * Standalone archive of the extracted article. Preferred source is the cleaned
 * HTML from the content script; Markdown is the fallback for posts. Image
 * references stay as `asset://name` so the service can inline them as data URIs.
 */
function renderArchiveHtml(built) {
  const clip = built.clip || {};
  const inner = built.archiveHtml
    ? built.archiveHtml
    : marked.parse(normalizeImageLinks(built.markdown));

  const meta = [clip.author && clip.author.name, clip.publishedAt && clip.publishedAt.slice(0, 10)]
    .filter(Boolean)
    .join(' · ');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${ARCHIVE_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(clip.title || 'Omni clip')}</title>
<meta name="omni-source" content="${escapeHtml(clip.source || 'article')}">
<meta name="omni-url" content="${escapeHtml(clip.url || '')}">
<meta name="omni-captured" content="${escapeHtml(clip.capturedAt || '')}">
<style>
  ${PRINT_CSS}
  body { margin: 0; background: #fff; }
  .omni-shell { max-width: 46em; margin: 0 auto; padding: 40px 24px 64px; }
  .omni-head { border-bottom: 1px solid #e2e5ea; padding-bottom: 14px; margin-bottom: 26px; }
  .omni-head h1 { margin: 0 0 6px; }
  .omni-head p { margin: 0; color: #5a6472; font-size: 10pt; }
  .omni-head a { color: #1a4f8a; }
  .omni-foot { margin-top: 40px; padding-top: 14px; border-top: 1px solid #e2e5ea; color: #5a6472; font-size: 9pt; }
</style>
</head>
<body>
<div class="omni-shell">
  <header class="omni-head">
    <h1>${escapeHtml(clip.title || 'Omni clip')}</h1>
    <p>${escapeHtml(meta)}${meta ? ' · ' : ''}<a href="${escapeHtml(clip.url || '#')}">${escapeHtml(
      clip.url || ''
    )}</a></p>
  </header>
  <article>${sanitizeHtml(inner)}</article>
  <footer class="omni-foot">Captured with Web Clipper Manager on ${escapeHtml(
    (clip.capturedAt || '').slice(0, 10) || 'unknown date'
  )}.</footer>
</div>
</body>
</html>
`;
}

/* ------------------------------------------------------------------- router */

async function handle(message) {
  switch (message.type) {
    case 'HOST_STATUS':
      return hostStatus(true);

    case 'FETCH_JSON': {
      const { url, headers } = message.payload || {};
      if (!url) throw new Error('Missing URL');
      return fetchJson(url, headers);
    }

    case 'BUILD': {
      const tab = message.payload?.tabId
        ? await chrome.tabs.get(message.payload.tabId)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      const built = await buildNote(tab, message.payload?.options || {});
      return {
        notePath: built.notePath,
        assetDir: built.assetDir,
        markdown: built.markdown,
        hasHost: built.hasHost,
        hostReason: built.hostReason,
        capabilities: built.capabilities,
        transcriptStatus: built.transcriptStatus,
        xrefId: built.xrefId,
        assets: built.assets,
        existingNote: built.existingNote,
        batchItems: built.batchItems,
        clip: {
          source: built.clip.source,
          kind: built.clip.kind,
          title: built.clip.title,
          url: built.clip.url,
          canonicalUrl: built.clip.canonicalUrl || built.clip.url,
          author: built.clip.author,
          publishedAt: built.clip.publishedAt,
          media: built.clip.media || null,
          transcript: built.clip.transcript || null,
          commentCandidates: built.clip.commentCandidates || [],
          extra: built.clip.extra || {},
          imageCount: (built.clip.images || []).length,
          completeness: built.clip.completeness,
        },
      };
    }

    case 'REBUILD_PREVIEW': {
      const { tabId, selectedCommentIds, includeTranscriptTimestamps } = message.payload || {};
      const resolvedTabId = tabId || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
      const built = await getCachedBuild(resolvedTabId);
      if (!built) throw new Error('No active capture to rebuild. Capture the page first.');

      const clip = { ...built.clip };
      if (Array.isArray(selectedCommentIds)) {
        const wanted = new Set(selectedCommentIds);
        clip.comments = (clip.commentCandidates || []).filter((c) => wanted.has(c.id));
      }
      const nextSettings = {
        ...built.settings,
        ...(typeof includeTranscriptTimestamps === 'boolean' ? { includeTranscriptTimestamps } : {}),
      };
      const rendered = renderClipPackage(clip, nextSettings, built.hasHost);
      await setCachedBuild(resolvedTabId, { ...built, ...rendered, settings: nextSettings });
      return {
        markdown: rendered.markdown,
        notePath: rendered.notePath,
        assets: rendered.assets,
        xrefId: rendered.xrefId,
      };
    }

    case 'TRANSCRIPT_TIER2': {
      const { tabId, url, language } = message.payload || {};
      const settings = await getSettings();
      if (!settings.allowTier2WhisperFallback) {
        throw new Error('Enable Tier 2 Groq Whisper fallback in Options before running it.');
      }
      const resolvedTabId = tabId || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
      const built = await getCachedBuild(resolvedTabId);
      const targetUrl = url || built?.clip?.media?.videoUrl || built?.clip?.canonicalUrl || built?.clip?.url;
      if (!targetUrl) throw new Error('No video URL available for Whisper transcription.');

      const res = await serviceCall(
        {
          op: 'transcript',
          url: targetUrl,
          languages: language || settings.transcriptLanguages,
          allowTier2: true,
          confirmQuota: true,
          maxMinutes: settings.whisperMaxMinutes,
        },
        185_000
      );
      if (res.status !== 'ok' || !res.text) {
        throw new Error(res.reason || 'Tier 2 Whisper transcription returned no text.');
      }

      if (built) {
        const clip = {
          ...built.clip,
          transcript: {
            tier: 2,
            provider: res.provider || 'rag-whisper-v3',
            language: res.language || '',
            isAutoGenerated: true,
            text: res.text,
            segments: res.segments || [],
          },
          completeness: {
            ...(built.clip.completeness || { score: 1, missing: [], notes: [] }),
            missing: ((built.clip.completeness && built.clip.completeness.missing) || []).filter(
              (m) => !/native subtitles/i.test(m)
            ),
          },
        };
        const rendered = renderClipPackage(clip, built.settings || settings, built.hasHost);
        await setCachedBuild(resolvedTabId, { ...built, ...rendered, transcriptStatus: 'ok' });
        return {
          transcript: clip.transcript,
          markdown: rendered.markdown,
          transcriptStatus: 'ok',
        };
      }

      return { transcript: res, markdown: '', transcriptStatus: 'ok' };
    }

    case 'START_COMMENT_PICKER': {
      const { tabId, source } = message.payload || {};
      const resolvedTabId = tabId || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
      if (!resolvedTabId) throw new Error('No active tab');
      await ensureContent(resolvedTabId);
      return sendToTab(resolvedTabId, { type: 'PICKER_START', payload: { source } });
    }

    case 'STOP_COMMENT_PICKER': {
      const { tabId } = message.payload || {};
      const resolvedTabId = tabId || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
      if (!resolvedTabId) throw new Error('No active tab');
      return sendToTab(resolvedTabId, { type: 'PICKER_STOP' });
    }

    case 'SAVE': {
      const { notePath, markdown, assets, assetFolder, overwrite, ragMeta } = message.payload || {};
      if (!notePath || typeof markdown !== 'string') throw new Error('Nothing to save');
      const result = await persist(notePath, markdown, assets, assetFolder, overwrite, ragMeta || null);
      return {
        notePath: result.notePath || notePath,
        assetsWritten: result.assetsWritten || 0,
        warnings: result.warnings || [],
        ragSync: result.ragSync || null,
      };
    }

    case 'SAVE_BATCH': {
      const items = Array.isArray(message.payload?.items) ? message.payload.items.slice(0, 25) : [];
      if (!items.length) throw new Error('No batch items to save');
      const results = [];
      const failures = [];
      for (const item of items) {
        if (!item?.notePath || typeof item.markdown !== 'string') {
          failures.push({ notePath: item?.notePath || '(unknown)', error: 'Invalid note item' });
          continue;
        }
        try {
          const ragMeta = item.xrefId ? { xrefId: item.xrefId } : null;
          const res = await persist(item.notePath, item.markdown, item.assets, item.assetFolder, item.overwrite, ragMeta);
          results.push({
            notePath: res.notePath || item.notePath,
            assetsWritten: res.assetsWritten || 0,
            warnings: res.warnings || [],
            ragSync: res.ragSync || null,
          });
        } catch (error) {
          failures.push({ notePath: item.notePath, error: error?.message || String(error) });
        }
      }
      return { savedCount: results.length, results, failures };
    }

    case 'PICK_FOLDER': {
      const { initial } = message.payload || {};
      const result = await serviceCall({ op: 'pickFolder', initial: initial || '' }, 180_000);
      return { path: result.path || '' };
    }

    case 'EXPORT_PDF': {
      const { markdown, notePath, assetFolder } = message.payload || {};
      if (typeof markdown !== 'string') throw new Error('Nothing to export');
      const settings = await getSettings();
      if (!settings.vaultPath) throw new Error('Set your vault path in Options first.');

      const outPath = (notePath || 'Clippings/clip.md').replace(/\.md$/i, '.pdf');
      const result = await serviceCall(
        {
          op: 'pdf',
          vault: settings.vaultPath,
          assetFolder: assetFolder || attachmentDir(settings, notePath || ''),
          outPath,
          html: renderPdfHtml(markdown),
        },
        180_000
      );
      return { pdfPath: result.pdfPath || outPath };
    }

    case 'EXPORT_IMAGE': {
      const { tabId, notePath: overridePath } = message.payload || {};
      const settings = await getSettings();
      const tab = tabId
        ? await chrome.tabs.get(tabId)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      const id = tab?.id;
      if (!id) throw new Error('No active tab');
      const format = settings.imageFormat === 'jpeg' ? 'jpeg' : 'png';
      const built = await getCachedBuild(id, tab.url);
      const filename = (overridePath || (built && built.notePath) || 'Clippings/clip.md')
        .split('/')
        .pop()
        .replace(/\.md$/i, `.${format === 'jpeg' ? 'jpg' : 'png'}`);

      try {
        const shot = await captureFullPage(id, format);
        return { ...shot, filename };
      } catch (error) {
        // Debugger blocked (DevTools open, or the user dismissed the banner):
        // a viewport screenshot is still better than nothing.
        const tab = await chrome.tabs.get(id);
        const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format });
        return { dataUrl, format, filename, fallback: true, reason: error.message };
      }
    }

    case 'EXPORT_PAGE_PDF': {
      const { tabId, notePath: overridePath } = message.payload || {};
      const settings = await getSettings();
      const tab = tabId
        ? await chrome.tabs.get(tabId)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      const id = tab?.id;
      if (!id) throw new Error('No active tab');
      const built = await getCachedBuild(id, tab.url);
      const base = (overridePath || (built && built.notePath) || 'Clippings/clip.md').replace(/\.md$/i, '');
      const filename = `${base.split('/').pop()}.pdf`;

      const { base64 } = await printPagePdf(id);

      if (settings.vaultPath && settings.preferNativeHost && (await hostStatus()).ok) {
        try {
          const result = await serviceCall(
            { op: 'saveBinary', vault: settings.vaultPath, outPath: `${base}.pdf`, base64 },
            120_000
          );
          return { pdfPath: result.path, filename, saved: true };
        } catch {
          /* fall through to download */
        }
      }

      return { base64, filename, saved: false };
    }

    case 'EXPORT_HTML': {
      const { tabId, markdown: editedMarkdown, notePath: overridePath } = message.payload || {};
      const settings = await getSettings();
      const tab = tabId
        ? await chrome.tabs.get(tabId)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      if (!tab) throw new Error('No active tab');

      const cached = (await getCachedBuild(tab.id, tab.url)) || (await buildNote(tab, {}));
      const isEdited = typeof editedMarkdown === 'string' && editedMarkdown !== cached.markdown;
      const built = isEdited ? { ...cached, markdown: editedMarkdown, archiveHtml: '' } : cached;
      const html = renderArchiveHtml(built);
      const outPath = (overridePath || built.notePath).replace(/\.md$/i, '.html');
      const filename = outPath.split('/').pop();

      if (settings.vaultPath && settings.preferNativeHost && (await hostStatus()).ok) {
        try {
          const result = await serviceCall(
            {
              op: 'saveHtml',
              vault: settings.vaultPath,
              outPath,
              html,
              assetFolder: built.assetDir,
              assets: (built.assets || []).map((asset) => ({ name: asset.name, url: asset.url })),
            },
            120_000
          );
          return { htmlPath: result.htmlPath || outPath, filename, saved: true };
        } catch {
          /* fall through to download */
        }
      }

      // Service offline: inline images directly from the background worker so the
      // downloaded HTML archive remains self-contained.
      const byName = new Map((built.assets || []).map((asset) => [asset.name, asset.url]));
      const inlined = new Map();
      let failedInline = 0;
      for (const [name, url] of byName.entries()) {
        try {
          const resp = await fetch(url, { credentials: 'omit' });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const buf = new Uint8Array(await resp.arrayBuffer());
          let bin = '';
          for (let i = 0; i < buf.length; i += 8192) {
            bin += String.fromCharCode(...buf.subarray(i, i + 8192));
          }
          const mime = resp.headers.get('content-type') || 'image/jpeg';
          inlined.set(name, `data:${mime.split(';')[0]};base64,${btoa(bin)}`);
        } catch {
          failedInline += 1;
          inlined.set(name, url);
        }
      }
      const portableHtml = html.replace(/asset:\/\/([^"'()\s<>]+)/g, (match, encoded) => {
        const key = decodeURIComponent(encoded);
        return inlined.get(key) || byName.get(key) || match;
      });

      return { html: portableHtml, filename, saved: false, remoteImages: failedInline > 0 };
    }

    default:
      throw new Error(`Unknown message type: ${message.type}`);
  }
}

const CONTENT_SCRIPT_OPS = new Set(['FETCH_JSON']);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!sender || sender.id !== chrome.runtime.id) {
    sendResponse({ ok: false, error: 'Unauthorized sender' });
    return false;
  }
  if (sender.tab && !CONTENT_SCRIPT_OPS.has(message?.type)) {
    sendResponse({ ok: false, error: `Operation not allowed from content script: ${message?.type}` });
    return false;
  }
  Promise.resolve()
    .then(() => handle(message))
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});

/* -------------------------------------------------------------- context menu */

async function runSilentClip(tab, options = {}) {
  try {
    const built = await buildNote(tab, options);
    const result = await persist(built.notePath, built.markdown, built.assets, built.assetDir);
    chrome.action.setBadgeBackgroundColor({ color: '#2e7d32', tabId: tab.id });
    chrome.action.setBadgeText({ text: '✓', tabId: tab.id });
    setTimeout(() => chrome.action.setBadgeText({ text: '', tabId: tab.id }).catch(() => {}), 4000);
    console.info('[Web Clipper Manager] saved', result.notePath || built.notePath);
  } catch (error) {
    chrome.action.setBadgeBackgroundColor({ color: '#c62828', tabId: tab.id });
    chrome.action.setBadgeText({ text: '!', tabId: tab.id });
    setTimeout(() => chrome.action.setBadgeText({ text: '', tabId: tab.id }).catch(() => {}), 6000);
    console.error('[Web Clipper Manager]', error);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'omni-clip',
      title: 'Clip page with Web Clipper Manager',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: 'omni-clip-selection',
      title: 'Clip selection with Web Clipper Manager',
      contexts: ['selection'],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  if (info.menuItemId === 'omni-clip') runSilentClip(tab, {});
  else if (info.menuItemId === 'omni-clip-selection') runSilentClip(tab, { mode: 'selection' });
});

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener(async (command) => {
    if (command !== 'quick-clip') return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab) runSilentClip(tab, {});
  });
}
