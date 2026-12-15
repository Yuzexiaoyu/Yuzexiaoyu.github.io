import {bindTopicMusic, primeTopicMusic} from './workshop-topic-music';
import {canPreload} from './preload-policy';
import {originalResource, warmResource} from './workshop-resources';

let mounted: HTMLElement | null = null;
let controller: AbortController | undefined;
let catalog: {root: HTMLElement; card: HTMLAnchorElement | null; events: AbortController} | undefined;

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

function warmBackground(card: HTMLAnchorElement) {
  const source = card.dataset.topicBackground;
  if (source) void warmResource(source).catch(() => {});
}

function warmTopicPage(card: HTMLAnchorElement) {
  const swup = (window as any).swup;
  const path = card.pathname + card.search;
  if (swup?.cache.get(path)) return;
  void swup?.preload?.(path)?.then((page: {html: string} | undefined) => {
    if (page && !page.html.includes('data-topic-background')) swup.cache.delete(path);
  }).catch(() => {});
}

function prepareCatalog(root: HTMLElement) {
  if (catalog?.root === root) return;
  const card = root.querySelector<HTMLAnchorElement>('[data-catalog-topic]');
  const events = new AbortController();
  const {signal} = events;
  catalog = {root, card, events};
  primeTopicMusic(root, signal);
  if (!card) return;

  const onIntent = () => {
    if (!canPreload() || !(window as any).__workshopScope.catalogImagesReady) return;
    warmTopicPage(card);
    warmBackground(card);
  };
  for (const event of ['pointerenter', 'focusin', 'touchstart']) {
    card.addEventListener(event, onIntent, {signal, passive: true});
  }
  card.addEventListener('click', event => {
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      warmBackground(card);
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
    if (catalog.card && catalog.card.pathname === nextPath) warmBackground(catalog.card);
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
  bindTopicMusic(root, signal)?.();
  const frame = root.querySelector<HTMLIFrameElement>('iframe[data-topic-background]');
  const source = frame?.dataset.topicBackground;
  if (!frame || !source) return;

  // Only a real visit creates the rendering context. Reuse even an in-flight preload.
  void warmResource(source).catch(() => source).then(url => {
    if (!signal.aborted && frame.isConnected) frame.src = url;
  });
}

(window as any).WorkshopTopic = {mount, destroy, prepareCatalog, startCatalogPreload};
