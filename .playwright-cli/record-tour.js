async (page) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('http://localhost:3000', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#menu-catalog-grid .menu-card, #coffee-croissant-sections .cafe-item-card', {
    timeout: 15000,
  });
  await page.waitForTimeout(900);

  let activeGuide = null;
  async function showGuide(badge, title, body, side = 'right') {
    if (activeGuide) {
      await activeGuide.dispose().catch(() => {});
      activeGuide = null;
    }
    const pos = side === 'left' ? 'left: 20px;' : 'right: 20px;';
    activeGuide = await page.screencast.showOverlay(`
      <div style="
        position: fixed;
        top: 86px;
        ${pos}
        width: 340px;
        padding: 13px 16px;
        border-radius: 12px;
        background: rgba(15, 29, 22, 0.94);
        border: 1.5px solid rgba(201, 164, 92, 0.72);
        box-shadow: 0 14px 36px rgba(0,0,0,0.42);
        color: #faf6ee;
        font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
        pointer-events: none;
      ">
        <div style="
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: #e2bc6b;
          margin-bottom: 4px;
        ">${badge}</div>
        <div style="
          font-size: 15px;
          font-weight: 700;
          line-height: 1.25;
          color: #ffffff;
          margin-bottom: 6px;
        ">${title}</div>
        <div style="
          font-size: 12px;
          line-height: 1.48;
          color: rgba(250, 246, 238, 0.88);
        ">${body}</div>
      </div>
    `);
  }

  async function clearGuide() {
    if (activeGuide) {
      await activeGuide.dispose().catch(() => {});
      activeGuide = null;
    }
  }

  async function smoothScrollToSelector(selector, offsetY = -76, durationMs = 1350) {
    await page.evaluate(
      ({ sel, off, dur }) =>
        new Promise((resolve) => {
          const el = sel ? document.querySelector(sel) : null;
          const targetY =
            sel === '__TOP__'
              ? 0
              : el
                ? Math.max(0, el.getBoundingClientRect().top + window.scrollY + off)
                : window.scrollY;
          const startY = window.scrollY;
          const delta = targetY - startY;
          if (Math.abs(delta) < 4) {
            resolve();
            return;
          }
          const t0 = performance.now();
          const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
          function step(now) {
            const p = Math.min(1, (now - t0) / dur);
            window.scrollTo({ top: startY + delta * easeInOut(p), behavior: 'auto' });
            if (p < 1) requestAnimationFrame(step);
            else resolve();
          }
          requestAnimationFrame(step);
        }),
      { sel: selector, off: offsetY, dur: durationMs },
    );
    await page.waitForTimeout(400);
  }

  async function smoothDragCanvas(mountSelector, dx = 140, dy = -25, steps = 16) {
    const box = await page.locator(mountSelector).boundingBox().catch(() => null);
    if (!box) return;
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.48;
    await page.mouse.move(cx, cy, { steps: 8 });
    await page.mouse.down();
    for (let i = 1; i <= steps; i += 1) {
      const p = i / steps;
      await page.mouse.move(cx + dx * p, cy + dy * p);
      await page.waitForTimeout(35);
    }
    await page.mouse.up();
    await page.waitForTimeout(450);
  }

  async function waitForAttr(selector, attr, expected, maxMs = 6000) {
    const started = Date.now();
    while (Date.now() - started < maxMs) {
      const val = await page
        .evaluate(
          ({ s, a }) => document.querySelector(s)?.getAttribute(a) || '',
          { s: selector, a: attr },
        )
        .catch(() => '');
      if (val === expected) return true;
      await page.waitForTimeout(140);
    }
    return false;
  }

  await page.screencast.start({
    path: '.aistudio/artifacts/computer_use/PIER25-COMPLETE-TOUR-AND-AI-GUIDE.webm',
    size: { width: 1280, height: 720 },
    fps: 30,
  });

  try {
    await page.screencast.showActions({
      duration: 600,
      style: {
        point:
          'width: 18px; height: 18px; border-radius: 50%; background: rgba(226, 188, 107, 0.9); border: 2px solid #ffffff; box-shadow: 0 0 12px rgba(226,188,107,0.7);',
        highlight: 'outline: 2px solid rgba(226, 188, 107, 0.85); background: rgba(201, 164, 92, 0.12);',
        title: 'display: none',
      },
    });

    // CHAPTER 1: Welcome, Hero & Navigation
    await page.screencast.showChapter('Pier 25 — Full Website Tour & AI Guide', {
      description: 'How the café storefront, interactive 3D architecture, Gemini AI concierge, and Owner Studio work together.',
      duration: 2100,
    });

    await showGuide(
      '1 · Storefront & Architecture',
      'Pier 25 Café & Roastery Platform',
      'Live INR menu catalog, Three.js interactive 3D spatial scenes, Firebase Auth + Firestore persistence, and server-side Google Gemini AI services.',
    );
    await page.waitForTimeout(1400);

    await page.locator('#nav-experiences-btn').click().catch(() => {});
    await page.waitForTimeout(900);
    await page.locator('#nav-experiences-btn').click().catch(() => {});

    await smoothScrollToSelector('.main-slide2', -90, 1200);
    await showGuide(
      '1 · Signature Spotlights',
      'Live Spotlight Cards & Direct Ordering',
      'Highlights bestsellers with photography and direct jump links into the live interactive catalog.',
    );
    await page.waitForTimeout(1200);

    // CHAPTER 2: 3D Culinary Showcase (4 Slides)
    await clearGuide();
    await page.screencast.showChapter('Interactive 3D Culinary Showcase', {
      description: 'Four procedural Three.js PBR sculptures with ingredient layer explosion, camera presets & live Cart ordering.',
      duration: 1900,
    });

    await smoothScrollToSelector('#pier25-3d-slide', -74, 1400);
    await waitForAttr('#scene-3d-status', 'data-rendered-slide', 'espresso-croissant', 6000);
    await showGuide(
      '2 · Three.js Culinary Gallery',
      'Slide 1: Single-Origin Cappuccino',
      '100% procedural WebGL materials (lathe ceramics, walnut grain tray, butter croissant laminated rings) orbiting smoothly in real time.',
    );
    await page.waitForTimeout(1300);

    await showGuide(
      '2 · Slide 2: Cast-Iron Paneer Sizzler',
      'Composite Skillet & Spice Sculptures',
      'Click any part in 3D to inspect ingredients. Switching slides dynamically swaps composite procedural assemblies cleanly.',
    );
    await page.locator('[data-scene-slide="1"]').click().catch(() => {});
    await waitForAttr('#scene-3d-status', 'data-rendered-slide', 'paneer-sizzler', 6000);
    await page.waitForTimeout(1200);

    await showGuide(
      '2 · Slide 3: Iced Cold Brew Carafe',
      'Refractive Borosilicate Glass & Terrazzo',
      'Crystal carafe, brass stir spoon, courtyard lantern, and procedural speckled terrazzo coaster.',
    );
    await page.locator('[data-scene-slide="2"]').click().catch(() => {});
    await waitForAttr('#scene-3d-status', 'data-rendered-slide', 'cold-brew-carafe', 6000);
    await page.waitForTimeout(1100);

    await showGuide(
      '2 · Slide 4: Brioche Burger + Exploded View',
      'Procedural Layer Breakdown & Live Pricing',
      'Drag the Layers slider to separate sesame brioche crown, cheddar skirt, seared patty & toppings, then click Order · ₹399 to add straight to cart.',
    );
    await page.locator('[data-scene-slide="3"]').click().catch(() => {});
    await waitForAttr('#scene-3d-status', 'data-rendered-slide', 'brioche-burger', 6000);
    await page.evaluate(() => {
      const slider = document.getElementById('scene-3d-explode');
      if (slider) {
        slider.value = '75';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await page.waitForTimeout(1100);
    await page.locator('[data-scene-camera="closeup"]').click().catch(() => {});
    await page.waitForTimeout(900);
    await smoothDragCanvas('#scene-3d-canvas-mount', 110, -15, 12);
    await page.locator('[data-scene-camera="hero"]').click().catch(() => {});
    await page.evaluate(() => {
      const slider = document.getElementById('scene-3d-explode');
      if (slider) {
        slider.value = '0';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await page.waitForTimeout(650);

    // CHAPTER 3: Occasions & Plan My Table
    await clearGuide();
    await page.screencast.showChapter('Curated Occasions & Plan My Table', {
      description: 'Deterministic budget table planner powered by live ₹ menu prices—independent of AI chat.',
      duration: 1800,
    });

    await smoothScrollToSelector('#occasions', -80, 1300);
    await showGuide(
      '3 · Choose Your Occasion',
      'Curated Experiences & Table Pairings',
      'Clicking an occasion card expands seating guidance, ideal party sizing, and signature dish matches from the live catalog.',
    );
    const firstOccasion = page.locator('[data-select-occasion]').first();
    if (await firstOccasion.count()) {
      await firstOccasion.click().catch(() => {});
      await page.waitForTimeout(1200);
    }

    await smoothScrollToSelector('#plan-my-table', -80, 1200);
    await showGuide(
      '3 · Deterministic Budget Builder',
      'Plan My Table (Exact Live ₹ Engine)',
      'Computes a balanced starter, main & coffee spread matching group size, dietary needs, and strict INR budget cap.',
    );
    await page.locator('#plan-group-size').fill('4').catch(() => {});
    await page.locator('#plan-occasion').selectOption({ index: 2 }).catch(() => {});
    await page.locator('#plan-budget').fill('1600').catch(() => {});
    await page.locator('#plan-table-submit-btn').click().catch(() => {});
    await page.waitForTimeout(1500);

    // CHAPTER 4: Roastery Collection & Zero-Gravity 3D Orrery
    await clearGuide();
    await smoothScrollToSelector('#coffee-croissant-collection', -80, 1400);
    await showGuide(
      '4 · Artisanal Roastery & Bakery',
      'Nine Signature Customer Collections',
      'Filter across Hot Coffee, Cold Coffee, Speciality pours, 27-layer croissants, and bakery desserts with instant Add or Customise.',
    );
    await page.waitForTimeout(1500);

    await page.screencast.showChapter('Zero-Gravity Pour-Over 3D Orrery', {
      description: 'Interactive copper kettle pour sculpture with counter-rotating InstancedMesh coffee beans & lighting moods.',
      duration: 1800,
    });

    await smoothScrollToSelector('#roastery-3d-showcase', -74, 1500);
    await page.waitForTimeout(800);
    await showGuide(
      '4 · Roastery 3D Kinetic Sculpture',
      'Dynamic Lighting & Pour Physics',
      'Switch between Morning Sun, Golden Hour & Twilight Dusk lighting presets, toggle the 93°C pour stream, and drag to orbit.',
    );
    await page.locator('[data-roastery-mood="golden"]').click().catch(() => {});
    await waitForAttr('#roastery-3d-showcase', 'data-rendered-mood', 'golden', 5000);
    await page.waitForTimeout(900);
    await page.locator('[data-roastery-mood="twilight"]').click().catch(() => {});
    await waitForAttr('#roastery-3d-showcase', 'data-rendered-mood', 'twilight', 5000);
    await smoothDragCanvas('#roastery-3d-canvas-mount', -130, 10, 14);
    await page.waitForTimeout(700);

    // CHAPTER 5: Interactive Menu, Compare, Cart & Customer AI Engines
    await clearGuide();
    await page.screencast.showChapter('Menu, Cart & Google Gemini AI Suite', {
      description: 'Live Cart Checkout, Side-by-Side Dish Compare, AI Semantic Search, Concierge Chat, Live Voice & Visual Search.',
      duration: 2100,
    });

    await smoothScrollToSelector('#interactive-menu', -76, 1400);

    // 5a: Help Me Choose Dish Comparison
    await showGuide(
      '5 · AI #1 — Help Me Choose Compare',
      'Side-by-Side Specs + Gemini AI Verdict',
      'Select any 2–3 dishes to compare verified ingredients, allergens & ₹ combos, then ask Gemini AI to recommend the best match for your budget.',
    );
    const compareBtns = page.locator('#menu-catalog-grid [data-compare-dish]');
    if ((await compareBtns.count()) >= 2) {
      await compareBtns.nth(0).click().catch(() => {});
      await page.waitForTimeout(450);
      await compareBtns.nth(1).click().catch(() => {});
      await page.waitForTimeout(600);
      await page.locator('#compare-tray-open').click().catch(() => {});
      await page.waitForTimeout(900);
      await page.locator('#compare-pref-budget').fill('500').catch(() => {});
      await page.locator('#compare-pref-question').fill('Which pairs better with a quiet afternoon coffee?').catch(() => {});
      await page.locator('#compare-ai-submit-btn').click().catch(() => {});
      await page.waitForTimeout(2400);
      await page.locator('#close-compare-modal').click().catch(() => {});
      await page.waitForTimeout(550);
    }

    // 5b: Live Cart & Checkout Drawer
    await showGuide(
      '5 · Live Cart & Checkout Pipeline',
      'Instant GST Calculation & Razorpay Checkout',
      'Adding a dish updates server-verified INR totals (including 5% GST) and supports Dine-In QR tables or Razorpay online payment.',
      'left',
    );
    const firstAdd = page.locator('#menu-catalog-grid [data-add-dish]').first();
    if (await firstAdd.count()) {
      await firstAdd.click().catch(() => {});
      await page.waitForTimeout(1600);
      await page.locator('#close-cart-btn').click().catch(() => {});
      await page.waitForTimeout(500);
    }

    // 5c: Semantic AI Search (cleanly resets filter afterwards)
    await showGuide(
      '5 · AI #2 — Semantic Menu Search',
      'Natural-Language Intent Matching',
      'Typing cravings like "cold brew or croissant" calls /api/ai/search, where Gemini maps natural language onto verified menu item IDs.',
    );
    await page.locator('#menu-search-input').click().catch(() => {});
    await page.locator('#menu-search-input').pressSequentially('cold brew or croissant', { delay: 35 });
    await page.locator('#ai-search-btn').click().catch(() => {});
    await page.waitForTimeout(2200);
    // Cleanly restore catalog state if search returned fallback or filter
    await page.locator('#menu-search-input').fill('').catch(() => {});
    await page.locator('#menu-search-input').dispatchEvent('input').catch(() => {});
    await page.waitForTimeout(450);

    // 5d: Concierge Drawer (Chat, Live Voice, For You, Visual Search)
    await page.locator('#open-ai-btn').click().catch(() => {});
    await page.waitForTimeout(750);
    await showGuide(
      '5 · AI #3 — Gemini Concierge Chat',
      'Menu-Grounded Real-Time Assistant',
      'Sends conversation context + live menu JSON to /api/ai/concierge so Gemini suggests verified dishes, prices & one-click cart actions.',
      'left',
    );
    await page.locator('#ai-chat-input').pressSequentially('Suggest a flaky croissant paired with cappuccino under ₹450', {
      delay: 28,
    });
    await page.locator('#ai-chat-form button[type="submit"]').click().catch(() => {});
    await page.waitForTimeout(2600);

    await page.locator('[data-ai-tab="voice"]').click().catch(() => {});
    await showGuide(
      '5 · AI #4 — Multilingual Live Voice',
      'Gemini Live API Audio (EN · हिन्दी · ગુજરાતી)',
      'Streams bidirectional WebSocket audio with ephemeral tokens in English, Hindi & Gujarati and invokes menu/order tools hands-free.',
      'left',
    );
    await page.waitForTimeout(1700);

    await page.locator('[data-ai-tab="recommend"]').click().catch(() => {});
    await showGuide(
      '5 · AI #5 — Personalized Dish Matcher',
      'Preferences & Budget Filtering',
      'Analyzes dietary tags, cravings, and order history via /api/ai/recommend to rank top dishes for each guest.',
      'left',
    );
    await page.locator('#ai-rec-preferences').fill('Warm vegetarian comfort plate').catch(() => {});
    await page.locator('#ai-rec-budget').fill('500').catch(() => {});
    await page.locator('#ai-recommend-form button[type="submit"]').click().catch(() => {});
    await page.waitForTimeout(2000);

    await page.locator('[data-ai-tab="visual"]').click().catch(() => {});
    await showGuide(
      '5 · AI #6 — Vision & Table QR Check-In',
      'Gemini Multimodal Food Recognition',
      'Analyzes uploaded food photos via Gemini Vision to match the closest Pier 25 menu item, alongside live camera QR table check-in.',
      'left',
    );
    await page.waitForTimeout(1600);
    await page.locator('#close-ai-btn').click().catch(() => {});
    await page.waitForTimeout(450);

    // CHAPTER 6: Stories, Reviews (AI Topic Clustering) & Elite Guests
    await clearGuide();
    await page.screencast.showChapter('Culinary Stories, Reviews & Loyalty Circle', {
      description: 'Kitchen provenance stories, AI review topic clustering, and CRM Elite Guests standings.',
      duration: 1800,
    });

    await smoothScrollToSelector('#new-food-items', -80, 1200);
    await showGuide(
      '6 · New Arrivals & Chef Stories',
      'Responsive Slider & Plate Provenance',
      'Showcases fresh seasonal launches alongside owner-curated origin notes synced from Firestore.',
    );
    await page.locator('#new-food-next').click().catch(() => {});
    await page.waitForTimeout(900);

    await smoothScrollToSelector('#dish-stories', -80, 1100);
    await page.waitForTimeout(1000);

    await smoothScrollToSelector('#reviews-section', -80, 1100);
    await showGuide(
      '6 · Reviews & AI Sentiment Topics',
      '+15 Loyalty Points & Topic Intelligence',
      'Every verified review awards loyalty points; Owner Studio uses Gemini AI (analyzeReviewTopics) to cluster praise & feedback themes.',
    );
    await page.waitForTimeout(1400);

    await smoothScrollToSelector('#elite-guests', -80, 1100);
    await showGuide(
      '6 · CRM Loyalty Leaderboard',
      'Privacy-Safe Opt-In Public Standings',
      'Masks personal emails while rewarding top repeat guests with 10% loyalty points back on every order.',
    );
    await page.waitForTimeout(1300);

    // CHAPTER 7: 3D Heritage Courtyard Pavilion & Reservations + AI Enquiry
    await clearGuide();
    await page.screencast.showChapter('3D Courtyard Seating & Instant Table Booking', {
      description: 'Explore seating zones in 3D sandstone courtyard arches, then reserve with live party sync & AI enquiry reply.',
      duration: 1900,
    });

    await smoothScrollToSelector('#courtyard-3d-pavilion', -74, 1500);
    await page.waitForTimeout(800);
    await showGuide(
      '7 · 3D Courtyard Seating Pavilion',
      'Click Tables in 3D to Preview & Book',
      'Explore Garden 2-Top, Brass Booth 4-Top & Family 6-Top tables under sandstone arches and olive trees, then toggle Twilight & Candlelight.',
    );
    await page.locator('[data-pavilion-zone="booth"]').click().catch(() => {});
    await waitForAttr('#courtyard-3d-pavilion', 'data-rendered-zone', 'booth', 5000);
    await page.waitForTimeout(850);

    await page.locator('[data-pavilion-zone="family"]').click().catch(() => {});
    await page.locator('[data-pavilion-atmo="candlelight"]').click().catch(() => {});
    await waitForAttr('#courtyard-3d-pavilion', 'data-rendered-zone', 'family', 5000);
    await page.waitForTimeout(1100);

    await page.locator('#pavilion-3d-reserve-btn').click().catch(() => {});
    await page.waitForTimeout(1100);

    await showGuide(
      '7 · AI #7 — Smart Enquiry Responder',
      'Live Party Sync & Instant AI Concierge Reply',
      'The 3D Pavilion synced Party Size = 6 automatically. Special event enquiries post to /api/enquiries & trigger Gemini AI for instant guidance.',
    );
    await page.waitForTimeout(1400);

    await smoothScrollToSelector('#enquiry-section', -110, 1100);
    await page.locator('#enquiry-name').fill('Aarav Mehta').catch(() => {});
    await page.locator('#enquiry-email').fill('aarav.guest@example.com').catch(() => {});
    await page.locator('#enquiry-party-size').fill('12').catch(() => {});
    await page.locator('#enquiry-message').fill('Planning an evening celebration for 12 with veg sizzlers and cold brew pairings.').catch(() => {});
    await page.locator('#enquiry-submit-btn').click().catch(() => {});
    await page.waitForTimeout(2600);

    // CHAPTER 8: Owner Studio & Full AI Stack Summary
    await clearGuide();
    await page.screencast.showChapter('Owner Studio & Full AI System Summary', {
      description: 'Protected Firebase owner operations hub featuring 4 specialized Gemini executive AI tools.',
      duration: 2000,
    });

    await smoothScrollToSelector('footer', -120, 1200);
    await showGuide(
      '8 · Pier 25 Owner Studio (Protected)',
      'Executive Operations + 4 Gemini AI Copilots',
      'Verified Owner Sign-In unlocks 11 management tabs: Revenue Overview, Live Orders & Push Alerts, QR Table Builder, Inventory Alerts, CRM Sentiment Clustering, AI Dish Copywriter, AI Promo Campaign Generator, AI Business Assistant, and AI Demand Forecaster.',
    );
    await page.waitForTimeout(2800);

    await smoothScrollToSelector('__TOP__', 0, 1500);
    await showGuide(
      'Tour Complete · Pier 25',
      'Artisanal Dining Meets Interactive 3D & Gemini AI',
      'Explore all three 3D experiences, live INR ordering, and AI tools anytime from the Experiences menu or header bar.',
    );
    await page.waitForTimeout(1900);
    await clearGuide();
  } finally {
    await page.screencast.stop().catch(() => {});
  }
}
