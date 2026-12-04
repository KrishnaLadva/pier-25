export const ALLOWED_FOOD_PHOTO_MIMES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const MAX_FOOD_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB

export const PHOTO_SAFETY_DISCLAIMER =
  'Possible menu matches only — not an exact dish identification. Prices, availability, and dietary labels come from Pier 25’s verified menu, not from the photo. We cannot verify allergens, vegetarian/vegan status, freshness, or food safety from an image; please confirm with our staff before ordering.';

const MIME_ALIAS_MAP = new Map([
  ['image/jpg', 'image/jpeg'],
  ['image/jpeg', 'image/jpeg'],
  ['image/png', 'image/png'],
  ['image/webp', 'image/webp'],
]);

export function normalizePhotoMimeType(mimeType = '') {
  const clean = String(mimeType || '').trim().toLowerCase().split(';')[0].trim();
  return MIME_ALIAS_MAP.get(clean) || '';
}

export function formatPhotoFileSize(bytes = 0) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export function validatePhotoFileMeta({ mimeType = '', byteLength = 0, fileName = '' } = {}) {
  const normalizedMime = normalizePhotoMimeType(mimeType);
  if (!normalizedMime || !ALLOWED_FOOD_PHOTO_MIMES.includes(normalizedMime)) {
    return {
      valid: false,
      error: `Unsupported file type${fileName ? ` (${fileName})` : ''}. Please choose a JPEG, PNG, or WebP food photo.`,
    };
  }
  const size = Number(byteLength);
  if (!Number.isFinite(size) || size <= 0) {
    return {
      valid: false,
      error: 'The selected image file is empty. Please choose a valid JPEG, PNG, or WebP photo.',
    };
  }
  if (size > MAX_FOOD_PHOTO_BYTES) {
    return {
      valid: false,
      error: `Photo is too large (${formatPhotoFileSize(size)}). Maximum allowed size is ${formatPhotoFileSize(MAX_FOOD_PHOTO_BYTES)}.`,
    };
  }
  return {
    valid: true,
    mimeType: normalizedMime,
    byteLength: size,
  };
}

export function detectImageBufferMime(bytes) {
  if (!bytes || bytes.length < 12) return '';
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return '';
}

export function validateBase64ImagePayload(rawInput = '', fallbackMime = '') {
  const raw = String(rawInput || '').trim();
  if (!raw) {
    const err = new Error('Please upload or select a food photo before analysing.');
    err.statusCode = 400;
    throw err;
  }

  let declaredMime = normalizePhotoMimeType(fallbackMime);
  let base64Body = raw;

  const dataUrlMatch = raw.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (raw.startsWith('data:')) {
    if (!dataUrlMatch) {
      const err = new Error('Invalid image encoding. Please upload a valid JPEG, PNG, or WebP photo.');
      err.statusCode = 400;
      throw err;
    }
    declaredMime = normalizePhotoMimeType(dataUrlMatch[1]);
    base64Body = dataUrlMatch[2];
  }

  if (!declaredMime || !ALLOWED_FOOD_PHOTO_MIMES.includes(declaredMime)) {
    const err = new Error('Unsupported image format. Only JPEG, PNG, and WebP photos are allowed.');
    err.statusCode = 400;
    throw err;
  }

  const cleanBase64 = base64Body.replace(/\s+/g, '');
  if (!cleanBase64 || cleanBase64.length < 16 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64)) {
    const err = new Error('Malformed image payload. Please choose a valid JPEG, PNG, or WebP file.');
    err.statusCode = 400;
    throw err;
  }

  // Approximate decoded size guard before allocating large buffers
  const estimatedBytes = Math.floor((cleanBase64.length * 3) / 4);
  if (estimatedBytes > MAX_FOOD_PHOTO_BYTES + 1024) {
    const err = new Error(`Photo exceeds the ${formatPhotoFileSize(MAX_FOOD_PHOTO_BYTES)} upload limit.`);
    err.statusCode = 413;
    throw err;
  }

  let bytes;
  if (typeof Buffer !== 'undefined') {
    bytes = new Uint8Array(Buffer.from(cleanBase64, 'base64'));
  } else {
    const bin = atob(cleanBase64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
  }

  if (bytes.length === 0) {
    const err = new Error('Uploaded image file is empty.');
    err.statusCode = 400;
    throw err;
  }
  if (bytes.length > MAX_FOOD_PHOTO_BYTES) {
    const err = new Error(`Photo exceeds the ${formatPhotoFileSize(MAX_FOOD_PHOTO_BYTES)} upload limit.`);
    err.statusCode = 413;
    throw err;
  }

  const detectedMime = detectImageBufferMime(bytes);
  if (!detectedMime || !ALLOWED_FOOD_PHOTO_MIMES.includes(detectedMime)) {
    const err = new Error('File contents do not match a valid JPEG, PNG, or WebP image.');
    err.statusCode = 400;
    throw err;
  }
  if (detectedMime !== declaredMime) {
    const err = new Error(`Declared image type (${declaredMime}) does not match actual file contents (${detectedMime}).`);
    err.statusCode = 400;
    throw err;
  }

  return {
    mimeType: detectedMime,
    base64Data: cleanBase64,
    byteLength: bytes.length,
  };
}

