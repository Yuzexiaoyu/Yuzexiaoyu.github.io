import {bindTopicMusic, primeTopicMusic} from './workshop-topic-music';
import {canPreload} from './preload-policy';
import {originalResource, warmResource} from './workshop-resources';
import {packedSceneType, playTopicIntro, prepareTopicIntro, discardTopicIntro} from './workshop-topic-intro';
import {renderMadokaScene} from './workshop-madoka-scene';

let mounted: HTMLElement | null = null;
let controller: AbortController | undefined;
let catalog: {root: HTMLElement; events: AbortController} | undefined;

// This module is already in the head, before the full workshop bundle arrives.
// Keep the first attempts so the regular queue can retry each failure just once.
function startCatalogPreload() {
  const w = window as any;
  const template = document.querySelector<HTMLTemplateElement>('template[data-workshop-covers]');
  if (!template || !w.swup?.preload || w.__workshopPreloadStatus?.complete) return;
  const page: Promise<{html: string} | undefined> = w.swup.preload('/prints/').catch(() => undefined);
  const covers = new Map<string, Promise<string>>();
  template.content.querySelectorAll('img[src]').forEach(image => {
    const key = originalResource(image.getAttribute('src')!);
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

function afterCatalogCovers(root: HTMLElement, signal: AbortSignal, ready: () => void) {
  const covers = [...root.querySelectorAll<HTMLImageElement>('img[fetchpriority="high"]')];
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
  void Promise.all(covers.map(image => image.decode().catch(() => {}))).then(() => {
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
  if (introCards.length) afterCatalogCovers(root, signal, () => {
    for (const card of introCards) {
      void prepareTopicIntro(card.dataset.topicIntroPreload!, signal, 'low').catch(() => {});
      warmTopicPage(card);
    }
  });

  for (const card of cards) {
    const onIntent = () => {
      if (!canPreload()) return;
      const intro = card.dataset.topicIntroPreload;
      if (intro) void prepareTopicIntro(intro, signal, 'high').catch(() => {});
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
  if (!/^\/prints\/madoka\/?(?:[?#]|$)/.test(next)) discardTopicIntro();
  controller?.abort();
  mounted?.querySelector('iframe[data-topic-background]')?.removeAttribute('src');
  controller = undefined;
  mounted = null;
  catalog?.events.abort();
  catalog = undefined;
}

// A sandbox in a separate process can keep the old DPR when only the
// host display changes. The intro can also be moved in from the catalog.
function syncMadokaDensity(root: HTMLElement, signal: AbortSignal) {
  let ratio = window.devicePixelRatio;
  const sync = (source?: MessageEventSource | null) => {
    for (const frame of root.querySelectorAll<HTMLIFrameElement>('iframe[data-topic-intro], iframe[data-topic-background]')) {
      if (source && source !== frame.contentWindow) continue;
      if (frame.hasAttribute('src')) frame.contentWindow?.postMessage({madokaDpr: ratio}, '*');
    }
  };
  // Density changes do not always dispatch resize or media query events.
  // Read only DPR on steady frames, without measuring layout or posting messages.
  function watch() {
    if (ratio !== window.devicePixelRatio) {
      ratio = window.devicePixelRatio;
      sync();
    }
    raf = requestAnimationFrame(watch);
  }
  let raf = requestAnimationFrame(watch);
  signal.addEventListener('abort', () => cancelAnimationFrame(raf), {once:true});
  window.addEventListener('message', event => {
    if (event.origin === 'null' && (event.data === 'madoka-loader-ready' || event.data === 'madoka-scene-ready')) sync(event.source);
  }, {signal});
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
  bindTopicMusic(root, signal)?.();
  const frame = root.querySelector<HTMLIFrameElement>('iframe[data-topic-background]');
  const source = frame?.dataset.topicBackground;
  if (!frame || !source) return;

  // Heavy scene files are never downloaded speculatively. Leaving the topic cancels the mount.
  const active = () => !signal.aborted && frame.isConnected;
  const options = frame.dataset.topicEncoding === 'windows-1252' ? {type:packedSceneType, signal} : undefined;
  const background = warmResource(source, options)
    .catch(() => active() ? warmResource(source, options) : null)
    .catch(() => null);
  const intro = root.querySelector<HTMLIFrameElement>('iframe[data-topic-intro]');
  if (intro) {
    syncMadokaDensity(root, signal);
    // The opaque topic covers the blog's star field for the entire visit.
    (window as any).__madokaCoversWarp = true;
    signal.addEventListener('abort', () => { delete (window as any).__madokaCoversWarp; }, {once:true});
    // A full-page back/forward visit remounts the intro as well as a Swup visit.
    window.addEventListener('pagehide', () => destroy(), {signal, once: true});
    // Start the scene immediately. Its first painted frame and input channel
    // must both be ready before the intro begins to open.
    const scene = renderMadokaScene(frame, background, signal);
    void playTopicIntro(intro, signal, scene).then(async () => {
      const ready = await scene;
      if (!active() || ready) return;
      const status = root.querySelector<HTMLElement>('[data-topic-background-status]');
      if (status) status.hidden = false;
    });
  } else {
    void background.then(url => {
      if (!url || !active()) return;
      const mobile = (window as any).__isMobileUI?.() || matchMedia('(max-width: 680px)').matches;
      frame.src = mobile ? url + '#quality=low' : url;
    });
  }
}

(window as any).WorkshopTopic = {mount, destroy, prepareCatalog, startCatalogPreload};
