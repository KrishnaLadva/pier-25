import { isDailySpecialActive } from './daily-specials.js';

export const ALLOWED_DIETARY_PREFERENCES = [
  'All',
  'Veg Only',
  'Vegan',
  'Gluten-Free',
  'High-Protein',
  'Spicy',
];

export const DEFAULT_MEAL_PLANNER_SETTINGS = {
  enabled: true,
  minGroupSize: 1,
  maxGroupSize: 20,
  minBudget: 150,
  maxBudget: 25000,
  defaultGroupSize: 2,
  defaultBudget: 900,
  maxDishesPerPlan: 6,
  prioritizeDailySpecials: true,
  allowCombos: false,
  taxRateNote: 'Prices exclude 5% GST where applicable',
};

export const DEFAULT_OCCASIONS = [
  {
    id: 'occ-coffee-catchup',
    slug: 'coffee-catchup',
    title: 'Coffee Catch-up',
    tagline: 'Slow pours, warm viennoiserie & quiet conversation',
    summary: 'Sunlit courtyard tables for two or three with single-origin espresso pours and freshly laminated butter croissants.',
    detailDescription:
      'Settle into our Courtyard A tables or shaded Indoor Gallery booths for unhurried catch-ups. We pair slow-steeped cold brews and velvet cappuccinos with twice-baked almond and classic French butter croissants straight from the morning oven.',
    imageUrl: '/src/assets/images/hot_espresso_latte_1794843900170.jpg',
    recommendedGroupSize: 2,
    suggestedBudget: 650,
    seatingZone: 'Open Courtyard · Courtyard A1 / A2',
    bestTime: '08:30 AM – 12:30 PM & 04:00 PM – 06:30 PM',
    dishIds: [
      'coffee-cappuccino',
      'coffee-cold-brew',
      'croissant-classic-butter',
      'croissant-almond',
    ],
    sortOrder: 1,
  },
  {
    id: 'occ-quick-lunch',
    slug: 'quick-lunch',
    title: 'Quick Lunch',
    tagline: 'Crisp flatbreads, power bowls & iced espresso under 20 mins',
    summary: 'Balanced midday plates engineered for crisp texture, high protein, and prompt table or takeaway pacing.',
    detailDescription:
      'Ideal for working lunches and brisk afternoon meetups along our Main Dining row. Every pairing combines freshly seared protein bowls, crisp masala dosa, or signature grilled wraps with a bright cold espresso tonic or sparkling cooler.',
    imageUrl: '/src/assets/images/gourmet_wrap_fries_1794923511239.jpg',
    recommendedGroupSize: 2,
    suggestedBudget: 850,
    seatingZone: 'Main Dining · Tables 01 – 04',
    bestTime: '12:00 PM – 03:30 PM',
    dishIds: [
      'crispy-grill-wrap',
      'healthy-protein-bowl',
      'crispy-masala-dosa',
      'coffee-iced-latte',
    ],
    sortOrder: 2,
  },
  {
    id: 'occ-family-dinner',
    slug: 'family-dinner',
    title: 'Family Dinner',
    tagline: 'Sizzling table platters, sharing combos & generational favorites',
    summary: 'Generous courtyard tables combining smoky paneer sizzlers, crisp masala dosa, burgers, and warm desserts.',
    detailDescription:
      'Designed around our spacious 6-top Family Pavilion and Garden Courtyard tables. Share piping-hot paneer sizzlers, South Indian classics, brioche burgers, and finish together with tiramisu and cinnamon rolls.',
    imageUrl: '/src/assets/images/occasion_family_dinner_1795416508655.jpg',
    recommendedGroupSize: 4,
    suggestedBudget: 1850,
    seatingZone: 'Courtyard & Main · Booth 05 / Family Pavilion',
    bestTime: '06:30 PM – 10:30 PM',
    dishIds: [
      'smoky-paneer-sizzler',
      'crispy-masala-dosa',
      'artisan-brioche-burger',
      'bakery-tiramisu',
    ],
    sortOrder: 3,
  },
  {
    id: 'occ-birthday-gathering',
    slug: 'birthday-gathering',
    title: 'Birthday Gathering',
    tagline: 'Celebratory lounge seating, pastry flights & speciality coffees',
    summary: 'Host memorable milestone toasts with tiered cheesecake, Belgian brownies, pistachio croissants, and sharing platters.',
    detailDescription:
      'Reserve our private Lounge Corner 8-top or Velvet Sofa 06 for effortless birthday celebrations. Our pastry kitchen curates baked cheesecake, walnut fudge brownies, hazelnut lattes, and sharing savoury platters tailored to your headcount.',
    imageUrl: '/src/assets/images/occasion_birthday_gathering_1795416507880.jpg',
    recommendedGroupSize: 6,
    suggestedBudget: 2600,
    seatingZone: 'Lounge · Velvet Sofa 06 / Lounge Corner 08',
    bestTime: '05:00 PM – 10:30 PM',
    dishIds: [
      'bakery-cheesecake',
      'bakery-brownies',
      'korean-spicy-duo',
      'coffee-caramel-macchiato',
    ],
    sortOrder: 4,
  },
];

