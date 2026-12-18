function relayScenePointer(frame: HTMLIFrameElement, signal: AbortSignal) {
  const target = frame.contentWindow;
  if (!target || signal.aborted) return;
  const {port1, port2} = new MessageChannel();
  // The target is an opaque-origin sandbox, so the port is transferred to this exact
  // frame rather than addressed by origin. The scene validates which parent sent it.
  target.postMessage('madoka-scene-input-v1', '*', [port2]);
  let move: PointerEvent | undefined;
  let raf = 0;
  const limit = (v: number) => Math.max(0, Math.min(1, v));
  const send = (event: PointerEvent) => {
    const bounds = frame.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !event.isTrusted || !event.isPrimary) return;
    port1.postMessage([event.type,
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
  const leave = () => { flush(); port1.postMessage(['leave']); };
  document.documentElement.addEventListener('pointerleave', leave, {passive:true, signal});
  window.addEventListener('blur', leave, {passive:true, signal});
  signal.addEventListener('abort', () => {
    if (raf) cancelAnimationFrame(raf);
    move = undefined;
    port1.close();
  }, {once:true});
}

// Resolve only once the actual scene has painted, not merely when the HTML response arrives.
export function renderMadokaScene(frame: HTMLIFrameElement, url: string, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || !frame.isConnected) return Promise.resolve(false);
  return new Promise(resolve => {
    const done = (ready: boolean) => {
      clearTimeout(watchdog);
      window.removeEventListener('message', onScene);
      signal.removeEventListener('abort', onAbort);
      frame.classList.toggle('is-ready', ready);
      if (ready) relayScenePointer(frame, signal);
      else frame.removeAttribute('src');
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
    frame.classList.remove('is-ready');
    frame.src = url;
  });
}
