'use strict';

/**
 * Pentagram / RAG Manager loopback client for local-service.
 *
 * Keeps ecosystem secrets strictly on disk inside the Node host (never sent to
 * the browser extension) and speaks to RAG Manager (:27130) over 127.0.0.1.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_RAG_URL = 'http://127.0.0.1:27130';

function getRagBaseUrl() {
  return String(process.env.OMNI_RAG_URL || DEFAULT_RAG_URL).replace(/\/+$/, '');
}

function getRegistryPath() {
  return (
    process.env.LOCAL_ECOSYSTEM_REGISTRY ||
    path.join(os.homedir(), '.local', 'share', 'ecosystem-registry.json')
  );
}

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function getSecretsCandidates() {
  const candidates = [];
  if (process.env.OMNI_SECRETS_PATH) candidates.push(process.env.OMNI_SECRETS_PATH);
  if (process.env.LOCAL_ECOSYSTEM_SECRETS) candidates.push(process.env.LOCAL_ECOSYSTEM_SECRETS);
  const reg = readJsonSafe(getRegistryPath());
  if (reg?.paths?.secretsFile) candidates.push(reg.paths.secretsFile);
  candidates.push(path.join(os.homedir(), '.local', 'share', 'ecosystem-secrets.json'));
  return [...new Set(candidates.filter(Boolean))];
}

function loadRagToken() {
  for (const file of getSecretsCandidates()) {
    const data = readJsonSafe(file);
    const token = String(data?.tokens?.ragManager || '').trim();
    if (token) return token;
  }
  return '';
}

function secretsStatus() {
  return { loaded: Boolean(loadRagToken()) };
}

function buildAuthHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const token = loadRagToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function checkRagHealth(timeoutMs = 1500) {
  try {
    const res = await fetch(`${getRagBaseUrl()}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function notifyRagEvent({ filePath, xrefId = null, eventType = 'updated', timeoutMs = 3000 }) {
  if (!filePath) return { attempted: false, ok: false, status: 'error', error: 'Missing file path' };
  try {
    const res = await fetch(`${getRagBaseUrl()}/v1/ingest/event`, {
      method: 'POST',
      headers: buildAuthHeaders(),
      body: JSON.stringify({
        source_app: 'obsidian',
        file_path: filePath,
        xref_id: xrefId || null,
        event_type: eventType,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        attempted: true,
        ok: false,
        status: 'error',
        error: `HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ''}`,
      };
    }
    const data = await res.json().catch(() => ({}));
    return { attempted: true, ok: true, status: 'synced', data };
  } catch (error) {
    const isOffline =
      error?.name === 'TypeError' ||
      error?.cause?.code === 'ECONNREFUSED' ||
      /fetch failed|ECONNREFUSED/i.test(error?.message || '');
    return {
      attempted: true,
      ok: false,
      status: isOffline ? 'offline' : 'error',
      error: error?.message || String(error),
    };
  }
}

async function requestWhisperTier2({ filePath, language = '', timeoutMs = 180_000 }) {
  const res = await fetch(`${getRagBaseUrl()}/v1/transcribe`, {
    method: 'POST',
    headers: buildAuthHeaders(),
    body: JSON.stringify({
      file_path: filePath,
      ...(language ? { language } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 404) {
    throw new Error(
      'RAG Manager (:27130) does not expose /v1/transcribe yet. Add /v1/transcribe to RAG Manager for last-resort Whisper output.'
    );
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`RAG Manager Whisper failed (HTTP ${res.status})${text ? `: ${text.slice(0, 160)}` : ''}`);
  }

  const data = await res.json();
  const text = String(data.text || '').trim();
  const segments = Array.isArray(data.segments) ? data.segments : [];
  if (!text && !segments.length) {
    throw new Error('RAG Manager Whisper returned an empty transcript.');
  }

  return {
    text: text || segments.map((s) => String(s?.text || '').trim()).filter(Boolean).join(' '),
    segments,
    language: String(data.language || language || 'auto'),
  };
}

module.exports = {
  getRagBaseUrl,
  secretsStatus,
  checkRagHealth,
  notifyRagEvent,
  requestWhisperTier2,
};
