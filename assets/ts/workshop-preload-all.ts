import {catalogEntries, workshopPreloadCatalog} from './workshop-public';
import {productVideoSource, warmProductVideo} from './workshop-preload';
import type {CatalogBatch} from './workshop-topic';
import type {Asset} from './workshop-shared';
import {warmResource, warmResourceWithFallback, reserveResource, originalResource} from './workshop-resources';
import {canPreload} from './preload-policy';
import {startStream} from './workshop-streaming';

const w = window as any;
let pending: Promise<void> | undefined;
let complete = false;

function whenVisibleOnline(): Promise<void> {
  if (canPreload()) return Promise.resolve();
  return new Promise(resolve => {
    const check = () => {
      if (!canPreload()) return;
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
      resolve();
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
  });
}

export function preloadEntireWorkshop(source: string, batch?: CatalogBatch): Promise<void> {
  if (complete) return Promise.resolve();
  if (pending) return pending;
  w.__workshopScope.priority = true;
  w.__workshopScope.catalogImagesReady = false;
  w.__workshopScope.topicMediaStarted = false;
  w.__workshopScope.topicCoversReady = false;
  pending = (async () => {
    const catalog = await workshopPreloadCatalog(source);
    const tasks: (() => Promise<unknown>)[] = [];
    const components: (() => Promise<unknown>)[] = [];
    const urls = new Set<string>();
    const catalogImages = new Set<string>();
    const topicCovers = new Set<string>();
    const topicAudio = new Set<string>();
    const productVideos = new Map<string, Asset>();
    const backgrounds = new Set<string>();
    const topicPages: Set<string> = w.__workshopScope.topicPages = new Set<string>();
    const fallbacks = new Map<string, string>();
    const pages = new Set<string>(['/prints/']);
    const video = document.createElement('video');
    const add = (url?: string | null, fallback?: string | null) => {
      if (!url) return;
      const key = originalResource(url);
      if (urls.has(key)) return;
      urls.add(key);
      reserveResource(key);
      if (fallback && originalResource(fallback) !== key) fallbacks.set(key, fallback);
    };
    const prioritizeImage = (url?: string | null) => {
      if (!url) return;
      add(url);
      catalogImages.add(originalResource(url));
    };
    // Wait for the first covers even if the catalog HTML fails both attempts.
    batch?.covers.forEach((_, url) => prioritizeImage(url));
    const addTopic = (path: string) => {
      pages.add(path);
      topicPages.add(path);
    };
    const addTopicCover = (url?: string | null) => {
      if (!url) return;
      add(url);
      topicCovers.add(originalResource(url));
    };
    for (const entry of catalog.entries.filter(entry => entry.status === 'published')) {
      pages.add('/prints/detail/');
      if (entry.topic) {
        addTopic(`/prints/${encodeURIComponent(entry.topic)}/`);
        addTopicCover(entry.images[0]?.url);
      }
      entry.images.forEach(asset => add(asset.url));
      entry.videos?.forEach(asset => {
        const source = productVideoSource(video, asset).url;
        if (source) productVideos.set(originalResource(source), asset);
      });
      add(entry.model?.brotli_url?.startsWith('https:') ? entry.model.brotli_url : entry.model?.url, entry.model?.url);
    }
    add(catalog.settings.qq_image?.url);
    const swup = w.swup;
    const enqueuePage = (path: string) => {
      if (!swup?.preload) return;
      let early = path === '/prints/' ? batch?.page : undefined;
      tasks.push(async () => {
        const request = early ?? swup.preload(path);
        early = undefined;
        const page = await request;
        if (!page?.html) throw new Error(`Workshop page failed: ${path}`);
        const parsed = new DOMParser().parseFromString(page.html, 'text/html');
        const kind = path === '/prints/' ? 'catalog' : path === '/prints/detail/' ? 'detail' : 'topic';
        const root = parsed.querySelector(`[data-workshop="${kind}"]`);
        if (!root) { swup.cache.delete(path); throw new Error('Invalid workshop page'); }
        if (path === '/prints/') {
          root.querySelectorAll<HTMLAnchorElement>('a[data-catalog-topic]').forEach(link => {
            const url = new URL(link.getAttribute('href')!, location.origin);
            if (w.__workshopScope.isWorkshop(url.href)) addTopic(url.pathname);
          });
          // Templates hold topic/detail media, not images displayed on the catalog.
          root.querySelectorAll('img[src]').forEach(image => prioritizeImage(image.getAttribute('src')));
          const hidden = root.getAttribute('data-catalog-hidden')?.split(' ') ?? [];
          for (const entry of catalogEntries(catalog.entries.filter(entry => entry.status === 'published'), hidden)) {
            prioritizeImage(entry.images[0]?.url);
          }
        }
        root.querySelectorAll('[data-topic-grid] [data-topic-item] img[src]')
          .forEach(image => addTopicCover(image.getAttribute('src')));
        root.querySelectorAll('img[src]').forEach(image => add(image.getAttribute('src')));
        root.querySelectorAll('template').forEach(template => {
          template.content.querySelectorAll('img[src]').forEach(image => add(image.getAttribute('src')));
        });
        root.querySelectorAll('audio[src]').forEach(audio => {
          const key = originalResource(audio.getAttribute('src')!);
          urls.add(key);
          topicAudio.add(key);
        });
        root.querySelectorAll<HTMLElement>('[data-topic-background]').forEach(element => {
          const url = element.dataset.topicBackground;
          if (!url) return;
          add(url);
          backgrounds.add(originalResource(url));
        });
        const module = parsed.querySelector<HTMLTemplateElement>('[data-expedition-imprint]')?.dataset.expeditionImprint;
        if (module) components.push(() => import(module));
        parsed.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]').forEach(link => {
          if (link.getAttribute('href')?.includes('expedition-imprint')) components.push(async () => {
            const response = await fetch(link.getAttribute('href')!, {cache:'force-cache'});
            if (!response.ok) throw new Error('Workshop stylesheet failed');
            await response.arrayBuffer();
          });
        });
      });
    };
    let failures = 0;
    const attempt = async (task: () => Promise<unknown>) => {
      try { await task(); }
      catch {
        // A transient failure must not poison the shared cache or the rest of the queue.
        await whenVisibleOnline();
        try { await task(); } catch { failures++; }
      }
    };
    const run = async () => {
      while (tasks.length) {
        await whenVisibleOnline();
        const task = tasks.shift();
        if (!task) return;
        await attempt(task);
      }
    };
    // Finish every catalog image before any speculative detail, topic or large media.
    enqueuePage('/prints/');
    await Promise.all(Array.from({length: 6}, run));
    for (const url of catalogImages) {
      tasks.push(() => {
        const early = batch?.covers.get(url);
        batch?.covers.delete(url);
        return early ?? warmResource(url);
      });
    }
    await Promise.all(Array.from({length: 6}, run));
    w.__workshopScope.catalogImagesReady = true;
    // Discover the scene, music and covers before starting any detail downloads.
    for (const path of topicPages) enqueuePage(path);
    await Promise.all(Array.from({length: 6}, run));
    await whenVisibleOnline();
    // Start the HTML download alongside music. Covers can load while it is in flight.
    const scenes = Array.from(backgrounds, url => attempt(() => warmResource(url)));
    for (const url of topicAudio) tasks.push(() => startStream(url, 'audio'));
    await Promise.all(Array.from({length: 6}, run));
    w.__workshopScope.topicMediaStarted = true;
    for (const url of topicCovers) if (!catalogImages.has(url)) {
      tasks.push(() => warmResourceWithFallback(url));
    }
    await Promise.all(Array.from({length: 6}, run));
    w.__workshopScope.topicCoversReady = true;
    for (const path of pages) if (path !== '/prints/' && !topicPages.has(path)) enqueuePage(path);
    await Promise.all(Array.from({length: 6}, run));
    for (const url of urls) if (!catalogImages.has(url) && !topicCovers.has(url) && !topicAudio.has(url) && !backgrounds.has(url)) {
      tasks.push(() => warmResourceWithFallback(url, fallbacks.get(url)));
    }
    for (const asset of productVideos.values()) tasks.push(() => warmProductVideo(asset));
    tasks.push(...components);
    if (catalog.entries.some(entry => entry.model)) tasks.push(() => w.WorkshopApp.loadViewer());
    await Promise.all([...scenes, ...Array.from({length: 6}, run)]);
    complete = failures === 0;
    w.__workshopPreloadStatus = {complete, failures, resources: urls.size + productVideos.size,
      pages: pages.size, streaming: topicAudio.size + productVideos.size};
  })().finally(() => {
    pending = undefined;
    w.__workshopScope.priority = false;
  });
  return pending;
}
