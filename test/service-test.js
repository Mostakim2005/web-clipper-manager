/**
 * Boots the real local service on a test port and exercises it end to end.
 *
 *   node test/service-test.js
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const transcriptMod = require('../local-service/transcript');

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  FAIL ${name}\n         ${error.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function rpc(payload) {
  const response = await fetch(`${BASE}/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return response.json();
}

(async () => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-vault-'));
  console.log(`\nservice (temp vault: ${vault})`);

  const child = spawn(process.execPath, [path.join(__dirname, '..', 'local-service', 'host.js')], {
    env: { ...process.env, OMNI_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  child.stdout.on('data', (chunk) => (stdout += chunk.toString()));
  child.stderr.on('data', (chunk) => (stdout += chunk.toString()));

  try {
    // Wait for boot.
    let healthy = false;
    for (let i = 0; i < 40; i += 1) {
      try {
        const response = await fetch(`${BASE}/health`);
        if (response.ok) {
          healthy = true;
          break;
        }
      } catch {
        /* not up yet */
      }
      await sleep(100);
    }
    check('boots and answers /health', () => assert(healthy, stdout || 'never became healthy'));

    const ping = await rpc({ op: 'ping' });
    check('responds to ping', () => assert(ping.ok && ping.service === 'omni-clipper', JSON.stringify(ping)));
    check('reports a version', () => assert(typeof ping.version === 'string' && ping.version.length > 0));

    const note = '---\nsource: article\n---\n\n# Test note\n\nBody.\n';
    const saved = await rpc({
      op: 'save',
      vault,
      notePath: 'Clippings/2026-11-02 Test note.md',
      content: note,
      assetFolder: '_assets',
      assets: [],
    });

    check('writes the note', () => assert(saved.ok, JSON.stringify(saved)));
    const noteFile = path.join(vault, 'Clippings', '2026-11-02 Test note.md');
    check('file exists on disk', () => assert(fs.existsSync(noteFile), noteFile));
    check('file content matches', () => assert(fs.readFileSync(noteFile, 'utf8') === note));
    const existsYes = await rpc({ op: 'exists', vault, notePath: 'Clippings/2026-11-02 Test note.md' });
    const existsNo = await rpc({ op: 'exists', vault, notePath: 'Clippings/nonexistent.md' });
    check('opExists reports existing and missing notes accurately', () =>
      assert(existsYes.ok && existsYes.exists === true && existsNo.ok && existsNo.exists === false)
    );
    check('creates the assets folder', () =>
      assert(fs.existsSync(path.join(vault, '_assets')), 'assets dir missing')
    );

    const refused = await rpc({
      op: 'save',
      vault,
      notePath: '../../escape.md',
      content: 'nope',
      assets: [],
    });
    check('refuses to escape the vault', () => assert(!refused.ok, 'traversal was allowed'));
    check('escape attempt wrote nothing', () => assert(!fs.existsSync(path.join(vault, '..', '..', 'escape.md'))));

    const badAsset = await rpc({
      op: 'save',
      vault,
      notePath: 'Clippings/with-image.md',
      content: 'image below\n\n![[omni-deadbeef.jpg]]\n',
      assetFolder: '_assets',
      assets: [{ name: 'omni-deadbeef.jpg', url: 'http://127.0.0.1:1/nope.jpg' }],
    });
    check('saves the note even when an image fails', () => assert(badAsset.ok, JSON.stringify(badAsset)));
    check('reports the failed image as a warning', () =>
      assert(badAsset.warnings.length === 1, JSON.stringify(badAsset.warnings))
    );

    const edited = await rpc({
      op: 'save',
      vault,
      notePath: 'Clippings/2026-11-02 Test note.md',
      content: 'hand edited\n',
      assetFolder: '_assets',
      assets: [],
    });
    check('backs up a hand-edited note', () =>
      assert(edited.warnings.some((w) => w.includes('backed up')), JSON.stringify(edited.warnings))
    );

    // HTML archive: images that already exist in the asset folder get inlined.
    fs.copyFileSync(
      path.join(__dirname, '..', 'extension', 'assets', 'icon16.png'),
      path.join(vault, '_assets', 'omni-test.png')
    );
    const html = await rpc({
      op: 'saveHtml',
      vault,
      outPath: 'Clippings/archive.html',
      assetFolder: '_assets',
      assets: [],
      html: '<!doctype html><html><body><h1>Archive</h1><img src="asset://omni-test.png"></body></html>',
    });
    check('writes the HTML archive', () => assert(html.ok, JSON.stringify(html)));
    const htmlFile = path.join(vault, 'Clippings', 'archive.html');
    check('HTML archive exists', () => assert(fs.existsSync(htmlFile), htmlFile));
    if (fs.existsSync(htmlFile)) {
      const body = fs.readFileSync(htmlFile, 'utf8');
      check('inlines images as data URIs', () => assert(body.includes('data:image/png;base64,'), body.slice(0, 200)));
      check('leaves no asset:// references', () => assert(!body.includes('asset://'), 'unresolved asset ref'));
    }

    // Binary writes back the page PDF / screenshot path.
    const pdfBytes = Buffer.from('%PDF-1.4 test');
    const binary = await rpc({
      op: 'saveBinary',
      vault,
      outPath: 'Clippings/page.pdf',
      base64: pdfBytes.toString('base64'),
    });
    check('writes binary files', () => assert(binary.ok, JSON.stringify(binary)));
    const pdfFile = path.join(vault, 'Clippings', 'page.pdf');
    check('binary bytes round-trip', () =>
      assert(fs.existsSync(pdfFile) && fs.readFileSync(pdfFile).equals(pdfBytes), pdfFile)
    );

    // Security: reject symlink escape outside the vault.
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-outside-'));
    const linkPath = path.join(vault, 'escape-link');
    try {
      const symType = process.platform === 'win32' ? 'junction' : 'dir';
      fs.symlinkSync(outsideDir, linkPath, symType);
      const symRefused = await rpc({
        op: 'save',
        vault,
        notePath: 'escape-link/pwned.md',
        content: 'nope',
        assets: [],
      });
      check('refuses symlink escape outside vault', () => assert(!symRefused.ok, 'symlink escape allowed'));
      check('symlink escape wrote nothing outside vault', () =>
        assert(!fs.existsSync(path.join(outsideDir, 'pwned.md')))
      );
    } catch (err) {
      if (err.code === 'EPERM' || err.code === 'ENOSYS') {
        console.log('  skip symlink test (permission denied on this OS)');
      } else {
        throw err;
      }
    } finally {
      try {
        if (fs.existsSync(linkPath)) {
          fs.rmSync(linkPath, { recursive: true, force: true });
        }
      } catch {}
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }

    // Security: reject unpinned browser extension origins.
    const badOriginRes = await fetch(`${BASE}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
      body: JSON.stringify({ op: 'ping' }),
    });
    check('rejects unpinned extension origins with 403', () => assert(badOriginRes.status === 403, String(badOriginRes.status)));

    // Security: opWriteFile removed.
    const wf = await rpc({ op: 'writeFile', vault, path: 'a.md', content: 'x' });
    check('rejects removed writeFile op', () => assert(!wf.ok && /Unknown op/.test(wf.error), JSON.stringify(wf)));

    const unknown = await rpc({ op: 'nonsense' });
    check('rejects unknown ops', () => assert(!unknown.ok && /Unknown op/.test(unknown.error), JSON.stringify(unknown)));
  } finally {
    child.kill();
  }

  fs.rmSync(vault, { recursive: true, force: true });

  // Phase 4: transcript parsing, URL guards, and Pentagram / RAG Manager interop.
  console.log('\ntranscript & pentagram');

  check('validateVideoUrl rejects unsafe and non-allowlisted URLs', () => {
    const okYt = transcriptMod.validateVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert(okYt.includes('youtube.com'), okYt);

    const badCases = [
      '--exec=calc.exe',
      'http://www.youtube.com/watch?v=123',
      'https://127.0.0.1/watch?v=123',
      'https://user:pass@youtube.com/watch?v=123',
      'https://evil.example.com/video.mp4',
    ];
    for (const bad of badCases) {
      let threw = false;
      try {
        transcriptMod.validateVideoUrl(bad);
      } catch {
        threw = true;
      }
      assert(threw, `expected rejection for ${bad}`);
    }
  });

  check('parseSubtitleFile deduplicates rolling YouTube VTT captions', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:03.000',
      'Hello everyone',
      '',
      '00:00:03.000 --> 00:00:05.000',
      'Hello everyone',
      'welcome to the lab.',
      '',
      '00:00:05.000 --> 00:00:07.000',
      'welcome to the lab.',
      'Today we build circuits.',
    ].join('\n');

    const parsed = transcriptMod.parseSubtitleFile(vtt);
    assert(parsed.text.includes('Hello everyone welcome to the lab.'), parsed.text);
    assert(!parsed.text.includes('Hello everyone Hello everyone'), parsed.text);
    assert(parsed.segments.length === 3, `expected 3 segments, got ${parsed.segments.length}`);
  });

  const p4Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-p4-'));
  const p4Vault = path.join(p4Dir, 'vault');
  fs.mkdirSync(p4Vault, { recursive: true });
  const secretsFile = path.join(p4Dir, 'secrets.json');
  fs.writeFileSync(secretsFile, JSON.stringify({ tokens: { ragManager: 'test-rag-secret' } }), 'utf8');

  const mockYtDlp = path.join(p4Dir, 'mock-yt-dlp.js');
  fs.writeFileSync(
    mockYtDlp,
    [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      'const args = process.argv.slice(2);',
      'const url = args[args.length - 1];',
      "const outIdx = args.indexOf('-o');",
      "const outTpl = outIdx !== -1 ? args[outIdx + 1] : '';",
      'const outDir = path.dirname(outTpl);',
      "if (args.includes('--skip-download')) {",
      "  if (url.includes('has-subs')) {",
      "    fs.writeFileSync(path.join(outDir, 'clip.en.vtt'), 'WEBVTT\\n\\n00:00:02.000 --> 00:00:05.000\\nFirst caption line.\\n', 'utf8');",
      "    console.log('212');",
      "  } else if (url.includes('too-long')) {",
      "    console.log('3600');",
      '  } else {',
      "    console.log('180');",
      '  }',
      "} else if (args.includes('-x')) {",
      "  fs.writeFileSync(path.join(outDir, 'audio.mp3'), 'FAKEAUDIO', 'utf8');",
      '}',
    ].join('\n'),
    'utf8'
  );

  const ragCalls = [];
  const ragServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    ragCalls.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body });

    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && req.url === '/health') {
      return res.end(JSON.stringify({ ok: true }));
    }
    if (req.headers.authorization !== 'Bearer test-rag-secret') {
      res.statusCode = 401;
      return res.end(JSON.stringify({ detail: 'Unauthorized' }));
    }
    if (req.method === 'POST' && req.url === '/v1/ingest/event') {
      return res.end(JSON.stringify({ ok: true, status: 'indexed' }));
    }
    if (req.method === 'POST' && req.url === '/v1/transcribe') {
      const exists = Boolean(body?.file_path && fs.existsSync(body.file_path));
      if (!exists) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ detail: 'Missing temp file' }));
      }
      return res.end(
        JSON.stringify({
          ok: true,
          language: 'en',
          text: 'Transcribed via Groq Whisper fallback.',
          segments: [{ startSec: 0, text: 'Transcribed via Groq Whisper fallback.' }],
        })
      );
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ detail: 'Not found' }));
  });

  await new Promise((resolve) => ragServer.listen(0, '127.0.0.1', resolve));
  const ragPort = ragServer.address().port;
  const P4_PORT = 8798;
  const P4_BASE = `http://127.0.0.1:${P4_PORT}`;
  const rpc4 = async (payload) => {
    const response = await fetch(`${P4_BASE}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return response.json();
  };

  const p4Child = spawn(process.execPath, [path.join(__dirname, '..', 'local-service', 'host.js')], {
    env: {
      ...process.env,
      OMNI_PORT: String(P4_PORT),
      OMNI_RAG_URL: `http://127.0.0.1:${ragPort}`,
      OMNI_SECRETS_PATH: secretsFile,
      OMNI_YTDLP_PATH: mockYtDlp,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let p4Up = false;
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`${P4_BASE}/health`);
        if (res.ok) {
          p4Up = true;
          break;
        }
      } catch {}
      await sleep(100);
    }
    check('Phase 4 host boots', () => assert(p4Up, 'Phase 4 host never became healthy'));

    const p4Ping = await rpc4({ op: 'ping' });
    check('ping reports ytDlp, ragManager, and secretsLoaded capabilities', () =>
      assert(
        p4Ping.ok &&
          p4Ping.capabilities?.ytDlp === true &&
          p4Ping.capabilities?.ragManager === true &&
          p4Ping.capabilities?.secretsLoaded === true,
        JSON.stringify(p4Ping)
      )
    );

    const ragSave = await rpc4({
      op: 'save',
      vault: p4Vault,
      notePath: 'Clippings/yt-note.md',
      content: '---\nxref_id: xref_yt_has-subs\n---\n\nBody\n',
      assets: [],
      syncToRag: true,
      ragMeta: { xrefId: 'xref_yt_has-subs' },
    });
    const eventCall = ragCalls.find((c) => c.url === '/v1/ingest/event');
    check('opSave notifies RAG Manager with Bearer token and obsidian source_app', () =>
      assert(
        ragSave.ok &&
          ragSave.ragSync?.status === 'synced' &&
          eventCall?.body?.source_app === 'obsidian' &&
          eventCall?.body?.xref_id === 'xref_yt_has-subs',
        JSON.stringify({ ragSave, eventCall })
      )
    );

    const tier1 = await rpc4({
      op: 'transcript',
      url: 'https://www.youtube.com/watch?v=has-subs',
      languages: ['en'],
    });
    check('transcript Tier 1 parses native subs without calling Whisper', () =>
      assert(
        tier1.ok &&
          tier1.tier === 1 &&
          tier1.provider === 'yt-dlp-subs' &&
          tier1.durationSec === 212 &&
          tier1.text.includes('First caption line.') &&
          !ragCalls.some((c) => c.url === '/v1/transcribe'),
        JSON.stringify(tier1)
      )
    );

    const noSubs = await rpc4({
      op: 'transcript',
      url: 'https://www.youtube.com/watch?v=no-subs',
      allowTier2: false,
    });
    check('transcript without allowTier2+confirmQuota stops at no_captions', () =>
      assert(
        noSubs.ok &&
          noSubs.status === 'no_captions' &&
          noSubs.canUseTier2 === true &&
          !ragCalls.some((c) => c.url === '/v1/transcribe'),
        JSON.stringify(noSubs)
      )
    );

    const tooLong = await rpc4({
      op: 'transcript',
      url: 'https://www.youtube.com/watch?v=too-long',
      allowTier2: true,
      confirmQuota: true,
      maxMinutes: 30,
    });
    check('transcript Tier 2 rejects videos exceeding maxMinutes', () =>
      assert(!tooLong.ok && /exceeds/i.test(tooLong.error), JSON.stringify(tooLong))
    );

    const tier2 = await rpc4({
      op: 'transcript',
      url: 'https://www.youtube.com/watch?v=no-subs',
      allowTier2: true,
      confirmQuota: true,
      languages: ['en'],
    });
    check('transcript Tier 2 downloads temp audio and calls RAG /v1/transcribe', () =>
      assert(
        tier2.ok &&
          tier2.tier === 2 &&
          tier2.provider === 'rag-whisper-v3' &&
          tier2.text.includes('Groq Whisper fallback'),
        JSON.stringify(tier2)
      )
    );

    await new Promise((resolve) => ragServer.close(resolve));
    const offlineSave = await rpc4({
      op: 'save',
      vault: p4Vault,
      notePath: 'Clippings/offline.md',
      content: 'Offline safe\n',
      assets: [],
      syncToRag: true,
      ragMeta: { xrefId: 'omni-123' },
    });
    check('opSave still succeeds when RAG Manager is offline', () =>
      assert(offlineSave.ok && offlineSave.ragSync?.status === 'offline', JSON.stringify(offlineSave))
    );
  } finally {
    p4Child.kill();
    try {
      ragServer.close();
    } catch {}
    fs.rmSync(p4Dir, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    failures.forEach(({ name, error }) => console.error(`FAILED: ${name}\n  ${error.stack}\n`));
    process.exit(1);
  }
  process.exit(0);
})();
