/* Run against a production Hugo build. Keep HTTP caching enabled when checking reuse. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium, devices} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.argv[2] || 'http://127.0.0.1:13147';
const topicBackground = /^\/prints\/expedition-33\/Dusk33-4K-Swell(?:\.[a-f\d]+)?\.html$/i;
const isBackground = request => topicBackground.test(new URL(request.url).pathname);
function checkBackgroundRequests(requests) {
  assert.deepEqual(requests.filter(isBackground), []);
  assert.deepEqual(requests.filter(request => request.url.includes('/dusk33-still.')), []);
  assert.deepEqual(requests.filter(request => request.url.includes('/prints/expedition-33/scene-loop')), []);
}
const out = process.argv[3] || '.local/mobile-preload-2026-11-18/checks';
fs.mkdirSync(out, {recursive:true});
const results = [];
let browser;
async function check(name, run) {
  try { results.push({name, status:'passed', detail:await run()}); }
  catch (error) { results.push({name, status:'failed', error:error.stack}); }
  console.log(JSON.stringify(results.at(-1)));
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({browser:browser.version(), conditions:'Local production build; Chrome device emulation; external HTTPS blocked; physical devices not tested', results}, null, 2));
}
async function create(device, mode = '4g') {
  const context = await browser.newContext(device ? {...devices[device], deviceScaleFactor:1} : {viewport:{width:1440,height:900}});
  const page = await context.newPage(), cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', {urls:['https://*']});
  const requests = [], errors = [];
  cdp.on('Network.requestWillBeSent', event => requests.push({url:event.request.url,type:event.type,priority:event.request.initialPriority}));
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(mode => {
    // Chrome's effectiveType can drop to 3g between localhost reloads. Exercise
    // each scheduling policy explicitly, independent of the test host's RTT.
    window.__restricted = true;
    if (mode==='hidden') Object.defineProperty(document,'hidden',{get:()=>window.__restricted});
    if (mode==='no-hints') {
      Object.defineProperty(navigator,'connection',{value:undefined});
      delete window.requestIdleCallback;
    } else Object.defineProperties(navigator.connection,{
      saveData:{get:()=>mode==='saveData' && window.__restricted},
      effectiveType:{get:()=>mode==='3g' && window.__restricted ? '3g' : '4g'}
    });
    const original = window.fetch;
    window.__preloadAudit = {requests:[],active:0,maxActive:0};
    window.fetch = function(input, options) {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      const audit = window.__preloadAudit;
      if (url.origin !== location.origin || !url.pathname.startsWith('/p/')) return original.call(this, input, options);
      const loader = document.querySelector('#page-loader');
      const cards = document.querySelectorAll('.m-home-track [aria-hidden="false"] .article-image img');
      audit.requests.push({url:url.pathname,ms:performance.now(),introReady:loader?.classList.contains('m-intro-ready'),introHidden:!loader || loader.classList.contains('hidden') || loader.style.display === 'none',documentState:document.readyState,
        coversReady:cards.length>0 && [...cards].every(img=>img.complete && img.naturalWidth>0),workshopReady:!!window.WorkshopApp});
      audit.maxActive = Math.max(audit.maxActive, ++audit.active);
      return original.call(this, input, options).finally(() => audit.active--);
    };
  },mode);
  return {context,page,requests,errors};
}
async function expected(page) {
  return page.evaluate(() => ({
    articles:[...new Set([...document.querySelectorAll('.m-home-track .home-article-list[aria-hidden="false"] article:not(.home-pinned-card) .article-title a')].map(a => a.pathname))],
    menu:[...document.querySelectorAll('.m-navigation nav a[href]')].filter(a => a.origin === location.origin && !a.target && a.pathname !== location.pathname).map(a => a.pathname+a.search),
    firstCover:document.querySelector('.m-home-track [aria-hidden="false"] article:not(.home-pinned-card) img[data-nebula]')?.dataset.nebula
  }));
}
async function ready(page, targets) {
  await page.waitForFunction(urls => urls.every(url => !!window.swup?.cache.get(url)), [...targets.articles,...targets.menu], {timeout:15000});
}
(async () => {
  browser = await chromium.launch({headless:true,channel:process.env.BROWSER_CHANNEL || 'chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try {
    for (const device of ['Pixel 7','iPhone 13']) await check(`${device}: preload after the covers and workshop, reuse article HTML/cover`, async () => {
      const {context,page,requests,errors} = await create(device);
      try {
        await page.goto(base+'/', {waitUntil:'domcontentloaded'});
        const targets = await expected(page);
        assert.equal(targets.articles.length,5);
        await ready(page,targets);
        await page.waitForFunction(() => performance.getEntriesByType('resource').filter(r=>r.name.includes('/novel/covers/')).length===4);
        assert.ok(await page.evaluate(() => !window.__warmVideoEl && !window.__enableAudioPreload));
        const audit = await page.evaluate(() => window.__preloadAudit);
        assert.equal(audit.requests.length,targets.articles.length);
        assert.ok(audit.requests[0].coversReady && audit.requests[0].workshopReady,JSON.stringify(audit));
        assert.ok(audit.maxActive<=2,JSON.stringify(audit));
        assert.equal(requests.filter(r=>/\/novel\/covers\//.test(r.url)).length,4);
        const media = [...new Set(requests.map(r=>new URL(r.url).pathname))];
        const shelfVideos = media.filter(url=>url.startsWith('/novel/animations/'));
        const blogTracks = media.filter(url=>url.startsWith('/music/'));
        assert.deepEqual(shelfVideos,[]);
        assert.deepEqual(blogTracks,[]);
        assert.ok(media.some(url=>url.endsWith('/lumiere-aac-v3.m4a')));
        assert.ok(media.some(url=>/^\/workshop\/media\/.*\.(webm|mp4)$/.test(url)));
        assert.ok(!requests.some(r=>/\.epub|aplayer|music-uploads/i.test(r.url)));
        await page.evaluate(() => {window.initMobilePage();window.initMobilePage();});
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => window.__preloadAudit.requests.length),targets.articles.length);
        const first = targets.articles[0];
        const htmlCount = () => requests.filter(r=>new URL(r.url).pathname===first && r.type==='Fetch').length;
        const firstBlob = await page.locator('.m-home-track [aria-hidden="false"] article:not(.home-pinned-card) img[data-nebula]').first().evaluate(img=>img.src);
        assert.match(firstBlob,/^blob:/);
        const coverCount = () => requests.filter(r=>r.type==='Image' && new URL(r.url).pathname.startsWith('/p/')).length;
        assert.equal(coverCount(),0);
        const before = {html:htmlCount(),cover:coverCount()};
        await page.locator('.m-home-track article:not(.home-pinned-card) .article-image a').first().tap();
        await page.waitForURL(url=>url.pathname===first);
        await page.locator('.article-content').waitFor();
        await page.waitForTimeout(100);
        assert.equal(htmlCount(),before.html);
        const hero = await page.locator('.main-article .article-header img[data-nebula]').first().evaluate(img=>[img.dataset.nebula,img.src,img.naturalWidth,img.naturalHeight]);
        assert.deepEqual(hero,[targets.firstCover,firstBlob,1000,667]);
        assert.equal(coverCount(),before.cover);
        assert.equal(before.html,1);
        const textLength = await page.locator('.article-content').evaluate(el=>el.textContent.length);
        assert.ok(textLength>1000);
        await page.evaluate(() => window.swup.navigate('/'));
        await page.waitForFunction(() => document.body.classList.contains('home-page'));
        await ready(page,targets);
        await page.reload({waitUntil:'domcontentloaded'});
        await ready(page,targets);
        const afterReload = await page.locator('#page-loader').evaluate(el=>el.classList.contains('hidden'));
        assert.equal(afterReload,true);
        assert.deepEqual(errors,[]);
        return {articleCount:targets.articles.length,menu:targets.menu,firstRequest:audit.requests[0],maxArticleConcurrency:audit.maxActive,novelCovers:4,shelfVideos,blogTracks,articleNavigationRequests:before,textLength,reloadWithoutOpening:true,errors};
      } finally {await context.close();}
    });
    await check('local pagination warms the newly visible articles', async () => {
      const {context,page,errors} = await create('Pixel 7');
      try {
        await page.goto(base+'/', {waitUntil:'domcontentloaded'});
        const first = await expected(page);
        assert.equal(first.articles.length,5);
        await ready(page,first);
        assert.equal(await page.evaluate(() => window.__preloadAudit.requests.length),first.articles.length);
        await page.locator('#local-pagination [data-goto="2"]').click();
        await page.waitForFunction(() => document.querySelector('.m-home-track [data-mobile-page="2"]').getAttribute('aria-hidden')==='false');
        const second = await expected(page);
        assert.ok(second.articles.length && second.articles.every(url=>!first.articles.includes(url)));
        await ready(page,second);
        const articleRequests=first.articles.length+second.articles.length;
        assert.equal(await page.evaluate(() => window.__preloadAudit.requests.length),articleRequests);
        await page.reload({waitUntil:'domcontentloaded'});
        await ready(page,second);
        assert.deepEqual(await page.evaluate(() => window.__preloadAudit.requests.map(request=>request.url)),second.articles);
        assert.deepEqual(errors,[]);
        return {firstGroup:first.articles.length,secondGroup:second.articles.length,articleRequests,restoredGroupRequests:second.articles.length,errors};
      } finally {await context.close();}
    });
    await check('avatar still loading: article preloads start before load and opening completion', async () => {
      const {context,page,requests,errors} = await create('Pixel 7');
      try {
        await page.route('**/image/fish*', async route => {await new Promise(resolve=>setTimeout(resolve,4000));await route.continue().catch(()=>{});});
        await page.goto(base+'/', {waitUntil:'domcontentloaded'});
        const targets = await expected(page);
        await ready(page,targets);
        const icon = await page.locator('link[rel~="icon"]').evaluate(async link => {
          const image = new Image();
          image.src = link.href;
          await image.decode();
          return [image.src.startsWith('data:image/'), image.naturalWidth, image.naturalHeight];
        });
        assert.deepEqual(icon,[true,32,32]);
        assert.deepEqual(requests.filter(r=>r.url.includes('/image/fish.')).map(r=>new URL(r.url).pathname),['/image/fish.webp']);
        const state = await page.evaluate(() => ({audit:window.__preloadAudit,avatarComplete:document.querySelector('img[src*="fish"]').complete,state:document.readyState,loaderHidden:document.querySelector('#page-loader').classList.contains('hidden')}));
        assert.equal(state.avatarComplete,false);
        assert.equal(state.state,'interactive');
        assert.equal(state.loaderHidden,false);
        assert.ok(requests.some(r=>r.url.endsWith('/workshop/catalog.json')));
        assert.ok(!requests.some(r=>r.url.includes('/novel/covers/')));
        assert.ok(state.audit.requests[0].introReady&&!state.audit.requests[0].introHidden);
        assert.deepEqual(errors,[]);
        return state;
      } finally {await context.close();}
    });
    for (const device of [null,'Pixel 7']) await check((device || 'desktop')+': active covers precede the workshop and article HTML', async () => {
      const {context,page,requests,errors} = await create(device);
      let release;
      const held = new Promise(resolve=>{release=resolve;});
      let releaseBatch;
      const batchHeld = new Promise(resolve=>{releaseBatch=resolve;});
      const batch = [
        /^\/ts\/print-workshop\..*\.js$/,
        /^\/workshop\/catalog\.json$/,
        /^\/prints\/$/,
        /^\/workshop\/media\/[^/]+\.webp$/,
        /^\/prints\/expedition-33\/dusk33-cover\.[a-f0-9]+\.avif$/
      ];
      const batchMatch = url => batch.some(pattern => pattern.test(url.pathname));
      try {
        // Hold all five responses so a serialized request can never satisfy this check.
        await page.route(batchMatch, async route => { await batchHeld; await route.continue().catch(()=>{}); });
        // Hold the renderer on desktop and a failing WebP fallback on mobile.
        if (device) await page.addInitScript(()=>Object.defineProperty(window,'OffscreenCanvas',{value:undefined}));
        const heldPath = device ? /\/prints\/nebula-7\.webp$/ : /\/js\/nebula-worker\.[a-f0-9]+\.js$/;
        const intercepted = page.waitForRequest(heldPath);
        await page.route(heldPath, async route => {
          await held;
          if (device) await route.abort();
          else await route.continue();
        });
        await page.goto(base+'/',{waitUntil:'domcontentloaded'});
        await intercepted;
        await page.waitForFunction(()=>window.swupReady && document.querySelector('.home-article-list .article-image img[loading="eager"]'));
        const workshopPage = r => r.type==='Fetch' && new URL(r.url).pathname==='/prints/';
        const article = r => r.type==='Fetch' && new URL(r.url).pathname.startsWith('/p/');
        if (!device) assert.ok(!requests.some(r=>/\/nebula-[1-7]\.webp$/.test(r.url)));
        assert.ok(!requests.some(r=>batchMatch(new URL(r.url)) || article(r) || isBackground(r)));
        const started = batch.map(pattern=>page.waitForRequest(r=>pattern.test(new URL(r.url()).pathname)));
        release();
        const initial = (await Promise.all(started)).map(r=>new URL(r.url()).pathname);
        assert.equal(await page.evaluate(()=>window.swup.cache.has('/prints/')),false);
        assert.ok(!requests.some(r=>article(r) || isBackground(r)));
        releaseBatch();
        await page.waitForFunction(()=>window.__preloadAudit.requests.length>0);
        checkBackgroundRequests(requests);
        const firstArticle = requests.findIndex(article);
        assert.ok(requests.findIndex(workshopPage)>=0 && firstArticle>requests.findIndex(workshopPage));
        const beforeArticles = requests.slice(0,firstArticle).map(r=>new URL(r.url).pathname);
        for (const file of initial) assert.equal(beforeArticles.filter(p=>p===file).length,1,file);
        const cardCovers = await page.evaluate(()=>{
          const html = window.swup.cache.get('/prints/').html;
          const catalog = new DOMParser().parseFromString(html,'text/html');
          return [...catalog.querySelectorAll('[data-workshop="catalog"] .wk-card-image > img[loading="eager"]')]
            .map(img=>new URL(img.dataset.cover || img.getAttribute('src'),location.href).pathname);
        });
        assert.deepEqual(initial.slice(3).sort(),cardCovers.sort());
        assert.deepEqual(errors,[]);
        return {parallelWorkshopRequests:initial.length,workshopBeforeArticles:true,noSpeculativeBackground:true,failedCover:!!device};
      } finally {release();releaseBatch();await context.close();}
    });
    await check('one stalled cover does not start an animation download; home is fetched once before navigation', async () => {
      const {context,page,requests,errors} = await create('Pixel 7');
      let releaseCover;
      const held = new Promise(resolve=>{releaseCover=resolve;});
      try {
        // Exercise the static fallback without requiring an actual GPU failure.
        await page.addInitScript(()=>Object.defineProperty(window,'OffscreenCanvas',{value:undefined}));
        await page.route('**/nebula-1.webp', async route=>{await held;await route.continue().catch(()=>{});});
        await Promise.all([
          page.waitForRequest(request=>request.url().endsWith('/nebula-1.webp')),
          page.goto(base+'/',{waitUntil:'domcontentloaded'})
        ]);
        const cover = '.m-home-track [aria-hidden="false"] img[src$="/nebula-1.webp"]';
        assert.equal(await page.locator(cover).evaluate(image=>image.complete),false);
        assert.ok(!requests.some(isBackground));
        const homeRequests = requests.filter(request=>request.url===base+'/');
        assert.deepEqual(homeRequests.map(request=>request.type),['Document']);
        releaseCover();
        await page.waitForFunction(selector=>document.querySelector(selector)?.naturalWidth>0,cover);
        await page.waitForFunction(()=>window.__workshopPreloadStatus?.complete,null,{timeout:60000});
        await page.evaluate(()=>{window.__sameHomeDocument = true;});
        await page.locator('.m-home-track [aria-hidden="false"] .home-pinned-card .article-image a').tap();
        await page.locator('[data-workshop="catalog"]').waitFor();
        await page.goBack({waitUntil:'commit'});
        await page.locator('.m-home-track [aria-hidden="false"]').waitFor();
        assert.equal(await page.evaluate(()=>window.__sameHomeDocument),true);
        checkBackgroundRequests(requests);
        assert.deepEqual(errors,[]);
        return {initialHomeRequests:homeRequests.length,noSpeculativeBackground:true,swupBack:true};
      } finally {releaseCover();await context.close();}
    });
    await check('navigation cancels queued article work; failed preload retries on return', async () => {
      const {context,page,errors} = await create('Pixel 7');
      let failedUrl;
      try {
        await page.route('**/p/*/', async route => {
          await new Promise(resolve=>setTimeout(resolve,600));
          if (!failedUrl) {failedUrl=new URL(route.request().url()).pathname;await route.fulfill({status:503,body:'temporary fixture failure'});}
          else await route.continue().catch(()=>{});
        });
        await page.goto(base+'/', {waitUntil:'domcontentloaded'});
        const targets = await expected(page);
        await page.waitForFunction(() => window.__preloadAudit.requests.length===2);
        await page.evaluate(() => window.swup.navigate('/novel/'));
        await page.waitForFunction(() => !!document.querySelector('.novel-bookshelf'));
        await page.waitForTimeout(850);
        const whileAway = await page.evaluate(() => window.__preloadAudit.requests.length);
        assert.equal(whileAway,2);
        assert.ok(failedUrl);
        assert.equal(await page.evaluate(url=>!!window.swup.cache.get(url),failedUrl),false);
        await page.evaluate(() => window.swup.navigate('/'));
        await page.waitForFunction(() => document.body.classList.contains('home-page'));
        await ready(page,targets);
        const audit = await page.evaluate(() => window.__preloadAudit);
        assert.equal(audit.requests.filter(r=>r.url===failedUrl).length,2);
        assert.deepEqual(errors,[]);
        return {articleRequestsWhileAway:whileAway,failedUrl,retriedOnReturn:true,totalArticleRequests:audit.requests.length,errors};
      } finally {await context.close();}
    });
    await check('desktop warms the current group, reuses HTML, and limits shelf covers', async () => {
      const {context,page,requests,errors} = await create();
      try {
        await page.goto(base+'/', {waitUntil:'domcontentloaded'});
        const articles = group => page.locator('main > [data-page="'+group+'"] article:not(.home-pinned-card) .article-title a').evaluateAll(links=>links.map(a=>a.pathname));
        const first = await articles(1), next = await articles(2);
        await ready(page,{articles:first,menu:['/novel/','/prints/']});
        await page.waitForFunction(() => performance.getEntriesByType('resource').filter(r=>r.name.includes('/novel/covers/')).length>=8);
        assert.equal(await page.evaluate(() => window.__preloadAudit.requests.length),first.length);
        assert.equal(requests.filter(r=>/\/novel\/covers\//.test(r.url)).length,8);
        await page.locator('#local-pagination [data-goto="2"]').click();
        await ready(page,{articles:next,menu:[]});
        const article = next[0];
        await page.locator('main > [data-page="2"] .article-title a').first().click();
        await page.waitForURL(url=>url.pathname===article);
        await page.locator('.article-content').waitFor();
        assert.equal(requests.filter(r=>r.type==='Fetch'&&new URL(r.url).pathname===article).length,1);
        assert.deepEqual(errors,[]);
        return {firstGroup:first.length,nextGroup:next.length,articleFetchesOnClick:0,novelCovers:8,errors};
      } finally {await context.close();}
    });
    await check('hidden: pause background work and resume when the page becomes visible', async () => {
      const {context,page,requests,errors} = await create(undefined, 'hidden');
      try {
        await page.goto(base+'/',{waitUntil:'load'});
        await page.waitForFunction(()=>!!window.swup);
        await page.waitForTimeout(300);
        const speculative = requests.filter(r=>r.type==='Fetch'||/\/novel\/covers\/|\/novel\/animations\/|\/ts\/print-workshop/.test(r.url)||(r.type==='Media'&&new URL(r.url).pathname.startsWith('/music/')));
        assert.deepEqual(speculative,[]);
        await page.evaluate(()=>{
          window.__restricted=false;
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await ready(page,{articles:[],menu:['/novel/','/prints/']});
        await page.waitForFunction(()=>window.__preloadAudit.requests.length>0);
        assert.deepEqual(errors,[]);
        return {backgroundRequests:0,resumed:true,errors};
      } finally {await context.close();}
    });
    for (const mode of ['3g','saveData']) await check(mode+': warms the workshop before a tap', async () => {
      const {context,page,requests,errors} = await create('Pixel 7',mode);
      try {
        await page.goto(base+'/',{waitUntil:'load'});
        await ready(page,{articles:[],menu:['/prints/']});
        await page.waitForFunction(()=>!!window.WorkshopApp);
        assert.ok(requests.some(r=>r.url.endsWith('/workshop/catalog.json')));
        await page.locator('.m-home-track [data-mobile-page="1"] article:first-child .article-image a[href$="/prints/"]').tap();
        await page.locator('.wk-card').first().waitFor();
        const catalogFetches = requests.filter(r=>r.url.endsWith('/workshop/catalog.json')).length;
        assert.equal(catalogFetches,1);
        assert.deepEqual(errors,[]);
        return {catalogFetches,errors};
      } finally {await context.close();}
    });
    await check('no network hints or idle API: idle fallback and buffered desktop shelf entry', async () => {
      const {context,page,requests,errors} = await create(undefined,'no-hints');
      try {
        await page.goto(base+'/',{waitUntil:'load'});
        await page.waitForFunction(()=>window.__warmVideoEl?.readyState===4);
        await page.evaluate(()=>window.__expectedVideo=window.__warmVideoEl);
        await page.locator('#main-menu a[href$="/novel/"]').click();
        await page.waitForFunction(()=>document.querySelector('#bookshelf-intro video')===window.__expectedVideo);
        await page.locator('#bookshelf-intro').click();
        await page.locator('.novel-bookshelf.is-revealed').waitFor();
        assert.equal(requests.filter(r=>r.type==='Fetch'&&new URL(r.url).pathname==='/novel/').length,1);
        assert.deepEqual(errors,[]);
        return {reusedVideo:true,shelfHtmlFetches:1,errors};
      } finally {await context.close();}
    });
  } finally {await browser.close();}
  process.exitCode = results.some(r=>r.status==='failed') ? 1 : 0;
})().catch(error=>{console.error(error);process.exitCode=1;});
