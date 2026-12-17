/* Rendering: Clip → Obsidian-flavoured Markdown.
 * Pure functions, no DOM, no chrome APIs. Safe to unit test in Node.
 */

const YAML_RESERVED = /^(true|false|null|yes|no|on|off|~|[+-]?(\.inf|inf|infinity|\.nan|nan))$/i;
const YAML_SAFE = /^[A-Za-z0-9_][A-Za-z0-9_./@+-]*$/;
const YAML_NUMBERISH = /^([+-]?\d+(\.\d+)?(e[+-]?\d+)?|0x[0-9a-f]+|0o[0-7]+)$/i;
const ILLEGAL_FILENAME = /[<>:"/\\|?*#^\[\]\u0000-\u001f]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export function yamlScalar(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return Number.isFinite(value) || typeof value === 'boolean' ? String(value) : null;
  }
  const text = String(value).trim();
  if (!text) return null;
  if (YAML_SAFE.test(text) && !YAML_RESERVED.test(text) && !YAML_NUMBERISH.test(text)) return text;
  // JSON.stringify produces a valid YAML double-quoted scalar.
  return JSON.stringify(text);
}

/** Deterministic 32-bit FNV-1a, base36. Used for stable attachment names. */
export function hash32(input) {
  let hash = 0x811c9dc5;
  const text = String(input);
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function shortHash(input, length = 8) {
  return hash32(input).padStart(6, '0').slice(0, length);
}

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'svg']);

export function assetExtension(url) {
  try {
    const path = new URL(url).pathname;
    const match = path.match(/\.([a-z0-9]{2,5})$/i);
    if (match && IMAGE_EXTENSIONS.has(match[1].toLowerCase())) return match[1].toLowerCase();
    const format = new URL(url).searchParams.get('format');
    if (format && IMAGE_EXTENSIONS.has(format.toLowerCase())) return format.toLowerCase();
  } catch {
    /* fall through */
  }
  return 'jpg';
}

/** Content-addressed, collision-free, Obsidian-resolvable attachment name. */
export function assetName(url) {
  return `omni-${shortHash(url)}.${assetExtension(url)}`;
}

export function sanitizeFilename(name, maxLength = 90) {
  let out = String(name || '')
    .replace(ILLEGAL_FILENAME, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();

  if (!out) out = 'Untitled';
  if (WINDOWS_RESERVED.test(out)) out = `${out} note`;
  if (out.length > maxLength) {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      let acc = '';
      for (const { segment } of seg.segment(out)) {
        if (acc.length + segment.length > maxLength) break;
        acc += segment;
      }
      out = acc.trim();
    } else {
      out = out.slice(0, maxLength).trim();
    }
  }
  return out || 'Untitled';
}

export function formatDateTokens(clip) {
  const iso = clip.capturedAt || new Date().toISOString();
  const date = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return {
    date: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
    time: `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`,
    datetime: iso.replace(/\.\d{3}Z$/, 'Z'),
  };
}

export function buildNoteFilename(clip, settings = {}) {
  const template = settings.filenameTemplate || '{{date}} {{title}}';
  const tokens = formatDateTokens(clip);
  const filled = template
    .replace(/\{\{date\}\}/g, tokens.date)
    .replace(/\{\{time\}\}/g, tokens.time)
    .replace(/\{\{title\}\}/g, clip.title || 'Untitled')
    .replace(/\{\{source\}\}/g, clip.source || 'clip')
    .replace(/\{\{author\}\}/g, (clip.author && clip.author.name) || 'unknown');

  const base = sanitizeFilename(filled, 90);
  return base.toLowerCase().endsWith('.md') ? base : `${base}.md`;
}

/**
 * Swap `@@IMG:n@@` tokens for either local embeds (service available)
 * or remote image links (fallback, no vault access).
 */
