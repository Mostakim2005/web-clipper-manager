export const DEFAULTS = {
  // Vault
  vaultPath: '',
  notesFolder: 'Web Clipping',
  quickSave: true,

  // Attachments
  attachmentMode: 'fixed', // fixed | noteRelative | sameAsNote
  attachmentFolder: '_assets',

  // Note shape
  filenameTemplate: '{{date}} {{title}}',
  embedStyle: 'wikilink', // wikilink | markdown
  embedWidth: 0,
  includeId: true,
  includeSourceCallout: true,

  // Capture
  imageFormat: 'png', // png | jpeg
  useFxTwitterMetadata: true,

  // Transcripts (2-tier: native subs first; Whisper Tier 2 strictly last resort)
  autoFetchNativeTranscript: true,
  transcriptLanguages: 'en,bn',
  includeTranscriptTimestamps: false,
  allowTier2WhisperFallback: false,
  whisperMaxMinutes: 30,

  // Pentagram / RAG Manager interop (tokens live strictly on disk in host.js)
  emitXrefId: true,
  syncToRagOnSave: false,

  // Service
  serviceUrl: 'http://127.0.0.1:8787',
  serviceToken: '',
  preferNativeHost: true,
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
  return getSettings();
}