export const DEFAULT_DISH_STORIES = [
  {
    id: 'story-smoky-paneer-sizzler',
    dishId: 'smoky-paneer-sizzler',
    headline: 'Cast-Iron Theatre in the Navrangpura Courtyard',
    subtitle: 'Chef Krishna Ladva · Signature Kitchen Chronicle',
    story:
      'Every Smoky Paneer Sizzler begins on an oak-charred cast-iron skillet seasoned with black Tellicherry peppercorns and fresh curry leaf oil. We sear house-pressed cottage cheese medallions alongside blistered peppers and hand-tossed wok noodles so the signature sizzle reaches your table intact.',
    provenance: 'House-pressed malai paneer · Whole Tellicherry pepper',
    imageUrl: '/src/assets/images/paneer_sizzler_bowl_1794923512693.jpg',
    published: true,
    status: 'published',
    sortOrder: 1,
  },
  {
    id: 'story-crispy-masala-dosa',
    dishId: 'crispy-masala-dosa',
    headline: 'Thirty-Six Hours of Fermentation for One Golden Shatter',
    subtitle: 'South Courtyard Griddle · Heirloom Recipe',
    story:
      'Rather than rushing batter with baking soda, our kitchen stone-grinds parboiled Sona Masoori rice and unpolished urad dal with fenugreek seeds, allowing a cool 36-hour natural fermentation. Poured thin onto seasoned tawa iron with cultured ghee, it pairs crisp lattice edges with tempered curry-leaf potato masala.',
    provenance: '36h stone-ground batter · Fresh coconut & ginger chutney',
    imageUrl: '/src/assets/images/masala_dosa_platter_1794923512371.jpg',
    published: true,
    status: 'published',
    sortOrder: 2,
  },
  {
    id: 'story-classic-butter-croissant',
    dishId: 'croissant-classic-butter',
    headline: 'Twenty-Seven Honeycombed Layers Before Sunrise',
    subtitle: 'Viennoiserie Bench · Morning Bake Dispatch',
    story:
      'Lamination in Ahmedabad heat demands precision: our pastry room rests high-protein flour détrempe overnight at 3°C before folding French cultured butter in three slow locks. Baked at dawn until mahogany-gold, each bite reveals crisp outer flakes giving way to a custardy, open honeycomb crumb.',
    provenance: '84% butterfat European sheets · Three-day cold proof',
    imageUrl: '/src/assets/images/butter_croissants_classic_1794843900571.jpg',
    published: true,
    status: 'published',
    sortOrder: 3,
  },
  {
    id: 'story-draft-pistachio-croissant',
    dishId: 'croissant-pistachio',
    headline: 'Notes on Sicilian Pistachio Mascarpone Praline (Unpublished Draft)',
    subtitle: 'Seasonal Pastry Test Kitchen',
    story:
      'Owner test kitchen draft exploring roasted Iranian and Bronte pistachio paste folded into whipped mascarpone diplomat cream. Held in draft review until seasonal nut harvest pricing is finalized.',
    provenance: 'Seasonal test batch · Internal kitchen review',
    imageUrl: '/src/assets/images/chocolate_nut_croissants_1794843900444.jpg',
    published: false,
    status: 'draft',
    sortOrder: 4,
  },
];

