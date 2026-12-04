import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_DISH_STORIES,
  DEFAULT_MEAL_PLANNER_SETTINGS,
  DEFAULT_OCCASIONS,
  planTableMeal,
  resolveDishStories,
  resolveOccasionsWithMenu,
} from './meal-planner.js';
import { RestaurantStore, createSeedMenu } from './backend-store.mjs';

test('planTableMeal respects total budget, per_person scaling, and excludes unpriced or out-of-stock dishes', () => {
  const menu = createSeedMenu().map((m) => ({ ...m }));
  // Mark roasted-black-coffee unavailable and classic-crispy-burger unpriced
  const blackCoffee = menu.find((m) => m.id === 'roasted-black-coffee');
  if (blackCoffee) blackCoffee.available = false;
  const classicBurger = menu.find((m) => m.id === 'classic-crispy-burger');
  if (classicBurger) classicBurger.price = null;

  const planTotal = planTableMeal({
    menuItems: menu,
    groupSize: 4,
    budget: 1200,
    budgetMode: 'total',
    dietary: 'All',
    occasionSlug: 'family-dinner',
  });

  assert.equal(planTotal.ok, true);
  assert.ok(planTotal.items.length >= 2);
  assert.ok(planTotal.totals.subtotal <= 1200);
  assert.equal(planTotal.totals.exceedsBudget, false);
  assert.equal(planTotal.items.some((i) => i.id === 'roasted-black-coffee'), false);
  assert.equal(planTotal.items.some((i) => i.id === 'classic-crispy-burger'), false);

  const planPerGuest = planTableMeal({
    menuItems: menu,
    groupSize: 3,
    budget: 400,
    budgetMode: 'per_person',
    dietary: 'All',
    occasionSlug: 'quick-lunch',
  });
  assert.equal(planPerGuest.ok, true);
  assert.equal(planPerGuest.totals.totalBudget, 1200);
  assert.ok(planPerGuest.totals.subtotal <= 1200);
  assert.equal(planPerGuest.totals.exceedsBudget, false);
});

test('planTableMeal honors dietary filters, active 24h Daily Special pricing, and minimum/paused guards', () => {
  const now = Date.now();
  const menu = createSeedMenu().map((m) => ({ ...m }));
  // Verify Veg Only never picks non-veg croissant-chicken even at large budget
  const vegPlan = planTableMeal({
    menuItems: menu,
    groupSize: 5,
    budget: 3500,
    budgetMode: 'total',
    dietary: 'Veg Only',
    occasionSlug: 'birthday-gathering',
    nowMs: now,
  });
  assert.equal(vegPlan.ok, true);
  assert.equal(vegPlan.items.every((i) => i.dietaryType !== 'non-veg'), true);

  // Verify Vegan plan picks vegan items only
  const veganPlan = planTableMeal({
    menuItems: menu,
    groupSize: 2,
    budget: 600,
    budgetMode: 'total',
    dietary: 'Vegan',
    occasionSlug: 'coffee-catchup',
    nowMs: now,
  });
  assert.equal(veganPlan.ok, true);
  assert.ok(veganPlan.items.length >= 1);
  assert.ok(veganPlan.totals.subtotal <= 600);

  // Verify Daily Special price is used for artisan-brioche-burger (339 promo vs 399 base)
  const briocheDish = menu.find((m) => m.id === 'artisan-brioche-burger');
  assert.ok(briocheDish && briocheDish.isDailySpecial && briocheDish.dailySpecialPrice === 339);
  const specialPlan = planTableMeal({
    menuItems: [briocheDish],
    groupSize: 1,
    budget: 350,
    budgetMode: 'total',
    dietary: 'All',
    occasionSlug: 'quick-lunch',
    settings: { ...DEFAULT_MEAL_PLANNER_SETTINGS, maxDishesPerPlan: 4 },
    nowMs: now,
  });
  assert.equal(specialPlan.ok, true);
  assert.equal(specialPlan.items[0].unitPrice, 339);
  assert.equal(specialPlan.items[0].isDailySpecialActive, true);

  // Too-low budget returns clear error
  const tooLow = planTableMeal({
    menuItems: [briocheDish],
    groupSize: 1,
    budget: 200,
    budgetMode: 'total',
    dietary: 'All',
    occasionSlug: 'quick-lunch',
    nowMs: now,
  });
  assert.equal(tooLow.ok, false);
  assert.match(tooLow.error, /lowest eligible dish/i);

  // Disabled planner returns graceful message
  const paused = planTableMeal({
    menuItems: menu,
    groupSize: 2,
    budget: 900,
    settings: { ...DEFAULT_MEAL_PLANNER_SETTINGS, enabled: false },
  });
  assert.equal(paused.ok, false);
  assert.match(paused.error, /paused/i);
});