function getEffectiveMenuPrice(dish) {
  const base = Number(dish?.price);
  if (!Number.isFinite(base) || base <= 0) return null;
  if (
    dish?.isDailySpecial &&
    Number.isFinite(Number(dish?.dailySpecialPrice)) &&
    Number(dish.dailySpecialPrice) > 0 &&
    Number(dish.dailySpecialPrice) < base
  ) {
    const expires = dish.dailySpecialExpiresAt ? new Date(dish.dailySpecialExpiresAt).getTime() : Infinity;
    if (Number.isFinite(expires) && expires > Date.now()) {
      return Number(dish.dailySpecialPrice);
    }
  }
  const discount = Number(dish?.discountPrice);
  if (Number.isFinite(discount) && discount > 0 && discount < base) {
    return discount;
  }
  return base;
}

export function validateAndEnrichFoodPhotoMatches(rawModelOutput, menuItems = []) {
  if (!rawModelOutput || typeof rawModelOutput !== 'object' || Array.isArray(rawModelOutput)) {
    const err = new Error('Invalid food photo analysis output from AI service.');
    err.statusCode = 502;
    throw err;
  }

  const allowedStatuses = new Set(['food', 'unclear', 'non_food']);
  const rawStatus = String(rawModelOutput.imageStatus || '').trim().toLowerCase();
  const imageStatus = allowedStatuses.has(rawStatus) ? rawStatus : 'unclear';

  const likelyCategories = Array.isArray(rawModelOutput.likelyCategories)
    ? rawModelOutput.likelyCategories
        .map((c) => String(c || '').trim().slice(0, 48))
        .filter(Boolean)
        .slice(0, 4)
    : [];

  const visualSummary = String(rawModelOutput.visualSummary || '').trim().slice(0, 260);
  const rawNoMatchReason = String(rawModelOutput.noMatchReason || '').trim().slice(0, 260);

  const menuById = new Map((Array.isArray(menuItems) ? menuItems : []).map((m) => [m.id, m]));
  const rawMatches = Array.isArray(rawModelOutput.matches) ? rawModelOutput.matches : [];

  const seenIds = new Set();
  const verifiedMatches = [];

  if (imageStatus === 'food') {
    for (const entry of rawMatches) {
      if (!entry || typeof entry !== 'object') continue;
      const itemId = String(entry.itemId || '').trim();
      if (!itemId || seenIds.has(itemId)) continue;
      const dish = menuById.get(itemId);
      if (!dish) continue; // Reject any unknown or invented menu item ID
      seenIds.add(itemId);

      const effectivePrice = getEffectiveMenuPrice(dish);
      const isAvailableFlag = dish.available !== false && dish.stockStatus !== 'out_of_stock';
      const isOrderable = isAvailableFlag && effectivePrice !== null;

      let availabilityLabel = 'Available';
      if (dish.available === false || dish.stockStatus === 'out_of_stock') {
        availabilityLabel = 'Sold Out';
      } else if (effectivePrice === null) {
        availabilityLabel = 'Price Pending';
      } else if (dish.stockStatus === 'low_stock') {
        availabilityLabel = 'Limited Batch';
      }

      const reason = String(entry.reason || '').trim().slice(0, 180) ||
        `Visually similar to ${dish.category || 'this Pier 25 menu item'}.`;

      verifiedMatches.push({
        itemId: dish.id,
        name: dish.name,
        category: dish.category,
        subcategory: dish.subcategory || '',
        imageUrl: dish.imageUrl || '',
        dietaryType: dish.dietaryType === 'non-veg' ? 'non-veg' : 'veg',
        dietaryTags: Array.isArray(dish.dietaryTags) ? dish.dietaryTags : [],
        ingredients: Array.isArray(dish.ingredients) ? dish.ingredients : [],
        price: dish.price ?? null,
        effectivePrice,
        available: isAvailableFlag,
        stockStatus: dish.stockStatus || (isAvailableFlag ? 'in_stock' : 'out_of_stock'),
        isOrderable,
        availabilityLabel,
        hasCustomisations: Array.isArray(dish.customisationOptions) && dish.customisationOptions.length > 0,
        matchReason: reason,
      });

      if (verifiedMatches.length >= 3) break;
    }
  }

  const orderableCount = verifiedMatches.filter((m) => m.isOrderable).length;
  const soldOutCount = verifiedMatches.filter((m) => !m.available).length;
  const hasSoldOutMatches = soldOutCount > 0;
  const allMatchesSoldOut = verifiedMatches.length > 0 && orderableCount === 0 && soldOutCount === verifiedMatches.length;

  let resultStatus = 'no_match';
  let noMatchReason = rawNoMatchReason;

  if (imageStatus === 'non_food') {
    resultStatus = 'non_food';
    noMatchReason =
      noMatchReason ||
      'This photo does not appear to show food or drinks. Please upload a clear photo of a dish, coffee, or pastry.';
  } else if (imageStatus === 'unclear') {
    resultStatus = 'unclear';
    noMatchReason =
      noMatchReason ||
      'The image is too blurry, dark, or unclear to suggest reliable menu matches. Please try a clearer, well-lit photo.';
  } else if (verifiedMatches.length === 0) {
    resultStatus = 'no_match';
    noMatchReason =
      noMatchReason ||
      'No close matches were found on the current Pier 25 menu for this photo.';
  } else if (allMatchesSoldOut) {
    resultStatus = 'sold_out_only';
    noMatchReason =
      'The closest matching dish(es) on our menu are currently sold out. You can still inspect their details or browse alternatives on the menu.';
  } else {
    resultStatus = 'matched';
  }

  return {
    status: resultStatus,
    imageStatus,
    likelyCategories,
    visualSummary,
    noMatchReason,
    matches: verifiedMatches,
    hasSoldOutMatches,
    allMatchesSoldOut,
    disclaimer: PHOTO_SAFETY_DISCLAIMER,
    retained: false,
  };
}
