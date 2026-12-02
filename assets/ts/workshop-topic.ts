import {bindTopicMusic, primeTopicMusic} from './workshop-topic-music';
import {canPreload, cancelPreloadOnPause} from './preload-policy';

let mounted: HTMLElement | null = null;
let controller: AbortController | undefined;
type Topic = {url: URL; sources: HTMLTemplateElement};
let catalog: {root: HTMLElement; topic: Topic | undefined; events: AbortController} | undefined;
let warmed: {path: string; video: HTMLVideoElement; navigating: boolean} | undefined;

function releaseVideo(video: HTMLVideoElement) {
  video.removeAttribute('src');
  video.load();
}

function discardWarmVideo() {
  const video = warmed?.video;
  warmed = undefined;
  if (video) releaseVideo(video);
}

function portraitQuery(template: HTMLTemplateElement) {
  return matchMedia(template.content.querySelector('source[media]')?.getAttribute('media') || '(max-width: 80lvh)');
}

function selectCandidates(template: HTMLTemplateElement, video: HTMLVideoElement, tall: boolean) {
  return Array.from(template.content.querySelectorAll('source'))
    .filter(source => Boolean(source.media) === tall && video.canPlayType(source.type))
    .map(source => new URL(source.getAttribute('src')!, document.baseURI).href);
}

function findTopic(root: ParentNode): Topic | undefined {
  const sources = root.querySelector<HTMLTemplateElement>('[data-topic-video-sources]');
  if (sources?.dataset.topicPath) return {sources, url: new URL(sources.dataset.topicPath, document.baseURI)};
}

function warmVideo(topic: Topic, preload: 'metadata' | 'auto') {
  const current = warmed?.path === topic.url.pathname ? warmed.video : undefined;
  const video = current || document.createElement('video');
  const mobile = document.documentElement.dataset.ui === 'mobile';
  const [source] = selectCandidates(topic.sources, video, mobile && portraitQuery(topic.sources).matches);
  if (!source) return;
  if (current?.src === source) {
    if (preload === 'auto') current.preload = 'auto';
    return;
  }
  discardWarmVideo();
  video.muted = true;
  video.playsInline = true;
  video.preload = preload;
  warmed = {path: topic.url.pathname, video, navigating: false};
  video.addEventListener('error', () => {
    if (warmed?.video === video) warmed = undefined;
  }, {once:true});
  video.src = source;
}

function warmTopicPage(topic: Topic) {
  const swup = (window as any).swup;
  const path = topic.url.pathname + topic.url.search;
  if (swup?.cache.get(path)) return;
  void swup?.preload?.(path)?.then((page: {html: string} | undefined) => {
    if (page && !page.html.includes('data-topic-video')) swup.cache.delete(path);
  }).catch(() => {});
}

function preloadHomePage() {
  const topic = findTopic(document);
  if (topic && canPreload()) warmTopicPage(topic);
}

function preloadHomeVideo() {
  const topic = findTopic(document);
  // Let the browser buffer metadata on the homepage, upgrading on workshop entry.
  if (topic && canPreload()) warmVideo(topic, 'metadata');
}

function prepareCatalog(root: HTMLElement) {
  if (catalog?.root === root) return;
  const topic = findTopic(root);
  const events = new AbortController();
  const {signal} = events;
  catalog = {root, topic, events};
  primeTopicMusic(root, signal);
  const card = root.querySelector<HTMLAnchorElement>('[data-catalog-topic]');
  const poster = card?.querySelector('img');
  const entries = root.querySelector<HTMLElement>('[data-catalog-entries]');
  if (!topic || !card || !poster || !entries) return;

  // The public version already has a cover. The local catalog inserts it after its API responds.
  let first: HTMLImageElement | null = null;
  const waitForCovers = () => {
    const image = entries.querySelector<HTMLImageElement>('.wk-card img');
    if (!image || image === first) return;
    first = image;
    void Promise.all([image.decode(), poster.decode()]).then(() => {
      if (signal.aborted || !root.isConnected || image !== first || !root.contains(image)) return;
      observer.disconnect();
      if (canPreload()) warmVideo(topic, 'metadata');
    }).catch(() => {});
  };
  const observer = new MutationObserver(waitForCovers);
  observer.observe(entries, {childList: true, subtree: true});
  signal.addEventListener('abort', () => observer.disconnect(), {once: true});
  waitForCovers();

  const onIntent = () => {
    if (!canPreload()) return;
    warmTopicPage(topic);
    warmVideo(topic, 'auto');
  };
  for (const event of ['pointerenter', 'focusin', 'touchstart']) {
    card.addEventListener(event, onIntent, {signal, passive: true});
  }
  card.addEventListener('click', event => {
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      warmVideo(topic, 'auto');
    }
  }, {signal});
}

