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
  console.log('Navigating to http://localhost:3000...');
  await page.goto('http://localhost:3000', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  // 1. Website Tour & Exploration
  console.log('Exploring menu & categories...');
  await page.evaluate(() => window.scrollBy({ top: 600, behavior: 'smooth' }));
  await page.waitForTimeout(2000);

  const menuBtn = await page.$('text=View Menu').catch(() => null);
  if (menuBtn) {
    await menuBtn.click();
    await page.waitForTimeout(2000);
  }

  // 2. How to order food & Add to Cart
  console.log('Adding item to cart...');
  const addBtn = await page.$('button:has-text("+ Add"), button:has-text("Add")');
  if (addBtn) {
    await addBtn.click();
    await page.waitForTimeout(2000);
  }

  // Open Cart & Checkout
  console.log('Opening cart and checking out...');
  const cartToggle = await page.$('#cart-toggle-btn, button:has-text("Cart")');
  if (cartToggle) {
    await cartToggle.click();
    await page.waitForTimeout(1500);
  }

  const checkoutBtn = await page.$('button:has-text("Checkout")');
  if (checkoutBtn) {
    await checkoutBtn.click();
    await page.waitForTimeout(2000);

    // Fill delivery form
    await page.fill('input[placeholder*="Name"]', 'Rahul Sharma').catch(() => {});
    await page.fill('input[placeholder*="Phone"]', '+15550197777').catch(() => {});
    await page.fill('textarea[placeholder*="Address"]', '302 Heritage Park, Navrangpura').catch(() => {});
    await page.waitForTimeout(1500);

    const placeOrder = await page.$('button:has-text("Place Order")');
    if (placeOrder) {
      await placeOrder.click();
      await page.waitForTimeout(3000);
    }
  }

  // 3. Delivery Order Tracking
  console.log('Checking live delivery order tracking...');
  const trackOrderBtn = await page.$('button:has-text("Track Order")');
  if (trackOrderBtn) {
    await trackOrderBtn.click();
    await page.waitForTimeout(2500);
    const closeTracker = await page.$('button:has-text("Close")');
    if (closeTracker) await closeTracker.click();
  }

  // 4. Book a Table Process
  console.log('Booking a table...');
  const bookTab = await page.$('a:has-text("Book a Table"), a:has-text("Reservations")');
  if (bookTab) {
    await bookTab.click();
    await page.waitForTimeout(1500);
  }
  await page.fill('input[name="name"], input[placeholder*="full name"]', 'Rahul Sharma').catch(() => {});
  await page.fill('input[name="guests"], spinbutton', '4').catch(() => {});
  await page.fill('input[name="date"]', '2026-12-10').catch(() => {});
  await page.fill('input[name="time"]', '19:00').catch(() => {});
  await page.waitForTimeout(1500);

  const reserveBtn = await page.$('button:has-text("Reserve Table")');
  if (reserveBtn) {
    await reserveBtn.click();
    await page.waitForTimeout(3000);
  }

  // 5. Owner's Studio & Google (Firebase Auth)
  console.log('Navigating to Owner Studio & testing Google Firebase Auth...');
  const ownerNav = await page.$('button:has-text("Owner Studio")');
  if (ownerNav) {
    await ownerNav.click();
    await page.waitForTimeout(2000);

    const googleLogin = await page.$('button:has-text("Sign in with Google")');
    if (googleLogin) {
      await googleLogin.click();
      await page.waitForTimeout(3500);
    }
  }

  console.log('Workflow complete. Closing browser...');
  await browser.close();

  // Save/Rename recorded video to pier25-long-complete-workflow.webm
  await new Promise(resolve => setTimeout(resolve, 1000));
  const files = fs.readdirSync('/.aistudio/artifacts/computer_use/');
  const webms = files.filter(f => f.endsWith('.webm')).sort();
  if (webms.length > 0) {
    const latest = webms[webms.length - 1];
    const src = path.join('/.aistudio/artifacts/computer_use/', latest);
    const dest = path.join('/.aistudio/artifacts/computer_use/', 'pier25-long-complete-workflow.webm');
    if (src !== dest) {
      fs.copyFileSync(src, dest);
      console.log('Successfully generated long video artifact: pier25-long-complete-workflow.webm');
    }
  }
}

run().catch(console.error);
