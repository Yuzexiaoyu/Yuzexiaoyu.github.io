import {bindTopicMusic, primeTopicMusic} from './workshop-topic-music';
import {canPreload} from './preload-policy';
import {originalResource, warmResource} from './workshop-resources';
import {packedSceneType, playTopicIntro, prepareTopicIntro, discardTopicIntro} from './workshop-topic-intro';
import {renderTopicScene} from './workshop-madoka-scene';

let mounted: HTMLElement | null = null;
let controller: AbortController | undefined;
let catalog: {root: HTMLElement; events: AbortController} | undefined;

// Start the direct catalog visit in the head, using the same promise as the card.
const leadCover = (document.currentScript as HTMLScriptElement | null)?.dataset.cover;
if (leadCover) void warmResource(leadCover, {priority: 'high'});

// This module is already in the head, before the full workshop bundle arrives.
// Keep the first attempts so the regular queue can retry each failure just once.
function startCatalogPreload() {
  const w = window as any;
  const template = document.querySelector<HTMLTemplateElement>('template[data-workshop-covers]');
  if (!template || !w.swup?.preload || w.__workshopPreloadStatus?.complete) return;
  const page: Promise<{html: string} | undefined> = w.swup.preload('/prints/').catch(() => undefined);
  const covers = new Map<string, Promise<string>>();
  template.content.querySelectorAll<HTMLElement>('[data-cover]').forEach(item => {
    const key = originalResource(item.dataset.cover!);
    covers.set(key, warmResource(key));
  });
  return {page, covers};
}

export type CatalogBatch = ReturnType<typeof startCatalogPreload>;

function warmTopicPage(card: HTMLAnchorElement) {
  const swup = (window as any).swup;
  const path = card.pathname + card.search;
  if (card.dataset.topicIntroPreload) (window as any).__workshopScope?.topicPages?.add(card.pathname);
  if (swup?.cache.get(path)) return;
  void swup?.preload?.(path)?.then((page: {html: string} | undefined) => {
    if (page && !/<iframe\b[^>]*\bdata-topic-background\s*=/i.test(page.html)) {
      swup.cache.delete(path);
    }
  }).catch(() => {});
}

function loadCatalogCovers(root: HTMLElement) {
  const critical: Promise<void>[] = [];
  // Share the queue's fetch even on a direct visit with the HTTP cache disabled.
  // Non-critical cards can finish independently of the intro warmup.
  root.querySelectorAll<HTMLImageElement>('img[data-cover], img[fetchpriority="high"]').forEach(image => {
    const url = image.dataset.cover;
    const high = image.getAttribute('fetchpriority') === 'high';
    const bound = url
      ? warmResource(url, {priority: high ? 'high' : 'auto'}).catch(() => url).then(src => { image.src = src; })
      : Promise.resolve();
    if (high) critical.push(bound.then(() => image.decode()).catch(() => {}));
  });
  return Promise.all(critical);
}

