import {bindTopicMusic, primeTopicMusic} from './workshop-topic-music';
import {canPreload} from './preload-policy';
import {setResource, clearResource, bindResources} from './workshop-resources';
import {startStream, reuseStream, releaseStream, setStreamSource} from './workshop-streaming';

let mounted: HTMLElement | null = null;
let controller: AbortController | undefined;
type Topic = {url: URL; sources: HTMLTemplateElement};
let catalog: {root: HTMLElement; topic: Topic | undefined; events: AbortController} | undefined;

function releaseVideo(video: HTMLVideoElement) {
  if (releaseStream(video)) return;
  clearResource(video);
  video.load();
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

function warmVideo(topic: Topic) {
  const video = document.createElement('video');
  const mobile = document.documentElement.dataset.ui === 'mobile';
  const [source] = selectCandidates(topic.sources, video, mobile && portraitQuery(topic.sources).matches);
  if (!source) return;
  void startStream(source, 'video');
}

function warmTopicPage(topic: Topic) {
  const swup = (window as any).swup;
  const path = topic.url.pathname + topic.url.search;
  if (swup?.cache.get(path)) return;
  void swup?.preload?.(path)?.then((page: {html: string} | undefined) => {
    if (page && !page.html.includes('data-topic-video')) swup.cache.delete(path);
  }).catch(() => {});
}

function prepareCatalog(root: HTMLElement) {
  if (catalog?.root === root) return;
  const topic = findTopic(root);
  const events = new AbortController();
  const {signal} = events;
  catalog = {root, topic, events};
  primeTopicMusic(root, signal);
  const card = root.querySelector<HTMLAnchorElement>('[data-catalog-topic]');
  if (!topic || !card) return;

  const onIntent = () => {
    if (!canPreload() || !(window as any).__workshopScope.catalogImagesReady) return;
    warmTopicPage(topic);
    warmVideo(topic);
  };
  for (const event of ['pointerenter', 'focusin', 'touchstart']) {
    card.addEventListener(event, onIntent, {signal, passive: true});
  }
  card.addEventListener('click', event => {
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      warmVideo(topic);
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
    if (catalog.topic && catalog.topic.url.pathname === nextPath) warmVideo(catalog.topic);
    catalog = undefined;
  }
}

function mount(root: HTMLElement) {
  if (mounted === root) return;
  destroy();
  mounted = root;
  controller = new AbortController();
  const {signal} = controller;
  const imprint = root.querySelector<HTMLTemplateElement>('template[data-expedition-imprint]');
  if (imprint) {
    // Load the decoration independently of the catalog and only on its own topic.
    void import(imprint.dataset.expeditionImprint!).then(({bindExpeditionImprint}) => {
      if (!signal.aborted) bindExpeditionImprint(root, imprint, signal);
    }).catch(() => {});
  }
  const startMusic = bindTopicMusic(root, signal);
  bindResources(root);
  let video = root.querySelector<HTMLVideoElement>('[data-topic-video]')!;
  const template = root.querySelector<HTMLTemplateElement>('[data-topic-video-sources]');
  if (!video || !template) {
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
  let candidates = selectCandidates(template, video, mobile && portrait.matches);
  if (candidates[0]) video = reuseStream(video, candidates[0]);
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
    const selected = candidates[index];
    if (video.src !== selected || video.error) setStreamSource(video, selected);
    play();
  }

  function selectSources() {
    const tall = mobile && portrait.matches;
    setResource(poster, (tall && tallPoster) || widePoster);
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

(window as any).WorkshopTopic = {mount, destroy, prepareCatalog,
  preloadSource(root: ParentNode) {
    const topic = findTopic(root);
    if (!topic) return;
    const mobile = document.documentElement.dataset.ui === 'mobile';
    return selectCandidates(topic.sources, document.createElement('video'), mobile && portraitQuery(topic.sources).matches)[0];
  }
};