test('resolveDishStories hides unpublished drafts for customers and joins live INR menu prices', () => {
  const menu = createSeedMenu();
  const sizzler = menu.find((m) => m.id === 'smoky-paneer-sizzler');
  sizzler.price = 525;

  const publicStories = resolveDishStories(DEFAULT_DISH_STORIES, menu, { includeDrafts: false });
  assert.equal(publicStories.length, 3);
  assert.equal(publicStories.some((s) => s.id === 'story-draft-pistachio-croissant'), false);

  const sizzlerStory = publicStories.find((s) => s.dishId === 'smoky-paneer-sizzler');
  assert.ok(sizzlerStory);
  assert.equal(sizzlerStory.livePrice, 525);
  assert.equal(sizzlerStory.published, true);

  const ownerStories = resolveDishStories(DEFAULT_DISH_STORIES, menu, { includeDrafts: true });
  assert.equal(ownerStories.length, 4);
  const draft = ownerStories.find((s) => s.id === 'story-draft-pistachio-croissant');
  assert.equal(draft.published, false);
  assert.equal(draft.status, 'draft');
});

test('resolveOccasionsWithMenu resolves curated live dishes and omits removed IDs', () => {
  const menu = createSeedMenu();
  const occasions = resolveOccasionsWithMenu(
    [
      {
        ...DEFAULT_OCCASIONS[0],
        dishIds: ['coffee-cappuccino', 'non-existent-dish-id', 'croissant-classic-butter'],
      },
    ],
    menu
  );
  assert.equal(occasions.length, 1);
  assert.equal(occasions[0].dishes.length, 2);
  assert.equal(occasions[0].dishes[0].id, 'coffee-cappuccino');
  assert.ok(occasions[0].dishes[0].effectivePrice > 0);
});

test('RestaurantStore seeds experiences, guards drafts, persists owner CRUD, and reflects live price changes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-experiences-'));
  try {
    const store = await new RestaurantStore(join(dir, 'store.json')).init();

    const publicExp = store.getPublicExperiences();
    assert.equal(publicExp.occasions.length, 4);
    assert.deepEqual(
      publicExp.occasions.map((o) => o.title),
      ['Coffee Catch-up', 'Quick Lunch', 'Family Dinner', 'Birthday Gathering']
    );
    assert.equal(publicExp.dishStories.length, 3);
    assert.equal(publicExp.dishStories.some((s) => s.status === 'draft'), false);

    // Owner view exposes drafts
    const ownerStories = store.getOwnerDishStories();
    assert.equal(ownerStories.length, 4);
    const draftId = 'story-draft-pistachio-croissant';
    assert.equal(ownerStories.find((s) => s.id === draftId)?.published, false);

    // Publishing draft exposes it on public stories; unpublishing hides it again
    await store.upsertDishStory({ published: true, status: 'published' }, draftId);
    assert.equal(store.getPublicDishStories().some((s) => s.id === draftId), true);

    await store.upsertDishStory({ published: false, status: 'draft' }, draftId);
    assert.equal(store.getPublicDishStories().some((s) => s.id === draftId), false);

    // Updating a menu dish price dynamically updates dish story price
    await store.upsertMenuItem({ price: 540 }, 'smoky-paneer-sizzler');
    const updatedStory = store.getPublicDishStories().find((s) => s.dishId === 'smoky-paneer-sizzler');
    assert.equal(updatedStory.livePrice, 540);

    // Occasion create & delete persistence
    const createdOcc = await store.upsertOccasion({
      title: 'Sunset Terrace Tea',
      slug: 'sunset-terrace-tea',
      tagline: 'Chai & flaky pastries',
      summary: 'Courtyard seating at golden hour.',
      recommendedGroupSize: 3,
      suggestedBudget: 750,
      seatingZone: 'Open Courtyard',
      dishIds: ['masala-puff-chai', 'croissant-classic-butter'],
      sortOrder: 5,
    });
    assert.equal(store.getPublicOccasions().some((o) => o.id === createdOcc.id), true);
    await store.deleteOccasion(createdOcc.id);
    assert.equal(store.getPublicOccasions().some((o) => o.id === createdOcc.id), false);

    // Meal planner settings update persists & enforces bounds
    await store.updateMealPlannerSettings({
      enabled: true,
      defaultGroupSize: 3,
      defaultBudget: 1100,
      minBudget: 250,
    });
    assert.equal(store.getMealPlannerConfig().minBudget, 250);
    const belowMinPlan = store.computeMealPlan({ groupSize: 1, budget: 200 });
    assert.equal(belowMinPlan.ok, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
