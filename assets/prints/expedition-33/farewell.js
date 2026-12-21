import {coastalLight,fitCoast} from './coast';
import {makeTraveller,petalWind} from './dissolve';

if (window !== top && window.origin === 'null') startFarewell();

function startFarewell() {
  const host = new URL(location.href).origin;
  const send = data => parent.postMessage(data,host);
  const coast = document.querySelector('#coast');
  const landscape = coast.querySelector('img');
  const figure = document.querySelector('#traveller');
  const canvas = document.querySelector('#wind');
  const ctx = canvas.getContext('2d');
  const wind = petalWind(ctx);
  const image = document.querySelector('#portrait');
  const meter = document.querySelector('#meter');
  const bar = meter.querySelector('i'), text = meter.querySelector('output');
  const {min,max,round} = Math;
  const clamp = n => max(0,min(n,1));
  const smooth = n => (n=clamp(n),n*n*(3-2*n));

  let dissolve, light, view, raf=0, stamp=null, elapsed=0, progress=0, erosion=0;
  let started=false, painted=false, finished=false, minimum=false, ready=false;
  let opening=null, atOpening=null;
  function layout() {
    const w=innerWidth,h=innerHeight;
    if (!w || !h || !dissolve) return;
    const ratio=min(devicePixelRatio||1,2560/max(w,h));
    if (view && view.w===w && view.h===h && view.ratio===ratio) return;
    // Leave enough sky between the scarf and the setting sun on tall phones.
    const width=min(.65*h,max(.98*w,min(.5*h,1.12*w))),height=width*1.5;
    const left=w*(.255+.04*clamp((1.2-w/h)*2))-width*.405,top=h-height;
    view={w,h,width,height,left,top,ratio};
    figure.style.left=left+'px';
    figure.style.width=width+'px';
    figure.style.height=height+'px';
    canvas.width=round(w*ratio);
    canvas.height=round(h*ratio);
    ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
    fitCoast(coast,landscape,w,h);
    wind.paint(elapsed,view,0);
  }

  function schedule() {
    if (!raf && dissolve && started && !finished && !document.hidden) raf=requestAnimationFrame(frame);
  }
  function finish(event) {
    finished=true;
    cancelAnimationFrame(raf);
    send(event);
  }
  function frame(now) {
    raf=0;
    if (finished || document.hidden) return;
    if (!view) { layout(); schedule(); return; }
    // A slow first WebGL compile in the sea frame must not erase half the
    // silhouette in one refresh. Only the art clock is capped, never bytes.
    const dt=stamp===null ? 0 : min(.065,max(0,now-stamp)/1000);
    stamp=now;
    elapsed+=dt;
    if (!minimum && elapsed>=1) {
      minimum=true;
      send('madoka-loader-minimum');
    }
    if (minimum && ready && opening===null) {
      opening=elapsed+.14;
      send({madokaOpening:performance.timeOrigin+now});
    }
    const exit=opening===null?-1:elapsed-opening;
    if (exit>=0 && atOpening===null) {
      atOpening=erosion;
      send('madoka-loader-tear-start');
    }
    // Bytes set the waiting pose, never the other way around. Even a cache hit
    // should let the scarf, shoulder and coat come apart in separate beats.
    if (atOpening===null) {
      const target=min(.10+.45*progress/100,.03+elapsed*.29);
      erosion=max(erosion,min(target,erosion+dt*.46));
    } else {
      erosion=atOpening+(1-atOpening)*clamp(exit/1.37);
    }
    dissolve(erosion,(x,y)=>wind.emit(x,y,elapsed));
    light(elapsed);
    const reveal=smooth((exit-1.31)/.87);
    wind.paint(elapsed,view,reveal);
    if (exit>=0) {
      meter.style.opacity=1-smooth(exit/.53);
      const fade=smooth((exit-1.02)/.89);
      coast.style.opacity=1-fade;
      document.body.style.setProperty('--veil',1-fade);
    }
    if (!painted) { painted=true; send('madoka-loader-ready'); }
    if (exit>=2.2) finish('madoka-loader-done');
    else schedule();
  }
  function update(value) {
    progress=value;
    meter.setAttribute('aria-valuenow',value);
    bar.style.width=text.textContent=value+'%';
  }
  addEventListener('message',event=>{
    if (event.source!==parent || event.origin!==host) return;
    const data=event.data;
    if (data==='madoka-loader-start') {
      if (finished) { send('madoka-loader-failed'); return; }
      started=true;
      layout();
      schedule();
    }
    if (ready) return;
    if (Number.isInteger(data?.madokaProgress) && data.madokaProgress>=0 && data.madokaProgress<100) update(data.madokaProgress);
    if (data==='madoka-loader-reveal') { update(100); ready=true; }
    if (data==='madoka-loader-fallback') ready=true;
  });
  addEventListener('resize',layout);
  document.addEventListener('visibilitychange',()=>{ stamp=null; schedule(); });
  Promise.all([image.decode(),landscape.decode()]).then(()=>{
    light=coastalLight(landscape,document.querySelector('#light'));
    light(0);
    dissolve=makeTraveller(figure,image);
    layout();
    send('madoka-loader-standby');
    schedule();
  }).catch(()=>finish('madoka-loader-failed'));
}
