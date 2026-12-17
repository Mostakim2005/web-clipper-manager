'use strict';

/**
 * 2-tier subtitle & transcript pipeline for local-service.
 *
 * Tier 1 (default): yt-dlp.exe --skip-download --write-subs --write-auto-subs
 * Tier 2 (last resort only): explicit opt-in audio download -> RAG Manager Whisper v3
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const pentagram = require('./pentagram');

const ALLOWED_VIDEO_HOSTS = [
  'youtube.com',
  'youtu.be',
  'facebook.com',
  'fb.watch',
  'x.com',
  'twitter.com',
  't.me',
  'reddit.com',
  'v.redd.it',
];

const inFlight = new Map();

function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^0\./.test(h)) return true;
  if (/^169\.254\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '::1' || h === '::' || /^(fc|fd|fe[89ab])/i.test(h)) return true;
  return false;
}

function isAllowedVideoHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return ALLOWED_VIDEO_HOSTS.some((base) => h === base || h.endsWith(`.${base}`));
}

function validateVideoUrl(rawUrl) {
  const text = String(rawUrl || '').trim();
  if (!text || text.length > 2048 || /[\r\n\0]/.test(text) || text.startsWith('-')) {
    throw new Error('Invalid or unsafe media URL');
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error('Invalid media URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Blocked media protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in media URL are not allowed');
  }
  if (isBlockedHost(parsed.hostname)) {
    throw new Error(`Blocked private or loopback host: ${parsed.hostname}`);
  }
  if (!isAllowedVideoHost(parsed.hostname)) {
    throw new Error(`Host not allowlisted for media transcripts: ${parsed.hostname}`);
  }
  return parsed.href;
}

function findYtDlp() {
  if (process.env.OMNI_YTDLP_PATH && fs.existsSync(process.env.OMNI_YTDLP_PATH)) {
    return process.env.OMNI_YTDLP_PATH;
  }

  const exeName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const localBin = path.join(os.homedir(), '.local', 'bin', exeName);
  if (fs.existsSync(localBin)) return localBin;

  const regPath =
    process.env.LOCAL_ECOSYSTEM_REGISTRY ||
    path.join(os.homedir(), '.local', 'share', 'ecosystem-registry.json');
  try {
    if (fs.existsSync(regPath)) {
      const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
      const regBin = reg?.toolchains?.ytDlp || reg?.toolchains?.ytDlpPython;
      if (regBin && fs.existsSync(regBin)) return regBin;
    }
  } catch {
    /* ignore malformed registry */
  }

  for (const dir of String(process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, exeName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

function runYtDlp(ytDlpPath, args, timeoutMs = 45_000) {
  const isNodeScript = ytDlpPath.toLowerCase().endsWith('.js');
  const bin = isNodeScript ? process.execPath : ytDlpPath;
  const finalArgs = isNodeScript ? [ytDlpPath, ...args] : args;

  return new Promise((resolve, reject) => {
    execFile(
      bin,
      finalArgs,
      { shell: false, windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const msg = String(stderr || error.message || 'yt-dlp failed').trim().split('\n')[0];
          return reject(new Error(msg));
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );
  });
}

function parseTimestampSec(raw) {
  const cleaned = String(raw || '').trim().replace(',', '.');
  const parts = cleaned.split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function decodeSubEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function parseSubtitleFile(content) {
  const blocks = String(content || '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const rawCues = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) continue;
    if (/^(WEBVTT|Kind:|Language:|NOTE\b|STYLE\b)/i.test(lines[0])) continue;

    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;

    const startRaw = lines[timingIdx].split('-->')[0].trim();
    const startSec = Math.floor(parseTimestampSec(startRaw));
    const textLines = lines
      .slice(timingIdx + 1)
      .map((l) =>
        decodeSubEntities(l.replace(/<[^>]+>/g, ' ').replace(/\{\\[^}]+\}/g, ' '))
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter(Boolean);

    if (!textLines.length) continue;
    rawCues.push({ startSec, lines: textLines });
  }

  // YouTube auto-captions repeat the previous line in rolling 2-line windows.
  const segments = [];
  let prevLine = '';
  for (const cue of rawCues) {
    const fresh = [];
    for (const line of cue.lines) {
      if (line === prevLine) continue;
      if (prevLine && line.startsWith(prevLine)) {
        const tail = line.slice(prevLine.length).trim();
        if (tail) fresh.push(tail);
        prevLine = line;
        continue;
      }
      fresh.push(line);
      prevLine = line;
    }
    const combined = fresh.join(' ').trim();
    if (!combined) continue;
    if (segments.length && segments[segments.length - 1].text === combined) continue;
    segments.push({ startSec: cue.startSec, text: combined });
  }

  // Group into readable ~400-char paragraphs.
  const paragraphs = [];
  let buf = [];
  let bufLen = 0;
  for (const seg of segments) {
    buf.push(seg.text);
    bufLen += seg.text.length + 1;
    if (bufLen >= 400 || /[.!?]$/.test(seg.text) && bufLen >= 220) {
      paragraphs.push(buf.join(' '));
      buf = [];
      bufLen = 0;
    }
  }
  if (buf.length) paragraphs.push(buf.join(' '));

  return { text: paragraphs.join('\n\n').trim(), segments };
}

function parseLanguages(raw) {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || 'en')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
  return list.length ? list : ['en'];
}

function pickBestSubFile(files, languages) {
  const subFiles = files.filter((f) => /\.(vtt|srt)$/i.test(f));
  if (!subFiles.length) return null;

  for (const lang of languages) {
    const exact = subFiles.find((f) => f.toLowerCase().includes(`.${lang.toLowerCase()}.`));
    if (exact) return exact;
  }
  return subFiles[0];
}

async function fetchTranscript(options = {}) {
  const safeUrl = validateVideoUrl(options.url);
  if (inFlight.has(safeUrl)) return inFlight.get(safeUrl);

  const run = (async () => {
    const ytDlpPath = findYtDlp();
    if (!ytDlpPath) {
      return {
        ok: true,
        status: 'yt_dlp_unavailable',
        tier: 0,
        canUseTier2: false,
        reason: 'yt-dlp executable was not found on this machine.',
      };
    }

    const languages = parseLanguages(options.languages);
    const langsArg = languages.map((l) => `${l}.*,${l}`).join(',');
    const maxMinutes = Math.min(Math.max(Number(options.maxMinutes) || 30, 1), 60);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-sub-'));

    try {
      const tier1Args = [
        '--skip-download',
        '--write-subs',
        '--write-auto-subs',
        '--sub-langs',
        langsArg,
        '--sub-format',
        'vtt/srt/best',
        '--no-playlist',
        '--no-warnings',
        '--proto',
        'https',
        '--print',
        '%(duration)s',
        '-o',
        path.join(tmpDir, 'clip.%(ext)s'),
        '--',
        safeUrl,
      ];

      const probe = await runYtDlp(ytDlpPath, tier1Args, 45_000);
      const durationRaw = Number(probe.stdout.trim().split(/\r?\n/).pop());
      const durationSec = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : undefined;

      const files = fs.readdirSync(tmpDir);
      const subFile = pickBestSubFile(files, languages);
      if (subFile) {
        const parsed = parseSubtitleFile(fs.readFileSync(path.join(tmpDir, subFile), 'utf8'));
        if (parsed.text) {
          const langMatch = subFile.match(/\.([A-Za-z0-9-]+)\.(?:vtt|srt)$/i);
          const lang = langMatch ? langMatch[1] : languages[0];
          return {
            ok: true,
            status: 'ok',
            tier: 1,
            provider: 'yt-dlp-subs',
            language: lang,
            isAutoGenerated: /orig|auto/i.test(subFile) || false,
            ...(durationSec !== undefined ? { durationSec } : {}),
            text: parsed.text,
            segments: parsed.segments,
          };
        }
      }

      if (!(options.allowTier2 === true && options.confirmQuota === true)) {
        const ragUp = await pentagram.checkRagHealth();
        return {
          ok: true,
          status: 'no_captions',
          tier: 0,
          ...(durationSec !== undefined ? { durationSec } : {}),
          canUseTier2: ragUp,
          reason: 'No native or auto-generated subtitles available.',
        };
      }

      if (durationSec && durationSec > maxMinutes * 60) {
        throw new Error(
          `Video duration (${Math.ceil(durationSec / 60)} min) exceeds the ${maxMinutes}-minute Whisper limit.`
        );
      }

      const tier2Args = [
        '-x',
        '--audio-format',
        'mp3',
        '--audio-quality',
        '5',
        '--no-playlist',
        '--no-warnings',
        '--proto',
        'https',
        '-o',
        path.join(tmpDir, 'audio.%(ext)s'),
        '--',
        safeUrl,
      ];
      await runYtDlp(ytDlpPath, tier2Args, 120_000);

      const audioFile = fs
        .readdirSync(tmpDir)
        .find((f) => /\.(mp3|m4a|wav|ogg|opus|webm|mp4)$/i.test(f));
      if (!audioFile) {
        throw new Error('yt-dlp did not produce an audio file for Whisper transcription.');
      }

      const whisper = await pentagram.requestWhisperTier2({
        filePath: path.join(tmpDir, audioFile),
        language: languages[0],
      });

      return {
        ok: true,
        status: 'ok',
        tier: 2,
        provider: 'rag-whisper-v3',
        language: whisper.language,
        isAutoGenerated: true,
        ...(durationSec !== undefined ? { durationSec } : {}),
        text: whisper.text,
        segments: whisper.segments,
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  })();

  inFlight.set(safeUrl, run);
  try {
    return await run;
  } finally {
    inFlight.delete(safeUrl);
  }
}

module.exports = {
  isBlockedHost,
  validateVideoUrl,
  findYtDlp,
  parseSubtitleFile,
  fetchTranscript,
};
