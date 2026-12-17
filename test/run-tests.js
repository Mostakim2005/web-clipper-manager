/**
 * Integration tests.
 *
 * Runs the real vendored Readability + Turndown + extract.js inside jsdom,
 * against HTML fixtures, with a mocked `chrome.runtime` bridge. This exercises
 * the same code paths the browser extension uses.
 *
 *   node test/run-tests.js
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const EXT = path.join(ROOT, 'extension');

const VENDOR_FILES = ['readability.js', 'turndown.js', 'turndown-plugin-gfm.js'].map((file) =>
  path.join(EXT, 'src', 'vendor', file)
);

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

function assertIncludes(haystack, needle, label) {
  assert(
    String(haystack).includes(needle),
    `${label || 'value'} should include ${JSON.stringify(needle)}\n         got: ${String(haystack).slice(0, 220)}`
  );
}

function makeWindow(fixture, url, mocks = {}) {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', fixture), 'utf8');
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;

  window.chrome = {
    runtime: {
      onMessage: { addListener() {} },
      sendMessage(message, callback) {
        const handler = mocks[message.type];
        if (!handler) {
          callback({ ok: false, error: `no mock for ${message.type}` });
          return;
        }
        Promise.resolve()
          .then(() => handler(message.payload))
          .then(
            (data) => callback({ ok: true, data }),
            (error) => callback({ ok: false, error: error.message })
          );
      },
    },
  };

  for (const file of VENDOR_FILES) window.eval(fs.readFileSync(file, 'utf8'));
  window.eval(fs.readFileSync(path.join(EXT, 'src', 'content', 'lib.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(EXT, 'src', 'content', 'extract.js'), 'utf8'));

  return window;
}

/** Load an ES module that only uses `export function` by rewriting exports. */
function loadEsm(file) {
  const source = fs.readFileSync(file, 'utf8');
  const names = [...source.matchAll(/^export (?:async )?function (\w+)/gm)].map((match) => match[1]);
  const body = source.replace(/^export /gm, '');
  const mod = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', `${body}\nmodule.exports = { ${names.join(', ')} };`)(mod, mod.exports);
  return mod.exports;
}

/* ------------------------------------------------------------------ render */

console.log('\nrender.js');

const render = loadEsm(path.join(EXT, 'src', 'lib', 'render.js'));

check('yamlScalar keeps safe words bare', () => {
  assert(render.yamlScalar('twitter') === 'twitter');
  assert(render.yamlScalar('clip/twitter') === 'clip/twitter');
});

check('yamlScalar quotes reserved words, numbers, scientific/hex and floats', () => {
  assert(render.yamlScalar('true') === '"true"');
  assert(render.yamlScalar('123') === '"123"');
  assert(render.yamlScalar('null') === '"null"');
  assert(render.yamlScalar('1e5') === '"1e5"');
  assert(render.yamlScalar('0x10') === '"0x10"');
  assert(render.yamlScalar('NaN') === '"NaN"');
  assert(render.yamlScalar('.inf') === '".inf"');
});

check('yamlScalar quotes punctuation that would break YAML', () => {
  assert(render.yamlScalar('Why: a "great" idea') === '"Why: a \\"great\\" idea"');
  assert(render.yamlScalar('- begins with dash') === '"- begins with dash"');
});

