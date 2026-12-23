// Run manually after changing either scene: node scripts/render-workshop-covers.cjs
// Requires Playwright, Chrome and sharp. Hugo uses the checked-in AVIFs directly.
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const sharp = require('sharp');

const assets = path.resolve(__dirname, '../assets/prints');
const output = process.argv[2] ? path.resolve(process.argv[2]) : assets;
const scenes = [
  ['expedition-33/Dusk33-4K-Swell.html', 'utf-8', 'expedition-33/dusk33-cover.avif'],
  ['madoka/Requiem-Luna-IV-4K-Compact.html', 'windows-1252', 'madoka/cover.avif']
];

// Reuse the standby frame protocol, including the opaque origin required by both scenes.
const host = `<!doctype html>
<style>body{margin:0}iframe{border:0;display:block;width:100vw;height:100vh}</style>
<script>
  addEventListener('message', event => {
    if (event.source !== frames[0] || event.origin !== 'null') return;
    if (event.data === 'madoka-scene-ready') {
      frames[0].postMessage('madoka-scene-covered', '*');
      window.sceneState = 'ready';
    } else if (event.data === 'madoka-scene-failed') window.sceneState = 'failed';
  });
</script>
<iframe sandbox="allow-scripts" src="/scene"></iframe>`;

async function render(browser, source, charset, target) {
  // Supersample the original scene before reducing it to the catalog's 1.13 ratio.
  const page = await browser.newPage({viewport:{width:2260, height:2000}});
  try {
    // Serve the original bytes locally. Decoding the packed textures as UTF-8 corrupts them.
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url === 'http://127.0.0.1/') return route.fulfill({body:host, contentType:'text/html'});
      if (url === 'http://127.0.0.1/scene') {
        return route.fulfill({path:path.join(assets, source), contentType:'text/html;charset=' + charset});
      }
      return route.abort();
    });
    await page.goto('http://127.0.0.1/');
    const state = await page.waitForFunction(() => window.sceneState);
    if (await state.jsonValue() !== 'ready') throw new Error('Scene failed to render: ' + source);
    // Wait for the Dusk fade-in before capturing the paused scene.
    await page.frameLocator('iframe').locator('#garden, #dusk').evaluate(async element => {
      await Promise.all(element.getAnimations().map(animation => animation.finished));
    });
    const file = path.join(output, target);
    await fs.mkdir(path.dirname(file), {recursive:true});
    // Allow for a 390 CSS pixel card at 2x, including the hover zoom.
    const info = await sharp(await page.screenshot()).resize(814)
      .sharpen({sigma:0.6, m1:0.5, m2:1.15})
      .avif({quality:51, effort:8, chromaSubsampling:'4:2:0'}).toFile(file);
    console.log(target, info.width, info.height, info.size, 'bytes');
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome', args:['--enable-unsafe-swiftshader']});
  try {
    for (const scene of scenes) await render(browser, ...scene);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
