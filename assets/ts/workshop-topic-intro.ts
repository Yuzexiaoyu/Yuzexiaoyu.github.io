import {warmResource} from './workshop-resources';

export const packedSceneType = 'text/html;charset=windows-1252';

function warmTopicIntro(source: string, priority: 'high' | 'low' = 'high'): Promise<string> {
  return warmResource(source, {type: packedSceneType, priority});
}

// Swup replaces <body>. A paused sandbox outside it can be moved into the
// wallpaper without reloading its document on browsers with atomic DOM moves.
const prepared = new Map<string, HTMLIFrameElement>();

export function discardTopicIntro(next = '') {
  const destination = next && new URL(next, location.href).pathname;
  for (const [url, frame] of prepared) {
    if (frame.dataset.destination === destination) continue;
    frame.remove();
    prepared.delete(url);
  }
}

export async function prepareTopicIntro(card: HTMLAnchorElement, signal: AbortSignal, priority: 'high' | 'low', waitForZoom: boolean) {
  const url = await warmTopicIntro(card.dataset.topicIntroPreload!, priority);
  if (signal.aborted || prepared.has(url) || !Element.prototype.moveBefore) return;
  // Fetch immediately, but keep the 4K standby paint out of the cover zoom.
  // A pointer exit can reverse the transition. A press skips this wait.
  const cover = waitForZoom && card.querySelector('.wk-card-image > img');
  while (cover) {
    const zoom = cover.getAnimations().find(animation =>
      'transitionProperty' in animation && animation.transitionProperty === 'transform' && animation.playState === 'running');
    if (!zoom) break;
    await zoom.finished.catch(() => {});
    if (signal.aborted || prepared.has(url)) return;
  }
  const frame = document.createElement('iframe');
  frame.dataset.destination = card.pathname;
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('aria-hidden', 'true');
  frame.referrerPolicy = 'no-referrer';
  frame.tabIndex = -1;
  // Keep a normal-sized viewport so the browser can decode and paint the
  // exact first frame without running the timeline or intercepting input.
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;opacity:0;pointer-events:none';
  frame.src = url;
  prepared.set(url, frame);
  document.documentElement.append(frame);
}

export async function playTopicIntro(
  slot: HTMLIFrameElement, signal: AbortSignal,
  startScene: (onProgress: (fraction: number) => void) => Promise<boolean>,
  startMusic?: () => void
): Promise<boolean> {
  const source = slot.dataset.topicIntro;
  if (signal.aborted) return false;
  if (!source) {
    startMusic?.();
    return startScene(() => {});
  }
  const poster = slot.parentElement!.querySelector<HTMLElement>('.wk-topic-poster');
  const still = slot.parentElement!.querySelector<HTMLElement>('.wk-topic-still');
  const background = slot.parentElement!.querySelector<HTMLIFrameElement>('iframe[data-topic-background]');
  if (poster) poster.hidden = false;
  if (still) still.hidden = true;
  let frame = slot;
  let done = false, painted = false, opening = false;
  let ready: boolean | undefined;
  // A prepared sandbox may replace the slot after the download has started.
  // Replay the latest percentage when it paints. Only a ready scene gets 100%.
  let progress = 0;
  const sendProgress = () => frame.contentWindow?.postMessage({madokaProgress: progress}, '*');
  const scene = startScene(fraction => {
    if (done || ready !== undefined) return;
    const next = Math.min(99, Math.floor(fraction * 100));
    if (next === progress) return;
    progress = next;
    if (painted) sendProgress();
  });
  await new Promise<void>(resolve => {
    const showStill = () => { if (still && !signal.aborted) still.hidden = false; };
    const stillTimer = window.setTimeout(showStill, 2500);
    // Guard loader startup and exit. The background has its own network and
    // renderer timeouts, so a slow transfer must not trigger an early reveal.
    let watchdog = window.setTimeout(finish, 12000);
    function finish() {
      if (done) return;
      done = true;
      // A failed curtain can leave without ever sending the opening timestamp.
      if (ready) background?.contentWindow?.postMessage({madokaOpening: 0}, '*');
      clearTimeout(watchdog);
      clearTimeout(stillTimer);
      if (!ready) showStill();
      window.removeEventListener('message', onSceneMessage);
      signal.removeEventListener('abort', finish);
      if (poster) poster.hidden = true;
      frame.hidden = true;
      frame.removeAttribute('src');
      resolve();
    }
    function reveal() {
      if (done || !painted || ready === undefined) return;
      watchdog = window.setTimeout(finish, 12000);
      frame.contentWindow?.postMessage(ready ? 'madoka-loader-reveal' : 'madoka-loader-fallback', '*');
    }
    function start() {
      // Only the engraved horse needs the final display scale for filtering.
      frame.contentWindow?.postMessage({madokaDpr: window.devicePixelRatio}, '*');
      frame.contentWindow?.postMessage('madoka-loader-start', '*');
    }
    function onSceneMessage(event: MessageEvent) {
      if (event.origin !== 'null' || event.source !== frame.contentWindow) return;
      if (event.data === 'madoka-loader-standby') {
        start();
      } else if (!painted && event.data === 'madoka-loader-ready') {
        painted = true;
        clearTimeout(watchdog);
        if (poster) poster.hidden = true;
        if (ready === undefined) sendProgress();
        else reveal();
      } else if (painted && ready !== undefined && !opening && Number.isFinite(event.data?.madokaOpening)) {
        // Relay one shared time reference, even when the sandbox runs in a different process.
        opening = true;
        background?.contentWindow?.postMessage({madokaOpening: event.data.madokaOpening}, '*');
      } else if (opening && event.data === 'madoka-loader-tear-start') {
        startMusic?.();
      } else if (event.data === 'madoka-loader-done' || event.data === 'madoka-loader-failed') {
        finish();
      }
    }
    window.addEventListener('message', onSceneMessage);
    signal.addEventListener('abort', finish, {once:true});
    void scene.then(result => {
      if (done) return;
      ready = result;
      clearTimeout(stillTimer);
      if (ready) {
        // Keep the painted frame and input port, but spare the GPU a second
        // 4K animation until the curtain announces its opening.
        background?.contentWindow?.postMessage('madoka-scene-covered', '*');
      } else showStill();
      reveal();
    });
    void warmTopicIntro(source).catch(error => {
      if (done) throw error;
      return warmTopicIntro(source);
    }).then(url => {
      if (done) return;
      if (!slot.isConnected) { finish(); return; }
      const warm = prepared.get(url);
      if (warm?.isConnected) {
        // Resetting sandbox or src would discard the prepared document.
        try {
          slot.parentElement!.moveBefore(warm, slot);
        } catch {
          // A document replacement can make an atomic move unavailable.
          discardTopicIntro();
        }
        if (prepared.delete(url)) {
          frame = warm;
          delete frame.dataset.destination;
          frame.className = slot.className;
          frame.title = slot.title;
          frame.dataset.topicIntro = source;
          frame.removeAttribute('style');
          slot.remove();
          start();
          return;
        }
      }
      discardTopicIntro();
      frame.hidden = false;
      frame.src = url;
    }).catch(finish);
  });
  // A failed intro can skip the tear. The music starter runs at most once.
  if (!signal.aborted) startMusic?.();
  return scene;
}
