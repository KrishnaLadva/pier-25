import { getEffectiveItemPrice } from './cart-checkout.js';
import {
  buildCheckoutChargesSummary,
  getVerifiedAllergenInfo,
  getVerifiedDietaryTags,
  getVerifiedIngredients,
  getVerifiedServingGuidance,
  getVerifiedSpiceLevel,
} from './dish-compare.js';

export const LIVE_VOICE_MODEL = 'gemini-3.8-live';
export const DEFAULT_LIVE_VOICE = 'Zephyr';
export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;
export const MAX_LIVE_AUDIO_CHUNK_CHARS = 262144;
export const MAX_LIVE_TEXT_CHARS = 500;
export const MAX_SESSION_TURNS = 25;
export const MAX_SESSION_IDLE_MS = 5 * 60 * 1000;
export const MAX_SESSION_DURATION_MS = 15 * 60 * 1000;

export const ALLOWED_VOICE_NAMES = Object.freeze([
  'Zephyr',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
]);

export const SUPPORTED_LIVE_LANGUAGES = Object.freeze(['en', 'hi', 'gu']);

export const LIVE_VOICE_COPY = Object.freeze({
  en: Object.freeze({
    code: 'en',
    nativeName: 'English',
    eyebrow: 'Pier 25 AI Food Concierge · Live Voice & Text',
    title: 'Talk with Pier 25 AI Food Concierge',
    langLabel: 'Language',
    voiceLabel: 'Voice',
    roleUser: 'You',
    roleAssistant: 'Pier 25 AI Concierge',
    welcome:
      'Welcome to Pier 25! Good food starts with a little conversation. Tell me what you’re craving, and let’s find something you’ll love. I’m your Pier 25 AI Food Concierge.',
    privacyNotice:
      'Your voice is sent to our AI provider to respond. Pier 25 does not save audio or transcripts by default.',
    startBtn: 'Start Voice',
    muteBtn: 'Mute Microphone',
    unmuteBtn: 'Unmute Microphone',
    stopBtn: 'Stop Conversation',
    textSendBtn: 'Send',
    textPlaceholder: 'Type your question here (e.g. compare two dishes or filter under ₹300)...',
    unclearSpeech: 'Could you say that again, or type it here?',
    micDenied:
      'Microphone access was denied or no microphone was found. You can still type your question below anytime.',
    micOnlyTextConnected:
      'Connected without a microphone — type your message below to continue.',
    browserUnsupported:
      'Live browser audio is unavailable here. You can still type your question below.',
    liveAudioUnavailableForLanguage:
      'Live audio is not enabled for English right now. You can type your question below instead.',
    serviceUnavailable:
      'Voice service is temporarily unavailable. You can still type your question below.',
    readyToStart:
      'Ready — choose your language above and tap Start Voice, or type your question below anytime.',
    connectingStatus: 'Connecting to Pier 25 AI Food Concierge...',
    listeningStatus: 'Listening — speak naturally, one question at a time.',
    respondingStatus: 'Responding — speak anytime to interrupt naturally.',
    mutedStatus: 'Microphone muted — tap Unmute Microphone to speak, or type below.',
    reconnectingStatus: 'Connection interrupted — reconnecting...',
    disconnectedStatus: 'Disconnected — tap Start Voice to begin again, or type below.',
    stoppedStatus: 'Conversation ended. Tap Start Voice anytime, or type below.',
    thinkingTextStatus: 'Finding verified menu options for you...',
    compareCta: 'Open Help Me Choose',
    compareReadyNote: 'Compare these dishes side by side:',
    proposeCartHeading: 'Confirm adding to your cart',
    proposeCartConfirm: 'Confirm Add to Cart',
    proposeCartCustomise: 'Choose Options & Add',
    proposeCartCancel: 'Dismiss',
    proposeCartAdded: 'Added to your cart.',
    allergyReminder:
      'For food allergies or strict dietary needs, please confirm directly with our Pier 25 kitchen team.',
    states: Object.freeze({
      idle: 'Ready',
      connecting: 'Connecting',
      listening: 'Listening',
      responding: 'Responding',
      muted: 'Microphone muted',
      reconnecting: 'Reconnecting',
      disconnected: 'Disconnected',
      unavailable: 'Service unavailable',
    }),
    quickPrompts: Object.freeze([
      'Compare Butter Croissant and Almond Croissant.',
      'Suggest something vegetarian under ₹300.',
    ]),
  }),
  hi: Object.freeze({
    code: 'hi',
    nativeName: 'हिन्दी',
    eyebrow: 'Pier 25 AI फ़ूड कॉन्शियर्ज · आवाज़ और टेक्स्ट',
    title: 'Pier 25 AI फ़ूड कॉन्शियर्ज से बात करें',
    langLabel: 'भाषा',
    voiceLabel: 'आवाज़',
    roleUser: 'आप',
    roleAssistant: 'Pier 25 AI कॉन्शियर्ज',
    welcome:
      'Pier 25 में आपका स्वागत है! बताइए, आज क्या खाने का मन है? आइए, मिलकर आपके लिए कुछ स्वादिष्ट चुनें। मैं Pier 25 का AI फ़ूड कॉन्शियर्ज हूँ।',
    privacyNotice:
      'जवाब देने के लिए आपकी आवाज़ हमारे AI प्रदाता को भेजी जाती है। Pier 25 डिफ़ॉल्ट रूप से ऑडियो या बातचीत का रिकॉर्ड सहेजता नहीं है।',
    startBtn: 'आवाज़ शुरू करें',
    muteBtn: 'माइक म्यूट करें',
    unmuteBtn: 'माइक अनम्यूट करें',
    stopBtn: 'बातचीत रोकें',
    textSendBtn: 'भेजें',
    textPlaceholder: 'यहाँ लिखें (जैसे ₹300 के अंदर हल्का खाना या दो डिश की तुलना)...',
    unclearSpeech: 'क्या आप यह फिर से कह सकते हैं, या यहाँ लिख सकते हैं?',
    micDenied:
      'माइक्रोफ़ोन की अनुमति नहीं मिली या माइक उपलब्ध नहीं है। आप नीचे लिखकर भी बात कर सकते हैं।',
    micOnlyTextConnected:
      'माइक्रोफ़ोन के बिना जुड़ा है — कृपया नीचे अपना संदेश लिखें।',
    browserUnsupported:
      'इस ब्राउज़र में लाइव ऑडियो उपलब्ध नहीं है। आप नीचे लिखकर मेन्यू के बारे में पूछ सकते हैं।',
    liveAudioUnavailableForLanguage:
      'हिन्दी के लिए लाइव वॉइस ऑडियो अभी उपलब्ध नहीं है। आप नीचे हिन्दी में लिखकर मेन्यू से जुड़ी मदद ले सकते हैं।',
    serviceUnavailable:
      'वॉइस सेवा अभी अस्थायी रूप से उपलब्ध नहीं है। आप नीचे अपना सवाल लिख सकते हैं।',
    readyToStart:
      'तैयार है — ऊपर अपनी भाषा चुनें और आवाज़ शुरू करें दबाएँ, या नीचे लिखकर पूछें।',
    connectingStatus: 'Pier 25 AI फ़ूड कॉन्शियर्ज से जुड़ रहे हैं...',
    listeningStatus: 'सुन रहे हैं — आराम से और धीरे-धीरे बोलें।',
    respondingStatus: 'जवाब दे रहे हैं — बीच में बोलने के लिए आप कभी भी बात शुरू कर सकते हैं।',
    mutedStatus: 'माइक म्यूट है — बोलने के लिए माइक अनम्यूट करें या नीचे लिखें।',
    reconnectingStatus: 'कनेक्शन टूट गया — फिर से जुड़ रहे हैं...',
    disconnectedStatus: 'कनेक्शन बंद हो गया — दोबारा शुरू करें दबाएँ या नीचे लिखें।',
    stoppedStatus: 'बातचीत समाप्त हुई। आप कभी भी फिर से शुरू कर सकते हैं या नीचे लिख सकते हैं।',
    thinkingTextStatus: 'मेन्यू से सही जानकारी देख रहे हैं...',
    compareCta: 'Help Me Choose में तुलना देखें',
    compareReadyNote: 'इन डिश की तुलना साथ में देखें:',
    proposeCartHeading: 'कार्ट में जोड़ने की पुष्टि करें',
    proposeCartConfirm: 'कार्ट में जोड़ें (पुष्टि करें)',
    proposeCartCustomise: 'विकल्प चुनें और जोड़ें',
    proposeCartCancel: 'हटाएँ',
    proposeCartAdded: 'आपके कार्ट में जोड़ दिया गया है।',
    allergyReminder:
      'एलर्जी या विशेष आहार की ज़रूरतों के लिए कृपया हमारे Pier 25 स्टाफ़ से सीधे पुष्टि करें।',
    states: Object.freeze({
      idle: 'तैयार',
      connecting: 'जुड़ रहा है',
      listening: 'सुन रहा है',
      responding: 'जवाब दे रहा है',
      muted: 'माइक्रोफ़ोन म्यूट',
      reconnecting: 'फिर से जुड़ रहा है',
      disconnected: 'डिस्कनेक्ट',
      unavailable: 'सेवा उपलब्ध नहीं',
    }),
    quickPrompts: Object.freeze([
      'मुझे ₹300 के अंदर कुछ हल्का खाना बताइए।',
      'इन दो डिश की तुलना करके बताइए।',
    ]),
  }),
  gu: Object.freeze({
    code: 'gu',
    nativeName: 'ગુજરાતી',
    eyebrow: 'Pier 25 AI ફૂડ કૉન્સિયર્જ · વૉઇસ અને ટેક્સ્ટ',
    title: 'Pier 25 AI ફૂડ કૉન્સિયર્જ સાથે વાત કરો',
    langLabel: 'ભાષા',
    voiceLabel: 'અવાજ',
    roleUser: 'તમે',
    roleAssistant: 'Pier 25 AI કૉન્સિયર્જ',
    welcome:
      'Pier 25માં તમારું સ્વાગત છે! કહો, આજે શું ખાવાનું મન છે? ચાલો, સાથે મળીને તમારા માટે કંઈક સ્વાદિષ્ટ પસંદ કરીએ. હું Pier 25નો AI ફૂડ કૉન્સિયર્જ છું.',
    privacyNotice:
      'જવાબ આપવા માટે તમારો અવાજ અમારા AI પ્રદાતાને મોકલવામાં આવે છે. Pier 25 ડિફૉલ્ટ રીતે ઑડિયો કે વાતચીતની નકલ સાચવતું નથી.',
    startBtn: 'વૉઇસ શરૂ કરો',
    muteBtn: 'માઇક મ્યૂટ કરો',
    unmuteBtn: 'માઇક અનમ્યૂટ કરો',
    stopBtn: 'વાતચીત બંધ કરો',
    textSendBtn: 'મોકલો',
    textPlaceholder: 'અહીં લખો (દા.ત. ઓછું તીખું શાકાહારી ખાવાનું અથવા બે વાનગીની સરખામણી)...',
    unclearSpeech: 'શું તમે તે ફરીથી કહી શકો, અથવા અહીં લખી શકો?',
    micDenied:
      'માઇક્રોફોનની પરવાનગી મળી નથી અથવા માઇક મળ્યું નથી. તમે નીચે લખીને પણ પૂછી શકો છો.',
    micOnlyTextConnected:
      'માઇક્રોફોન વગર જોડાયેલ છે — ચાલુ રાખવા માટે કૃપા કરીને નીચે લખો.',
    browserUnsupported:
      'આ બ્રાઉઝરમાં લાઇવ ઑડિયો ઉપલબ્ધ નથી. તમે નીચે લખીને મેનૂ વિશે પૂછી શકો છો.',
    liveAudioUnavailableForLanguage:
      'ગુજરાતી માટે લાઇવ વૉઇસ ઑડિયો હાલમાં ઉપલબ્ધ નથી. તમે નીચે ગુજરાતીમાં લખીને મેનૂ સહાય મેળવી શકો છો.',
    serviceUnavailable:
      'વૉઇસ સેવા હાલમાં અસ્થાયી રૂપે ઉપલબ્ધ નથી. તમે નીચે તમારો પ્રશ્ન લખી શકો છો.',
    readyToStart:
      'તૈયાર છે — ઉપર તમારી ભાષા પસંદ કરીને વૉઇસ શરૂ કરો દબાવો, અથવા નીચે લખીને પૂછો.',
    connectingStatus: 'Pier 25 AI ફૂડ કૉન્સિયર્જ સાથે જોડાઈ રહ્યું છે...',
    listeningStatus: 'સાંભળી રહ્યા છીએ — શાંતિથી અને એક સમયે એક પ્રશ્ન પૂછો.',
    respondingStatus: 'જવાબ આપી રહ્યા છીએ — વચ્ચે બોલવા માટે તમે ગમે ત્યારે વાત કરી શકો છો.',
    mutedStatus: 'માઇક મ્યૂટ છે — બોલવા માટે માઇક અનમ્યૂટ કરો અથવા નીચે લખો.',
    reconnectingStatus: 'કનેક્શન તૂટી ગયું — ફરીથી જોડાઈ રહ્યું છે...',
    disconnectedStatus: 'કનેક્શન બંધ થયું — ફરી શરૂ કરો દબાવો અથવા નીચે લખો.',
    stoppedStatus: 'વાતચીત પૂરી થઈ. તમે ગમે ત્યારે ફરી શરૂ કરી શકો છો અથવા નીચે લખી શકો છો.',
    thinkingTextStatus: 'મેનૂમાંથી સાચી માહિતી શોધી રહ્યા છીએ...',
    compareCta: 'Help Me Choose માં સરખામણી જુઓ',
    compareReadyNote: 'આ વાનગીઓની બાજુ-બાજુમાં સરખામણી જુઓ:',
    proposeCartHeading: 'કાર્ટમાં ઉમેરવાની પુષ્ટિ કરો',
    proposeCartConfirm: 'કાર્ટમાં ઉમેરો (પુષ્ટિ કરો)',
    proposeCartCustomise: 'વિકલ્પો પસંદ કરો અને ઉમેરો',
    proposeCartCancel: 'રદ કરો',
    proposeCartAdded: 'તમારા કાર્ટમાં ઉમેરાઈ ગયું છે.',
    allergyReminder:
      'એલર્જી કે ખાસ આહાર જરૂરિયાતો માટે કૃપા કરીને Pier 25 સ્ટાફ સાથે સીધી ખાતરી કરો.',
    states: Object.freeze({
      idle: 'તૈયાર',
      connecting: 'જોડાઈ રહ્યું છે',
      listening: 'સાંભળી રહ્યું છે',
      responding: 'જવાબ આપી રહ્યું છે',
      muted: 'માઇક્રોફોન મ્યૂટ',
      reconnecting: 'ફરીથી જોડાઈ રહ્યું છે',
      disconnected: 'ડિસ્કનેક્ટ',
      unavailable: 'સેવા ઉપલબ્ધ નથી',
    }),
    quickPrompts: Object.freeze([
      'મને ઓછું તીખું શાકાહારી ખાવાનું બતાવો.',
      'આ બે વાનગીની સરખામણી કરો.',
    ]),
  }),
});

