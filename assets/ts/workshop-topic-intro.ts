import {warmResource} from './workshop-resources';

export const packedSceneType = 'text/html;charset=windows-1252';

// Seconds of visible playback. Each sandbox advances its meter and artwork
// together on its own paint clock, even if the scene was ready before entry.
const introTiming = {hold: 0.1, duration: 1.8, maxStep: 0.065, lead: 0.14};

function warmTopicIntro(source: string, priority: 'high' | 'low' = 'high'): Promise<string> {
  return warmResource(source, {type: packedSceneType, priority});
}

// Swup replaces <body>. A paused sandbox outside it can be moved into the
// wallpaper without reloading its document on browsers with atomic DOM moves.
const prepared = new Map<string, HTMLIFrameElement>();
const paintedStandby = new WeakSet<HTMLIFrameElement>();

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
  // Standby means that the first frame has already been drawn, not just fetched.
  window.addEventListener('message', event => {
    if (event.origin === 'null' && event.source === frame.contentWindow && event.data === 'madoka-loader-standby') {
      paintedStandby.add(frame);
    }
  }, {signal});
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
  const wallpaper = slot.parentElement!;
  const still = wallpaper.querySelector<HTMLElement>('.wk-topic-still');
  const background = wallpaper.querySelector<HTMLIFrameElement>('iframe[data-topic-background]');
  const showWallpaper = () => wallpaper.classList.remove('is-preparing');
  wallpaper.classList.add('is-preparing');
  if (still) still.hidden = true;
  let frame = slot;
  let done = false, painted = false, opening = false;
  let ready: boolean | undefined;
  // Bytes only raise the ceiling. A retry must never rewind the animation.
  let progress = 0;
  const sendProgress = () => frame.contentWindow?.postMessage({madokaProgress: progress}, '*');
  const scene = startScene(fraction => {
    if (done || ready !== undefined) return;
    const next = Math.min(99, Math.floor(fraction * 100));
    if (next <= progress) return;
    progress = next;
    if (painted) sendProgress();
  });
  await new Promise<void>(resolve => {
    const showStill = () => { if (still && !signal.aborted) still.hidden = false; };
    // The animation clock pauses in a background tab. Guard only visible
    // startup and exit, leaving network waits to the scene's own timeouts.
    let watchdog: number;
    function watchAnimation() {
      clearTimeout(watchdog);
      if (!document.hidden && (!painted || ready !== undefined)) watchdog = window.setTimeout(finish, 12000);
    }
    document.addEventListener('visibilitychange', watchAnimation);
    watchAnimation();
    function finish() {
      if (done) return;
      done = true;
      // A failed curtain can leave without ever sending the opening timestamp.
      if (ready) background?.contentWindow?.postMessage({madokaOpening: 0}, '*');
      clearTimeout(watchdog);
      document.removeEventListener('visibilitychange', watchAnimation);
      if (!ready) showStill();
      window.removeEventListener('message', onSceneMessage);
      signal.removeEventListener('abort', finish);
      showWallpaper();
      frame.hidden = true;
      frame.removeAttribute('src');
      resolve();
    }
    function reveal() {
      if (done || !painted || ready === undefined) return;
      watchAnimation();
      frame.contentWindow?.postMessage(ready ? 'madoka-loader-reveal' : 'madoka-loader-fallback', '*');
    }
    function start() {
      frame.contentWindow?.postMessage({madokaStart: introTiming, madokaDpr: window.devicePixelRatio}, '*');
    }
    function onSceneMessage(event: MessageEvent) {
      if (event.origin !== 'null' || event.source !== frame.contentWindow) return;
      if (event.data === 'madoka-loader-standby') {
        showWallpaper();
        start();
      } else if (!painted && event.data === 'madoka-loader-ready') {
        painted = true;
        clearTimeout(watchdog);
        showWallpaper();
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
          if (paintedStandby.has(frame)) showWallpaper();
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
