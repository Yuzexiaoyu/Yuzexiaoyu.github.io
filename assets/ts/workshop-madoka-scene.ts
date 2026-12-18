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
  let move: PointerEvent | undefined;
  let raf = 0;
  const limit = (v: number) => Math.max(0, Math.min(1, v));
  const send = (event: PointerEvent) => {
    const bounds = frame.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !event.isTrusted || !event.isPrimary) return;
    post([event.type,
      limit((event.clientX - bounds.left) / bounds.width),
      limit((event.clientY - bounds.top) / bounds.height),
      event.pointerId, event.pointerType, event.button, event.buttons]);
  };
  const flush = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    const event = move;
    move = undefined;
    if (event) send(event);
  };
  const options = {capture:true, passive:true, signal};
  window.addEventListener('pointermove', event => {
    if (!event.isTrusted || !event.isPrimary) return;
    move = event;
    if (!raf) raf = requestAnimationFrame(flush);
  }, options);
  for (const kind of ['pointerdown', 'pointerup', 'pointercancel'] as const) {
    window.addEventListener(kind, event => { flush(); send(event); }, options);
  }
  const leave = () => { flush(); post(['leave']); };
  document.documentElement.addEventListener('pointerleave', leave, {passive:true, signal});
  window.addEventListener('blur', leave, {passive:true, signal});
  signal.addEventListener('abort', () => {
    if (raf) cancelAnimationFrame(raf);
    move = undefined;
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
export async function renderMadokaScene(frame: HTMLIFrameElement, source: Promise<string | null>, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || !frame.isConnected) return false;
  frame.classList.remove('is-ready');
  const input = new AbortController();
  signal.addEventListener('abort', () => input.abort(), {once:true});
  const connect = relayScenePointer(frame, input.signal);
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
      if (ready) connect();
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