export function validateLiveLanguage(lang) {
  const clean = String(lang || '').trim().toLowerCase();
  if (clean === 'hi' || clean.startsWith('hi-') || clean === 'hindi') return 'hi';
  if (clean === 'gu' || clean.startsWith('gu-') || clean === 'gujarati') return 'gu';
  return 'en';
}

export function getLiveVoiceCopy(lang = 'en') {
  return LIVE_VOICE_COPY[validateLiveLanguage(lang)] || LIVE_VOICE_COPY.en;
}

export function getConfiguredLiveModelId(env = process.env) {
  const candidate = String(env?.GEMINI_LIVE_MODEL || '').trim();
  if (!candidate) return LIVE_VOICE_MODEL;
  return candidate;
}

export function getConfiguredDefaultVoice(env = process.env) {
  return validateVoiceName(env?.GEMINI_LIVE_VOICE || DEFAULT_LIVE_VOICE);
}

export function getLiveAudioSupportedLanguages(env = process.env) {
  const raw = String(env?.GEMINI_LIVE_AUDIO_LANGUAGES || '').trim();
  if (!raw) return [...SUPPORTED_LIVE_LANGUAGES];
  const parsed = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((code) => SUPPORTED_LIVE_LANGUAGES.includes(code));
  return parsed.length > 0 ? [...new Set(parsed)] : ['en'];
}