check('sanitizeFilename strips Windows-illegal characters', () => {
  const name = render.sanitizeFilename('a/b\\c:d*e?f"g<h>i|j');
  assert(!/[<>:"/\\|?*]/.test(name), `still illegal: ${name}`);
});

check('sanitizeFilename guards reserved device names and Obsidian chars', () => {
  assert(render.sanitizeFilename('CON') !== 'CON');
  assert(render.sanitizeFilename('CON.txt') !== 'CON.txt');
  assert(!/[#^\[\]]/.test(render.sanitizeFilename('Topic #1 [draft] ^ref')));
});

check('buildNoteFilename applies the template', () => {
  const name = render.buildNoteFilename(
    { title: 'Hello World', source: 'article', capturedAt: '2026-11-02T10:00:00Z', author: { name: 'X' } },
    { filenameTemplate: '{{date}} {{title}}' }
  );
  assert(name === '2026-11-02 Hello World.md', name);
});

check('assetName is stable and hash-unique', () => {
  const a = render.assetName('https://pbs.twimg.com/media/A.jpg');
  const b = render.assetName('https://pbs.twimg.com/media/A.jpg');
  const c = render.assetName('https://pbs.twimg.com/media/B.jpg');
  assert(a === b, 'not deterministic');
  assert(a !== c, 'collision');
  assert(a.endsWith('.jpg'), a);
});

check('resolveBodyTokens produces wikilinks for local assets', () => {
  const clip = { body: 'before @@IMG:0@@ after', images: [{ url: 'https://x/y.jpg', alt: 'pic' }] };
  const { body, assets } = render.resolveBodyTokens(clip, true);
  assert(body.includes('![[omni-'), body);
  assert(assets.length === 1);
});

check('resolveBodyTokens falls back to remote links', () => {
  const clip = { body: '@@IMG:0@@', images: [{ url: 'https://x/y.jpg', alt: 'pic' }] };
  const { body } = render.resolveBodyTokens(clip, false);
  assert(body === '![pic](https://x/y.jpg)', body);
});

check('resolveBodyTokens can emit Markdown paths relative to the note', () => {
  const clip = { body: '@@IMG:0@@', images: [{ url: 'https://x/y.png', alt: 'pic' }] };
  const { body } = render.resolveBodyTokens(clip, true, {
    embedStyle: 'markdown',
    relativePrefix: '../_assets/',
  });
  assert(/^!\[pic\]\(\.\.\/_assets\/omni-[a-z0-9]+\.png\)$/.test(body), body);
});

check('resolveBodyTokens applies a wikilink width suffix', () => {
  const clip = { body: '@@IMG:0@@', images: [{ url: 'https://x/y.png' }] };
  const { body } = render.resolveBodyTokens(clip, true, { embedWidth: 320 });
  assert(/^!\[\[omni-[a-z0-9]+\.png\|320\]\]$/.test(body), body);
});

check('clipId is stable per URL and changes per page', () => {
  const a = render.clipId({ url: 'https://x.com/a/status/1' });
  const b = render.clipId({ url: 'https://x.com/a/status/1', title: 'different title' });
  const c = render.clipId({ url: 'https://x.com/a/status/2' });
  assert(a === b, 'same URL produced different ids');
  assert(a !== c, 'different URLs collided');
  assert(/^omni-[a-z0-9]+$/.test(a), a);
});

check('attachmentDir honours all three placement modes', () => {
  const settings = { attachmentFolder: '_assets' };
  assert(render.attachmentDir({ ...settings, attachmentMode: 'fixed' }, 'Clippings/a.md') === '_assets');
  assert(
    render.attachmentDir({ ...settings, attachmentMode: 'noteRelative' }, 'Clippings/a.md') ===
      'Clippings/_assets'
  );
  assert(render.attachmentDir({ ...settings, attachmentMode: 'sameAsNote' }, 'Clippings/a.md') === 'Clippings');
});

check('relativeDir walks up and back down', () => {
  assert(render.relativeDir('Clippings', '_assets') === '../_assets/');
  assert(render.relativeDir('_assets', 'Clippings/_assets') === '../Clippings/_assets/');
  assert(render.relativeDir('a/b', 'a/b/c') === 'c/');
  assert(render.relativeDir('_assets', '_assets') === '');
});

check('normalizeImageLinks turns wikilinks into asset refs', () => {
  const out = render.normalizeImageLinks('---\ntitle: x\n---\n\n![[omni-abc123.png]]');
  assert(out === '![omni-abc123.png](asset://omni-abc123.png)', out);
});

check('normalizeImageLinks drops the wikilink width suffix', () => {
  const out = render.normalizeImageLinks('![[omni-abc123.png|300]]');
  assert(out === '![omni-abc123.png](asset://omni-abc123.png)', out);
});

check('normalizeImageLinks rewrites relative attachment paths', () => {
  assert(
    render.normalizeImageLinks('![pic](../_assets/omni-abc123.jpg)') ===
      '![pic](asset://omni-abc123.jpg)'
  );
  assert(render.normalizeImageLinks('![pic](_assets/omni-abc123.jpg)') === '![pic](asset://omni-abc123.jpg)');
});

check('normalizeImageLinks leaves remote images alone', () => {
  const url = '![pic](https://e.com/omni-abc123.jpg)';
  assert(render.normalizeImageLinks(url) === url, render.normalizeImageLinks(url));
});

check('normalizeImageLinks converts callouts into bold headings', () => {
  const out = render.normalizeImageLinks('> [!info] Source\n> body');
  assert(out.startsWith('> **Source**'), out);
});

check('renderNote emits frontmatter, callout and body', () => {
  const note = render.renderNote(
    {
      kind: 'post',
      source: 'twitter',
      title: 'just setting up my twttr',
      url: 'https://x.com/jack/status/20',
      capturedAt: '2026-11-02T10:00:00Z',
      publishedAt: '2006-03-21T20:50:14Z',
      author: { name: 'jack', handle: '@jack' },
      images: [],
      links: [{ url: 'https://example.com/ref', text: 'Reference' }],
    },
    'body text',
    {}
  );

  assert(note.startsWith('---\n'), 'missing frontmatter');
  assertIncludes(note, 'source: twitter');
  assertIncludes(note, 'author_handle: "@jack"');
  assertIncludes(note, '> [!info] Source');
  assertIncludes(note, '**jack** (@jack)');
  assert(!note.includes('Engagement at capture'), 'engagement callout should be removed');
  assertIncludes(note, '[Reference](https://example.com/ref)');
  assertIncludes(note, 'body text');
});

check('renderNote includes a stable id by default', () => {
  const note = render.renderNote(
    {
      kind: 'article',
      source: 'article',
      title: 'T',
      url: 'https://example.com/x',
      capturedAt: '2026-11-02T10:00:00Z',
      author: {},
      images: [],
    },
    'b'
  );
  assert(/^id: omni-[a-z0-9]+$/m.test(note), note.slice(0, 240));
  assertIncludes(note, 'tags: [clip/article]');
  assert(!note.includes('clip/article, clip/article'), 'duplicate tag');
});

check('renderNote can omit the id and the source callout', () => {
  const note = render.renderNote(
    {
      kind: 'article',
      source: 'article',
      title: 'T',
      url: 'https://example.com/x',
      capturedAt: '2026-11-02T10:00:00Z',
      author: {},
      images: [],
    },
    'b',
    { includeId: false, includeSourceCallout: false }
  );
  assert(!/^id: /m.test(note), 'id should be absent');
  assert(!note.includes('> [!info] Source'), 'callout should be absent');
});

check('renderNote flags a partial capture', () => {
  const note = render.renderNote(
    {
      kind: 'post',
      source: 'reddit',
      title: 't',
      url: 'https://r/x',
      capturedAt: '2026-11-02T10:00:00Z',
      author: {},
      images: [],
      completeness: { score: 0.9, missing: ['3 comment branches not fetched'] },
    },
    'x'
  );
  assertIncludes(note, '> [!warning] Partial capture');
  assertIncludes(note, '3 comment branches not fetched');
});

check('buildXrefId derives deterministic Pentagram IDs across URL variants', () => {
  const watch = render.buildXrefId({ source: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42' });
  const short = render.buildXrefId({ source: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ?si=abc' });
  const shorts = render.buildXrefId({ source: 'youtube', url: 'https://www.youtube.com/shorts/dQw4w9WgXcQ' });
  assert(watch === 'xref_yt_dQw4w9WgXcQ', watch);
  assert(watch === short && watch === shorts, `${watch} vs ${short} vs ${shorts}`);

  assert(
    render.buildXrefId({ source: 'twitter', url: 'https://x.com/jack/status/20' }) === 'xref_x_20'
  );
  assert(
    render.buildXrefId({ source: 'reddit', url: 'https://www.reddit.com/r/test/comments/abc123/slug/' }) ===
      'xref_reddit_abc123'
  );
  assert(
    render.buildXrefId({ source: 'telegram', url: 'https://t.me/s/my_chan/42' }) === 'xref_tg_my_chan_42'
  );
  assert(
    render.buildXrefId({ source: 'facebook', url: 'https://www.facebook.com/jane/posts/pfbid0abc123' }) ===
      'xref_fb_pfbid0abc123'
  );
  const articleXref = render.buildXrefId({ source: 'article', url: 'https://example.com/post' });
  assert(articleXref === render.clipId({ source: 'article', url: 'https://example.com/post' }), articleXref);
});

check('renderNote renders YouTube metadata, transcript (with/without timestamps), and selected comments', () => {
  const clip = {
    kind: 'video',
    source: 'youtube',
    title: 'Intro to Circuits',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    capturedAt: '2026-12-17T10:00:00Z',
    author: { name: 'Lab Channel', profileUrl: 'https://www.youtube.com/@lab' },
    extra: { channel: 'Lab Channel' },
    media: { hasVideo: true, durationSec: 125, entityId: 'dQw4w9WgXcQ' },
    transcript: {
      tier: 1,
      provider: 'yt-dlp-subs',
      language: 'en',
      isAutoGenerated: false,
      text: 'Welcome to circuits.\n\nOhm law basics.',
      segments: [
        { startSec: 5, text: 'Welcome to circuits.' },
        { startSec: 65, text: 'Ohm law basics.' },
      ],
    },
    comments: [
      { id: 'c1', depth: 0, author: 'Alice', handle: '@alice', body: 'Great explanation.' },
      { id: 'c2', depth: 1, handle: 'u/bob', publishedAt: '2026-12-17T11:00:00Z', body: 'Agreed!\nSecond line.' },
    ],
    images: [],
  };

  const notePlain = render.renderNote(clip, '![[omni-thumb.jpg]]', {});
  assertIncludes(notePlain, 'xref_id: xref_yt_dQw4w9WgXcQ');
  assertIncludes(notePlain, 'channel: "Lab Channel"');
  assertIncludes(notePlain, 'duration_sec: 125');
  assertIncludes(notePlain, 'transcript_tier: 1');
  assertIncludes(notePlain, 'transcript_lang: en');
  assertIncludes(notePlain, '> [!info] Source\n> YouTube · **Lab Channel**');
  assertIncludes(notePlain, '## Transcript\n> *Tier 1 · Native captions (en)*\n\nWelcome to circuits.');
  assert(!notePlain.includes('[00:05]'), 'timestamps should be off by default');
  assertIncludes(notePlain, '## Selected Comments');
  assertIncludes(notePlain, '**@alice**\n> Great explanation.');
  assertIncludes(notePlain, '> **u/bob** · 2026-12-17\n> > Agreed!\n> > Second line.');

  const noteTimed = render.renderNote(clip, '', { includeTranscriptTimestamps: true, emitXrefId: false });
  assert(!/^xref_id: /m.test(noteTimed), 'emitXrefId=false should omit xref_id');
  assertIncludes(noteTimed, '[00:05] Welcome to circuits.');
  assertIncludes(noteTimed, '[01:05] Ohm law basics.');
});

/* ------------------------------------------------------------------- sources */

(async () => {
  console.log('\narticle');
  {
    const window = makeWindow(
      'article.html',
      'https://fieldnotes.example.com/2026/10/paper-notebooks',
      {}
    );
    const clip = await window.OC.extract({});

    check('detects source', () => assert(clip.source === 'article', clip.source));
    check('extracts title', () => assertIncludes(clip.title, 'Paper Notebooks'));
    check('extracts author', () => assertIncludes(clip.author.name, 'Marta'));
    check('extracts published date', () => assert(clip.publishedAt.startsWith('2026-10-24'), clip.publishedAt));
    check('body has article text', () => assertIncludes(clip.body, 'bounded object'));
    check('drops nav chrome', () => assert(!clip.body.includes('Subscribe'), 'nav leaked in'));
    check('keeps images as tokens', () => assertIncludes(clip.body, '@@IMG:0@@'));
    check('captures cleaned HTML for the archive', () => {
      assertIncludes(clip.html, 'bounded object');
      assertIncludes(clip.html, 'omniimg:0');
    });
    check('records the image', () => assert(clip.images.length === 1, `got ${clip.images.length}`));
    check('resolves the image URL', () =>
      assertIncludes(clip.images[0].url, 'https://fieldnotes.example.com/images/notebook-desk.jpg')
    );
    check('keeps code blocks fenced', () => assertIncludes(clip.body, '```'));
    check('keeps list items', () => assertIncludes(clip.body, 'Handwriting slows you down'));
    check('renders an Obsidian note with id and resolved images', () => {
      const { body, assets } = render.resolveBodyTokens(clip, true, {});
      const note = render.renderNote(clip, body, {});
      assert(/^id: omni-[a-z0-9]+$/m.test(note), 'missing frontmatter id');
      assertIncludes(note, '![[omni-');
      assert(!note.includes('@@IMG:'), 'unresolved image token leaked');
      assert(assets.length === 1, `expected 1 asset, got ${assets.length}`);
      assertIncludes(note, 'source: article');
      assertIncludes(note, 'tags: [clip/article]');
    });
  }

  console.log('\nfacebook');
  {
    const window = makeWindow('facebook.html', 'https://www.facebook.com/jane.doe/posts/pfbid0abc123', {});
    const clip = await window.OC.extract({ source: 'facebook' });

    check('detects post kind', () => assert(clip.kind === 'post'));
    check('extracts author', () => assert(clip.author.name === 'Jane Doe', clip.author.name));
    check('extracts timestamp', () => assert(clip.publishedAt.length > 0, 'no timestamp'));
    check('captures both paragraphs', () => {
      assertIncludes(clip.body, 'capture pipeline');
      assertIncludes(clip.body, 'Write-up here');
    });
    check('drops emoji sprites', () => assert(clip.images.length === 1, `got ${clip.images.length}`));
    check('keeps the photo', () => assertIncludes(clip.images[0].url, 'scontent.fbcdn.net'));
    check('unwraps facebook redirect', () =>
      assert(clip.links.some((link) => link.url === 'https://example.com/story'), JSON.stringify(clip.links))
    );
    check('excludes the comment from the post body', () => assert(!clip.body.includes('saving this')));
    check('harvests comment candidates separately without auto-emitting them', () => {
      assert(clip.commentCandidates.length === 1, `got ${clip.commentCandidates.length}`);
      assertIncludes(clip.commentCandidates[0].body, 'saving this');
      assert(clip.comments.length === 0, 'comments should default unselected');
    });
  }

  console.log('\nfacebook (reel/video permalink + captionless)');
  {
    const window = makeWindow(
      'facebook-reel.html',
      'https://www.facebook.com/?ref=feed',
      {}
    );
    const clip = await window.OC.extract({ source: 'facebook' });

    check('detects video kind', () => assert(clip.kind === 'video', clip.kind));
    check('resolves clean reel permalink without tracking params', () => {
      assert(clip.url === 'https://www.facebook.com/reel/987654321/', clip.url);
      assert(clip.media?.hasVideo === true);
      assert(clip.media?.domCaptionTracks?.length === 1);
    });
    check('preserves video poster without failing on empty caption', () => {
      assert(clip.images.length === 1, `got ${clip.images.length}`);
      assertIncludes(clip.images[0].url, 'reel-poster.jpg');
    });
  }

  console.log('\ntwitter (metadata service)');
  {
    const tweet = {
      tweet: {
        text: 'just setting up my twttr',
        author: { name: 'jack', screen_name: 'jack', url: 'https://x.com/jack', avatar_url: 'https://pbs.twimg.com/a.jpg' },
        created_at: 'Tue Mar 21 20:50:14 +0000 2006',
        likes: 311113,
        retweets: 124525,
        replies: 18113,
        quotes: 7376,
        views: null,
        media: {
          all: [
            {
              type: 'photo',
              url: 'https://pbs.twimg.com/media/GXabc123?format=jpg&name=small',
              altText: 'A screenshot',
            },
          ],
        },
        raw_text: { facets: [] },
      },
    };

    const window = makeWindow('twitter.html', 'https://x.com/jack/status/20', {
      FETCH_JSON: () => tweet,
    });
    const clip = await window.OC.extract({ source: 'twitter' });

    check('uses the metadata service and embeds image tokens', () => {
      assertIncludes(clip.body, 'just setting up my twttr');
      assertIncludes(clip.body, '@@IMG:0@@');
      const resolved = render.resolveBodyTokens(clip, true, {});
      assert(resolved.assets.length === 1, 'twitter image asset missing');
      assertIncludes(resolved.body, '![[omni-');
    });
    check('extracts handle', () => assert(clip.author.handle === '@jack', clip.author.handle));
    check('parses the old date format', () => assert(clip.publishedAt.startsWith('2006-03-21'), clip.publishedAt));
    check('upgrades image to original size', () => assertIncludes(clip.images[0].url, 'name=orig'));
  }

  console.log('\ntwitter (dom fallback)');
  {
    const window = makeWindow('twitter.html', 'https://x.com/jack/status/20', {
      FETCH_JSON: () => {
        throw new Error('service down');
      },
    });
    const clip = await window.OC.extract({ source: 'twitter' });

    check('falls back without throwing', () => assertIncludes(clip.body, 'twttr'));
    check('notes the degraded path', () => assert(clip.notes.length > 0, 'no note recorded'));
    check('still gets the image', () => assert(clip.images.length === 1));
  }

  console.log('\ntwitter (video-only tweet)');
  {
    const window = makeWindow('twitter-video.html', 'https://x.com/labuser/status/999', {
      FETCH_JSON: () => {
        throw new Error('offline');
      },
    });
    const clip = await window.OC.extract({ source: 'twitter' });

    check('detects video kind and poster without throwing on empty text', () => {
      assert(clip.kind === 'video', clip.kind);
      assert(clip.media?.hasVideo === true);
      assert(clip.media?.domCaptionTracks?.length === 1);
      assert(clip.images.length === 1);
      assertIncludes(clip.images[0].url, 'name=orig');
    });
  }

  console.log('\nreddit');
  {
    const listing = {
      data: {
        children: [
          {
            kind: 't0',
            data: {
              title: 'A post about clipping',
              author: 'someone',
              subreddit_name_prefixed: 'r/test',
              created_utc: 1762000000,
              score: 128,
              num_comments: 2,
              selftext: 'Body text here.\n\nSecond paragraph.',
              is_self: true,
              url: 'https://www.reddit.com/r/test/comments/abc123/slug/',
              permalink: '/r/test/comments/abc123/slug/',
            },
          },
        ],
      },
    };
    const comments = {
      data: {
        children: [
          {
            kind: 't1',
            data: {
              id: 'c1',
              author: 'commenter',
              score: 42,
              body: 'Nice write-up.',
              replies: { data: { children: [] } },
            },
          },
          { kind: 'more', data: { count: 7, children: [] } },
        ],
      },
    };

    const window = makeWindow('article.html', 'https://www.reddit.com/r/test/comments/abc123/slug/', {
      FETCH_JSON: () => [listing, comments],
    });
    const clip = await window.OC.extract({ source: 'reddit' });

    check('extracts title', () => assert(clip.title === 'A post about clipping', clip.title));
    check('extracts selftext', () => assertIncludes(clip.body, 'Body text here.'));
    check('collects structured commentCandidates without emitting inline Markdown', () => {
      assert(!clip.body.includes('> Nice write-up.'), 'comments should not leak into clip.body');
      assert(clip.commentCandidates.length === 1);
      assert(clip.commentCandidates[0].body === 'Nice write-up.');
      assert(clip.comments.length === 0, 'comments should default unselected');
    });
    check('renders only selected comments via renderNote', () => {
      const selectedClip = { ...clip, comments: clip.commentCandidates };
      const note = render.renderNote(selectedClip, selectedClip.body, {});
      assertIncludes(note, '## Selected Comments');
      assertIncludes(note, '> Nice write-up.');
    });
    check('reports truncation', () =>
      assert(clip.completeness.missing.some((m) => m.includes('comment branches')), JSON.stringify(clip.completeness))
    );
    check('records subreddit', () => assert(clip.extra.subreddit === 'r/test'));
  }

  console.log('\nreddit (dom fallback)');
  {
    const window = makeWindow('reddit-dom.html', 'https://www.reddit.com/r/electronics/comments/xyz999/dom_fallback_test_post/', {
      FETCH_JSON: () => {
        throw new Error('HTTP 429');
      },
    });
    const clip = await window.OC.extract({ source: 'reddit', selectedCommentIds: ['t1_c2'] });

    check('falls back to shreddit DOM without throwing', () => {
      assert(clip.title === 'DOM Fallback Test Post', clip.title);
      assert(clip.author.handle === 'u/dom_op', clip.author.handle);
      assertIncludes(clip.body, 'Reddit JSON returns 429');
      assert(clip.notes.some((n) => n.includes('DOM')), 'missing fallback note');
    });
    check('filters selected comments by ID', () => {
      assert(clip.commentCandidates.length === 2);
      assert(clip.comments.length === 1 && clip.comments[0].id === 't1_c2');
    });
  }

  console.log('\nwikipedia (article polish)');
  {
    const window = makeWindow('wikipedia.html', 'https://en.wikipedia.org/wiki/Operational_amplifier', {});
    const clip = await window.OC.extract({});

    check('strips Wikipedia edit sections and navbox chrome', () => {
      assertIncludes(clip.body, 'high-gain electronic voltage amplifier');
      assert(!clip.body.includes('[edit]'), 'edit link leaked in');
      assert(!clip.body.includes('Hidden navbox footer'), 'navbox leaked in');
      assert(!clip.body.includes('Printable version notice'), 'noprint leaked in');
    });
    check('resolves protocol-relative Wikimedia image URLs and figcaptions', () => {
      assert(clip.images.length === 1, `got ${clip.images.length}`);
      assert(clip.images[0].url === 'https://upload.wikimedia.org/wikipedia/commons/opamp.png', clip.images[0].url);
      assertIncludes(clip.body, '*Standard op-amp schematic symbol*');
    });
  }

  console.log('\nyoutube (direct clip)');
  {
    const window = makeWindow('youtube.html', 'https://youtu.be/dQw4w9WgXcQ?t=15', {});
    const clip = await window.OC.extract({ selectedCommentIds: ['yt-Ugx123'] });

    check('detects youtube source and canonicalizes URL across youtu.be', () => {
      assert(clip.source === 'youtube', clip.source);
      assert(clip.kind === 'video', clip.kind);
      assert(clip.url === 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', clip.url);
      assert(clip.media?.entityId === 'dQw4w9WgXcQ', clip.media?.entityId);
      assert(clip.media?.durationSec === 212, `got ${clip.media?.durationSec}`);
      assert(clip.media?.domCaptionTracks?.length === 1);
    });
    check('extracts title, channel, thumbnail, and description', () => {
      assert(clip.title === 'Op-Amp Golden Rules Explained', clip.title);
      assert(clip.author.name === 'EE Lab', clip.author.name);
      assert(clip.extra.channel === 'EE Lab', clip.extra.channel);
      assert(clip.images.length === 1 && clip.images[0].url.includes('maxresdefault.jpg'));
      assertIncludes(clip.body, '@@IMG:0@@');
      assertIncludes(clip.body, 'negative feedback');
    });
    check('harvests YouTube comments and filters selectedCommentIds', () => {
      assert(clip.commentCandidates.length === 2, `got ${clip.commentCandidates.length}`);
      assert(clip.comments.length === 1 && clip.comments[0].id === 'yt-Ugx123');
      const note = render.renderNote(clip, clip.body, {});
      assertIncludes(note, 'xref_id: xref_yt_dQw4w9WgXcQ');
      assertIncludes(note, 'The virtual short intuition finally clicked!');
    });
  }

  console.log('\ntelegram (single & batch)');
  {
    const window = makeWindow('telegram.html', 'https://t.me/s/labupdates/101', {});
    const single = await window.OC.extract({});

    check('extracts target Telegram message with CSS background photo', () => {
      assert(single.source === 'telegram', single.source);
      assert(single.kind === 'message', single.kind);
      assert(single.url === 'https://t.me/labupdates/101', single.url);
      assert(single.extra.channel === 'Lab Updates', single.extra.channel);
      assert(single.images.length === 1 && single.images[0].url.includes('photo101.jpg'));
      assertIncludes(single.body, 'KiCad schematic notes');
      assert(single.extra.telegramMessages?.length === 2);
    });

    const batch = await window.OC.extractTelegramBatch({
      telegramPostIds: ['labupdates/101', 'labupdates/102'],
    });
    check('builds one independent Clip per selected Telegram message', () => {
      assert(batch.length === 2, `got ${batch.length}`);
      assert(batch[0].url === 'https://t.me/labupdates/101');
      assert(batch[1].url === 'https://t.me/labupdates/102');
      assert(batch[1].media?.hasVideo === true);
      assert(batch[1].media?.domCaptionTracks?.length === 1);
      assert(render.buildXrefId(batch[1]) === 'xref_tg_labupdates_102');
    });
  }

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    failures.forEach(({ name, error }) => console.error(`FAILED: ${name}\n  ${error.stack}\n`));
    process.exit(1);
  }
})().catch((error) => {
  console.error('Harness crashed:', error);
  process.exit(1);
});