function roundMoney(value) {
  return Math.round(Number(value) * 100) / 100;
}

export function getDishPlannerPrice(dish, nowMs = Date.now()) {
  if (!dish || dish.available === false || dish.stockStatus === 'out_of_stock') return null;
  const base = Number(dish.price);
  if (!Number.isFinite(base) || base <= 0) return null;
  if (isDailySpecialActive(dish, nowMs)) {
    const special = Number(dish.dailySpecialPrice);
    if (Number.isFinite(special) && special > 0 && special < base) {
      return roundMoney(special);
    }
  }
  const disc = Number(dish.discountPrice);
  if (Number.isFinite(disc) && disc > 0 && disc < base) {
    return roundMoney(disc);
  }
  return roundMoney(base);
}

export function normalizeMealPlannerSettings(raw = {}, fallback = DEFAULT_MEAL_PLANNER_SETTINGS) {
  const minGroupSize = Math.max(1, Math.min(10, Math.round(Number(raw.minGroupSize ?? fallback.minGroupSize) || 1)));
  const maxGroupSize = Math.max(minGroupSize, Math.min(50, Math.round(Number(raw.maxGroupSize ?? fallback.maxGroupSize) || 20)));
  const minBudget = Math.max(50, Math.min(5000, Math.round(Number(raw.minBudget ?? fallback.minBudget) || 150)));
  const maxBudget = Math.max(minBudget, Math.min(100000, Math.round(Number(raw.maxBudget ?? fallback.maxBudget) || 25000)));
  const defaultGroupSize = Math.max(minGroupSize, Math.min(maxGroupSize, Math.round(Number(raw.defaultGroupSize ?? fallback.defaultGroupSize) || 2)));
  const defaultBudget = Math.max(minBudget, Math.min(maxBudget, Math.round(Number(raw.defaultBudget ?? fallback.defaultBudget) || 900)));
  const maxDishesPerPlan = Math.max(2, Math.min(12, Math.round(Number(raw.maxDishesPerPlan ?? fallback.maxDishesPerPlan) || 6)));

  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : Boolean(fallback.enabled),
    minGroupSize,
    maxGroupSize,
    minBudget,
    maxBudget,
    defaultGroupSize,
    defaultBudget,
    maxDishesPerPlan,
    prioritizeDailySpecials:
      raw.prioritizeDailySpecials !== undefined
        ? Boolean(raw.prioritizeDailySpecials)
        : Boolean(fallback.prioritizeDailySpecials),
    allowCombos:
      raw.allowCombos !== undefined ? Boolean(raw.allowCombos) : Boolean(fallback.allowCombos),
    taxRateNote: String(raw.taxRateNote ?? fallback.taxRateNote).trim().slice(0, 140),
  };
}

export function matchesDietaryPreference(dish, dietary = 'All') {
  const pref = String(dietary || 'All').trim().toLowerCase();
  if (!pref || pref === 'all') return true;
  const tags = Array.isArray(dish?.dietaryTags)
    ? dish.dietaryTags.map((t) => String(t).toLowerCase())
    : [];
  const isNonVeg = dish?.dietaryType === 'non-veg';

  if (pref === 'veg only' || pref === 'veg' || pref === 'vegetarian') {
    return !isNonVeg;
  }
  if (pref === 'vegan') {
    return !isNonVeg && tags.includes('vegan');
  }
  if (pref === 'gluten-free') {
    return tags.includes('gluten-free');
  }
  if (pref === 'high-protein') {
    return tags.includes('high-protein');
  }
  if (pref === 'spicy') {
    return tags.includes('spicy');
  }
  return tags.some((t) => t === pref);
}

function getCourseRole(dish) {
  const cat = String(dish?.category || '').toLowerCase();
  if (cat.includes('coffee') || cat.includes('beverage')) return 'beverage';
  if (cat.includes('croissant') || cat.includes('bakery') || cat.includes('dessert')) return 'bakery';
  return 'main';
}

