function relayScenePointer(frame: HTMLIFrameElement, signal: AbortSignal) {
  const {port1, port2} = new MessageChannel();
  // Keep only the last hover and a bounded gesture history while the scene
  // decodes. Transferring the port to about:blank would lose the first input.
  let attached = false;
  const queue: unknown[][] = [];
  const post = (data: unknown[]) => {
    if (attached) return port1.postMessage(data);
    if (data[0] === 'leave') queue.length = 0;
    if (data[0] === 'pointermove' && queue.at(-1)?.[0] === 'pointermove') queue.pop();
    if (queue.length >= 16) queue.shift();
    queue.push(data);
  };
  const limit = (v: number) => Math.max(0, Math.min(1, v));
  let mouseStamp = -Infinity, mouseX = 0, mouseY = 0;
  const send = (event: PointerEvent) => {
    if (!event.isTrusted || !event.isPrimary) return;
    const kind = event.type === 'pointerrawupdate' ? 'pointermove' : event.type;
    if (kind === 'pointermove' && event.pointerType === 'mouse') {
      // Raw and coalesced moves can report the same sample in either order.
      if (event.timeStamp < mouseStamp ||
          (event.timeStamp === mouseStamp && event.clientX === mouseX && event.clientY === mouseY)) return;
      mouseStamp = event.timeStamp;
      mouseX = event.clientX;
      mouseY = event.clientY;
    }
    const bounds = frame.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    post([kind,
      limit((event.clientX - bounds.left) / bounds.width),
      limit((event.clientY - bounds.top) / bounds.height),
      event.pointerId, event.pointerType, event.button, event.buttons]);
  };
  const options = {capture:true, passive:true, signal};
  // The garden samples input on its own animation clock. Waiting for the
  // curtain's frame here can leave it one refresh behind during a fast sweep.
  if ('onpointerrawupdate' in window) {
    window.addEventListener('pointerrawupdate', raw => {
      const event = raw as PointerEvent;
      if (event.pointerType === 'mouse') send(event);
    }, options);
  }
  for (const kind of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel'] as const) {
    window.addEventListener(kind, send, options);
  }
  const leave = () => post(['leave']);
  document.documentElement.addEventListener('pointerleave', leave, {passive:true, signal});
  window.addEventListener('blur', leave, {passive:true, signal});
  signal.addEventListener('abort', () => {
    port1.close();
    if (!attached) port2.close();
  }, {once:true});
  return () => {
    frame.contentWindow?.postMessage('madoka-scene-input-v1', '*', [port2]);
    attached = true;
    for (const data of queue) port1.postMessage(data);
    queue.length = 0;
  };
}

// Resolve only once the actual scene has painted, not merely when the HTML response arrives.
export async function renderTopicScene(frame: HTMLIFrameElement, source: Promise<string | null>, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || !frame.isConnected) return false;
  frame.classList.remove('is-ready');
  const input = new AbortController();
  signal.addEventListener('abort', () => input.abort(), {once:true});
  // The two scenes share the original sandbox protocol. Only the garden takes input.
  const connect = frame.hasAttribute('data-topic-pointer') ? relayScenePointer(frame, input.signal) : undefined;
  const url = await source;
  if (!url || signal.aborted || !frame.isConnected) {
    input.abort();
    return false;
  }
  return new Promise(resolve => {
    const done = (ready: boolean) => {
      clearTimeout(watchdog);
      window.removeEventListener('message', onScene);
      signal.removeEventListener('abort', onAbort);
      frame.classList.toggle('is-ready', ready);
      if (ready) connect?.();
      else {
        input.abort();
        frame.removeAttribute('src');
      }
      resolve(ready);
    };
    const onAbort = () => done(false);
    const onScene = (event: MessageEvent) => {
      if (event.origin !== 'null' || event.source !== frame.contentWindow || signal.aborted) return;
      if (event.data === 'madoka-scene-ready') done(true);
      else if (event.data === 'madoka-scene-failed') done(false);
    };
    const watchdog = window.setTimeout(onAbort, 30000);
    window.addEventListener('message', onScene);
    signal.addEventListener('abort', onAbort, {once:true});
    frame.src = url;
  });
}
