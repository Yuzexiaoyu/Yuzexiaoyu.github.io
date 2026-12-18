import {warmResource} from './workshop-resources';

export const packedSceneType = 'text/html;charset=windows-1252';

function warmTopicIntro(source: string, priority: 'high' | 'low' = 'high'): Promise<string> {
  return warmResource(source, {type: packedSceneType, priority});
}

// Swup replaces <body>. A paused sandbox outside it can be moved into the
// wallpaper without reloading its document on browsers with atomic DOM moves.
let prepared: {url: string; frame: HTMLIFrameElement} | undefined;

export function discardTopicIntro() {
  prepared?.frame.remove();
  prepared = undefined;
}

export async function prepareTopicIntro(source: string, signal: AbortSignal, priority: 'high' | 'low', waitForCard?: HTMLElement) {
  const url = await warmTopicIntro(source, priority);
  if (signal.aborted || prepared?.url === url || !Element.prototype.moveBefore) return;
  // Fetch immediately, but keep the 4K standby paint out of the cover zoom.
  // A pointer exit can reverse the transition. A press skips this wait.
  const cover = waitForCard?.querySelector('.wk-card-image > img');
  while (cover) {
    const zoom = cover.getAnimations().find(animation =>
      'transitionProperty' in animation && animation.transitionProperty === 'transform' && animation.playState === 'running');
    if (!zoom) break;
    await zoom.finished.catch(() => {});
    if (signal.aborted || prepared?.url === url) return;
  }
  discardTopicIntro();
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('aria-hidden', 'true');
  frame.referrerPolicy = 'no-referrer';
  frame.tabIndex = -1;
  // Keep a normal-sized viewport so the browser can decode and paint the
  // exact first frame without running the timeline or intercepting input.
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;opacity:0;pointer-events:none';
  frame.src = url;
  prepared = {url, frame};
  document.documentElement.append(frame);
}

export function playTopicIntro(slot: HTMLIFrameElement, signal: AbortSignal, scene: Promise<boolean>): Promise<void> {
  const source = slot.dataset.topicIntro;
  if (!source || signal.aborted) return Promise.resolve();
  const poster = slot.parentElement!.querySelector<HTMLElement>('.wk-topic-poster');
  const still = slot.parentElement!.querySelector<HTMLElement>('.wk-topic-still');
  const background = slot.parentElement!.querySelector<HTMLIFrameElement>('iframe[data-topic-background]');
  if (poster) poster.hidden = false;
  if (still) still.hidden = true;
  let frame = slot;
  return new Promise(resolve => {
    let done = false, painted = false, released = false, opening = false;
    // Keep the UHD fallback off the critical path. A slow scene still gets
    // five seconds to fetch it before the curtain can open on timeout.
    const showStill = () => { if (still && !signal.aborted) still.hidden = false; };
    const stillTimer = window.setTimeout(showStill, 2500);
    const watchdog = window.setTimeout(finish, 12000);
    // A blocked download must not trap the visitor behind the curtain.
    const fallback = window.setTimeout(reveal, 7500);
    function finish() {
      if (done) return;
      done = true;
      if (opening) background?.contentWindow?.postMessage({madokaOpening: 0}, '*');
      clearTimeout(watchdog);
      clearTimeout(fallback);
      clearTimeout(stillTimer);
      if (!released) showStill();
      window.removeEventListener('message', onSceneMessage);
      signal.removeEventListener('abort', finish);
      if (poster) poster.hidden = true;
      frame.hidden = true;
      frame.removeAttribute('src');
      resolve();
    }
    function reveal() {
      released = true;
      if (painted && !done) frame.contentWindow?.postMessage('madoka-loader-reveal', '*');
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
      } else if (event.data === 'madoka-loader-ready') {
        painted = true;
        if (poster) poster.hidden = true;
        if (released) reveal();
      } else if (painted && released && !opening && Number.isFinite(event.data?.madokaOpening)) {
        // Relay one shared time reference, even when the sandbox runs in a different process.
        opening = true;
        background?.contentWindow?.postMessage({madokaOpening: event.data.madokaOpening}, '*');
      } else if (event.data === 'madoka-loader-done' || event.data === 'madoka-loader-failed') {
        finish();
      }
    }
    window.addEventListener('message', onSceneMessage);
    signal.addEventListener('abort', finish, {once:true});
    void scene.then(ready => {
      clearTimeout(stillTimer);
      if (!ready) showStill();
      reveal();
    });
    void warmTopicIntro(source).catch(error => {
      if (done) throw error;
      return warmTopicIntro(source);
    }).then(url => {
      if (done) return;
      if (!slot.isConnected) { finish(); return; }
      if (prepared?.url === url && prepared.frame.isConnected) {
        // Resetting sandbox or src would discard the prepared document.
        const warm = prepared.frame;
        try {
          slot.parentElement!.moveBefore(warm, slot);
        } catch {
          // A document replacement can make an atomic move unavailable.
          discardTopicIntro();
        }
        if (prepared) {
          prepared = undefined;
          frame = warm;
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
}
