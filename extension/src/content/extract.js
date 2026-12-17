/* Web Clipper Manager — extraction adapters.
 *
 * Produces one `Clip` object regardless of source:
 *
 *   { kind, source, url, canonicalUrl, capturedAt, title, author, publishedAt,
 *     body, images[], links[], engagement{}, extra{}, completeness{} }
 *
 * `body` is Markdown with `@@IMG:n@@` tokens. The background worker swaps those
 * for real attachment names after downloading the images.
 */
(() => {
  const OC = globalThis.OC;

  const SOURCE_RULES = [
    { id: 'facebook', name: 'Facebook', host: /(^|\.)facebook\.com$/i },
    { id: 'twitter', name: 'Twitter / X', host: /(^|\.)(twitter|x)\.com$/i },
    { id: 'reddit', name: 'Reddit', host: /(^|\.)reddit\.com$/i },
    { id: 'youtube', name: 'YouTube', host: /(^|\.)(youtube\.com|youtu\.be)$/i },
    { id: 'telegram', name: 'Telegram', host: /(^|\.)t\.me$/i, path: /^\/s\//i },
  ];

  OC.SOURCE_NAMES = SOURCE_RULES.reduce((acc, rule) => {
    acc[rule.id] = rule.name;
    return acc;
  }, { article: 'Article' });

  OC.detectSource = (href) => {
    try {
      const url = new URL(href || location.href);
      const rule = SOURCE_RULES.find(
        (candidate) => candidate.host.test(url.hostname) && (!candidate.path || candidate.path.test(url.pathname))
      );
      return rule ? rule.id : 'article';
    } catch {
      return 'article';
    }
  };

  /* ====================================================================== */
  /* Article                                                                */
  /* ====================================================================== */

  function extractArticle(clip) {
    const dimMap = OC.collectImageDimensions(document);
    const clone = document.cloneNode(true);

    // Readability resolves relative URLs against baseURI; a detached clone loses
    // its base, so pin one before parsing or every image comes back as about:blank.
    const base = clone.createElement('base');
    base.setAttribute('href', document.baseURI);
    if (clone.head) clone.head.prepend(base);

    // Strip Wikipedia and wiki UI chrome before Readability parses the document.
    clone
      .querySelectorAll('.mw-editsection, .mw-jump-link, .noprint, .navbox, .sistersitebox')
      .forEach((node) => node.remove());

    const reader = new globalThis.Readability(clone, {
      charThreshold: 200,
      keepClasses: false,
      classesToPreserve: [],
    });
    const article = reader.parse();

    if (!article || !article.content) {
      throw new Error('Could not isolate the article body on this page.');
    }

    clip.kind = 'article';
    clip.title = (article.title || document.title || '').trim();
    clip.author = { name: (article.byline || OC.meta('author', 'article:author') || '').trim() };
    clip.publishedAt = OC.isoDate(
      article.publishedTime ||
        OC.meta('article:published_time', 'og:article:published_time', 'datePublished') ||
        OC.jsonLdValue('datePublished') ||
        (document.querySelector('time[datetime]') || {}).dateTime ||
        ''
    );

    const holder = document.createElement('div');
    holder.innerHTML = article.content;
    OC.absolutize(holder);
    OC.stashImages(holder, clip.images, 'body', dimMap);
    // Keep the cleaned DOM for the self-contained HTML archive. Image `src`
    // values are still `omniimg:n`; the background maps them to asset names.
    clip.html = holder.innerHTML;
    clip.body = OC.htmlToMarkdown(holder);
  }

  /* ====================================================================== */
  /* Facebook                                                               */
  /* ====================================================================== */

  const FB_NOISE_LINK =
    /facebook\.com\/(profile\.php|photo|photo\.php|stories|share|sharer|l\.php|help|policies|privacy|terms)/i;
  const FB_TRACKING_PARAMS = ['__cft__[0]', '__cft__', '__tn__', 'ref', 'mibextid', 'fbclid', 'notif_id', 'notif_t'];

  function cleanFacebookPermalink(rawHref) {
    try {
      const url = new URL(rawHref, location.href);
      for (const key of [...url.searchParams.keys()]) {
        if (FB_TRACKING_PARAMS.includes(key) || key.startsWith('__cft__')) {
          url.searchParams.delete(key);
        }
      }
      url.hash = '';
      return url.href;
    } catch {
      return '';
    }
  }

  function facebookEntityId(urlStr) {
    try {
      const url = new URL(urlStr, location.href);
      const pfbid = url.pathname.match(/(pfbid[A-Za-z0-9]+)/i);
      if (pfbid) return pfbid[1];
      const pathMatch = url.pathname.match(/\/(?:posts|permalink|videos|reel)\/([^/?#]+)/i);
      if (pathMatch) return pathMatch[1];
      return url.searchParams.get('story_fbid') || url.searchParams.get('v') || '';
    } catch {
      return '';
    }
  }

  function resolveFacebookPermalink(article, pageUrl) {
    const candidates = [pageUrl];
    if (article) {
      article
        .querySelectorAll(
          'a[href*="/posts/"], a[href*="/permalink/"], a[href*="/reel/"], a[href*="/videos/"], a[href*="/watch/"], a[href*="story_fbid="]'
        )
        .forEach((a) => candidates.push(a.href));
    }
    for (const raw of candidates) {
      if (!raw) continue;
      if (/\/(posts|permalink|reel|videos|watch)\/|story_fbid=|pfbid/i.test(raw)) {
        const cleaned = cleanFacebookPermalink(raw);
        if (cleaned) return cleaned;
      }
    }
    return cleanFacebookPermalink(pageUrl) || pageUrl;
  }

  async function expandFacebookSeeMore(article) {
    const buttons = [...article.querySelectorAll('div[role="button"], span[role="button"], [role="button"]')];
    const target = buttons.find((el) => /^see more(\.\.\.|…)?$/i.test(OC.textOf(el)));
    if (!target) return;
    try {
      target.click();
      await OC.sleep(250);
    } catch {
      /* expanding is best-effort */
    }
  }

  function scoreFacebookArticle(el, pageUrl) {
    let score = 0;
    const text = OC.textOf(el);
    const html = el.innerHTML;

    if (/\/(posts|permalink)\/|story_fbid=|pfbid/i.test(html)) score += 4;
    if (el.querySelector('[data-ad-rendering-role="story_message"]')) score += 3;
    if (el.querySelector('a[href*="/profile.php"], a[role="link"][href*="facebook.com/"]')) score += 2;
    if (el.querySelector('abbr[data-utime], time[datetime], a[href*="/posts/"] abbr')) score += 2;
    if (el.querySelector('[data-ad-rendering-role="profile_name"], h3 a, h4 a, strong a')) score += 1;

    score += Math.min(text.length / 120, 6);

    // A comment thread container looks like a post but is nested and short.
    if (el.querySelector('div[role="article"] div[role="article"]')) score -= 4;
    if (text.length < 40) score -= 3;

    if (/\/(posts|permalink)\/|story_fbid=/i.test(pageUrl)) score += 3;
    return score;
  }

  function pickFacebookArticle() {
    const modal = document.querySelector('[role="dialog"] div[role="article"]');
    if (modal) return modal;

    const pageUrl = location.href;
    const candidates = [...document.querySelectorAll('div[role="article"]')]
      .map((el) => ({ el, score: scoreFacebookArticle(el, pageUrl) }))
      .sort((a, b) => b.score - a.score);
    if (candidates.length) return candidates[0].el;

    if (/\/(reel|watch|videos)\//i.test(location.pathname)) {
      return document.querySelector('[role="main"]') || document.body;
    }
    return null;
  }

  function harvestFacebookComments(article) {
    const seen = new Set();
    const out = [];
    article.querySelectorAll('div[role="article"]').forEach((node, index) => {
      if (node === article) return;
      const parentArticle = node.parentElement?.closest('div[role="article"]');
      const depth = parentArticle && parentArticle !== article ? 1 : 0;

      const clone = node.cloneNode(true);
      clone.querySelectorAll('div[role="article"]').forEach((child) => child.remove());

      const authorEl = clone.querySelector('a[role="link"], h3 a, h4 a, strong a');
      const author = OC.textOf(authorEl).slice(0, 80);
      const textNodes = [...clone.querySelectorAll('div[dir="auto"], span[dir="auto"]')];
      const body = textNodes
        .map((el) => OC.textOf(el))
        .filter((t) => t && t !== author)
        .join('\n')
        .trim();
      if (!body) return;

      const linkEl = clone.querySelector('a[href*="comment_id="]');
      const url = linkEl ? cleanFacebookPermalink(linkEl.href) : '';
      const commentIdParam = url ? new URL(url).searchParams.get('comment_id') : '';
      const id = commentIdParam ? `fb-${commentIdParam}` : `fb-c-${index}`;
      if (seen.has(id)) return;
      seen.add(id);

      out.push({ id, depth, author: author || 'Facebook user', url, body, selected: false });
    });
    return out.slice(0, 30);
  }

  function facebookTextElement(article) {
    const explicit = article.querySelector('[data-ad-rendering-role="story_message"]');
    if (explicit && OC.textOf(explicit).length > 10) return explicit;

    const candidates = [...article.querySelectorAll('div[dir="auto"], span[dir="auto"]')].filter((el) => {
      const owner = el.closest('div[role="article"]');
      if (owner && owner !== article) return false;
      if (el.querySelector('div[role="article"]')) return false;
      return OC.textOf(el).length > 15;
    });

    if (!candidates.length) return null;

    let best = candidates.reduce((a, b) => (OC.textOf(b).length > OC.textOf(a).length ? b : a));

    // Multi-paragraph posts split into sibling dir="auto" nodes. Climb while the
    // parent holds meaningfully more text but is still clearly the message block.
    const articleText = OC.textOf(article).length;
    for (let i = 0; i < 3; i += 1) {
      const parent = best.parentElement;
      if (!parent || parent === article) break;
      if (parent.querySelector('div[role="article"]')) break;
      if (parent.childElementCount > 10) break;
      const parentLen = OC.textOf(parent).length;
      const bestLen = OC.textOf(best).length;
      if (parentLen > bestLen * 1.15 && parentLen < articleText * 0.85) best = parent;
      else break;
    }

    return best;
  }

  function facebookAuthor(article) {
    const nameEl =
      article.querySelector('[data-ad-rendering-role="profile_name"]') ||
      article.querySelector('h3 a[href*="facebook.com"], h4 a[href*="facebook.com"]') ||
      article.querySelector('strong a[href*="facebook.com"]');

    if (nameEl) {
      const link = nameEl.closest('a') || nameEl;
      return {
        name: OC.textOf(nameEl).slice(0, 120),
        profileUrl: link.href || '',
      };
    }

    const profile = [...article.querySelectorAll('a[href*="facebook.com"]')].find(
      (a) => /\/profile\.php\?id=|\/[A-Za-z0-9.]+\/?$/.test(a.pathname) && !FB_NOISE_LINK.test(a.href)
    );

    return {
      name: profile ? OC.textOf(profile).slice(0, 120) : '',
      profileUrl: profile ? profile.href : '',
    };
  }

  function facebookTimestamp(article) {
    const abbr = article.querySelector('abbr[data-utime]');
    if (abbr) {
      const seconds = Number(abbr.getAttribute('data-utime'));
      if (seconds) return new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    }

    const time = article.querySelector('time[datetime]');
    if (time) return OC.isoDate(time.getAttribute('datetime'));

    const labelled = [...article.querySelectorAll('[aria-label]')]
      .map((el) => el.getAttribute('aria-label'))
      .find((label) => /\b(19|20)\d{2}\b/.test(label || ''));
    return OC.isoDate(labelled || '');
  }

  function facebookLinks(article) {
    const seen = new Set();
    const links = [];

    article.querySelectorAll('a[href]').forEach((a) => {
      const href = OC.unwrapLink(a.href);
      if (!href || seen.has(href)) return;
      if (FB_NOISE_LINK.test(href) && !/l\.facebook\.com/.test(a.href)) return;
      if (/facebook\.com|fbcdn\.net|fb\.me/i.test(href)) return;
      if (!/^https?:/i.test(href)) return;
      seen.add(href);
      links.push({ url: href, text: OC.textOf(a).slice(0, 160) });
    });

    return links.slice(0, 8);
  }

  async function extractFacebook(clip, options = {}) {
    const article = pickFacebookArticle();
    if (!article) {
      throw new Error(
        'No Facebook post found. Open the post on its own page (click its timestamp) and clip again.'
      );
    }

    await expandFacebookSeeMore(article);

    const permalink = resolveFacebookPermalink(article, location.href);
    clip.url = permalink;
    clip.canonicalUrl = permalink;
    const entityId = facebookEntityId(permalink);

    clip.commentCandidates = harvestFacebookComments(article);
    const selectedSet = new Set(Array.isArray(options.selectedCommentIds) ? options.selectedCommentIds : []);
    clip.comments = selectedSet.size
      ? clip.commentCandidates.filter((c) => selectedSet.has(c.id))
      : [];

    const domCaptionTracks = OC.extractDomCaptionTracks(article);
    const hasVideo = Boolean(article.querySelector('video')) || /\/(reel|watch|videos)\//i.test(permalink);

    const dimMap = OC.collectImageDimensions(article);
    const cleaned = article.cloneNode(true);
    // Comments are nested articles; drop them first so metadata/links/images cannot leak.
    cleaned.querySelectorAll('[role="article"]').forEach((node) => node.remove());

    clip.kind = hasVideo ? 'video' : 'post';
    clip.author = facebookAuthor(cleaned);
    clip.publishedAt = facebookTimestamp(cleaned);

    if (hasVideo) {
      clip.media = {
        hasVideo: true,
        videoUrl: permalink,
        entityId,
        domCaptionTracks,
      };
    } else if (entityId) {
      clip.media = { hasVideo: false, entityId };
    }

    const textEl = facebookTextElement(cleaned);
    if (!textEl && !hasVideo) throw new Error('Found the post but could not isolate its text.');

    // Post media sits beside the text block, not inside it, so stash across the
    // whole cleaned post. Avatars and emoji are dropped by the size filter.
    OC.absolutize(cleaned);
    OC.stashImages(cleaned, clip.images, hasVideo ? 'video-poster' : 'post', dimMap);

    if (hasVideo && !clip.images.length) {
      const videoPoster = cleaned.querySelector('video[poster]')?.getAttribute('poster') || OC.meta('og:image');
      if (videoPoster) {
        try {
          clip.images.push({
            url: new URL(videoPoster, document.baseURI).href,
            alt: clip.title || 'Video thumbnail',
            role: 'video-poster',
          });
        } catch {
          /* ignore invalid poster URL */
        }
      }
    }

    if (textEl) {
      const holder = document.createElement('div');
      holder.appendChild(textEl.cloneNode(true));
      clip.body = OC.htmlToMarkdown(holder);
    }

    // Any image that did not sit inside the text block gets appended after it.
    const used = new Set([...clip.body.matchAll(/@@IMG:(\d+)@@/g)].map((match) => match[1]));
    clip.images.forEach((_, index) => {
      if (!used.has(String(index))) clip.body += `\n\n@@IMG:${index}@@`;
    });
    clip.body = OC.tidyMarkdown(clip.body);
    clip.links = facebookLinks(cleaned);

    if (!clip.body.trim() && !hasVideo) throw new Error('The post text came back empty.');
  }

  /* ====================================================================== */
  /* Twitter / X                                                            */
  /* ====================================================================== */

  const TWITTER_IMAGE_HOST = /pbs\.twimg\.com/i;

  function upgradeTwitterImage(url) {
    if (!url) return '';
    if (!TWITTER_IMAGE_HOST.test(url)) return url;
    return url.replace(/([?&])name=[a-z0-9]+/i, '$1name=orig').replace(/&name=[a-z0-9]+$/i, '&name=orig');
  }

  function applyTwitterFacets(text, facets) {
    if (!Array.isArray(facets) || !facets.length) return text;
    const chars = Array.from(String(text || ''));
    const ordered = [...facets].sort((a, b) => (b.indices?.[0] || 0) - (a.indices?.[0] || 0));
    for (const facet of ordered) {
      const [start, end] = facet.indices || [];
      const replacement = facet.replacement || facet.original;
      if (typeof start !== 'number' || typeof end !== 'number' || !replacement) continue;
      chars.splice(start, Math.max(0, end - start), ...Array.from(replacement));
    }
    return chars.join('');
  }

  function normalizeTwitterMedia(media) {
    if (!media) return [];
    const list =
      media.all ||
      [...(media.photos || []), ...(media.videos || []), ...(media.gifs || []), ...(media.mosaic || [])];

    const out = [];
    for (const item of list) {
      if (!item) continue;
      const isVideo = /video|gif/i.test(item.type || '');
      const poster = item.thumbnail_url || item.url || '';
      const url = isVideo ? poster : item.url || item.media_url_https || '';
      if (!url) continue;
      out.push({
        url: upgradeTwitterImage(url),
        alt: item.altText || item.alt_text || '',
        role: isVideo ? 'video-poster' : 'post',
      });
    }
    return out;
  }

  function readTwitterDom() {
    const article =
      document.querySelector('article[data-testid="tweet"]') ||
      document.querySelector('article[role="article"]');
    if (!article) return null;

    const textEl = article.querySelector('[data-testid="tweetText"]');
    const nameEl = article.querySelector('[data-testid="User-Name"]');
    const handleEl = nameEl ? nameEl.querySelector('a[href^="/"]') : null;
    const images = [...article.querySelectorAll('[data-testid="tweetPhoto"] img')]
      .map((img) => ({ url: upgradeTwitterImage(img.src), alt: img.getAttribute('alt') || '' }))
      .filter((image) => image.url);

    const timeEl = article.querySelector('time[datetime]');
    const hasVideo = Boolean(article.querySelector('video, [data-testid="videoPlayer"]'));
    const videoPoster = article.querySelector('video[poster]')?.getAttribute('poster') || '';
    if (!images.length && videoPoster) {
      images.push({ url: upgradeTwitterImage(videoPoster), alt: 'Video thumbnail' });
    }

    return {
      text: OC.textOf(textEl),
      html: textEl ? textEl.innerHTML : '',
      authorName: nameEl ? OC.textOf(nameEl).split('\n')[0].slice(0, 80) : '',
      handle: handleEl ? handleEl.getAttribute('href').replace(/^\//, '') : '',
      publishedAt: timeEl ? OC.isoDate(timeEl.getAttribute('datetime')) : '',
      images,
      hasVideo,
    };
  }

  async function extractTwitter(clip, options = {}) {
    const statusId = (location.pathname.match(/\/status(?:es)?\/(\d+)/) || [])[1] || '';
    const dom = readTwitterDom();

    let tweet = null;
    if (statusId && options.useFxTwitterMetadata !== false) {
      try {
        const data = await OC.ask('FETCH_JSON', {
          url: `https://api.fxtwitter.com/status/${statusId}`,
          headers: { Accept: 'application/json' },
        });
        if (data && data.tweet) tweet = data.tweet;
      } catch (error) {
        clip.notes.push(`Twitter metadata service unavailable (${error.message}). Used on-page data instead.`);
      }
    }

    if (!tweet && !dom) throw new Error('No tweet found on this page.');

    let hasVideo = Boolean(dom?.hasVideo);

    if (tweet) {
      const text = applyTwitterFacets(tweet.text || '', tweet.raw_text?.facets || []);
      const screenName = tweet.author?.screen_name || dom?.handle || '';
      clip.author = {
        name: tweet.author?.name || dom?.authorName || '',
        handle: screenName ? `@${screenName}` : '',
        profileUrl: tweet.author?.url || (screenName ? `https://x.com/${screenName}` : ''),
      };
      clip.title = OC.firstLines(text, 1).slice(0, 100);
      clip.publishedAt = OC.isoDate(tweet.created_at) || dom?.publishedAt || '';
      clip.body = OC.tidyMarkdown(text);
      clip.images = normalizeTwitterMedia(tweet.media);
      clip.extra.quoteUrl = tweet.quote?.url || '';
      hasVideo =
        hasVideo ||
        Boolean(
          tweet.media?.videos?.length ||
            (tweet.media?.all || []).some((item) => /video|gif/i.test(item?.type || ''))
        );
    } else {
      clip.author = {
        name: dom.authorName,
        handle: dom.handle ? `@${dom.handle}` : '',
        profileUrl: dom.handle ? `https://x.com/${dom.handle}` : '',
      };
      clip.title = OC.firstLines(dom.text, 1).slice(0, 100);
      clip.publishedAt = dom.publishedAt;
      if (dom.html) {
        clip.body = OC.htmlToMarkdown(
          (() => {
            const holder = document.createElement('div');
            holder.innerHTML = dom.html;
            OC.absolutize(holder);
            return holder;
          })()
        );
      }
      clip.images = dom.images.map((image) => ({ ...image, role: hasVideo ? 'video-poster' : 'post' }));
    }

    const cleanHandle = (clip.author.handle || '').replace(/^@/, '');
    if (statusId && cleanHandle) {
      clip.canonicalUrl = `https://x.com/${cleanHandle}/status/${statusId}`;
    }

    clip.kind = hasVideo ? 'video' : 'post';
    if (hasVideo || statusId) {
      clip.media = {
        hasVideo,
        videoUrl: hasVideo ? clip.canonicalUrl || clip.url : '',
        entityId: statusId,
        domCaptionTracks: hasVideo ? OC.extractDomCaptionTracks(document) : [],
      };
    }

    if (clip.images.length) {
      const tokens = clip.images.map((_, index) => `@@IMG:${index}@@`).join('\n\n');
      clip.body = clip.body.trim() ? `${clip.body.trim()}\n\n${tokens}` : tokens;
    }
    if (!clip.body.trim() && !clip.images.length && !hasVideo) {
      throw new Error('The tweet text came back empty.');
    }
  }

  /* ====================================================================== */
  /* Reddit                                                                 */
  /* ====================================================================== */

  const decodeHtml = (value) =>
    String(value || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;/g, "'");

  function redditImages(post) {
    const images = [];
    const galleryOrder = post.gallery_data?.items?.map((item) => item.media_id) || [];
    const metadata = post.media_metadata || {};

    if (galleryOrder.length) {
      for (const id of galleryOrder) {
        const entry = metadata[id];
        const url = entry?.s?.u || entry?.s?.gif || '';
        if (url) images.push({ url: decodeHtml(url), alt: entry?.caption || '', role: 'gallery' });
      }
      return images;
    }

    const preview = post.preview?.images?.[0];
    if (preview?.source?.url) {
      images.push({ url: decodeHtml(preview.source.url), alt: post.title || '', role: 'preview' });
    }
    return images;
  }

  function collectRedditComments(children, limit = 25) {
    const candidates = [];
    let truncated = 0;

    const walk = (nodes, depth) => {
      for (const node of nodes || []) {
        if (!node) continue;
        if (node.kind === 'more') {
          truncated += 1;
          continue;
        }
        if (node.kind !== 't1') continue;
        if (candidates.length >= limit) {
          truncated += 1;
          continue;
        }
        const data = node.data || {};
        const body = String(data.body || '').trim();
        if (!body) continue;

        const author = data.author || '[deleted]';
        const id = data.id || `rd-${candidates.length}`;
        candidates.push({
          id,
          parentId: data.parent_id || '',
          depth,
          author,
          handle: data.author ? `u/${data.author}` : '',
          publishedAt: data.created_utc
            ? new Date(data.created_utc * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
            : '',
          url: data.permalink ? `https://www.reddit.com${data.permalink}` : '',
          body,
          selected: false,
        });

        if (depth < 2 && data.replies?.data?.children?.length && candidates.length < limit) {
          walk(data.replies.data.children, depth + 1);
        }
      }
    };

    walk(children, 0);
    return { candidates, truncated };
  }

  function readRedditDom(postId) {
    const shreddit = document.querySelector('shreddit-post');
    if (shreddit) {
      const title = (shreddit.getAttribute('post-title') || OC.textOf(shreddit.querySelector('h1')) || '').trim();
      const authorRaw = (shreddit.getAttribute('author') || '').replace(/^u\//i, '').trim();
      const subreddit = (shreddit.getAttribute('subreddit-prefixed-name') || '').trim();
      const publishedAt = OC.isoDate(shreddit.getAttribute('created-timestamp') || '');
      const contentHref = shreddit.getAttribute('content-href') || '';
      const textEl =
        shreddit.querySelector('[slot="text-body"]') ||
        shreddit.querySelector('div[id$="-post-rtjson-content"]') ||
        shreddit.querySelector('[property="schema:articleBody"]');

      const images = [];
      shreddit.querySelectorAll('img[src*="redd.it"], img[src*="redditmedia.com"]').forEach((img) => {
        const src = OC.bestImageUrl(img);
        if (src && !/avatar|icon|emoji/i.test(src)) {
          images.push({ url: decodeHtml(src), alt: img.getAttribute('alt') || title, role: 'gallery' });
        }
      });

      const candidates = [];
      document.querySelectorAll('shreddit-comment').forEach((node, idx) => {
        if (candidates.length >= 25) return;
        const cAuthor = (node.getAttribute('author') || '').replace(/^u\//i, '').trim();
        const depth = Number(node.getAttribute('depth') || 0);
        const commentBody = OC.textOf(node.querySelector('[slot="comment"]') || node.querySelector('p'));
        if (!commentBody) return;
        candidates.push({
          id: node.getAttribute('thingid') || `rd-dom-${idx}`,
          parentId: node.getAttribute('parentid') || '',
          depth: Number.isFinite(depth) ? depth : 0,
          author: cAuthor || '[deleted]',
          handle: cAuthor ? `u/${cAuthor}` : '',
          publishedAt: '',
          url: '',
          body: commentBody,
          selected: false,
        });
      });

      const hasVideo = Boolean(shreddit.querySelector('shreddit-player, video'));
      return {
        title,
        author: authorRaw,
        subreddit,
        publishedAt,
        selftext: textEl ? OC.htmlToMarkdown(textEl.cloneNode(true)) : '',
        externalUrl: contentHref && !/reddit\.com/i.test(contentHref) ? contentHref : '',
        images,
        commentCandidates: candidates,
        hasVideo,
      };
    }

    const oldLink = document.querySelector('.thing.link');
    if (oldLink) {
      const titleEl = oldLink.querySelector('a.title');
      const authorEl = oldLink.querySelector('a.author');
      const subEl = oldLink.querySelector('a.subreddit');
      const timeEl = oldLink.querySelector('time[datetime]');
      const bodyEl = oldLink.querySelector('.usertext-body .md');
      const href = titleEl ? titleEl.getAttribute('href') || '' : '';
      const authorRaw = OC.textOf(authorEl).replace(/^u\//i, '');

      const candidates = [];
      document.querySelectorAll('.commentarea .thing.comment').forEach((node, idx) => {
        if (candidates.length >= 25) return;
        const cAuthor = OC.textOf(node.querySelector('a.author')).replace(/^u\//i, '');
        const cBody = OC.textOf(node.querySelector('.usertext-body .md'));
        if (!cBody) return;
        candidates.push({
          id: node.getAttribute('data-fullname') || `rd-old-${idx}`,
          parentId: '',
          depth: node.closest('.child') ? 1 : 0,
          author: cAuthor || '[deleted]',
          handle: cAuthor ? `u/${cAuthor}` : '',
          publishedAt: '',
          url: '',
          body: cBody,
          selected: false,
        });
      });

      return {
        title: OC.textOf(titleEl),
        author: authorRaw,
        subreddit: OC.textOf(subEl),
        publishedAt: timeEl ? OC.isoDate(timeEl.getAttribute('datetime')) : '',
        selftext: bodyEl ? OC.htmlToMarkdown(bodyEl.cloneNode(true)) : '',
        externalUrl: href && /^https?:/i.test(href) && !/reddit\.com/i.test(href) ? href : '',
        images: [],
        commentCandidates: candidates,
        hasVideo: Boolean(oldLink.querySelector('video')),
      };
    }

    return null;
  }

  async function extractReddit(clip, options = {}) {
    const match = location.pathname.match(/^(\/r\/[^/]+)\/comments\/([^/]+)/i);
    if (!match) throw new Error('Open a specific Reddit post to clip it (not a subreddit front page).');

    const permalink = `${match[1]}/comments/${match[2]}`;
    const postId = match[2];

    let data = null;
    try {
      data = await OC.ask('FETCH_JSON', {
        url: `https://www.reddit.com${permalink}.json?raw_json=1&limit=200`,
        headers: { Accept: 'application/json' },
      });
    } catch (error) {
      clip.notes.push(`Reddit JSON endpoint unavailable (${error.message}). Used on-page DOM instead.`);
    }

    const post = data?.[0]?.data?.children?.[0]?.data;
    const selectedSet = new Set(Array.isArray(options.selectedCommentIds) ? options.selectedCommentIds : []);

    if (post) {
      clip.kind = post.is_video ? 'video' : 'post';
      clip.title = post.title || '';
      clip.author = {
        name: post.author || '[deleted]',
        handle: post.author ? `u/${post.author}` : '',
        profileUrl: post.author ? `https://www.reddit.com/user/${post.author}` : '',
      };
      clip.publishedAt = post.created_utc
        ? new Date(post.created_utc * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
        : '';
      clip.extra.subreddit = post.subreddit_name_prefixed || '';
      clip.images = redditImages(post);
      clip.media = {
        hasVideo: Boolean(post.is_video),
        videoUrl: post.is_video ? `https://www.reddit.com${permalink}` : '',
        entityId: postId,
        domCaptionTracks: post.is_video ? OC.extractDomCaptionTracks(document) : [],
      };

      const parts = [];
      if (post.is_self && post.selftext) parts.push(post.selftext.trim());
      if (post.url && !post.is_self) {
        parts.push(`**Link:** [${post.url}](${post.url})`);
        clip.links = [{ url: post.url, text: post.title || '' }];
      }
      if (clip.images.length) {
        clip.images.forEach((_, index) => parts.push(`@@IMG:${index}@@`));
      }

      const thread = data?.[1]?.data?.children || [];
      const { candidates, truncated } = collectRedditComments(thread, 25);
      clip.commentCandidates = candidates;
      clip.comments = selectedSet.size ? candidates.filter((c) => selectedSet.has(c.id)) : [];

      clip.body = OC.tidyMarkdown(parts.join('\n\n'));
      if (truncated) {
        clip.completeness.missing.push(`${truncated} comment branches not fetched`);
      }
      if (!clip.body.trim() && !clip.images.length && !clip.media.hasVideo) {
        throw new Error('Reddit returned an empty post body.');
      }
      return;
    }

    const dom = readRedditDom(postId);
    if (!dom) throw new Error('Reddit returned no post data for this URL.');

    clip.kind = dom.hasVideo ? 'video' : 'post';
    clip.title = dom.title || document.title || '';
    clip.author = {
      name: dom.author || '[deleted]',
      handle: dom.author ? `u/${dom.author}` : '',
      profileUrl: dom.author ? `https://www.reddit.com/user/${dom.author}` : '',
    };
    clip.publishedAt = dom.publishedAt || '';
    clip.extra.subreddit = dom.subreddit || '';
    clip.images = dom.images || [];
    clip.media = {
      hasVideo: Boolean(dom.hasVideo),
      videoUrl: dom.hasVideo ? `https://www.reddit.com${permalink}` : '',
      entityId: postId,
      domCaptionTracks: dom.hasVideo ? OC.extractDomCaptionTracks(document) : [],
    };
    clip.commentCandidates = dom.commentCandidates || [];
    clip.comments = selectedSet.size ? clip.commentCandidates.filter((c) => selectedSet.has(c.id)) : [];

    const parts = [];
    if (dom.selftext) parts.push(dom.selftext.trim());
    if (dom.externalUrl) {
      parts.push(`**Link:** [${dom.externalUrl}](${dom.externalUrl})`);
      clip.links = [{ url: dom.externalUrl, text: dom.title || '' }];
    }
    if (clip.images.length) {
      clip.images.forEach((_, index) => parts.push(`@@IMG:${index}@@`));
    }
    clip.body = OC.tidyMarkdown(parts.join('\n\n'));

    if (!clip.body.trim() && !clip.images.length && !clip.media.hasVideo) {
      throw new Error('Reddit returned an empty post body.');
    }
  }

  /* ====================================================================== */
  /* YouTube (Direct Clip)                                                  */
  /* ====================================================================== */

  function extractYouTubeId(href) {
    const candidates = [href, (document.querySelector('link[rel="canonical"]') || {}).href];
    for (const raw of candidates) {
      if (!raw) continue;
      try {
        const url = new URL(raw, location.href);
        const host = url.hostname.toLowerCase();
        if (/(^|\.)youtu\.be$/i.test(host)) {
          const seg = url.pathname.split('/').filter(Boolean)[0];
          if (seg) return seg;
        }
        if (/(^|\.)youtube\.com$/i.test(host)) {
          if (url.pathname === '/watch') {
            const v = url.searchParams.get('v');
            if (v) return v;
          }
          const match = url.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/i);
          if (match) return match[1];
        }
      } catch {
        /* try next candidate */
      }
    }
    return OC.meta('videoId') || '';
  }

  function parseIsoDuration(iso) {
    const match = String(iso || '').trim().match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
    if (!match) return undefined;
    return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
  }

  function harvestYouTubeComments() {
    const out = [];
    const seen = new Set();

    const extractCommentNode = (node, depth, fallbackId) => {
      const authorEl = node.querySelector('#author-text, a#author-text, [id="author-text"]');
      const bodyEl = node.querySelector('#content-text, yt-attributed-string#content-text');
      const timeLink = node.querySelector('#published-time-text a, a[href*="lc="]');
      const body = OC.textOf(bodyEl);
      if (!body) return;

      const handle = OC.textOf(authorEl).slice(0, 80);
      let url = '';
      let commentId = fallbackId;
      if (timeLink && timeLink.getAttribute('href')) {
        try {
          const parsed = new URL(timeLink.getAttribute('href'), document.baseURI);
          url = parsed.href;
          const lc = parsed.searchParams.get('lc');
          if (lc) commentId = `yt-${lc}`;
        } catch {
          /* ignore */
        }
      }
      if (seen.has(commentId)) return;
      seen.add(commentId);

      out.push({
        id: commentId,
        depth,
        author: handle.replace(/^@/, '') || 'YouTube user',
        handle,
        url,
        body,
        selected: false,
      });
    };

    document.querySelectorAll('ytd-comment-thread-renderer').forEach((thread, idx) => {
      if (out.length >= 30) return;
      const top = thread.querySelector('ytd-comment-view-model#comment, ytd-comment-renderer#comment') || thread;
      extractCommentNode(top, 0, `yt-c-${idx}`);
      thread.querySelectorAll('#replies ytd-comment-view-model, #replies ytd-comment-renderer').forEach((reply, rIdx) => {
        if (out.length >= 30) return;
        extractCommentNode(reply, 1, `yt-c-${idx}-r${rIdx}`);
      });
    });

    return out;
  }

  async function extractYouTube(clip, options = {}) {
    const videoId = extractYouTubeId(location.href);
    if (!videoId) {
      throw new Error('Open a YouTube video, Short, or livestream to clip it.');
    }

    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    clip.url = canonicalUrl;
    clip.canonicalUrl = canonicalUrl;
    clip.kind = 'video';

    const titleEl = document.querySelector(
      'h1.ytd-watch-metadata yt-formatted-string, ytd-watch-metadata h1, #title h1'
    );
    const rawTitle =
      OC.textOf(titleEl) ||
      OC.meta('og:title', 'twitter:title') ||
      OC.jsonLdValue('name') ||
      document.title.replace(/\s*-\s*YouTube$/i, '');
    clip.title = String(rawTitle || '').trim();

    const channelEl = document.querySelector(
      '#owner #channel-name a, ytd-watch-metadata ytd-channel-name a, #upload-info ytd-channel-name a, span[itemprop="author"] link[itemprop="name"], span[itemprop="author"] a'
    );
    const channelName = (
      OC.textOf(channelEl) ||
      channelEl?.getAttribute('content') ||
      OC.meta('author') ||
      OC.jsonLdValue('author') ||
      ''
    ).trim();
    const channelHref =
      channelEl?.getAttribute('href') ||
      document.querySelector('span[itemprop="author"] link[itemprop="url"]')?.getAttribute('href') ||
      '';
    let channelUrl = '';
    if (channelHref) {
      try {
        channelUrl = new URL(channelHref, document.baseURI).href;
      } catch {
        /* ignore */
      }
    }

    clip.author = {
      name: channelName,
      handle: channelHref.includes('/@') ? `@${channelHref.split('/@')[1].split('/')[0]}` : '',
      profileUrl: channelUrl,
    };
    if (channelName) clip.extra.channel = channelName;

    clip.publishedAt = OC.isoDate(
      OC.meta('datePublished', 'uploadDate') || OC.jsonLdValue('uploadDate', 'datePublished')
    );

    const durationSec = parseIsoDuration(OC.meta('duration') || OC.jsonLdValue('duration'));
    clip.media = {
      hasVideo: true,
      videoUrl: canonicalUrl,
      entityId: videoId,
      ...(typeof durationSec === 'number' ? { durationSec } : {}),
      domCaptionTracks: OC.extractDomCaptionTracks(document),
    };

    const ogImg = OC.meta('og:image');
    const thumbUrl = ogImg && /^https?:/i.test(ogImg) ? ogImg : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    clip.images = [{ url: thumbUrl, alt: clip.title || 'YouTube thumbnail', role: 'video-poster' }];

    const descEl = document.querySelector(
      '#description-inline-expander #plain-snippet-text, ytd-text-inline-expander #plain-snippet-text, #description .content'
    );
    const desc = (OC.textOf(descEl) || OC.meta('description', 'og:description') || '').trim();
    const bodyParts = ['@@IMG:0@@'];
    if (desc) bodyParts.push(desc);
    clip.body = OC.tidyMarkdown(bodyParts.join('\n\n'));

    clip.commentCandidates = harvestYouTubeComments();
    const selectedSet = new Set(Array.isArray(options.selectedCommentIds) ? options.selectedCommentIds : []);
    clip.comments = selectedSet.size
      ? clip.commentCandidates.filter((c) => selectedSet.has(c.id))
      : [];
  }

  /* ====================================================================== */
  /* Telegram (Public Channels: t.me/s/<channel>)                           */
  /* ====================================================================== */

  function extractCssBackgroundUrls(root) {
    const urls = [];
    root.querySelectorAll('[style*="background-image"]').forEach((el) => {
      if (el.closest('.tgme_widget_message_user_photo')) return;
      const style = el.getAttribute('style') || '';
      const match = style.match(/url\((['"]?)(https?:[^)'"]+)\1\)/i);
      if (match && match[2]) urls.push(match[2]);
    });
    return urls;
  }

  function telegramChannelInfo() {
    const titleEl = document.querySelector('.tgme_channel_info_header_title, .tgme_widget_message_owner_name');
    const handleMatch = location.pathname.match(/^\/s\/([^/]+)/i);
    const handle = handleMatch ? handleMatch[1] : '';
    const name = OC.textOf(titleEl) || (handle ? `@${handle}` : 'Telegram');
    return {
      name,
      handle: handle ? `@${handle}` : '',
      channelSlug: handle,
      profileUrl: handle ? `https://t.me/s/${handle}` : location.href,
    };
  }

  function buildTelegramMessageClip(wrap, channel, makeClip) {
    const msgEl = wrap.querySelector('.tgme_widget_message') || wrap;
    const postSlug = (msgEl.getAttribute('data-post') || '').trim();
    const dateAnchor = wrap.querySelector('a.tgme_widget_message_date');
    let msgUrl = '';
    if (dateAnchor && dateAnchor.getAttribute('href')) {
      try {
        msgUrl = new URL(dateAnchor.getAttribute('href'), document.baseURI).href;
      } catch {
        /* fallback below */
      }
    }
    if (!msgUrl) {
      msgUrl = postSlug ? `https://t.me/${postSlug}` : location.href;
    }

    const msgId = (postSlug.split('/')[1] || msgUrl.match(/\/(\d+)(?:\?|$)/)?.[1] || '').trim();
    const clip = makeClip('telegram');
    clip.kind = 'message';
    clip.url = msgUrl;
    clip.canonicalUrl = msgUrl;
    clip.author = {
      name: channel.name,
      handle: channel.handle,
      profileUrl: channel.profileUrl,
    };
    clip.extra.channel = channel.name;
    if (postSlug) clip.extra.telegramPostId = postSlug;

    const timeEl = wrap.querySelector('.tgme_widget_message_date time[datetime], time[datetime]');
    clip.publishedAt = timeEl ? OC.isoDate(timeEl.getAttribute('datetime')) : '';

    const textEl = wrap.querySelector('.tgme_widget_message_text');
    let textMd = '';
    if (textEl) {
      const holder = document.createElement('div');
      holder.appendChild(textEl.cloneNode(true));
      OC.absolutize(holder, msgUrl);
      textMd = OC.htmlToMarkdown(holder);
    }

    const seenImg = new Set();
    for (const bgUrl of extractCssBackgroundUrls(wrap)) {
      if (seenImg.has(bgUrl)) continue;
      seenImg.add(bgUrl);
      clip.images.push({ url: bgUrl, alt: `${channel.name} media`, role: 'post' });
    }
    wrap.querySelectorAll('.tgme_widget_message_photo_wrap img, .tgme_widget_message_media img').forEach((img) => {
      const url = OC.bestImageUrl(img);
      if (!url || url.startsWith('data:') || seenImg.has(url)) return;
      seenImg.add(url);
      clip.images.push({ url, alt: (img.getAttribute('alt') || '').trim(), role: 'post' });
    });

    const hasVideo = Boolean(
      wrap.querySelector('video, audio, .tgme_widget_message_video_player, .tgme_widget_message_voice')
    );
    if (hasVideo || postSlug) {
      clip.media = {
        hasVideo,
        videoUrl: hasVideo ? msgUrl : '',
        entityId: postSlug ? postSlug.replace(/\//g, '_') : msgId,
        domCaptionTracks: hasVideo ? OC.extractDomCaptionTracks(wrap) : [],
      };
    }

    const parts = [];
    if (textMd) parts.push(textMd);
    if (clip.images.length) {
      clip.images.forEach((_, idx) => parts.push(`@@IMG:${idx}@@`));
    }
    clip.body = OC.tidyMarkdown(parts.join('\n\n'));
    clip.title =
      OC.firstLines(clip.body, 1).slice(0, 90) ||
      (msgId ? `${channel.name} #${msgId}` : channel.name);

    return clip;
  }

  function telegramMessageEntries() {
    const channel = telegramChannelInfo();
    const wraps = [...document.querySelectorAll('.tgme_widget_message_wrap')];
    return wraps.map((wrap, idx) => {
      const msgEl = wrap.querySelector('.tgme_widget_message') || wrap;
      const postSlug = (msgEl.getAttribute('data-post') || '').trim() || `${channel.channelSlug || 'tg'}/${idx}`;
      const textEl = wrap.querySelector('.tgme_widget_message_text');
      const preview = OC.firstLines(OC.textOf(textEl), 1).slice(0, 80) || `Message ${postSlug}`;
      return { wrap, id: postSlug, preview };
    });
  }

  function extractTelegram(clip, options = {}, makeClip) {
    const entries = telegramMessageEntries();
    if (!entries.length) {
      throw new Error('No Telegram channel messages found on this page.');
    }

    const channel = telegramChannelInfo();
    const urlIdMatch = location.pathname.match(/^\/s\/([^/]+)\/(\d+)/i);
    const targetId =
      options.telegramPostId || (urlIdMatch ? `${urlIdMatch[1]}/${urlIdMatch[2]}` : '');

    let chosen = targetId
      ? entries.find((e) => e.id === targetId || e.id.endsWith(`/${targetId}`))
      : null;
    if (!chosen) chosen = entries[entries.length - 1];

    const built = buildTelegramMessageClip(chosen.wrap, channel, makeClip);
    Object.assign(clip, built);
    clip.extra.telegramMessages = entries.map((e) => ({ id: e.id, preview: e.preview }));
  }

  /* ====================================================================== */
  /* Orchestrator                                                           */
  /* ====================================================================== */

  function makeBaseClip(source) {
    const clip = {
      kind: 'article',
      source: source === 'article' ? 'article' : source,
      url: location.href,
      canonicalUrl: (document.querySelector('link[rel="canonical"]') || {}).href || '',
      capturedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      title: '',
      author: { name: '', handle: '', profileUrl: '' },
      publishedAt: '',
      body: '',
      images: [],
      links: [],
      extra: {},
      media: null,
      transcript: null,
      comments: [],
      commentCandidates: [],
      notes: [],
      completeness: { score: 1, missing: [], notes: [] },
    };
    if (!clip.canonicalUrl) delete clip.canonicalUrl;
    return clip;
  }

  function finalizeClip(clip) {
    if (!clip.title) {
      clip.title =
        OC.firstLines(clip.body, 1).slice(0, 90) ||
        (clip.author.name ? `${OC.SOURCE_NAMES[clip.source] || 'Clip'} by ${clip.author.name}` : 'Untitled clip');
    }

    clip.title = clip.title.replace(/\s+/g, ' ').trim().slice(0, 180);
    clip.body = OC.tidyMarkdown(clip.body);

    if (!clip.body.trim() && !clip.images.length && !clip.media?.hasVideo) {
      throw new Error('Nothing was captured. The page may still be loading, or it is behind a login prompt.');
    }

    const missingImages = clip.images.filter((image) => !image.url).length;
    if (missingImages) clip.completeness.missing.push(`${missingImages} image(s) had no usable URL`);

    clip.completeness.score = Math.max(0, 1 - clip.completeness.missing.length * 0.1);
    clip.completeness.notes = clip.notes;
    return clip;
  }

  OC.extractTelegramBatch = async (options = {}) => {
    const entries = telegramMessageEntries();
    if (!entries.length) {
      throw new Error('No Telegram channel messages found on this page.');
    }
    const ids = Array.isArray(options.telegramPostIds) ? options.telegramPostIds.slice(0, 25) : [];
    const wanted = new Set(ids);
    const selected = wanted.size ? entries.filter((e) => wanted.has(e.id)) : entries.slice(-1);
    if (!selected.length) throw new Error('None of the selected Telegram messages were found.');

    const channel = telegramChannelInfo();
    return selected.map((entry) => finalizeClip(buildTelegramMessageClip(entry.wrap, channel, makeBaseClip)));
  };

  /* ====================================================================== */
  /* On-page Comment Picker (Shadow DOM floating pill + click-to-pick)      */
  /* ====================================================================== */

  OC.pickedComments = OC.pickedComments || [];
  let pickedForUrl = location.href;

  function syncPickedUrl() {
    if (location.href !== pickedForUrl) {
      OC.pickedComments = [];
      pickedForUrl = location.href;
    }
  }

  function mergePickedComments(clip, options = {}) {
    syncPickedUrl();
    if (OC.pickedComments.length) {
      const byId = new Map((clip.commentCandidates || []).map((c) => [c.id, c]));
      for (const picked of OC.pickedComments) {
        if (!byId.has(picked.id)) {
          byId.set(picked.id, { ...picked, selected: true });
        } else {
          byId.get(picked.id).selected = true;
        }
      }
      clip.commentCandidates = [...byId.values()];
    }

    if (Array.isArray(options.selectedCommentIds)) {
      const wanted = new Set(options.selectedCommentIds);
      clip.comments = (clip.commentCandidates || []).filter((c) => wanted.has(c.id));
    } else if (OC.pickedComments.length) {
      const pickedIds = new Set(OC.pickedComments.map((c) => c.id));
      clip.comments = (clip.commentCandidates || []).filter((c) => pickedIds.has(c.id));
    }
  }

  const COMMENT_SELECTORS = {
    facebook: 'div[role="article"] div[role="article"]',
    youtube: 'ytd-comment-thread-renderer, ytd-comment-view-model',
    reddit: 'shreddit-comment, .thing.comment',
    default: 'article, [role="article"]',
  };

  function commentNodeFromEvent(target, source) {
    if (!target || typeof target.closest !== 'function') return null;
    const selector = COMMENT_SELECTORS[source] || COMMENT_SELECTORS.default;
    const el = target.closest(selector);
    if (!el || el.closest('#omni-comment-picker-host')) return null;
    return el;
  }

  function extractCommentSnapshot(el, source, index) {
    if (source === 'youtube') {
      const authorEl = el.querySelector('#author-text, a#author-text');
      const bodyEl = el.querySelector('#content-text, yt-attributed-string#content-text');
      const linkEl = el.querySelector('#published-time-text a, a[href*="lc="]');
      const body = OC.textOf(bodyEl) || OC.textOf(el).slice(0, 600);
      const handle = OC.textOf(authorEl).slice(0, 80);
      let url = '';
      let id = `pick-yt-${index}`;
      if (linkEl?.getAttribute('href')) {
        try {
          const parsed = new URL(linkEl.getAttribute('href'), document.baseURI);
          url = parsed.href;
          if (parsed.searchParams.get('lc')) id = `yt-${parsed.searchParams.get('lc')}`;
        } catch {}
      }
      return { id, depth: 0, author: handle.replace(/^@/, '') || 'YouTube user', handle, url, body, selected: true };
    }

    if (source === 'reddit') {
      const author =
        (el.getAttribute('author') || OC.textOf(el.querySelector('a.author')) || '').replace(/^u\//i, '').trim();
      const body = OC.textOf(el.querySelector('[slot="comment"], .usertext-body .md')) || OC.textOf(el).slice(0, 600);
      const id = el.getAttribute('thingid') || el.getAttribute('data-fullname') || `pick-rd-${index}`;
      return { id, depth: 0, author: author || '[deleted]', handle: author ? `u/${author}` : '', url: '', body, selected: true };
    }

    const clone = el.cloneNode(true);
    clone.querySelectorAll('div[role="article"]').forEach((child) => child.remove());
    const author = OC.textOf(clone.querySelector('a[role="link"], h3 a, h4 a, strong a')).slice(0, 80);
    const textParts = [...clone.querySelectorAll('div[dir="auto"], span[dir="auto"]')].map((n) => OC.textOf(n)).filter((t) => t && t !== author);
    const body = (textParts.join('\n') || OC.textOf(clone)).trim().slice(0, 800);
    const linkEl = clone.querySelector('a[href*="comment_id="]');
    const url = linkEl ? cleanFacebookPermalink(linkEl.href) : '';
    const cid = url ? new URL(url).searchParams.get('comment_id') : '';
    const id = cid ? `fb-${cid}` : `pick-fb-${index}`;
    return { id, depth: 0, author: author || 'Comment author', url, body, selected: true };
  }

  let pickerState = null;

  function stopCommentPicker() {
    if (!pickerState) return { active: false, pickedCount: OC.pickedComments.length };
    const { onOver, onOut, onClick, onKey, host, highlighted } = pickerState;
    document.removeEventListener('mouseover', onOver, true);
    document.removeEventListener('mouseout', onOut, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    if (highlighted) highlighted.style.outline = '';
    host.remove();
    pickerState = null;
    return { active: false, pickedCount: OC.pickedComments.length };
  }

  function startCommentPicker(source) {
    syncPickedUrl();
    stopCommentPicker();

    const host = document.createElement('div');
    host.id = 'omni-comment-picker-host';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .pill {
          position: fixed; bottom: 16px; right: 16px; z-index: 2147483647;
          background: #14161a; color: #e6e9ef; border: 1px solid #f0a020;
          border-radius: 999px; padding: 8px 14px; font: 12px/1.3 "Segoe UI", system-ui, sans-serif;
          display: flex; align-items: center; gap: 10px; box-shadow: 0 6px 20px rgba(0,0,0,.45);
        }
        button {
          background: #f0a020; color: #1a1206; border: 0; border-radius: 999px;
          padding: 3px 10px; font-weight: 600; cursor: pointer; font-size: 11px;
        }
      </style>
      <div class="pill" role="status" aria-live="polite">
        <span id="label">Click comments to pick (${OC.pickedComments.length} picked) · Esc to finish</span>
        <button id="done" type="button">Done</button>
      </div>
    `;
    const labelEl = shadow.getElementById('label');
    const updateLabel = () => {
      labelEl.textContent = `Click comments to pick (${OC.pickedComments.length} picked) · Reopen clipper or Esc`;
    };
    shadow.getElementById('done').addEventListener('click', () => stopCommentPicker());
    document.documentElement.appendChild(host);

    let highlighted = null;
    const onOver = (e) => {
      const node = commentNodeFromEvent(e.target, source);
      if (highlighted && highlighted !== node) highlighted.style.outline = '';
      if (node) {
        highlighted = node;
        node.style.outline = '2px solid #f0a020';
      }
    };
    const onOut = (e) => {
      const node = commentNodeFromEvent(e.target, source);
      if (node && node === highlighted) {
        node.style.outline = '';
        highlighted = null;
      }
    };
    const onClick = (e) => {
      if (e.target.closest('#omni-comment-picker-host')) return;
      const node = commentNodeFromEvent(e.target, source);
      if (!node) return;
      e.preventDefault();
      e.stopPropagation();

      const snap = extractCommentSnapshot(node, source, OC.pickedComments.length);
      if (!snap.body) return;
      const existingIdx = OC.pickedComments.findIndex(
        (c) => c.id === snap.id || (c.body === snap.body && c.author === snap.author)
      );
      if (existingIdx !== -1) {
        OC.pickedComments.splice(existingIdx, 1);
        node.style.boxShadow = '';
      } else {
        OC.pickedComments.push(snap);
        node.style.boxShadow = 'inset 0 0 0 2px #2e7d32';
      }
      updateLabel();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') stopCommentPicker();
    };

    document.addEventListener('mouseover', onOver, true);
    document.addEventListener('mouseout', onOut, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    pickerState = { onOver, onOut, onClick, onKey, host, highlighted };
    return { active: true, pickedCount: OC.pickedComments.length };
  }

  OC.extract = async (options = {}) => {
    const requested = options.source && options.source !== 'auto' ? options.source : OC.detectSource(location.href);
    const clip = makeBaseClip(requested);

    if (options.mode === 'selection') {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
        throw new Error('No text is selected on this page.');
      }
      const dimMap = OC.collectImageDimensions(document);
      const holder = document.createElement('div');
      for (let i = 0; i < sel.rangeCount; i += 1) {
        const range = sel.getRangeAt(i);
        const frag = range.cloneContents();
        const ancestor = range.commonAncestorContainer;
        const pre = ancestor.nodeType === 1 ? ancestor.closest('pre') : ancestor.parentElement?.closest('pre');
        if (pre && !frag.querySelector('pre')) {
          const wrapPre = document.createElement('pre');
          const wrapCode = document.createElement('code');
          wrapCode.appendChild(frag);
          wrapPre.appendChild(wrapCode);
          holder.appendChild(wrapPre);
        } else {
          holder.appendChild(frag);
        }
      }
      OC.absolutize(holder);
      OC.stashImages(holder, clip.images, 'selection', dimMap);
      clip.kind = 'selection';
      clip.title = (document.title || '').trim();
      clip.html = holder.innerHTML;
      clip.body = OC.htmlToMarkdown(holder);
    } else if (requested === 'facebook') await extractFacebook(clip, options);
    else if (requested === 'twitter') await extractTwitter(clip, options);
    else if (requested === 'reddit') await extractReddit(clip, options);
    else if (requested === 'youtube') await extractYouTube(clip, options);
    else if (requested === 'telegram') extractTelegram(clip, options, makeBaseClip);
    else extractArticle(clip);

    mergePickedComments(clip, options);
    return finalizeClip(clip);
  };

  /* Bridge to the background worker. */
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message && message.type === 'PING') {
      sendResponse({ ok: true });
      return false;
    }

    if (message && message.type === 'EXTRACT') {
      OC.extract(message.payload || {})
        .then((clip) => sendResponse({ ok: true, clip }))
        .catch((error) => sendResponse({ ok: false, error: (error && error.message) || String(error) }));
      return true;
    }

    if (message && message.type === 'EXTRACT_BATCH') {
      OC.extractTelegramBatch(message.payload || {})
        .then((clips) => sendResponse({ ok: true, clips }))
        .catch((error) => sendResponse({ ok: false, error: (error && error.message) || String(error) }));
      return true;
    }

    if (message && message.type === 'PICKER_START') {
      const source = message.payload?.source || OC.detectSource(location.href);
      sendResponse({ ok: true, ...startCommentPicker(source) });
      return false;
    }

    if (message && message.type === 'PICKER_STOP') {
      sendResponse({ ok: true, ...stopCommentPicker() });
      return false;
    }

    return false;
  });
})();
