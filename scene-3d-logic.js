export const SCENE_SLIDES = [
  {
    id: 'espresso-croissant',
    index: 0,
    eyebrow: 'Morning Roastery & Viennoiserie',
    title: 'Single-Origin Cappuccino & 27-Layer Croissant',
    subtitle: 'Hand-pulled Malabar arabica crema paired with cultured-butter laminated pastry.',
    dishId: 'coffee-cappuccino',
    dishName: 'Cappuccino',
    priceInr: 199,
    cameraPresetDefault: 'hero',
    partsSummary: 'Ceramic Cup · Brass Demitasse Spoon · Laminated Croissant · Porcelain Saucer',
  },
  {
    id: 'paneer-sizzler',
    index: 1,
    eyebrow: 'Signature Wood-Fired Kitchen',
    title: 'Smoky Cast-Iron Paneer Sizzler',
    subtitle: 'Seasoned cast-iron skillet over a beveled walnut trivet with charred bell peppers & Tellicherry glaze.',
    dishId: 'smoky-paneer-sizzler',
    dishName: 'Smoky Paneer Sizzler',
    priceInr: 489,
    cameraPresetDefault: 'hero',
    partsSummary: 'Cast-Iron Skillet · Walnut Trivet · Brass Rails · Seared Paneer & Pepper Rings',
  },
  {
    id: 'courtyard-carafe',
    index: 2,
    eyebrow: 'Navrangpura Dusk Service',
    title: 'Courtyard Brass Lantern & Iced Cold Brew Carafe',
    subtitle: '18-hour Kyoto-drip glass carafe with brushed brass collar beside our courtyard table lantern.',
    dishId: 'coffee-cold-brew',
    dishName: 'Cold Brew',
    priceInr: 219,
    cameraPresetDefault: 'hero',
    partsSummary: 'Fluted Glass Carafe · Brass Collar · Courtyard Lantern · Terrazzo Coaster',
  },
  {
    id: 'brioche-burger',
    index: 3,
    eyebrow: 'Artisan Griddle & Bakehouse',
    title: 'Toasted Sesame Brioche Burger & Brass Skewer',
    subtitle: 'Hand-shaped herb patty layered with molten aged cheddar, crisp greens, onion rings & toasted brioche.',
    dishId: 'artisan-brioche-burger',
    dishName: 'Artisan Brioche Burger',
    priceInr: 399,
    cameraPresetDefault: 'hero',
    partsSummary: 'Sesame Brioche Crown · Molten Cheddar · Herb Patty · Slate Serving Board',
  },
];

export const CAMERA_PRESETS = {
  hero: {
    id: 'hero',
    label: 'Hero',
    position: [3.2, 2.35, 3.65],
    target: [0, 1.38, 0],
  },
  detail: {
    id: 'detail',
    label: 'Close-Up',
    position: [1.85, 1.92, 2.1],
    target: [0, 1.42, 0],
  },
  top: {
    id: 'top',
    label: 'Overhead',
    position: [0.25, 4.1, 1.45],
    target: [0, 1.28, 0],
  },
};

export const ROASTERY_MOODS = {
  morning: {
    id: 'morning',
    label: 'Morning Sun',
    eyebrow: 'Kinetic Roastery Sculpture · First Pour',
    title: 'Zero-Gravity Pour-Over & Malabar Bean Orrery',
    subtitle: 'Hand-beaten brass V60 arch pouring warm bloom droplets through orbiting single-origin beans.',
    bgHex: 0x0d1b14,
    keyColor: 0xffe4b8,
    keyIntensity: 2.35,
    rimColor: 0xe7b96a,
    rimIntensity: 1.0,
    hemiSky: 0x9ec8bc,
    hemiGround: 0x2d2218,
    hemiIntensity: 0.9,
    pourTilt: 0.34,
    orbitSpeed: 0.42,
  },
  golden: {
    id: 'golden',
    label: 'Golden Hour',
    eyebrow: 'Kinetic Roastery Sculpture · Afternoon Bloom',
    title: 'Sun-Baked Copper Kettle & Carafe Harmonic',
    subtitle: 'Warm Gujarat late-afternoon rays catching ribbed borosilicate glass and toasted spice quills.',
    bgHex: 0x161411,
    keyColor: 0xffb36c,
    keyIntensity: 2.6,
    rimColor: 0xffd289,
    rimIntensity: 1.25,
    hemiSky: 0xd4a97d,
    hemiGround: 0x2b1910,
    hemiIntensity: 0.8,
    pourTilt: 0.46,
    orbitSpeed: 0.56,
  },
  twilight: {
    id: 'twilight',
    label: 'Twilight Dusk',
    eyebrow: 'Kinetic Roastery Sculpture · Night Slow-Drip',
    title: 'Lantern-Lit Cold Extraction & Spice Nebula',
    subtitle: 'Cool evening courtyard haze contrasted against glowing ember reflections in honed obsidian.',
    bgHex: 0x081312,
    keyColor: 0x8cc8bd,
    keyIntensity: 1.55,
    rimColor: 0xffa84c,
    rimIntensity: 1.65,
    hemiSky: 0x629699,
    hemiGround: 0x18130e,
    hemiIntensity: 0.72,
    pourTilt: 0.28,
    orbitSpeed: 0.28,
  },
};

