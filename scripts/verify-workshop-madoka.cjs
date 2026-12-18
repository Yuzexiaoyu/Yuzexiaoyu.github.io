/* Run against a local Hugo build with the URL as argv[2] (default port 28373). */
const assert = require('node:assert/strict');
const {after,before,test} = require('node:test');
const {chromium,devices} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.argv[2] || 'http://127.0.0.1:28373';
const topic = base + '/prints/madoka/';
const catalog = base + '/prints/';
const intro = 'iframe[data-topic-intro]';
const backdrop = 'iframe[data-topic-background]';
const loaderFile = /\/prints\/madoka\/Carrousel-Compact\.[a-f\d]+\.html$/;
const backgroundFile = /\/prints\/madoka\/Requiem-Luna-IV-4K-Compact\.[a-f\d]+\.html$/;
const stillFile = /\/prints\/madoka\/Requiem-Luna-IV-Still\.[a-f\d]+\.webp$/;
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

test('Madoka uses the same entrance card geometry as Expedition on desktop and mobile', {timeout:30000}, async () => {
  for (const viewport of [{width:1440,height:800},{width:412,height:820}]) {
    const {context,page,requests}=await prepare({viewport,reducedMotion:'reduce'});
    try {
      await page.goto(catalog,{waitUntil:'domcontentloaded'});
      const cards = page.locator('[data-workshop-topic-link]');
      await cards.last().waitFor({state:'visible'});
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
    assert.equal(await page.locator('html > iframe').count(),0);
    await page.evaluate(()=>window.zoom.finish());
    await page.waitForFunction(url=>document.querySelector('html > iframe')?.src===window.__workshopResources.get(url).url,key);
    assert.deepEqual(requests,[key]);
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
    assert.equal(await page.locator('.wk-topic-poster').isVisible(),false);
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
    await page.locator('#madoka-topic-title').click();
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
    const cover='/prints/expedition-33/dusk33-cover.webp';
    await page.route(url=>url.pathname===cover,async route=>{
      await held;await route.continue().catch(()=>{});
    });
    await Promise.all([page.waitForRequest(url=>new URL(url.url()).pathname===cover),page.goto(catalog,{waitUntil:'domcontentloaded'})]);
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
    assert.equal(await page.locator('.wk-topic-poster').isVisible(),true);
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
    assert.equal(await curtain.getAttribute('data-tear-progress'),null);
    assert.equal(await page.locator(intro).isVisible(),true);
    assert.equal(await page.locator(backdrop).getAttribute('src'),null);
    assert.ok(await page.locator('[data-topic-back-workshop]').isVisible());
    assert.ok(requests.some(url=>backgroundFile.test(url)));
    release();
    const crack = curtain.evaluate(async root=>{
      for(let i=0;i<400;i++) {
        await new Promise(requestAnimationFrame);
        if(root.hidden) return false;
        const progress=Number(root.dataset.tearProgress || 0);
        if(progress<.82 || progress>1.4) continue;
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
    await page.locator('[data-topic-back-workshop]').tap();
    await page.locator('[data-workshop-topic-link="madoka"]').waitFor();
    assert.ok(await animation.evaluate(frame=>!frame.isConnected && !frame.hasAttribute('src')));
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

test('batched startup retains the Canvas fallback and the intro reveal', {timeout:25000}, async () => {
  const {context,page,pageErrors}=await prepare(devices['Pixel 7']);
  try {
    await page.addInitScript(()=>{
      // Exercise both the no-worker and no-WebGL paths, including on GPU hosts.
      HTMLCanvasElement.prototype.transferControlToOffscreen = undefined;
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(kind, ...options) {
        if (kind==='webgl2') return null;
        return getContext.call(this,kind,...options);
      };
    });
    await page.goto(topic,{waitUntil:'domcontentloaded'});
    await page.frameLocator(backdrop).locator('#garden[data-scene-ready="canvas"]').waitFor();
    await waitForEvent(page,'madoka-loader-done');
    await assert4K(scene(page));
    assert.equal(await page.locator(intro).getAttribute('src'),null);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test('Expedition 33 retains its own immediate background without a Madoka loader', {timeout:20000}, async () => {
  const {context,page,requests,pageErrors} = await prepare();
  try {
    await page.goto(base+'/prints/expedition-33/',{waitUntil:'domcontentloaded'});
    await page.frameLocator(backdrop).locator('#dusk.ready').waitFor();
    assert.equal(await page.locator(intro).count(),0);
    assert.deepEqual(requests,[]);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});
