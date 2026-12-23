// Installed in the head, before the intro and before the home DOM exists.
// One cache per document, across desktop/mobile layouts and Swup body swaps.
const config = (document.currentScript as HTMLScriptElement).dataset;
const frames = new Map<number, Promise<string>>();
const pending = new Map<number, (url: string) => void>();
const mounted = new WeakMap<HTMLImageElement, Promise<void>>();
let worker: Worker | undefined;
let timeout: number;
let disabled = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined';

function stop(failed = false) {
  clearTimeout(timeout);
  worker?.terminate();
  worker = undefined;
  if (failed) {
    disabled = true;
    pending.forEach(resolve => resolve(''));
    pending.clear();
  }
}

function armTimeout() {
  clearTimeout(timeout);
  timeout = window.setTimeout(() => stop(true), 6000);
}

function render(id: number): Promise<string> {
  const existing = frames.get(id);
  if (existing) return existing;
  if (disabled || !id) return Promise.resolve('');
  const frame = new Promise<string>(resolve => {
    pending.set(id, resolve);
    try {
      if (!worker) {
        worker = new Worker(config.worker!, {name: 'nebula-covers'});
        worker.onerror = worker.onmessageerror = () => stop(true);
        worker.onmessage = ({data}) => {
          const resolveFrame = pending.get(data.id);
          if (!resolveFrame) return stop(true);
          // A shader error on one cover need not cancel the other queued scenes.
          resolveFrame(data.blob?.size ? URL.createObjectURL(data.blob) : '');
          pending.delete(data.id);
          if (pending.size) armTimeout();
          else stop();
        };
        armTimeout();
      }
      worker.postMessage(id);
    } catch { stop(true); }
  });
  frames.set(id, frame);
  return frame;
}

function bind(img: HTMLImageElement) {
  const existing = mounted.get(img);
  if (existing) return existing;
  const fallback = img.dataset.nebula!;
  const id = Number(/nebula-([1-7])\.webp$/.exec(fallback)?.[1]);
  const task = render(id).then(url => {
    if (!img.isConnected) return;
    if (url) img.addEventListener('error', () => { img.src = fallback; }, {once: true});
    img.src = url || fallback;
  });
  mounted.set(img, task);
  return task;
}

function mount(root: ParentNode = document) {
  root.querySelectorAll<HTMLImageElement>('img[data-nebula]').forEach(image => {
    // The inactive home layout never needs to decode a second set of covers.
    const list = image.closest('.home-article-list');
    if (list && list.hasAttribute('data-mobile-page') !== (document.documentElement.dataset.ui === 'mobile')) return;
    void bind(image);
  });
}

declare global {
  interface Window { __nebulaCovers: {mount: typeof mount; bind: typeof bind} }
}
window.__nebulaCovers = {mount, bind};
for (const id of config.start?.split(',') || []) if (id) void render(Number(id));
document.addEventListener('DOMContentLoaded', () => mount(), {once: true});
export {};