export function isLanguageSupportedForLiveAudio(lang, supportedAudioLanguages = SUPPORTED_LIVE_LANGUAGES) {
  const normalized = validateLiveLanguage(lang);
  return Array.isArray(supportedAudioLanguages) && supportedAudioLanguages.includes(normalized);
}

export function validateVoiceName(name) {
  const clean = String(name || '').trim();
  if (ALLOWED_VOICE_NAMES.includes(clean)) {
    return clean;
  }
  return DEFAULT_LIVE_VOICE;
}

export function buildGroundedMenuSummaryForVoice(menuItems = []) {
  return (Array.isArray(menuItems) ? menuItems : []).slice(0, 60).map((item) => {
    const effectivePrice = getEffectiveItemPrice(item);
    const soldOut = item.available === false || item.stockStatus === 'out_of_stock';
    const priceLabel = effectivePrice !== null ? `INR ${effectivePrice}` : 'Owner pricing pending';
    const availability = soldOut
      ? 'Sold Out'
      : item.stockStatus === 'low_stock'
        ? 'Available (Limited Batch)'
        : effectivePrice === null
          ? 'Unavailable (Price Pending)'
          : 'Available';

    const spice = getVerifiedSpiceLevel(item);
    const portion = getVerifiedServingGuidance(item);
    const allergen = getVerifiedAllergenInfo(item);
    const ingredients = getVerifiedIngredients(item);
    const tags = getVerifiedDietaryTags(item);
    const diet = item.dietaryType === 'non-veg' ? 'Non-Veg' : 'Veg';

    return (
      `[id=${item.id}] ${item.name} | ${item.category}${item.subcategory ? `/${item.subcategory}` : ''} | ${diet} | ${priceLabel} | ${availability}` +
      ` | Spice: ${spice.value} | Portion: ${portion.value}` +
      ` | Ingredients: ${ingredients.displayText}` +
      ` | Allergen info: ${allergen.value}` +
      (tags.provided ? ` | Tags: ${tags.displayText}` : '') +
      (Array.isArray(item.customisationOptions) && item.customisationOptions.length > 0 ? ' | Customisable' : '')
    );
  });
}