function getOccasionRoleWeights(occasionSlug = 'coffee-catchup') {
  const slug = String(occasionSlug || '').toLowerCase();
  if (slug.includes('coffee')) {
    return { beverage: 1.45, bakery: 1.4, main: 0.55 };
  }
  if (slug.includes('quick-lunch') || slug.includes('lunch')) {
    return { main: 1.5, beverage: 1.1, bakery: 0.7 };
  }
  if (slug.includes('birthday')) {
    return { bakery: 1.45, main: 1.25, beverage: 1.15 };
  }
  // family-dinner or general
  return { main: 1.55, bakery: 1.1, beverage: 1.0 };
}

export function isStoryPublished(story) {
  if (!story) return false;
  if (story.published === false) return false;
  if (String(story.status || '').toLowerCase() === 'draft') return false;
  return Boolean(story.published === true || String(story.status || '').toLowerCase() === 'published');
}

export function resolveDishStories(stories = [], menuItems = [], { includeDrafts = false, nowMs = Date.now() } = {}) {
  const byId = new Map((menuItems || []).map((m) => [m.id, m]));
  return (stories || [])
    .filter((story) => includeDrafts || isStoryPublished(story))
    .map((story) => {
      const dish = byId.get(story.dishId) || null;
      const livePrice = dish ? getDishPlannerPrice(dish, nowMs) : null;
      const regularPrice = dish && Number.isFinite(Number(dish.price)) && Number(dish.price) > 0
        ? roundMoney(Number(dish.price))
        : null;
      const isSpecial = dish ? isDailySpecialActive(dish, nowMs) : false;
      return {
        ...story,
        published: isStoryPublished(story),
        status: isStoryPublished(story) ? 'published' : 'draft',
        dishName: dish?.name || story.dishId,
        dishCategory: dish?.category || '',
        dishAvailable: Boolean(dish && dish.available !== false && dish.stockStatus !== 'out_of_stock'),
        livePrice,
        regularPrice,
        isDailySpecialActive: isSpecial,
        dishDietaryType: dish?.dietaryType || 'veg',
      };
    })
    .sort((a, b) => Number(a.sortOrder ?? 99) - Number(b.sortOrder ?? 99));
}

export function resolveOccasionsWithMenu(occasions = [], menuItems = [], nowMs = Date.now()) {
  const byId = new Map((menuItems || []).map((m) => [m.id, m]));
  return (occasions || [])
    .map((occ) => {
      const resolvedDishes = (Array.isArray(occ.dishIds) ? occ.dishIds : [])
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((dish) => ({
          id: dish.id,
          name: dish.name,
          category: dish.category,
          subcategory: dish.subcategory || '',
          description: dish.description,
          imageUrl: dish.imageUrl,
          dietaryType: dish.dietaryType === 'non-veg' ? 'non-veg' : 'veg',
          dietaryTags: Array.isArray(dish.dietaryTags) ? dish.dietaryTags : [],
          available: dish.available !== false && dish.stockStatus !== 'out_of_stock',
          regularPrice: Number.isFinite(Number(dish.price)) ? roundMoney(Number(dish.price)) : null,
          effectivePrice: getDishPlannerPrice(dish, nowMs),
          isDailySpecialActive: isDailySpecialActive(dish, nowMs),
        }));
      return {
        ...occ,
        dishes: resolvedDishes,
      };
    })
    .sort((a, b) => Number(a.sortOrder ?? 99) - Number(b.sortOrder ?? 99));
}