function destroy(nextUrl?: string) {
  controller?.abort();
  controller = undefined;
  mounted = null;
  const nextPath = nextUrl && new URL(nextUrl, document.baseURI).pathname;
  if (catalog) {
    catalog.events.abort();
    // An explicit navigation starts the media alongside HTML even on a slow connection.
    if (catalog.topic && catalog.topic.url.pathname === nextPath) warmVideo(catalog.topic, 'auto');
    catalog = undefined;
  }
  if (warmed && warmed.path === nextPath) warmed.navigating = true;
  else if (nextPath !== '/prints/') discardWarmVideo();
}

function prepareTopicCards(root: HTMLElement, signal: AbortSignal) {
  if (root.dataset.topic !== 'expedition-33') return;
  const grid = root.querySelector<HTMLElement>('[data-topic-grid]');
  if (!grid) return;

  const entrances = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    if (signal.aborted || document.hidden) return;
    for (const entry of entries) {
      if (!entry.isIntersecting) entry.target.setAttribute('data-topic-entrance-pending', '');
      else if (entry.intersectionRatio >= 0.2 || entry.intersectionRect.height >= (entry.rootBounds?.height ?? Infinity)) {
        entry.target.removeAttribute('data-topic-entrance-pending');
      }
    }
  }, {threshold: [0, 0.2]});
  function observeEntrance(card: HTMLElement) {
    if (!entrances) return;
    card.setAttribute('data-topic-entrance-pending', '');
    if (!document.hidden) entrances.observe(card);
  }
  const resetEntrances = () => {
    entrances?.disconnect();
    grid.querySelectorAll<HTMLElement>('[data-topic-item]').forEach(observeEntrance);
  };
  const seen = new WeakSet<HTMLElement>();
  const prepareCards = () => {
    for (const card of grid.querySelectorAll<HTMLElement>('[data-topic-item]')) {
      if (seen.has(card)) continue;
      seen.add(card);
      observeEntrance(card);
      const cover = card.querySelector<HTMLImageElement>('.wk-card-image > img');
      if (!cover) continue;
      if (cover.complete && cover.naturalWidth) {
        if (cover.dataset.topicCover === 'pending') delete cover.dataset.topicCover;
        continue;
      }
      cover.dataset.topicCover = 'pending';
      const setState = (state: 'ready' | 'unavailable') => {
        if (!signal.aborted) cover.dataset.topicCover = state;
      };
      void cover.decode().then(() => setState('ready'), () => setState('unavailable'));
    }
  };

  const observer = new MutationObserver(prepareCards);
  observer.observe(grid, {childList: true});
  document.addEventListener('visibilitychange', resetEntrances, {signal});
  window.addEventListener('pageshow', event => { if (event.persisted) resetEntrances(); }, {signal});
  signal.addEventListener('abort', () => {
    observer.disconnect();
    entrances?.disconnect();
    grid.querySelectorAll('[data-topic-entrance-pending]').forEach(card => card.removeAttribute('data-topic-entrance-pending'));
  }, {once:true});
  prepareCards();
}

