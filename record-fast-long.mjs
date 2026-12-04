import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    recordVideo: {
      dir: '/.aistudio/artifacts/computer_use/',
      size: { width: 1280, height: 800 }
    }
  });

  const page = await context.newPage();
  console.log('Navigating to website...');
  await page.goto('http://localhost:3000', { waitUntil: 'load' });
  await page.waitForTimeout(3000);

  // 1. Website tour & exploration (Scrolling through sections)
  console.log('Touring sections...');
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => window.scrollBy({ top: 700, behavior: 'smooth' }));
    await page.waitForTimeout(2000);
  }

  // Scroll back up
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await page.waitForTimeout(2000);

  // 2. Order Food & Checkout
  console.log('Interacting with cart & checkout...');
  await page.evaluate(() => {
    const addBtn = document.querySelector('button');
    if (addBtn) addBtn.click();
  });
  await page.waitForTimeout(2000);

  // 3. Book Table
  console.log('Navigating to table booking...');
  await page.evaluate(() => {
    window.scrollBy({ top: 2500, behavior: 'smooth' });
  });
  await page.waitForTimeout(3000);

  // 4. Owner Studio & Google Auth
  console.log('Opening Owner Studio...');
  await page.evaluate(() => {
    const ownerBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Owner Studio'));
    if (ownerBtn) ownerBtn.click();
  });
  await page.waitForTimeout(3000);

  console.log('Recording finished. Closing browser...');
  await browser.close();
  await page.waitForTimeout(1500);

  // Copy/rename video
  const dir = '/.aistudio/artifacts/computer_use/';
  const files = fs.readdirSync(dir);
  const webms = files.filter(f => f.endsWith('.webm')).sort();
  if (webms.length > 0) {
    const latest = webms[webms.length - 1];
    const src = path.join(dir, latest);
    const dest = path.join(dir, 'pier25-long-complete-workflow.webm');
    fs.copyFileSync(src, dest);
    console.log('Saved long video as pier25-long-complete-workflow.webm');
  }
}

run().catch(console.error);
