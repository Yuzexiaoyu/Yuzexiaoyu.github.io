/* Run against a local Hugo build with the URL as argv[2] (default port 28373). */
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {after,before,test} = require('node:test');
const {chromium,devices} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.argv[2] || 'http://127.0.0.1:28373';
const topic = base + '/prints/madoka/';
const catalog = base + '/prints/';
const intro = 'iframe[data-topic-intro]';
const backdrop = 'iframe[data-topic-background]';
const musicPath = '/prints/madoka/sis-puella-magica.m4a';
const loaderFile = /\/prints\/madoka\/Carrousel-Compact\.[a-f\d]+\.bin$/;
const backgroundFile = /\/prints\/madoka\/Requiem-Luna-IV-4K-Compact\.[a-f\d]+\.bin$/;
const stillFile = /\/prints\/madoka\/Requiem-Luna-IV-Still\.[a-f\d]+\.webp$/;
const expeditionCover = /\/prints\/expedition-33\/dusk33-cover\.[a-f\d]+\.avif$/;
let browser;
before(async () => {browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'});});
after(async () => {await browser?.close();});

async function prepare(options) {
  const context = await browser.newContext(options);
  await context.route(url => url.origin !== base, route => route.abort());
  await context.addInitScript(() => {
    if (window !== top) return;
    window.loaderEvents = [];
    window.addEventListener('message', event => {
      const frame = document.querySelector('iframe[data-topic-intro]');
      if (event.origin === 'null' && event.source === frame?.contentWindow && String(event.data).startsWith('madoka-loader-')) {
        window.loaderEvents.push({type:event.data,time:performance.now()});
      }
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(14000);
  const requests = [];
  const pageErrors = [];
  page.on('request', request => {if (loaderFile.test(request.url()) || backgroundFile.test(request.url()) || stillFile.test(request.url())) requests.push(request.url());});
  page.on('pageerror', error => pageErrors.push(error.message));
  return {context,page,requests,pageErrors};
}
function scene(page) {
  return page.frameLocator(backdrop).locator('#garden[data-scene-ready]');
}
async function assert4K(canvas, portrait=false) {
  const {pixels,layout}=await canvas.evaluate(async (el,portrait)=>{
    const start=performance.now();
    while (portrait && el.height!==3840 && performance.now()-start<3500) await new Promise(requestAnimationFrame);
    return {pixels:[el.width,el.height], layout:[el.clientWidth,el.clientHeight]};
  },portrait);
  if (portrait) assert.equal(pixels[1],3840);
  assert.ok(Math.min(...layout)>1);
  assert.equal(Math.max(...pixels),3840);
  const scale=3840/Math.max(...layout);
  assert.deepEqual(pixels,layout.map(v=>Math.round(v*scale)));
}
function waitForEvent(page, type, count=1) {
  return page.waitForFunction(({type,count}) => window.loaderEvents.filter(x=>x.type===type).length>=count, {type,count});
}

// Sample in the sandbox after each actual paint callback. Polling from the
// parent can miss a cached scene jumping directly from zero to completion.
async function watchMeter(page) {
  await page.addInitScript(()=>{
    if (window===top) return;
    const raf=window.requestAnimationFrame.bind(window);
    window.meterFrames=[];
    window.requestAnimationFrame=draw=>raf(now=>{
      draw(now);
      const meter=document.querySelector('#luna, #meter');
      if (meter) window.meterFrames.push([now,Number(meter.getAttribute('aria-valuenow'))]);
    });
  });
}

async function assertMeter(page,instant) {
  const frames=await page.frameLocator(intro).locator('[role=progressbar]').evaluate(()=>window.meterFrames);
  assert.equal(frames[0][1],0);
  assert.equal(frames.at(-1)[1],100);
  let elapsed=0;
  for(let i=1;i<frames.length;i++) {
    const [now,value]=frames[i], [last,prior]=frames[i-1];
    elapsed+=Math.min(65,now-last);
    assert.ok(value>=prior && value-prior<=4, 'meter jumped from '+prior+' to '+value);
    if(instant) {
      const expected=Math.min(100,Math.max(0,(elapsed-100)/18));
      assert.ok(Math.abs(value-expected)<=1.01, value+'% at '+elapsed+' ms, expected '+expected+'%');
    }
  }
  assert.ok(elapsed>=2039, 'tear started too early at '+elapsed+' ms');
}

// Observe these milestones in the page. Polling across both sandboxes can
// take longer than the tear itself on a software renderer.
async function watchTear(page) {
  await page.addInitScript(()=>{
    if(window===top){
      window.tear={modes:[]};
      addEventListener('message',event=>{
        const curtain=document.querySelector('iframe[data-topic-intro]');
        if(event.source===curtain?.contentWindow && event.data==='test-paper-split') window.tear.split=true;
        if(event.source===document.querySelector('iframe[data-topic-background]')?.contentWindow && event.data?.testClockMode){
          window.tear.modes.push({mode:event.data.testClockMode,covered:!!curtain && !curtain.hidden});
        }
      });
      return;
    }
    new MutationObserver((records,observer)=>{
      for(const {target} of records){
        if(target.id==='luna' && Number(target.dataset.tearProgress)>.55){
          parent.postMessage('test-paper-split','*');
          observer.disconnect();
          return;
        }
        if(target.id==='garden') parent.postMessage({testClockMode:target.dataset.clockMode},'*');
      }
    }).observe(document,{subtree:true,attributeFilter:['data-tear-progress','data-clock-mode']});
  });
}

test('Madoka serves packed textures unchanged outside the HTML pipeline', async () => {
  const context = await browser.newContext({javaScriptEnabled:false});
  try {
    const page = await context.newPage();
    await page.goto(topic,{waitUntil:'domcontentloaded'});
    for (const [selector,attr,pattern,source] of [
      [intro,'data-topic-intro',loaderFile,'Carrousel-Compact.html'],
      [backdrop,'data-topic-background',backgroundFile,'Requiem-Luna-IV-4K-Compact.html']
    ]) {
      const url = new URL(await page.locator(selector).getAttribute(attr),base).href;
      assert.match(url,pattern);
      const response = await context.request.get(url);
      assert.equal(response.status(),200);
      assert.doesNotMatch(response.headers()['content-type'] || '',/^text\//i);
      const original = readFileSync(join(__dirname,'../assets/prints/madoka',source));
      assert.ok((await response.body()).equals(original),source+' changed in transit');
    }
  } finally {await context.close();}
});

test('Madoka uses the same entrance card geometry as Expedition on desktop and mobile', {timeout:30000}, async () => {
  for (const viewport of [{width:1440,height:800},{width:412,height:820}]) {
    const {context,page,requests}=await prepare({viewport,reducedMotion:'reduce'});
    try {
      await page.goto(catalog,{waitUntil:'domcontentloaded'});
      const cards = page.locator('[data-workshop-topic-link]');
      await cards.last().waitFor({state:'visible'});
      for (const image of await cards.locator('img').all()) {
        const size = await image.evaluate(async img => {
          await img.decode();
          return [img.naturalWidth,img.naturalHeight];
        });
        assert.deepEqual(size,[814,720]);
      }
      const geometry = await cards.evaluateAll(cards=>cards.map(card=>{
        const image = card.querySelector('.wk-card-image');
        const title = card.querySelector('.wk-card-info');
        const rect = card.getBoundingClientRect(), art = image.getBoundingClientRect(), label = title.getBoundingClientRect();
        return [getComputedStyle(card).borderTopLeftRadius, rect.width, rect.height, art.height, label.top-rect.top];
      }));
      assert.equal(geometry.length,2);
      assert.equal(geometry[0][0],geometry[1][0]);
      for (let i=1;i<geometry[0].length;i++) assert.ok(Math.abs(geometry[0][i]-geometry[1][i])<=1, JSON.stringify({viewport,geometry}));
      assert.equal(requests.some(url=>backgroundFile.test(url)),false);
      assert.equal(await page.locator(intro).count(),0);
    } finally {await context.close();}
  }
});

test('catalog downloads the intro during hover but waits for the zoom before painting standby', {timeout:30000}, async t => {
  const {context,page,requests}=await prepare({viewport:{width:1366,height:860}});
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  try {
    if (!await page.evaluate(()=>!!Element.prototype.moveBefore)) return t.skip('No atomic DOM moves');
    await page.route(loaderFile,async route=>{await held;await route.continue().catch(()=>{});});
    await page.goto(catalog,{waitUntil:'domcontentloaded'});
    const card=page.locator('[data-workshop-topic-link="madoka"]');
    const key=new URL(await card.getAttribute('data-topic-intro-preload'),base).href;
    // Control the end of the real transition independently of network speed.
    await page.addStyleTag({content:'[data-workshop-topic-link="madoka"] img { transition-duration: 10s !important; }'});
    await card.hover();
    await page.waitForFunction(()=>{
      const image=document.querySelector('[data-workshop-topic-link="madoka"] img');
      window.zoom=image.getAnimations().find(a=>a.transitionProperty==='transform');
      return !!window.zoom;
    });
    release();
    await page.waitForFunction(url=>!!window.__workshopResources?.get(url)?.url,key);
    assert.equal(await page.evaluate(url=>[...document.querySelectorAll('html > iframe')].some(frame=>
      frame.src===window.__workshopResources.get(url).url),key),false);
    await page.evaluate(()=>window.zoom.finish());
    await page.waitForFunction(url=>[...document.querySelectorAll('html > iframe')].some(frame=>
      frame.src===window.__workshopResources.get(url).url),key);
    assert.deepEqual(requests,[key]);
  } finally {release();await context.close();}
});

for (const [name,path,loader] of [
  ['Madoka',topic,loaderFile],
  ['Expedition 33',base+'/prints/expedition-33/',/\/PetalFarewell\.[a-f\d]+\.html$/]
]) test(name+' plays linearly from zero without a poster even when the scene finishes first', async () => {
  const {context,page,pageErrors} = await prepare({viewport:{width:1280,height:720}});
  let release;
  const held = new Promise(resolve=>{release=resolve;});
  const images = [];
  page.on('request',r=>{
    // The small card can warm via fetch. Neither the card nor the full-size
    // fallback should be displayed while the dynamic scene is ready.
    if (/\/intro-(wide|tall)\b/.test(r.url()) || stillFile.test(r.url()) ||
        r.url().endsWith('/dusk33-cover.webp') ||
        (r.resourceType()==='image' && expeditionCover.test(r.url()))) images.push(r.url());
  });
  try {
    await watchMeter(page);
    await page.route(loader,async route=>{await held;await route.continue().catch(()=>{});});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    const wallpaper = page.locator('.wk-topic-wallpaper');
    await page.waitForFunction(()=>document.querySelector('[data-topic-background]')?.classList.contains('is-ready'));
    assert.equal(await wallpaper.locator('picture,img').count(),0);
    assert.ok(await wallpaper.locator('.wk-topic-still').isHidden());
    assert.equal(await wallpaper.evaluate(el=>getComputedStyle(el).opacity),'0');
    await page.setViewportSize({width:390,height:844});
    release();
    await waitForEvent(page,'madoka-loader-ready');
    assert.equal(await wallpaper.evaluate(el=>getComputedStyle(el).opacity),'1');
    assert.ok(await page.locator(intro).isVisible());
    await waitForEvent(page,'madoka-loader-tear-start');
    await assertMeter(page,true);
    assert.deepEqual(images,[]);
    assert.deepEqual(pageErrors,[]);
  } finally {release();await context.close();}
});

test('catalog prepares a paused intro and reuses its live sandbox when supported', {timeout:30000}, async () => {
  const {context,page,requests,pageErrors} = await prepare({viewport:{width:1280,height:800}});
  try {
    await watchTear(page);
    await page.goto(catalog);
    const card = page.locator('[data-workshop-topic-link="madoka"]');
    const expedition = page.locator('[data-catalog-topic]');
    await expedition.waitFor();
    const key=new URL(await card.getAttribute('data-topic-intro-preload'),base).href;
    await page.waitForFunction(url=>!!window.__workshopResources?.get(url)?.url,key);
    const cached=await page.evaluate(url=>window.__workshopResources.get(url).url,key);
    assert.match(cached,/^blob:/);
    assert.deepEqual(requests,[key]);
    assert.equal(await page.locator(intro).count(),0);
    await page.waitForFunction(()=>!!window.swup.cache.get('/prints/madoka/'));
    const standby = await page.evaluate(() => !!Element.prototype.moveBefore);
    if (standby) {
      await page.waitForFunction(url=>{
        window.preparedIntro = Array.from(document.querySelectorAll('html > iframe')).find(el=>el.src===url);
        return !!window.preparedIntro;
      },cached);
      assert.ok(await page.evaluate(()=>getComputedStyle(window.preparedIntro).opacity==='0'));
    }
    await card.hover();
    await card.click();
    await waitForEvent(page, 'madoka-loader-ready');
    assert.equal(await page.locator(intro).isVisible(),true);
    assert.equal(await page.locator(intro).getAttribute('src'),cached);
    assert.equal(await page.frameLocator(intro).locator('#luna').getAttribute('data-tear-progress'),null);
    assert.equal(await page.locator(intro).getAttribute('sandbox'),'allow-scripts');
    assert.equal(await page.locator(intro).evaluate(el=>el.contentDocument === null && getComputedStyle(el).pointerEvents==='none'),true);
    if (standby) assert.ok(await page.locator(intro).evaluate(el=>el===window.preparedIntro));
    assert.equal(await page.locator('.wk-topic-wallpaper').evaluate(el=>getComputedStyle(el).opacity),'1');
    assert.equal(await page.locator('.wk-topic-still').evaluate(el=>getComputedStyle(el).backgroundImage.includes('Requiem-Luna-IV-Still')),true);
    // Confirm real user input changes the live scene *through* the opening.
    await page.waitForFunction(()=>window.tear.split && window.tear.modes.length && document.querySelector('[data-topic-background]').classList.contains('is-ready'));
    await page.mouse.click(720,340);
    await page.waitForFunction(()=>window.tear.modes.length>=2);
    const [before,afterClick]=await page.evaluate(()=>window.tear.modes);
    assert.deepEqual(afterClick,{mode:before.mode==='day'?'night':'day',covered:true});
    await waitForEvent(page, 'madoka-loader-done');
    const duration=await page.evaluate(()=>{
      const get = t => loaderEvents.find(e=>e.type===t).time;
      return get('madoka-loader-done')-get('madoka-loader-ready');
    });
    assert.ok(duration>=1000, 'animation played only '+duration+' ms');
    await scene(page).waitFor();
    assert.match(await scene(page).getAttribute('data-scene-ready'),/webgl2|canvas/);
    assert.equal(await page.locator(intro).getAttribute('src'),null);
    assert.equal(await page.locator(backdrop).evaluate(el=>el.classList.contains('is-ready')),true);
    const firstMode=await scene(page).getAttribute('data-clock-mode');
    await page.getByRole('article',{name:'魔法少女小圆专题',exact:true}).click();
    await page.frameLocator(backdrop).locator('#garden:not([data-clock-mode="'+firstMode+'"])').waitFor();
    await page.mouse.move(1155,410,{steps:6});
    await page.mouse.click(1155,410);
    await page.frameLocator(backdrop).locator('#garden[data-clock-mode="'+firstMode+'"]').waitFor();
    const painted=await page.locator(backdrop).elementHandle();
    await page.locator('[data-topic-back-workshop]').click();
    await card.waitFor();
    assert.ok(await painted.evaluate(frame=>!frame.isConnected && !frame.hasAttribute('src')));
    await card.click();
    await waitForEvent(page, 'madoka-loader-ready',2);
    await waitForEvent(page, 'madoka-loader-done',2);
    await scene(page).waitFor();
    assert.equal(requests.filter(url=>loaderFile.test(url)).length,1);
    assert.equal(requests.filter(url=>backgroundFile.test(url)).length,1);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test('Madoka music buffers on entry, starts with the tear and pauses on exit', {timeout:25000}, async () => {
  const {context,page,pageErrors}=await prepare();
  try {
    const streams=[];
    page.on('request', request=>{
      if(new URL(request.url()).pathname===musicPath) streams.push(request.url());
    });
    await page.goto(catalog);
    const card=page.locator('[data-workshop-topic-link="madoka"]');
    await card.hover();
    await page.waitForFunction(()=>!!window.swup.cache.get('/prints/madoka/'));
    assert.deepEqual(streams,[]);
    await page.evaluate(()=>{
      window.track=document.querySelector('[data-workshop-topic-link="madoka"] audio');
      window.playback=[];
      track.addEventListener('playing',()=>playback.push({
        hidden:document.querySelector('iframe[data-topic-intro]')?.hidden,
        tearing:loaderEvents.some(e=>e.type==='madoka-loader-tear-start'),
        done:loaderEvents.some(e=>e.type==='madoka-loader-done')
      }));
    });
    await card.click();
    await waitForEvent(page,'madoka-loader-ready');
    assert.ok(await page.evaluate(()=>track.paused && track.currentTime===0 && track.loop &&
      document.querySelector('[data-topic="madoka"] audio')===track));
    await waitForEvent(page,'madoka-loader-tear-start');
    await page.waitForFunction(()=>!track.paused && track.currentTime>.2);
    assert.equal(await page.evaluate(()=>new URL(track.currentSrc).pathname),musicPath);
    assert.deepEqual(await page.evaluate(()=>playback[0]),{hidden:false,tearing:true,done:false});
    await waitForEvent(page,'madoka-loader-done');
    assert.ok(await page.evaluate(()=>!track.paused && track.currentTime>1));
    await page.locator('[data-topic-back-workshop]').click();
    await card.waitFor();
    assert.ok(await page.evaluate(()=>track.paused));
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test('blocked Madoka autoplay offers manual playback when the tear starts', {timeout:25000}, async () => {
  const {context,page}=await prepare(devices['Pixel 7']);
  try {
    await page.addInitScript(()=>{
      const play=HTMLMediaElement.prototype.play;
      // Playwright evaluation can activate the page. Reject the first
      // attempt deterministically and let the retry use the real decoder.
      let blocked=false;
      HTMLMediaElement.prototype.play=function(){
        if(this.matches('[data-topic-music]') && !blocked){
          blocked=true;
          return Promise.reject(new DOMException('Gesture required','NotAllowedError'));
        }
        return play.call(this);
      };
    });
    await page.goto(topic,{waitUntil:'domcontentloaded'});
    await waitForEvent(page,'madoka-loader-ready');
    const retry=page.locator('[data-topic-music-play]');
    assert.ok(await retry.isHidden());
    await waitForEvent(page,'madoka-loader-tear-start');
    await retry.tap();
    await page.waitForFunction(()=>document.querySelector('[data-topic-music]').currentTime>.2);
    assert.ok(await retry.isHidden());
  } finally {await context.close();}
});

test('home never warms Madoka assets; catalog waits for its critical covers', {timeout:30000}, async () => {
  const {context,page,requests} = await prepare();
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  try {
    await page.goto(base+'/',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__workshopPreloadStatus?.complete,null,{timeout:20000});
    assert.deepEqual(requests,[]);
    assert.equal(await page.evaluate(()=>!!window.swup.cache.get('/prints/madoka/')),true);
    await page.waitForTimeout(300);
    assert.deepEqual(requests,[],'home must not warm the Madoka intro, backdrop or still');
    await page.route(expeditionCover,async route=>{
      await held;await route.continue().catch(()=>{});
    });
    await Promise.all([page.waitForRequest(expeditionCover),page.goto(catalog,{waitUntil:'domcontentloaded'})]);
    await page.locator('[data-workshop-topic-link="madoka"]').waitFor();
    assert.deepEqual(requests,[]);
    const preload=page.waitForResponse(loaderFile);
    release();
    assert.ok((await preload).ok());
    await page.waitForFunction(()=>[...window.__workshopResources].some(([key,item])=>key.includes('Carrousel-Compact.')&&item.url));
    assert.equal(requests.filter(url=>loaderFile.test(url)).length,1);
    assert.equal(requests.some(url=>backgroundFile.test(url)),false);
    assert.equal(await page.locator(intro).count(),0);
  } finally {release();await context.close();}
});

test('entry reuses a slow in-flight intro request across Swup navigation', {timeout:25000}, async () => {
  const {context,page,requests} = await prepare(devices['Pixel 7']);
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  try {
    await page.route(loaderFile,async route=>{
      await held;await route.continue().catch(()=>{});
    });
    await page.goto(catalog,{waitUntil:'domcontentloaded'});
    const card=page.locator('[data-workshop-topic-link="madoka"]');
    await card.focus();
    await page.waitForFunction(()=>[...window.__workshopResources.keys()].some(key=>key.includes('Carrousel-Compact.')));
    await card.tap();
    await page.waitForURL(topic);
    assert.equal(requests.filter(url=>loaderFile.test(url)).length,1);
    await page.waitForFunction(()=>document.querySelector('iframe[data-topic-background]')?.src.startsWith('blob:'));
    assert.equal(requests.filter(url=>backgroundFile.test(url)).length,1);
    assert.equal(await page.locator('.wk-topic-wallpaper').evaluate(el=>getComputedStyle(el).opacity),'0');
    // An early click must reach the background even before its worker is ready.
    await page.mouse.click(160,320);
    await page.frameLocator(backdrop).locator('#garden[data-clock-mode="night"]').waitFor();
    assert.equal(await page.locator(intro).getAttribute('src'),null);
    release();
    await waitForEvent(page,'madoka-loader-ready');
    assert.equal(requests.filter(url=>loaderFile.test(url)).length,1);
    await scene(page).waitFor();
  } finally {release();await context.close();}
});

test('mouse sweeps are forwarded during the input event, mid-tear and after reveal', {timeout:25000}, async () => {
  const {context,page,pageErrors}=await prepare({viewport:{width:1280,height:800}});
  try {
    await watchTear(page);
    await page.goto(topic,{waitUntil:'domcontentloaded'});
    await scene(page).waitFor();
    await page.evaluate(()=>{
      const frame=document.querySelector('iframe[data-topic-background]');
      const post=MessagePort.prototype.postMessage;
      const curtain=document.querySelector('iframe[data-topic-intro]');
      const sent=[],samples=[];
      window.sweeps={sent,samples};
      MessagePort.prototype.postMessage=function(data,...args){
        if(Array.isArray(data)&&data[0]==='pointermove'){
          const rect=frame.getBoundingClientRect();
          sent.push([Math.round(rect.left+data[1]*rect.width),Math.round(rect.top+data[2]*rect.height)]);
        }
        return post.call(this,data,...args);
      };
      // The relay runs in capture. By the end of the event the coordinates
      // should already be on the port, without waiting for a parent rAF.
      window.addEventListener('pointermove',e=>{
        samples.push({x:e.clientX,latest:sent.at(-1),covered:!curtain.hidden});
      });
    });
    await page.waitForFunction(()=>window.tear.split);
    const path=[[64,120],[1208,714],[92,686],[1180,158]];
    for(const offset of [0,5]){
      if(offset)await waitForEvent(page,'madoka-loader-done');
      const points=path.map(([x,y])=>[x+offset,y]);
      for(const [x,y] of points)await page.mouse.move(x,y);
      const {sent,samples}=await page.evaluate(()=>window.sweeps);
      for(const [x,y] of points){
        assert.deepEqual(samples.find(s=>s.x===x)?.latest,[x,y]);
        assert.equal(sent.filter(([a,b])=>a===x&&b===y).length,1);
      }
      assert.equal(samples.find(s=>s.x===points[0][0]).covered,offset===0);
    }
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test('both canvases keep a 4K long edge through density and orientation changes', {timeout:30000}, async () => {
  const viewport={width:640,height:360};
  const {context,page,pageErrors}=await prepare({viewport});
  try {
    await page.addInitScript(()=>{
      // Hold the curtain so we can observe both canvases across the switch.
      if (window!==top) addEventListener('message',event=>{
        if (event.data==='madoka-loader-reveal') event.stopImmediatePropagation();
      },true);
    });
    await page.goto(topic,{waitUntil:'domcontentloaded'});
    await waitForEvent(page,'madoka-loader-minimum');
    await scene(page).waitFor();
    const session=await context.newCDPSession(page);
    const curtain=page.frameLocator(intro).locator('#luna canvas');
    await Promise.all([assert4K(curtain),assert4K(scene(page))]);
    await session.send('Emulation.setDeviceMetricsOverride',{...viewport,deviceScaleFactor:2.5,mobile:false});
    await Promise.all([assert4K(curtain),assert4K(scene(page))]);
    await session.send('Emulation.setDeviceMetricsOverride',{width:360,height:640,deviceScaleFactor:1.25,mobile:false});
    await Promise.all([assert4K(curtain,true),assert4K(scene(page),true)]);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test('a failed speculative intro fetch can be retried by real entry', {timeout:25000}, async () => {
  const {context,page,requests} = await prepare();
  try {
    await page.route(loaderFile,route=>route.abort(),{times:1});
    const failed=page.waitForEvent('requestfailed',{predicate:req=>loaderFile.test(req.url())});
    await page.goto(catalog,{waitUntil:'domcontentloaded'});
    const req=await failed;
    await page.waitForFunction(url=>!window.__workshopResources.has(url),req.url());
    await page.locator('[data-workshop-topic-link="madoka"]').click();
    await waitForEvent(page,'madoka-loader-ready');
    assert.equal(requests.filter(url=>loaderFile.test(url)).length,2);
    await scene(page).waitFor();
  } finally {await context.close();}
});

for (const [name,url,asset,meter] of [
  ['Madoka',topic,'/Requiem-Luna-IV-4K-Compact.','#luna'],
  ['Expedition 33',base+'/prints/expedition-33/','/Dusk33-4K-Swell.','#meter']
]) test(name+' progress follows background bytes and waits for the first frame at 99%', {timeout:30000}, async () => {
  const {context,page,requests,pageErrors}=await prepare();
  try {
    // Deliver real packed bytes in controlled chunks, without a Content-Length.
    await watchMeter(page);
    await page.addInitScript(asset=>{
      if(window!==top)return;
      const fetch=window.fetch.bind(window);
      window.fetch=async (...args)=>{
        const response=await fetch(...args);
        if(!response.url.includes(asset))return response;
        const bytes=new Uint8Array(await response.arrayBuffer());
        let offset=0;
        return new Response(new ReadableStream({start(controller){
          window.deliver=percent=>{
            const end=Math.ceil(bytes.length*percent/100);
            controller.enqueue(bytes.subarray(offset,end));
            offset=end;
          };
          window.complete=()=>controller.close();
        }}));
      };
    },asset);
    const transfers=[];
    page.on('request',request=>{if(request.url().includes(asset))transfers.push(request.url());});
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await waitForEvent(page,'madoka-loader-ready');
    await page.waitForFunction(()=>window.deliver);
    const curtain=page.frameLocator(intro);
    const at=value=>curtain.locator(meter+'[aria-valuenow="'+value+'"]').waitFor();
    await at(0);
    await page.evaluate(()=>deliver(25));
    await at(25);
    await waitForEvent(page,'madoka-loader-minimum');
    assert.equal(await curtain.locator(meter).getAttribute('aria-valuenow'),'25');
    const portrait=curtain.locator('#traveller');
    const coverage=()=>portrait.evaluate(canvas=>{
      const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let opaque=0,clear=0;
      for(let i=3;i<data.length;i+=16) {
        if(data[i]>220) opaque++;
        if(data[i]===0) clear++;
      }
      return {opaque,clear};
    });
    const before=meter==='#meter' && await coverage();
    await page.evaluate(()=>deliver(73));
    await at(73);
    if(before) {
      await page.waitForTimeout(850);
      const after=await coverage();
      assert.ok(after.opaque>0 && after.opaque<before.opaque && after.clear>before.clear,
        'the traveller must lose actual fragments and retain an opaque core');
      assert.equal(await page.locator('[data-topic-item]:visible, [data-open-cart]:visible').count(),0);
    }
    await page.evaluate(()=>deliver(100));
    await at(99);
    assert.equal(await page.locator(backdrop).getAttribute('src'),null);
    assert.equal(await curtain.locator(meter).getAttribute('data-tear-progress'),null);
    assert.equal(await page.evaluate(()=>loaderEvents.some(event=>event.type==='madoka-loader-tear-start')),false);
    await page.evaluate(()=>complete());
    await at(100);
    assert.ok(await page.locator(backdrop).evaluate(el=>el.classList.contains('is-ready')));
    await waitForEvent(page,'madoka-loader-tear-start');
    await assertMeter(page,false);
    assert.equal(transfers.length,1);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test('mobile keeps animating on a slow response and accepts touch during the tear', {timeout:30000}, async () => {
  const {context,page,requests,pageErrors} = await prepare(devices['Pixel 7']);
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  try {
    await watchTear(page);
    await page.route(backgroundFile, async route => {
      await held;
      const response=await route.fetch();
      await route.fulfill({response,headers:{...response.headers(),'content-type':'text/html; charset=utf-8'}});
    });
    await page.goto(topic, {waitUntil:'domcontentloaded'});
    await waitForEvent(page, 'madoka-loader-ready');
    await waitForEvent(page, 'madoka-loader-minimum');
    const curtain=page.frameLocator(intro).locator('#luna');
    await assert4K(curtain.locator('canvas'));
    assert.equal(await curtain.getAttribute('aria-valuenow'),'0');
    assert.equal(await curtain.getAttribute('data-tear-progress'),null);
    assert.equal(await page.locator(intro).isVisible(),true);
    assert.equal(await page.locator(backdrop).getAttribute('src'),null);
    assert.ok(await page.locator('[data-topic-back-workshop]').isVisible());
    assert.ok(requests.some(url=>backgroundFile.test(url)));
    // Slow downloads alone must not start a second, static background request.
    await page.waitForTimeout(2600);
    assert.equal(requests.some(url=>stillFile.test(url)),false);
    release();
    // A high-refresh display can paint hundreds of frames as the meter fills.
    await waitForEvent(page,'madoka-loader-tear-start');
    const crack = curtain.evaluate(async root=>{
      while(!root.hidden) {
        await new Promise(requestAnimationFrame);
        const progress=Number(root.dataset.tearProgress || 0);
        if(root.hidden || progress>1.4) break;
        if(progress<.82) continue;
        // Each side moves on the compositor. Sample both in viewport coordinates.
        const sheets=[...root.querySelectorAll('canvas')];
        if(sheets.length!==2 || sheets.some(el=>Math.max(el.width,el.height)!==3840)) return false;
        const pixels=[0,0,0];
        for(const canvas of sheets){
          const inverse=new DOMMatrix(getComputedStyle(canvas).transform).inverse();
          const w=canvas.clientWidth,h=canvas.clientHeight,ctx=canvas.getContext('2d');
          for(const [i,x] of [.12,.5,.88].entries()){
            const p=inverse.transformPoint({x:(x-.5)*w,y:.01*h});
            const px=Math.floor((.5+p.x/w)*canvas.width),py=Math.floor((.5+p.y/h)*canvas.height);
            pixels[i]=Math.max(pixels[i],ctx.getImageData(px,py,1,1).data[3]);
          }
        }
        if(pixels[1]<32 && Math.min(pixels[0],pixels[2])>160) return true;
      }
      return false;
    });
    await page.waitForFunction(()=>window.tear.split && window.tear.modes.length);
    await page.touchscreen.tap(377,365);
    await page.waitForFunction(()=>window.tear.modes.length>=2);
    const [{mode:firstMode},afterTap]=await page.evaluate(()=>window.tear.modes);
    assert.deepEqual(afterTap,{mode:firstMode==='day'?'night':'day',covered:true});
    assert.ok(await crack, 'the tearing center must be transparent between two opaque 4K sheets');
    await waitForEvent(page, 'madoka-loader-done');
    assert.equal(await page.locator(intro).getAttribute('src'),null);
    assert.notEqual(await scene(page).getAttribute('data-clock-mode'),firstMode);
    assert.deepEqual(pageErrors,[]);
  } finally {release();await context.close();}
});

test('leaving during the loader aborts its frame; a failed loader does not trap the reader', {timeout:30000}, async () => {
  const {context,page} = await prepare(devices['Pixel 7']);
  try {
    await page.goto(topic, {waitUntil:'domcontentloaded'});
    await waitForEvent(page, 'madoka-loader-ready');
    const animation=await page.locator(intro).elementHandle();
    const music=await page.locator('[data-topic-music]').elementHandle();
    await page.locator('[data-topic-back-workshop]').tap();
    await page.locator('[data-workshop-topic-link="madoka"]').waitFor();
    assert.ok(await animation.evaluate(frame=>!frame.isConnected && !frame.hasAttribute('src')));
    assert.ok(await music.evaluate(track=>track.paused && !track.played.length));
    // A new document does not share the prepared frame cache.
    await page.route(loaderFile, route=>route.abort());
    await page.goto(topic, {waitUntil:'domcontentloaded'});
    await scene(page).waitFor();
    assert.ok(await page.locator('[data-topic-back-workshop]').isVisible());
  } finally {await context.close();}
});

test('Madoka has no side mask or empty label, but still displays assigned products', {timeout:25000}, async () => {
  const {context,page}=await prepare(devices['Pixel 7']);
  try {
    const unmasked=()=>page.locator('.wk-topic-wallpaper').evaluate(el=>getComputedStyle(el,'::after').display==='none');
    const catalogReady=()=>page.waitForFunction(()=>[...document.querySelectorAll('[data-topic-grid] p')].every(p=>p.textContent!=='正在读取物品…') && !!window.WorkshopApp);
    await page.goto(topic,{waitUntil:'domcontentloaded'});
    await catalogReady();
    assert.equal(await unmasked(),true);
    assert.equal(await page.locator('.wk-topic-inner h1').count(),0);
    assert.equal(await page.getByText('暂无上架物品',{exact:true}).count(),0);
    const snapshot=await (await page.request.get(base+'/workshop/catalog.json')).json();
    const item={...snapshot.entries.find(entry=>entry.status==='published'),name:'小圆专题测试物品',topic:'madoka'};
    await page.route('**/workshop/catalog.json',route=>route.fulfill({json:{...snapshot,entries:[item]}}));
    await page.goto(topic,{waitUntil:'domcontentloaded'});
    await page.getByRole('heading',{name:item.name,exact:true}).waitFor();
    assert.equal(await page.locator('[data-topic-item]').count(),1);
    assert.equal(await unmasked(),true);
    await page.goto(base+'/prints/expedition-33/',{waitUntil:'domcontentloaded'});
    await page.getByText('暂无上架物品',{exact:true}).waitFor();
    assert.equal(await unmasked(),false);
  } finally {await context.close();}
});

test('a failed background tears open to the cached still, then reports the failure', {timeout:30000}, async () => {
  const {context,page,requests,pageErrors} = await prepare(devices['Pixel 7']);
  try {
    await page.route(backgroundFile, route => route.abort());
    await page.goto(topic, {waitUntil:'domcontentloaded'});
    await waitForEvent(page, 'madoka-loader-ready');
    assert.equal(await page.locator(backdrop).getAttribute('src'),null);
    await waitForEvent(page, 'madoka-loader-done');
    await page.locator('[data-topic-background-status]').waitFor({state:'visible'});
    await page.locator('.wk-topic-still').waitFor({state:'visible'});
    assert.ok(requests.some(url=>stillFile.test(url)));
    assert.equal(await page.locator(backdrop).getAttribute('src'),null);
    assert.equal(await page.locator(intro).getAttribute('src'),null);
    assert.ok(await page.locator('[data-topic-back-workshop]').isVisible());
    assert.equal(await page.locator('.wk-topic-still').evaluate(el=>getComputedStyle(el).backgroundImage.includes('Requiem-Luna-IV-Still')),true);
    assert.equal(await page.frameLocator(backdrop).locator('#garden').count(),0);
    assert.equal(requests.filter(url=>backgroundFile.test(url)).length,2);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test('Canvas fallback holds the first frame under the curtain and resumes during the tear', {timeout:25000}, async () => {
  const {context,page,pageErrors}=await prepare(devices['Pixel 7']);
  try {
    await page.addInitScript(()=>{
      // Exercise both the no-worker and no-WebGL paths, including on GPU hosts.
      if(window===top)return;
      HTMLCanvasElement.prototype.transferControlToOffscreen = undefined;
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(kind, ...options) {
        if (kind==='webgl2') return null;
        return getContext.call(this,kind,...options);
      };
      const drawImage=CanvasRenderingContext2D.prototype.drawImage;
      window.gardenDraws=0;
      CanvasRenderingContext2D.prototype.drawImage=function(...args){
        if(this.canvas.id==='garden')window.gardenDraws++;
        return drawImage.apply(this,args);
      };
      // Hold the reveal even when the scene loads after the minimum duration.
      function hold(event){
        if(event.data!=='madoka-loader-reveal')return;
        event.stopImmediatePropagation();
        removeEventListener('message',hold,true);
        document.getElementById('luna').dataset.held='true';
      }
      addEventListener('message',hold,true);
    });
    await page.goto(topic,{waitUntil:'domcontentloaded'});
    await page.frameLocator(backdrop).locator('#garden[data-scene-ready="canvas"]').waitFor();
    await page.frameLocator(intro).locator('#luna[data-held]').waitFor();
    await waitForEvent(page,'madoka-loader-minimum');
    const draws=()=>scene(page).evaluate(()=>window.gardenDraws);
    const held=await draws();
    assert.ok(held>0);
    await page.waitForTimeout(200);
    assert.equal(await draws(),held);
    await page.locator(intro).evaluate(el=>el.contentWindow.postMessage('madoka-loader-reveal','*'));
    await waitForEvent(page,'madoka-loader-tear-start');
    await page.waitForTimeout(200);
    assert.ok(await draws()>held);
    await waitForEvent(page,'madoka-loader-done');
    await assert4K(scene(page));
    assert.equal(await page.locator(intro).getAttribute('src'),null);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test('Expedition 33 uses the same reveal protocol with its own petal dissolve, artwork and music', {timeout:25000}, async () => {
  const {context,page,requests,pageErrors} = await prepare();
  try {
    await page.goto(base+'/prints/expedition-33/',{waitUntil:'domcontentloaded'});
    await waitForEvent(page,'madoka-loader-ready');
    assert.match(await page.locator(intro).getAttribute('data-topic-intro'), /\/expedition-33\/PetalFarewell\./);
    assert.ok(await page.locator('[data-topic-music]').evaluate(el=>el.paused));
    await page.frameLocator(intro).locator('#traveller').waitFor();
    await page.frameLocator(backdrop).locator('#dusk.ready').waitFor();
    await waitForEvent(page,'madoka-loader-tear-start');
    assert.equal(await page.locator('[data-topic-item]:visible, [data-open-cart]:visible').count(),0);
    await waitForEvent(page,'madoka-loader-done');
    assert.equal(await page.locator(intro).getAttribute('src'),null);
    assert.equal(await page.locator(intro).isVisible(),false);
    assert.deepEqual(requests,[]);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test('the two standby frames coexist, leaving Expedition mid-load does not start its music', {timeout:25000}, async () => {
  const {context,page,pageErrors}=await prepare();
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  try {
    await page.route(/\/Dusk33-4K-Swell\./,async route=>{await held;await route.abort().catch(()=>{});});
    await page.goto(catalog);
    const card=page.locator('[data-workshop-topic-link="expedition-33"]');
    const atomic=await page.evaluate(()=>!!Element.prototype.moveBefore);
    if(atomic)await page.waitForFunction(()=>{
      if(document.querySelectorAll('html > iframe').length!==2)return false;
      window.standby=document.querySelector('html > iframe[data-destination="/prints/expedition-33/"]');
      return !!window.standby;
    });
    await card.click();
    await waitForEvent(page,'madoka-loader-ready');
    if(atomic)assert.ok(await page.locator(intro).evaluate(el=>el===window.standby));
    assert.equal(await page.locator('html > iframe').count(),0);
    const audio=await page.locator('[data-topic-music]').elementHandle();
    const curtain=await page.locator(intro).elementHandle();
    await page.locator('[data-topic-back-workshop]').click();
    await card.waitFor();
    release();
    assert.ok(await curtain.evaluate(el=>!el.isConnected && !el.hasAttribute('src')));
    assert.ok(await audio.evaluate(el=>el.paused));
    assert.deepEqual(pageErrors,[]);
  } finally {release();await context.close();}
});

test('an unavailable sea opens to the cover and restores the Expedition products', {timeout:20000}, async () => {
  const {context,page,pageErrors}=await prepare(devices['Pixel 7']);
  try {
    await page.route(/\/Dusk33-4K-Swell\./,route=>route.abort());
    await page.goto(base+'/prints/expedition-33/',{waitUntil:'domcontentloaded'});
    await waitForEvent(page,'madoka-loader-minimum');
    assert.equal(await page.frameLocator(intro).locator('#meter').getAttribute('aria-valuenow'),'0');
    await waitForEvent(page,'madoka-loader-done');
    await page.locator('.wk-topic-still').waitFor();
    await page.locator('[data-topic-background-status]').waitFor();
    await page.locator('[data-topic-item]').first().waitFor();
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});