function afterCatalogCovers(root: HTMLElement, signal: AbortSignal, ready: () => void) {
  let settled = false, requested = false;
  let pending: number | undefined;
  const idle = typeof window.requestIdleCallback === 'function';
  const mayStart = () => settled && !requested && !signal.aborted && root.isConnected && canPreload() &&
    !(navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData;
  function schedule() {
    if (pending !== undefined || !mayStart()) return;
    const run = () => {
      pending = undefined;
      if (!mayStart()) return;
      requested = true;
      ready();
    };
    pending = idle ? window.requestIdleCallback(run, {timeout:300}) : window.setTimeout(run,160);
  }
  document.addEventListener('visibilitychange', schedule, {signal});
  window.addEventListener('online', schedule, {signal});
  signal.addEventListener('abort', () => {
    if (pending === undefined) return;
    if (idle) cancelIdleCallback(pending);
    else clearTimeout(pending);
  }, {once:true});
  void loadCatalogCovers(root).then(() => {
    settled = true;
    schedule();
  });
}

function prepareCatalog(root: HTMLElement) {
  if (catalog?.root === root) return;
  const cards = root.querySelectorAll<HTMLAnchorElement>('[data-workshop-topic-link]');
  const events = new AbortController();
  const {signal} = events;
  catalog = {root, events};
  primeTopicMusic(root, signal);

  const introCards = [...cards].filter(card => card.dataset.topicIntroPreload);
  afterCatalogCovers(root, signal, () => {
    for (const card of introCards) {
      void prepareTopicIntro(card, signal, 'low', true).catch(() => {});
      warmTopicPage(card);
    }
  });

  for (const card of cards) {
    const onIntent = (event: Event) => {
      if (!canPreload()) return;
      const intro = card.dataset.topicIntroPreload;
      if (intro) void prepareTopicIntro(card, signal, 'high', event.type === 'pointerenter').catch(() => {});
      if (intro || (window as any).__workshopScope.catalogImagesReady) warmTopicPage(card);
    };
    const intents = ['pointerenter', 'focusin', 'touchstart'];
    if (card.dataset.topicIntroPreload) intents.push('pointerdown');
    for (const event of intents) {
      card.addEventListener(event, onIntent, {signal, passive: true});
    }
  }
}

function destroy(next = '') {
  discardTopicIntro(next);
  controller?.abort();
  mounted?.querySelector('iframe[data-topic-background]')?.removeAttribute('src');
  controller = undefined;
  mounted = null;
  catalog?.events.abort();
  catalog = undefined;
}

function mount(root: HTMLElement) {
  if (mounted === root) return;
  destroy(location.pathname);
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
  const intro = root.querySelector<HTMLIFrameElement>('iframe[data-topic-intro]');
  if (!intro) startMusic?.();
  const frame = root.querySelector<HTMLIFrameElement>('iframe[data-topic-background]');
  const source = frame?.dataset.topicBackground;
  // Also reset the entrance on a browser history restore, where the previous
  // document has already completed its reveal.
  root.toggleAttribute('data-topic-loading', !!intro && !!source && root.dataset.topic === 'expedition-33');
  if (!frame || !source) return;

  // Heavy scene files are never downloaded speculatively. Leaving the topic cancels the mount.
  const active = () => !signal.aborted && frame.isConnected;
  const loadBackground = (onBytes?: (received: number) => void) => {
    const type = frame.dataset.topicEncoding === 'windows-1252' ? packedSceneType : 'text/html;charset=utf-8';
    const options = {type, signal, onBytes};
    return warmResource(source, options)
      .catch(() => active() ? warmResource(source, options) : null)
      .catch(() => null);
  };
  const low = root.dataset.topic === 'expedition-33' &&
    ((window as any).__isMobileUI?.() || matchMedia('(max-width: 680px)').matches);
  const sceneURL = (url: string | null) => url && low ? url + '#quality=low' : url;
  if (intro) {
    // The opaque topic covers the blog's star field for the entire visit.
    (window as any).__madokaCoversWarp = true;
    signal.addEventListener('abort', () => { delete (window as any).__madokaCoversWarp; }, {once:true});
    // A full-page back/forward visit remounts the intro as well as a Swup visit.
    window.addEventListener('pagehide', () => destroy(), {signal, once: true});
    // Start the scene immediately. Wait for its first paint and any input
    // channel before the intro begins to open.
    // Fetch returns decoded bytes. Use the fingerprinted asset's original
    // size even if the server compresses it or omits Content-Length.
    const total = Number(frame.dataset.topicBytes);
    const startScene = (onProgress: (fraction: number) => void) => {
      const background = loadBackground(received => {
        if (total > 0) onProgress(received / total);
      }).then(url => {
        if (url) onProgress(1); // Cached object URLs have no new response stream.
        return sceneURL(url);
      });
      return renderTopicScene(frame, background, signal);
    };
    void playTopicIntro(intro, signal, startScene, startMusic).then(ready => {
      if (!active()) return;
      if (root.hasAttribute('data-topic-loading')) {
        root.removeAttribute('data-topic-loading');
        (window as any).WorkshopIntro?.refresh(root);
      }
      if (ready) return;
      const status = root.querySelector<HTMLElement>('[data-topic-background-status]');
      if (status) status.hidden = false;
    });
  } else {
    void loadBackground().then(url => {
      if (!url || !active()) return;
      frame.src = sceneURL(url)!;
    });
  }
}

(window as any).WorkshopTopic = {mount, destroy, prepareCatalog, startCatalogPreload};