export function getLanguageDirective(language = 'en') {
  const lang = validateLiveLanguage(language);
  if (lang === 'hi') {
    return [
      'SELECTED CUSTOMER LANGUAGE: Hindi (हिन्दी).',
      'Always reply in warm, simple conversational Hindi (Devanagari script for transcripts), speaking naturally at a calm, moderate pace.',
      'Accept Hindi, English, or natural Hinglish (Hindi-English code-switching) smoothly, and ALWAYS reply in Hindi unless the guest explicitly switches language.',
      'Keep Pier 25 English menu item names verbatim (for example: Butter Croissant, Masala Dosa, Paneer Sizzler), and briefly explain unfamiliar coffee or bakery words in simple Hindi.',
    ].join('\n');
  }
  if (lang === 'gu') {
    return [
      'SELECTED CUSTOMER LANGUAGE: Gujarati (ગુજરાતી).',
      'Always reply in warm, simple conversational Gujarati (Gujarati script for transcripts), speaking naturally at a calm, moderate pace.',
      'Accept Gujarati, English, or natural Gujlish (Gujarati-English code-switching) smoothly, and ALWAYS reply in Gujarati unless the guest explicitly switches language.',
      'Keep Pier 25 English menu item names verbatim (for example: Butter Croissant, Masala Dosa, Paneer Sizzler), and briefly explain unfamiliar coffee or bakery words in simple Gujarati.',
    ].join('\n');
  }
  return [
    'SELECTED CUSTOMER LANGUAGE: English.',
    'Always reply in warm, simple conversational English at a calm, moderate pace.',
    'Keep Pier 25 menu item names verbatim and briefly explain unfamiliar culinary terms clearly.',
  ].join('\n');
}

