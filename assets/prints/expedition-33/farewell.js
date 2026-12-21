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
  let timing, ceiling=0, painted=false, finished=false, minimum=false, ready=false;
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
    if (!raf && dissolve && timing && !finished && !document.hidden) raf=requestAnimationFrame(frame);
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
    // A slow shader compile must not skip a stretch of the bar or silhouette.
    const dt=stamp===null ? 0 : min(timing.maxStep,max(0,now-stamp)/1000);
    stamp=now;
    elapsed+=dt;
    const step=min(dt,max(0,elapsed-timing.hold));
    update(min(ceiling,progress+step*100/timing.duration));
    if (!minimum && elapsed>=timing.hold+timing.duration) {
      minimum=true;
      send('madoka-loader-minimum');
    }
    if (minimum && ready && progress===ceiling && opening===null) {
      opening=elapsed+timing.lead;
      send({madokaOpening:performance.timeOrigin+now});
    }
    const exit=opening===null?-1:elapsed-opening;
    if (exit>=0 && atOpening===null) {
      atOpening=erosion;
      send('madoka-loader-tear-start');
    }
    // Keep the core of the figure until the sea can be revealed.
    if (atOpening===null) {
      erosion=.55*progress/100;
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
    if (value===progress) return;
    bar.style.width=value+'%';
    const percent=Math.floor(value);
    if (percent!==Math.floor(progress)) {
      meter.setAttribute('aria-valuenow',percent);
      text.textContent=percent+'%';
    }
    progress=value;
  }
  addEventListener('message',event=>{
    if (event.source!==parent || event.origin!==host) return;
    const data=event.data;
    if (data?.madokaStart && !timing) {
      if (finished) { send('madoka-loader-failed'); return; }
      timing=data.madokaStart;
      layout();
      schedule();
    }
    if (ready) return;
    if (Number.isInteger(data?.madokaProgress) && data.madokaProgress>=0 && data.madokaProgress<100) ceiling=data.madokaProgress;
    if (data==='madoka-loader-reveal') { ceiling=100; ready=true; }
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