export const PAVILION_ZONES = {
  courtyard: {
    id: 'courtyard',
    label: 'Garden 2-Top',
    eyebrow: 'Interactive 3D Seating Preview · Zone 1 of 3',
    title: 'Open-Air Garden Courtyard Table',
    subtitle: 'Intimate sandstone 2-top framed by heritage arches, terracotta olive trees & overhead string lights.',
    guestsDefault: 2,
    cameraPos: [-1.4, 2.3, 4.9],
    cameraTarget: [-1.85, 0.75, 0.35],
    note: 'Open-Air Courtyard · 2 Guests · Under Festoon Lights',
  },
  booth: {
    id: 'booth',
    label: 'Brass Booth 4-Top',
    eyebrow: 'Interactive 3D Seating Preview · Zone 2 of 3',
    title: 'Centerline Brass Bistro 4-Top',
    subtitle: 'Teak & brushed brass centerpiece beneath the main archways—ideal for tastings and coffee flights.',
    guestsDefault: 4,
    cameraPos: [0.3, 2.35, 4.75],
    cameraTarget: [0.0, 0.8, -0.35],
    note: 'Centerline Archway · 4 Guests · Chef Counter Sightline',
  },
  family: {
    id: 'family',
    label: 'Family 6-Top',
    eyebrow: 'Interactive 3D Seating Preview · Zone 3 of 3',
    title: 'Lantern-Canopy Family Pavilion',
    subtitle: 'Generous round banquet table anchored beside glowing courtyard lanterns for milestone dinners.',
    guestsDefault: 6,
    cameraPos: [2.7, 2.5, 4.65],
    cameraTarget: [1.85, 0.82, 0.25],
    note: 'Family Pavilion · 6 Guests · Canopy Lantern Setting',
  },
};

export function clampSlideCursor(index, total = SCENE_SLIDES.length) {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const n = Math.trunc(Number(index) || 0);
  const mod = n % total;
  return mod < 0 ? mod + total : mod;
}

export function stepSlideCursor(currentIndex, delta = 1, total = SCENE_SLIDES.length) {
  return clampSlideCursor((Number(currentIndex) || 0) + (Number(delta) || 0), total);
}

export function getSceneSlide(index) {
  const safeIndex = clampSlideCursor(index, SCENE_SLIDES.length);
  return SCENE_SLIDES[safeIndex];
}

export function resolveCameraPreset(presetId) {
  if (presetId && Object.prototype.hasOwnProperty.call(CAMERA_PRESETS, presetId)) {
    return CAMERA_PRESETS[presetId];
  }
  return CAMERA_PRESETS.hero;
}

export function resolveRoasteryMood(moodId) {
  if (moodId && Object.prototype.hasOwnProperty.call(ROASTERY_MOODS, moodId)) {
    return ROASTERY_MOODS[moodId];
  }
  return ROASTERY_MOODS.morning;
}

export function resolvePavilionZone(zoneId) {
  if (zoneId && Object.prototype.hasOwnProperty.call(PAVILION_ZONES, zoneId)) {
    return PAVILION_ZONES[zoneId];
  }
  return PAVILION_ZONES.courtyard;
}

export function dampValue(current, target, lambda, dt) {
  const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
  const safeLambda = Math.max(0, Number(lambda) || 0);
  const factor = 1 - Math.exp(-safeLambda * safeDt);
  return current + (target - current) * factor;
}

export function computeExplodeOffset(baseY, explodeWeight, explodeNormalized) {
  const clampedAmount = Math.max(0, Math.min(1, Number(explodeNormalized) || 0));
  const weight = Math.max(0, Number(explodeWeight) || 0);
  return (Number(baseY) || 0) + weight * clampedAmount * 0.65;
}

export function detectSoftwareRendererName(rendererString) {
  const gpu = String(rendererString || '');
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

export function resolveSceneStageLayout(viewportWidth, viewportHeight) {
  const w = Math.max(320, Number(viewportWidth) || 1280);
  const h = Math.max(360, Number(viewportHeight) || 800);
  const aspect = w / h;
  const isCompact = w < 720;
  return {
    aspect,
    fov: isCompact ? 48 : aspect < 1.25 ? 45 : 38,
    isCompact,
  };
}