export function resolveBodyTokens(clip, useLocalAssets, options = {}) {
  const style = options.embedStyle || 'wikilink';
  const width = Number(options.embedWidth) || 0;
  const relativePrefix = options.relativePrefix || '';
  let body = clip.body || '';
  const assets = [];
  const seen = new Set();

  const embed = (name, alt) => {
    if (style === 'markdown') {
      const target = relativePrefix ? `${relativePrefix}${name}` : name;
      return `![${alt || ''}](${target})`;
    }
    // Obsidian wikilink embed: ![[file.jpg]] or ![[file.jpg|300]]
    return width > 0 ? `![[${name}|${width}]]` : `![[${name}]]`;
  };

  (clip.images || []).forEach((image, index) => {
    const token = `@@IMG:${index}@@`;
    if (!body.includes(token)) return;

    if (useLocalAssets && image.url) {
      const name = assetName(image.url);
      if (!seen.has(name)) {
        seen.add(name);
        assets.push({ name, url: image.url, alt: image.alt || '', role: image.role || 'image' });
      }
      body = body.split(token).join(embed(name, image.alt));
    } else if (image.url) {
      body = body.split(token).join(`![${image.alt || ''}](${image.url})`);
    } else {
      body = body.split(token).join('');
    }
  });

  // Any orphan token means the adapter miscounted; drop it rather than leak syntax.
  body = body.replace(/@@IMG:\d+@@/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return { body, assets };
}

/**
 * Stable identity for a clip. Same URL ⇒ same ID, which gives dedupe for free
 * and lets notes be linked from anywhere without path dependencies.
 */
export function clipId(clip) {
  const basis = clip.canonicalUrl || clip.url || `${clip.source}:${clip.title}`;
  return `omni-${shortHash(basis, 10)}`;
}

const cleanXrefToken = (value) =>
  String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '');

/**
 * Deterministic, language-agnostic cross-reference ID for Pentagram / RAG Manager.
 * Preserves `omni-<hash>` as fallback while emitting human-readable site IDs
 * (`xref_yt_<id>`, `xref_x_<id>`, etc.) that Python services can also derive from URLs.
 */
export function buildXrefId(clip) {
  const rawUrl = clip?.canonicalUrl || clip?.url || '';
  const entityId = cleanXrefToken(clip?.media?.entityId);
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;

    if (clip?.source === 'youtube' || /(^|\.)(youtube\.com|youtu\.be)$/i.test(host)) {
      let ytId = entityId;
      if (!ytId) {
        if (/(^|\.)youtu\.be$/i.test(host)) {
          ytId = cleanXrefToken(path.split('/').filter(Boolean)[0]);
        } else if (path === '/watch') {
          ytId = cleanXrefToken(parsed.searchParams.get('v'));
        } else {
          const match = path.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/i);
          if (match) ytId = cleanXrefToken(match[1]);
        }
      }
      if (ytId) return `xref_yt_${ytId}`;
    }

    if (clip?.source === 'twitter' || /(^|\.)(twitter|x)\.com$/i.test(host)) {
      const match = path.match(/\/status(?:es)?\/(\d+)/i);
      const id = entityId || cleanXrefToken(match && match[1]);
      if (id) return `xref_x_${id}`;
    }

    if (clip?.source === 'reddit' || /(^|\.)reddit\.com$/i.test(host)) {
      const match = path.match(/\/comments\/([A-Za-z0-9]+)/i);
      const id = entityId || cleanXrefToken(match && match[1]);
      if (id) return `xref_reddit_${id}`;
    }

    if (clip?.source === 'telegram' || /(^|\.)t\.me$/i.test(host)) {
      const match = path.match(/^\/(?:s\/)?([^/]+)\/(\d+)/i);
      if (match) return `xref_tg_${cleanXrefToken(match[1])}_${cleanXrefToken(match[2])}`;
      if (entityId) return `xref_tg_${entityId}`;
    }

    if (clip?.source === 'facebook' || /(^|\.)facebook\.com$/i.test(host)) {
      const fbMatch =
        path.match(/\/(?:posts|videos|reel)\/([^/?#]+)/i) ||
        path.match(/(pfbid[A-Za-z0-9]+)/i);
      const fbId = entityId || cleanXrefToken((fbMatch && fbMatch[1]) || parsed.searchParams.get('story_fbid') || parsed.searchParams.get('v'));
      if (fbId) return `xref_fb_${fbId}`;
    }
  } catch {
    if (entityId && clip?.source) return `xref_${cleanXrefToken(clip.source)}_${entityId}`;
  }
  return clipId(clip);
}

/** Relative directory path from one vault folder to another, with trailing slash. */
export function relativeDir(fromDir, toDir) {
  const from = String(fromDir || '').split('/').filter(Boolean);
  const to = String(toDir || '').split('/').filter(Boolean);
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common += 1;
  const parts = [...new Array(from.length - common).fill('..'), ...to.slice(common)];
  return parts.length ? `${parts.join('/')}/` : '';
}

/** Where attachment files live, expressed vault-relative. */
export function attachmentDir(settings, noteRelPath) {
  const mode = settings.attachmentMode || 'fixed';
  const folder = String(settings.attachmentFolder || '_assets').replace(/^\/+|\/+$/g, '');
  const noteDir = String(noteRelPath || '').includes('/')
    ? String(noteRelPath).slice(0, String(noteRelPath).lastIndexOf('/'))
    : '';

  if (mode === 'sameAsNote') return noteDir;
  if (mode === 'noteRelative') return [noteDir, folder].filter(Boolean).join('/');
  return folder;
}

/**
 * Shared image-reference normaliser for PDF and HTML export.
 *
 * Markdown cannot render a vault attachment by itself, so both exporters need
 * every local image to become `asset://name`. Handles Obsidian wikilinks and
 * relative Markdown paths produced by resolveBodyTokens(). Remote URLs are left
 * alone on purpose: they already resolve.
 */
export function normalizeImageLinks(markdown) {
  return String(markdown || '')
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, name) => `![${name}](asset://${encodeURIComponent(name)})`)
    .replace(
      /!\[([^\]]*)\]\((?!https?:)([^)\s]*?)(omni-[a-z0-9]+\.[a-z0-9]+)\)/g,
      (_, alt, _dir, name) => `![${alt}](asset://${encodeURIComponent(name)})`
    )
    .replace(/^> \[!(info|note|warning|quote)\]-?\s*(.*)$/gm, (_, _type, title) => `> **${title}**`)
    .trim();
}

