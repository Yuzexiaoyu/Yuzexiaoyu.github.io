import {warmResource} from './workshop-resources';

export const packedSceneType = 'text/html;charset=windows-1252';

// This small, inert download can be shared across Swup visits. Never give it
// the intro's abort signal; only the iframe and its listeners belong to a visit.
export function warmTopicIntro(source: string, priority: 'high' | 'low' = 'high'): Promise<string> {
  return warmResource(source, {type: packedSceneType, priority});
}

// No percent or byte counts cross this boundary: the local animation tells us
// when it is ready and when its tear is done. The heavy background scene is
// started by the caller only after this promise settles, so its shader
// compilation and texture uploads cannot freeze the loading animation.
export function playTopicIntro(frame: HTMLIFrameElement, signal: AbortSignal, onMounted: () => void): Promise<void> {
  const source = frame.dataset.topicIntro;
  if (!source || signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    let done = false;
    let watchdog = window.setTimeout(finish, 12000);
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(watchdog);
      window.removeEventListener('message', onSceneMessage);
      signal.removeEventListener('abort', finish);
      frame.hidden = true;
      frame.removeAttribute('src');
      resolve();
    }
    function onSceneMessage(event: MessageEvent) {
      if (event.origin !== 'null' || event.source !== frame.contentWindow) return;
      if (event.data === 'madoka-loader-ready') {
        // Let the local animation play and tear open on its own clock, revealing
        // the cached still frame underneath instead of a heavy live scene.
        frame.contentWindow?.postMessage('madoka-loader-reveal', '*');
      } else if (event.data === 'madoka-loader-done' || event.data === 'madoka-loader-failed') {
        finish();
      }
    }
    window.addEventListener('message', onSceneMessage);
    signal.addEventListener('abort', finish, {once:true});
    void warmTopicIntro(source).catch(error => {
      if (done) throw error;
      return warmTopicIntro(source);
    }).then(url => {
      if (done) return;
      if (!frame.isConnected) { finish(); return; }
      frame.hidden = false;
      frame.src = url;
      onMounted();
    }, finish);
  });
}