export function planTableMeal({
  menuItems = [],
  groupSize = 2,
  budget = 900,
  budgetMode = 'total',
  dietary = 'All',
  occasionSlug = 'coffee-catchup',
  occasions = DEFAULT_OCCASIONS,
  settings = DEFAULT_MEAL_PLANNER_SETTINGS,
  nowMs = Date.now(),
} = {}) {
  const cfg = normalizeMealPlannerSettings(settings);
  if (!cfg.enabled) {
    return {
      ok: false,
      error: 'Meal planning is temporarily paused by the restaurant owner.',
      items: [],
      totals: null,
    };
  }

  const parsedGroup = Math.round(Number(groupSize));
  if (!Number.isFinite(parsedGroup) || parsedGroup < cfg.minGroupSize || parsedGroup > cfg.maxGroupSize) {
    return {
      ok: false,
      error: `Group size must be between ${cfg.minGroupSize} and ${cfg.maxGroupSize} guests.`,
      items: [],
      totals: null,
    };
  }

  const parsedInputBudget = roundMoney(Number(budget));
  const mode = budgetMode === 'per_person' ? 'per_person' : 'total';
  const totalBudget = mode === 'per_person'
    ? roundMoney(parsedInputBudget * parsedGroup)
    : parsedInputBudget;

  if (!Number.isFinite(parsedInputBudget) || parsedInputBudget <= 0) {
    return {
      ok: false,
      error: 'Please enter a valid positive budget in ₹ INR.',
      items: [],
      totals: null,
    };
  }

  if (totalBudget < cfg.minBudget || totalBudget > cfg.maxBudget) {
    return {
      ok: false,
      error: `Total table budget must be between ₹${cfg.minBudget.toLocaleString('en-IN')} and ₹${cfg.maxBudget.toLocaleString('en-IN')}.`,
      items: [],
      totals: null,
    };
  }

  const matchedOccasion =
    (occasions || []).find((o) => o.slug === occasionSlug || o.id === occasionSlug) ||
    DEFAULT_OCCASIONS[0];

  const curatedIds = new Set(Array.isArray(matchedOccasion?.dishIds) ? matchedOccasion.dishIds : []);
  const roleWeights = getOccasionRoleWeights(matchedOccasion?.slug || occasionSlug);

  // Only include real, available, positively priced menu items matching dietary preference
  const eligible = (menuItems || [])
    .map((dish) => {
      const unitPrice = getDishPlannerPrice(dish, nowMs);
      if (unitPrice === null) return null;
      if (!matchesDietaryPreference(dish, dietary)) return null;
      const role = getCourseRole(dish);
      let score = 10 * (roleWeights[role] || 1);
      if (curatedIds.has(dish.id)) score += 30;
      if (dish.isBestseller || dish.isPopular) score += 8;
      if (dish.isRecommended) score += 5;
      if (cfg.prioritizeDailySpecials && isDailySpecialActive(dish, nowMs)) score += 12;
      return {
        dish,
        role,
        unitPrice,
        regularPrice: roundMoney(Number(dish.price)),
        isDailySpecialActive: isDailySpecialActive(dish, nowMs),
        score,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.unitPrice - b.unitPrice;
    });

  if (eligible.length === 0) {
    return {
      ok: false,
      error: `No priced menu items currently match the "${dietary}" filter.`,
      items: [],
      totals: null,
    };
  }

  const cheapestPrice = Math.min(...eligible.map((e) => e.unitPrice));
  if (cheapestPrice > totalBudget) {
    return {
      ok: false,
      error: `Your total budget of ₹${totalBudget.toLocaleString('en-IN')} is below the lowest eligible dish (₹${cheapestPrice.toLocaleString('en-IN')}). Increase budget to at least ₹${cheapestPrice.toLocaleString('en-IN')}.`,
      minRequiredBudget: cheapestPrice,
      items: [],
      totals: null,
    };
  }

  // Deterministic budget-constrained planner:
  // Step 1: Try seeding at least one anchor item per relevant role (beverage / main / bakery) strictly within remaining budget
  let remaining = totalBudget;
  const selections = new Map(); // dishId -> { entry, quantity, reason }

  function addUnit(entry, reason = '') {
    if (entry.unitPrice > remaining + 0.001) return false;
    const existing = selections.get(entry.dish.id);
    if (!existing && selections.size >= cfg.maxDishesPerPlan) return false;
    if (existing) {
      existing.quantity += 1;
    } else {
      selections.set(entry.dish.id, {
        entry,
        quantity: 1,
        reason,
      });
    }
    remaining = roundMoney(remaining - entry.unitPrice);
    return true;
  }

  const rolePriority = String(matchedOccasion?.slug || occasionSlug).includes('coffee')
    ? ['beverage', 'bakery', 'main']
    : String(matchedOccasion?.slug || occasionSlug).includes('birthday')
      ? ['bakery', 'main', 'beverage']
      : ['main', 'beverage', 'bakery'];

  for (const role of rolePriority) {
    const candidate = eligible.find((e) => e.role === role && e.unitPrice <= remaining + 0.001);
    if (candidate) {
      const reason = curatedIds.has(candidate.dish.id)
        ? `Curated for ${matchedOccasion?.title || 'your occasion'}`
        : role === 'beverage'
          ? 'Paired beverage pour'
          : role === 'bakery'
            ? 'Artisanal viennoiserie / dessert pairing'
            : 'Featured kitchen main';
      addUnit(candidate, reason);
    }
  }

  // Step 2: Scale beverage & table servings toward groupSize within remaining budget & variety up to maxDishesPerPlan
  let passGuard = 0;
  while (remaining >= cheapestPrice && passGuard < 60) {
    passGuard += 1;
    let addedAny = false;

    // First ensure distinct curated or high-scoring dishes up to maxDishesPerPlan while budget allows
    for (const candidate of eligible) {
      if (selections.size >= cfg.maxDishesPerPlan) break;
      if (selections.has(candidate.dish.id)) continue;
      if (candidate.unitPrice <= remaining + 0.001) {
        const reason = candidate.isDailySpecialActive
          ? '24h Daily Special value pick'
          : curatedIds.has(candidate.dish.id)
            ? `Curated for ${matchedOccasion?.title || 'your table'}`
            : 'Balanced table pairing';
        if (addUnit(candidate, reason)) {
          addedAny = true;
          break;
        }
      }
    }
    if (addedAny) continue;

    // Next, top up quantities proportionally for the group (prefer drinks/sharing plates up to parsedGroup)
    const currentList = [...selections.values()];
    const totalServings = currentList.reduce((sum, s) => sum + s.quantity, 0);
    if (totalServings >= parsedGroup * 2 + 2) break;

    const topUpTarget = currentList
      .filter((s) => s.entry.unitPrice <= remaining + 0.001 && s.quantity < Math.max(2, parsedGroup))
      .sort((a, b) => a.quantity - b.quantity || b.entry.score - a.entry.score)[0];

    if (topUpTarget && addUnit(topUpTarget.entry)) {
      addedAny = true;
    }

    if (!addedAny) break;
  }

  const items = [...selections.values()].map(({ entry, quantity, reason }) => {
    const lineTotal = roundMoney(entry.unitPrice * quantity);
    return {
      id: entry.dish.id,
      name: entry.dish.name,
      category: entry.dish.category,
      subcategory: entry.dish.subcategory || '',
      imageUrl: entry.dish.imageUrl,
      dietaryType: entry.dish.dietaryType === 'non-veg' ? 'non-veg' : 'veg',
      role: entry.role,
      unitPrice: entry.unitPrice,
      regularPrice: entry.regularPrice,
      isDailySpecialActive: entry.isDailySpecialActive,
      quantity,
      lineTotal,
      reason,
    };
  });

  const subtotal = roundMoney(items.reduce((sum, item) => sum + item.lineTotal, 0));
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const perGuestCost = roundMoney(subtotal / parsedGroup);
  const remainingBudget = roundMoney(Math.max(0, totalBudget - subtotal));
  const utilizationPct = totalBudget > 0 ? Math.min(100, Math.round((subtotal / totalBudget) * 100)) : 0;

  return {
    ok: true,
    occasion: {
      id: matchedOccasion?.id || 'occ-custom',
      slug: matchedOccasion?.slug || occasionSlug,
      title: matchedOccasion?.title || 'Custom Gathering',
      seatingZone: matchedOccasion?.seatingZone || 'Main Dining',
    },
    input: {
      groupSize: parsedGroup,
      budgetMode: mode,
      enteredBudget: parsedInputBudget,
      totalBudget,
      dietary: String(dietary || 'All'),
    },
    items,
    totals: {
      subtotal,
      totalBudget,
      remainingBudget,
      perGuestCost,
      totalDishes: items.length,
      totalServings: totalQuantity,
      utilizationPct,
      exceedsBudget: subtotal > totalBudget,
      taxRateNote: cfg.taxRateNote,
    },
  };
}