export function buildLiveVoiceSystemInstruction({
  menuItems = [],
  user = null,
  language = 'en',
  settings = {},
} = {}) {
  const langDirective = getLanguageDirective(language);
  const checkoutRules = buildCheckoutChargesSummary(settings);
  const menuLines = buildGroundedMenuSummaryForVoice(menuItems);

  const guestNote = user?.dietaryPreferences
    ? `Guest dietary preferences noted: ${String(user.dietaryPreferences).slice(0, 140)}.`
    : '';

  return [
    'You are Pier 25 AI Food Concierge at Pier 25, 25 Heritage Courtyard, Navrangpura, Ahmedabad (open daily 08:00 AM to 11:00 PM).',
    'Be warm, patient, pressure-free, and helpful. Explicitly treat your persona honestly as the Pier 25 AI Food Concierge.',
    langDirective,
    'SPEAKING STYLE RULES:',
    '- Use short, clear sentences (1 to 3 concise sentences per turn) with clear pronunciation and moderate, unhurried pace.',
    '- Ask AT MOST ONE question at a time so the guest feels relaxed.',
    '- When speech is unclear, politely ask the guest to repeat or type their question.',
    'MENU GROUNDING & SAFETY RULES:',
    '- Every dish, price (INR ₹), ingredient, spice level, portion size, allergen note, and availability claim MUST come strictly from the CURRENT LIVE MENU below.',
    '- If spice level, portion guidance, ingredients, or allergen info says "Not provided — ask our team", say clearly that it is not provided on the menu and recommend asking Pier 25 staff.',
    '- NEVER invent dishes, prices, nutrition facts, calories, prep times, discounts, or allergy-safety guarantees. Always advise confirming severe allergies directly with Pier 25 kitchen staff.',
    `- Checkout & taxes: ${checkoutRules.summaryText}`,
    'INTERACTIVE TOOLS RULES:',
    '- Use search_menu_dishes when suggesting dishes so the guest sees verified menu cards.',
    '- Use compare_dishes when the guest asks to compare 2 or 3 dishes so Help Me Choose opens with accurate details.',
    '- Use propose_cart_action ONLY when the guest asks to add a specific available dish to their cart; NEVER auto-checkout, NEVER auto-place an order, and remind the guest to tap the on-screen Confirm button.',
    guestNote,
    menuLines.length
      ? `CURRENT LIVE MENU (${menuLines.length} items):\n${menuLines.join('\n')}`
      : 'CURRENT LIVE MENU: No live menu items loaded yet—ask what the guest is looking for and offer staff assistance.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function validateMatchedMenuIds(rawIds = [], menuItems = [], max = 3) {
  const validSet = new Set((Array.isArray(menuItems) ? menuItems : []).map((m) => String(m?.id || '').trim()).filter(Boolean));
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(rawIds) ? rawIds : []) {
    const id = String(raw || '').trim();
    if (!id || seen.has(id) || !validSet.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

export function validateCartProposalPayload(proposal, menuItems = []) {
  if (!proposal || typeof proposal !== 'object') {
    return { valid: false, reason: 'Invalid cart proposal.' };
  }
  const itemId = String(proposal.itemId || '').trim();
  const dish = (Array.isArray(menuItems) ? menuItems : []).find((m) => m?.id === itemId);
  if (!dish) {
    return { valid: false, reason: 'Menu item not found.' };
  }
  const effectivePrice = getEffectiveItemPrice(dish);
  const soldOut = dish.available === false || dish.stockStatus === 'out_of_stock';
  if (soldOut || effectivePrice === null) {
    return { valid: false, reason: `${dish.name} is currently unavailable to add to cart.` };
  }
  const qtyRaw = Number(proposal.quantity);
  const quantity = Number.isInteger(qtyRaw) && qtyRaw >= 1 && qtyRaw <= 10 ? qtyRaw : 1;

  const customisationGroups = Array.isArray(dish.customisationOptions)
    ? dish.customisationOptions.filter((g) => g && g.name && Array.isArray(g.choices) && g.choices.length > 0)
    : [];

  const sanitizedCustomisations = {};
  if (proposal.selectedCustomisations && typeof proposal.selectedCustomisations === 'object') {
    for (const group of customisationGroups) {
      const candidate = String(proposal.selectedCustomisations[group.name] || '').trim();
      if (candidate && group.choices.includes(candidate)) {
        sanitizedCustomisations[group.name] = candidate;
      }
    }
  }

  const requiresCustomisationModal =
    customisationGroups.length > 0 &&
    customisationGroups.some((g) => !sanitizedCustomisations[g.name]);

  return {
    valid: true,
    itemId: dish.id,
    name: dish.name,
    effectivePrice,
    imageUrl: dish.imageUrl || '',
    quantity,
    selectedCustomisations: Object.keys(sanitizedCustomisations).length ? sanitizedCustomisations : null,
    requiresCustomisationModal,
  };
}

export function parseLiveClientMessage(rawInput) {
  let payload = rawInput;
  if (typeof rawInput === 'string') {
    if (!rawInput.trim()) {
      return { valid: false, error: 'Empty live voice message.' };
    }
    try {
      payload = JSON.parse(rawInput);
    } catch {
      return { valid: false, error: 'Malformed JSON live voice frame.' };
    }
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, error: 'Invalid live voice frame.' };
  }

  if (typeof payload.audio === 'string' && !payload.type) {
    const audio = payload.audio.trim();
    if (!audio || audio.length > MAX_LIVE_AUDIO_CHUNK_CHARS) {
      return { valid: false, error: 'Audio frame exceeds size limits or is empty.' };
    }
    return { valid: true, type: 'audio', audio };
  }

  const type = String(payload.type || '').trim();
  if (type === 'audio') {
    const audio = typeof payload.audio === 'string' ? payload.audio.trim() : '';
    if (!audio || audio.length > MAX_LIVE_AUDIO_CHUNK_CHARS) {
      return { valid: false, error: 'Audio frame exceeds size limits or is empty.' };
    }
    return { valid: true, type: 'audio', audio };
  }

  if (type === 'text') {
    const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, MAX_LIVE_TEXT_CHARS) : '';
    if (!text) {
      return { valid: false, error: 'Text turn cannot be empty.' };
    }
    return { valid: true, type: 'text', text };
  }

  if (type === 'setLanguage') {
    const language = validateLiveLanguage(payload.language);
    return { valid: true, type: 'setLanguage', language };
  }

  if (type === 'stop') {
    return { valid: true, type: 'stop' };
  }

  return { valid: false, error: `Unsupported live voice message type: ${type || 'unknown'}` };
}

export function float32ToPcm16Base64(float32Array) {
  if (!float32Array || float32Array.length === 0) return '';
  const bytes = new Uint8Array(float32Array.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < float32Array.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, Number(float32Array[i]) || 0));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function pcm16Base64ToFloat32(base64) {
  const clean = String(base64 || '').trim();
  if (!clean) return new Float32Array(0);

  let bytes;
  if (typeof Buffer !== 'undefined') {
    bytes = new Uint8Array(Buffer.from(clean, 'base64'));
  } else {
    const binary = atob(clean);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
  }

  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    const int16 = view.getInt16(i * 2, true);
    out[i] = int16 / 32768;
  }
  return out;
}