function formatTimestamp(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function renderTranscriptSection(transcript, options = {}) {
  if (!transcript || typeof transcript !== 'object') return [];
  const segs = Array.isArray(transcript.segments) ? transcript.segments : [];
  const rawText = String(transcript.text || '').trim();
  if (!rawText && !segs.length) return [];

  const tierLabel = transcript.tier === 2 ? 'Tier 2 · Groq Whisper v3' : 'Tier 1 · Native captions';
  const metaBits = [transcript.language, transcript.isAutoGenerated ? 'auto' : ''].filter(Boolean).join(', ');
  const header = metaBits ? `${tierLabel} (${metaBits})` : tierLabel;

  let bodyText = rawText;
  if (options.includeTranscriptTimestamps && segs.length) {
    bodyText = segs
      .map((seg) => {
        const line = String(seg?.text || '').trim();
        return line ? `[${formatTimestamp(seg.startSec)}] ${line}` : '';
      })
      .filter(Boolean)
      .join('\n\n');
  } else if (!bodyText && segs.length) {
    bodyText = segs
      .map((seg) => String(seg?.text || '').trim())
      .filter(Boolean)
      .join(' ');
  }

  if (!bodyText) return [];
  return ['## Transcript', `> *${header}*`, '', bodyText, ''];
}

function renderCommentsSection(comments) {
  if (!Array.isArray(comments) || !comments.length) return [];
  const lines = ['## Selected Comments'];
  let added = 0;

  for (const comment of comments) {
    if (!comment) continue;
    const body = String(comment.body || '').trim();
    if (!body) continue;
    const depth = Math.max(0, Math.min(Number(comment.depth) || 0, 4));
    const indent = depth > 0 ? '> '.repeat(depth) : '';
    const who = comment.handle || comment.author || 'Anonymous';
    const metaBits = [`**${who}**`];
    if (comment.publishedAt) metaBits.push(String(comment.publishedAt).slice(0, 10));
    if (comment.url) metaBits.push(`[link](${comment.url})`);

    lines.push(`${indent}${metaBits.join(' · ')}`);
    lines.push(`${indent}> ${body.replace(/\n/g, `\n${indent}> `)}`);
    lines.push('');
    added += 1;
  }

  return added ? lines : [];
}

/**
 * Assemble the final note. Identical skeleton for every source so downstream
 * tooling (Bases, Dataview, search) sees a consistent shape.
 */
export function renderNote(clip, resolvedBody, options = {}) {
  const includeId = options.includeId !== false;
  const emitXrefId = options.emitXrefId !== false;
  const includeSourceCallout = options.includeSourceCallout !== false;
  const tokens = formatDateTokens(clip);
  const sourceLabel = {
    article: 'Article',
    twitter: 'Twitter / X',
    facebook: 'Facebook',
    reddit: 'Reddit',
    youtube: 'YouTube',
    telegram: 'Telegram',
  }[clip.source] || 'Web';

  const author = clip.author || {};
  const lines = [];

  lines.push('---');

  const durationSec =
    typeof clip.media?.durationSec === 'number' && Number.isFinite(clip.media.durationSec)
      ? Math.round(clip.media.durationSec)
      : null;

  const fm = {
    id: includeId ? clipId(clip) : null,
    xref_id: emitXrefId ? buildXrefId(clip) : null,
    source: clip.source || 'article',
    kind: clip.kind || 'article',
    url: clip.url,
    canonical: clip.canonicalUrl && clip.canonicalUrl !== clip.url ? clip.canonicalUrl : null,
    title: clip.title,
    author: author.name || null,
    author_handle: author.handle || null,
    author_url: author.profileUrl || null,
    channel: clip.extra && clip.extra.channel ? clip.extra.channel : null,
    published: clip.publishedAt || null,
    captured: tokens.datetime,
    subreddit: clip.extra && clip.extra.subreddit ? clip.extra.subreddit : null,
    duration_sec: durationSec,
    transcript_tier: clip.transcript?.tier || null,
    transcript_lang: clip.transcript?.language || null,
    images: (clip.images || []).length || null,
    completeness: typeof clip.completeness?.score === 'number' ? Number(clip.completeness.score.toFixed(2)) : null,
  };

  const tags = [`clip/${clip.source || 'web'}`];
  if (clip.kind === 'article' && clip.source !== 'article') tags.push('clip/article');
  if (clip.extra && clip.extra.subreddit) tags.push('clip/reddit');
  fm.tags = [...new Set(tags)];

  for (const [key, value] of Object.entries(fm)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      const items = value.map(yamlScalar).filter(Boolean);
      if (!items.length) continue;
      lines.push(`${key}: [${items.join(', ')}]`);
      continue;
    }
    const scalar = yamlScalar(value);
    if (scalar === null) continue;
    lines.push(`${key}: ${scalar}`);
  }

  lines.push('---', '');

  // Source callout — always present unless disabled, always the same shape.
  if (includeSourceCallout) {
    const metaBits = [];
    const name = author.name || '';
    const handle = author.handle && author.handle !== name ? ` (${author.handle})` : '';
    if (name) metaBits.push(`**${name}**${handle}`);
    if (clip.publishedAt) metaBits.push(clip.publishedAt.slice(0, 10));
    if (clip.extra && clip.extra.subreddit) metaBits.push(clip.extra.subreddit);
    metaBits.push(`[Original](${clip.url})`);

    lines.push('> [!info] Source');
    lines.push(`> ${sourceLabel} · ${metaBits.join(' · ')}`);
    lines.push('');
  }

  if (clip.kind === 'article' && clip.title) {
    lines.push(`# ${clip.title}`, '');
  }

  if (resolvedBody) lines.push(resolvedBody, '');

  if (clip.extra && clip.extra.quoteUrl) {
    lines.push(`> Quoted: ${clip.extra.quoteUrl}`, '');
  }

  lines.push(...renderTranscriptSection(clip.transcript, options));
  lines.push(...renderCommentsSection(clip.comments));

  const extraLinks = (clip.links || []).filter(
    (item) => item && item.url && (!resolvedBody || !resolvedBody.includes(item.url))
  );
  if (extraLinks.length) {
    lines.push('## Links');
    extraLinks.forEach((item) => {
      const label = (item.text || item.url).replace(/[\[\]]/g, '');
      lines.push(`- [${label}](${item.url})`);
    });
    lines.push('');
  }

  const missing = (clip.completeness && clip.completeness.missing) || [];
  if (missing.length) {
    lines.push('> [!warning] Partial capture');
    missing.forEach((entry) => lines.push(`> - ${entry}`));
    lines.push('');
  }

  const notes = (clip.notes && clip.notes.length ? clip.notes : (clip.completeness && clip.completeness.notes) || []);
  if (notes.length) {
    lines.push('> [!note]- Capture notes');
    notes.forEach((entry) => lines.push(`> - ${entry}`));
    lines.push('');
  }

  return lines.join('\n').replace(/\n{4,}/g, '\n\n\n').trimEnd() + '\n';
}