function mount(root: HTMLElement) {
  if (mounted === root) return;
  const preloaded = warmed?.video;
  warmed = undefined;
  destroy();
  mounted = root;
  controller = new AbortController();
  const {signal} = controller;
  prepareTopicCards(root, signal);
  const imprint = root.querySelector<HTMLTemplateElement>('template[data-expedition-imprint]');
  if (imprint) {
    // Load the decoration independently of the catalog and only on its own topic.
    void import(imprint.dataset.expeditionImprint!).then(({bindExpeditionImprint}) => {
      if (!signal.aborted) bindExpeditionImprint(root, imprint, signal);
    }).catch(() => {});
  }
  const startMusic = bindTopicMusic(root, signal);
  let video = root.querySelector<HTMLVideoElement>('[data-topic-video]')!;
  const template = root.querySelector<HTMLTemplateElement>('[data-topic-video-sources]');
  if (!video || !template) {
    if (preloaded) releaseVideo(preloaded);
    startMusic?.();
    return;
  }

  const portrait = portraitQuery(template);
  const mobile = document.documentElement.dataset.ui === 'mobile';
  const poster = root.querySelector<HTMLImageElement>('[data-topic-poster]')!;
  const posters = root.querySelector<HTMLTemplateElement>('[data-topic-posters]')?.content;
  const widePoster = posters?.querySelector('img[data-wide]')?.getAttribute('src') || poster.src;
  const tallPoster = posters?.querySelector('img[data-tall]')?.getAttribute('src') ||
    root.querySelector<HTMLTemplateElement>('[data-topic-portrait-poster]')?.content.querySelector('img')?.getAttribute('src');
  const playButton = root.querySelector<HTMLButtonElement>('[data-topic-video-play]');
  let candidates = selectCandidates(template, video, mobile, mobile && portrait.matches);
  if (preloaded) {
    if (!preloaded.error && preloaded.src === candidates[0]) {
      // Keep the in-flight request and buffered bytes owned by this media element.
      for (const attribute of video.attributes) preloaded.setAttribute(attribute.name, attribute.value);
      video.replaceWith(preloaded);
      video = preloaded;
    } else releaseVideo(preloaded);
  }
  let index = 0;

  function offerPlayback() {
    poster.hidden = false;
    if (playButton) playButton.hidden = false;
    else root.addEventListener('click', retry, {once:true, signal});
    startMusic?.();
  }

  function play() {
    const source = video.src;
    void video.play().catch((error: DOMException) => {
      if (!signal.aborted && video.src === source && error.name === 'NotAllowedError') offerPlayback();
      // Network and decoder failures advance to the next source via the media error event.
    });
  }

  function loadCandidate() {
    video.classList.remove('is-playing');
    if (index >= candidates.length) { offerPlayback(); return; }
    if (playButton) playButton.hidden = true;
    if (video.src !== candidates[index] || video.error) video.src = candidates[index];
    play();
  }

  function selectSources() {
    const tall = mobile && portrait.matches;
    poster.src = (tall && tallPoster) || widePoster;
    poster.hidden = !mobile;
    candidates = selectCandidates(template, video, tall);
    index = 0;
    loadCandidate();
  }

  function retry() {
    if (index >= candidates.length) selectSources();
    else play();
  }

  video.muted = true;
  poster.addEventListener('error', () => {
    const url = new URL(poster.src);
    if (url.origin !== location.origin) poster.src = url.pathname;
  }, {signal});
  video.addEventListener('playing', () => {
    video.classList.add('is-playing');
    if (playButton) playButton.hidden = true;
    startMusic?.();
  }, {signal});
  video.addEventListener('error', () => {
    if (!video.error) return;
    index++;
    loadCandidate();
  }, {signal});
  playButton?.addEventListener('click', retry, {signal});
  if (mobile) portrait.addEventListener('change', selectSources, {signal});
  signal.addEventListener('abort', () => releaseVideo(video), {once:true});
  selectSources();
}

cancelPreloadOnPause(() => {
  if (warmed && !warmed.navigating) discardWarmVideo();
});

(window as any).WorkshopTopic = {mount, destroy, prepareCatalog, preloadHomePage, preloadHomeVideo};
