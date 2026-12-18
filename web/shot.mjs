import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
await p.goto('http://localhost:4173/', { waitUntil:'domcontentloaded', timeout:60000 });
// wait for headshots to load into the WebGL atlas
let ok=0; p.on('response', r=>{ if(r.url().includes('weserv.nl')&&r.status()<400) ok++; });
await p.waitForTimeout(13000);
await p.evaluate(()=>window.scrollTo(0,0));
await p.waitForTimeout(500);
console.log('headshots loaded:', ok);
// frame: nav + title + the network (top ~640px)
await p.screenshot({ path: 'public/og-preview.png', clip: { x:0, y:0, width:1280, height:620 } });
console.log('saved');
await b.close();
