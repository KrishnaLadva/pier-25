export const REVIEW_TOPIC_DEFS = Object.freeze([
  { key: 'food', label: 'Food & Drinks' },
  { key: 'service', label: 'Service & Staff' },
  { key: 'delivery_packaging', label: 'Delivery & Packaging' },
  { key: 'price_portions', label: 'Price & Portions' },
  { key: 'atmosphere', label: 'Atmosphere & Seating' },
  { key: 'other', label: 'Other' },
]);

export const ALLOWED_REVIEW_TOPICS = Object.freeze(REVIEW_TOPIC_DEFS.map((t) => t.key));
export const REVIEW_TOPIC_LABELS = Object.freeze(
  Object.fromEntries(REVIEW_TOPIC_DEFS.map((t) => [t.key, t.label]))
);

export const REVIEW_SENTIMENTS = Object.freeze(['positive', 'negative', 'mixed', 'unclear']);

export const MULTI_TOPIC_OVERLAP_NOTE =
  'Counts and percentages are calculated in code from analysed reviews. Because a single review can mention multiple topics, topic counts and percentages can overlap and sum to more than 100%.';

export function isSeededDemoReview(review) {
  if (!review || typeof review !== 'object') return false;
  if (review.isDemo === true || review.isSeeded === true) return true;
  if (String(review.userId || '').startsWith('seed-')) return true;
  return ['rev-1', 'rev-2', 'rev-3'].includes(String(review.id || ''));
}

export const REVIEW_MAX_MODEL_CHARS = 500;

export const REDACTED_EMAIL_PLACEHOLDER = '[REDACTED_EMAIL]';
export const REDACTED_PHONE_PLACEHOLDER = '[REDACTED_PHONE]';
export const REDACTED_ORDER_REF_PLACEHOLDER = '[REDACTED_ORDER_REF]';
export const REDACTED_NAME_PLACEHOLDER = '[REDACTED_NAME]';

/**
 * Best-effort data minimisation before sending review text to an external LLM.
 * Known limits: this is pattern + metadata-based data minimisation, NOT guaranteed
 * anonymisation. Unstructured personal names absent from metadata, nicknames,
 * intentionally obfuscated contacts (e.g. "user at domain dot com"), or free-form
 * street locations may remain in free text.
 */
export const REVIEW_MINIMISATION_LIMITS =
  'Pattern and known-metadata redaction is best-effort data minimisation with known limits, not guaranteed anonymisation.';

const GENERIC_NON_IDENTIFYING_NAMES = new Set([
  'guest',
  'guests',
  'customer',
  'customers',
  'anonymous',
  'anon',
  'user',
  'owner',
  'admin',
  'pier 25',
  'pier25',
  'pier 25 guest',
]);

function escapeRegExp(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isIsoOrCalendarDate(text = '') {
  const s = String(text || '').trim();
  return /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s) || /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(s);
}

function replaceWithUnicodeBoundaries(input, target, replacement) {
  const cleanTarget = String(target || '').trim().replace(/\s+/g, ' ');
  if (cleanTarget.length < 3) return input;
  // Allow flexible whitespace between multi-word metadata names
  const escaped = cleanTarget
    .split(' ')
    .map((part) => escapeRegExp(part))
    .join('\\s+');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'giu');
  return input.replace(pattern, replacement);
}

function stripRedactionPlaceholders(text = '') {
  return String(text || '')
    .replace(/\[REDACTED_(?:EMAIL|PHONE|ORDER_REF|NAME)\]/g, ' ');
}

export function extractKnownReviewerMetadata(review = {}, userMeta = null) {
  const names = [];
  const emails = [];
  const phones = [];
  const orderRefs = [];

  const candidateNames = [
    review?.authorName,
    review?.displayName,
    review?.guestName,
    userMeta?.displayName,
    userMeta?.name,
  ];
  for (const candidate of candidateNames) {
    const clean = String(candidate || '').trim().replace(/\s+/g, ' ');
    if (clean.length >= 3 && !GENERIC_NON_IDENTIFYING_NAMES.has(clean.toLowerCase())) {
      names.push(clean);
    }
  }

  const candidateEmails = [
    review?.email,
    review?.authorEmail,
    review?.contactEmail,
    userMeta?.email,
  ];
  for (const candidate of candidateEmails) {
    const clean = String(candidate || '').trim();
    if (clean.includes('@') && clean.length >= 5) {
      emails.push(clean);
    }
  }

  const candidatePhones = [
    review?.phone,
    review?.authorPhone,
    review?.contactPhone,
    review?.mobile,
    userMeta?.phone,
  ];
  for (const candidate of candidatePhones) {
    const clean = String(candidate || '').trim();
    const digits = clean.replace(/\D/g, '');
    if (digits.length >= 7) {
      phones.push(clean);
    }
  }

  const candidateRefs = [
    review?.orderId,
    review?.reservationId,
    review?.paymentId,
    review?.razorpayOrderId,
    review?.referenceId,
  ];
  for (const candidate of candidateRefs) {
    const clean = String(candidate || '').trim();
    if (clean.length >= 4) {
      orderRefs.push(clean);
    }
  }

  return {
    names: [...new Set(names)],
    emails: [...new Set(emails)],
    phones: [...new Set(phones)],
    orderRefs: [...new Set(orderRefs)],
  };
}

export function extractBatchReviewerMetadata(reviews = [], { usersById = null } = {}) {
  const names = new Set();
  const emails = new Set();
  const phones = new Set();
  const orderRefs = new Set();

  for (const r of Array.isArray(reviews) ? reviews : []) {
    if (!r || typeof r !== 'object') continue;
    const uid = r.userId ? String(r.userId) : '';
    const userMeta =
      uid && usersById
        ? typeof usersById.get === 'function'
          ? usersById.get(uid)
          : usersById[uid]
        : null;
    const meta = extractKnownReviewerMetadata(r, userMeta);
    meta.names.forEach((v) => names.add(v));
    meta.emails.forEach((v) => emails.add(v));
    meta.phones.forEach((v) => phones.add(v));
    meta.orderRefs.forEach((v) => orderRefs.add(v));
  }

  return {
    names: [...names],
    emails: [...emails],
    phones: [...phones],
    orderRefs: [...orderRefs],
  };
}

function redactPhoneValueFromMetadata(input, phoneValue) {
  let out = replaceWithUnicodeBoundaries(input, phoneValue, REDACTED_PHONE_PLACEHOLDER);
  const digits = String(phoneValue || '').replace(/\D/g, '');
  if (digits.length >= 7) {
    const variants = [digits];
    if (digits.length > 10) variants.push(digits.slice(-10));
    for (const seq of variants) {
      const flexPattern = seq.split('').map(escapeRegExp).join('[\\s().-]*');
      const regex = new RegExp(`(?<!\\d)(?:\\+?\\d{1,3}[\\s.-]*)?${flexPattern}(?!\\d)`, 'g');
      out = out.replace(regex, REDACTED_PHONE_PLACEHOLDER);
    }
  }
  return out;
}

const EMAIL_PATTERN =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}(?![A-Za-z0-9._%+-])/g;

const EXPLICIT_ORDER_PREFIX_PATTERN =
  /(?<![A-Za-z0-9_])#?(?:ORD|RES|INV|TXN|REF|SCAN)-[A-Za-z0-9]{3,}(?:-[A-Za-z0-9]+)*\b/gi;

const GATEWAY_REF_PATTERN = /\b(?:order|pay)_[A-Za-z0-9]{6,}\b/g;

const LABELED_ORDER_REF_PATTERN =
  /\b((?:order|booking|reservation|invoice|receipt|ref(?:erence)?)(?:\s*(?:id|no\.?|number|code|ref))?\s*(?:#|:|-|is)?\s*)(#?(?:\d{3,16}|(?=(?:[^0-9\s]*\d){2,})[A-Za-z0-9-]{4,18}))\b/gi;

const LABELED_PHONE_PATTERN =
  /(\b(?:call|phone|tel|telephone|mobile|cell|mob|ph|whatsapp|contact|reach(?:\s+me)?(?:\s+at)?)\b[:\s-]*)((?:\+?\d[\d\s().-]{5,17}\d))/gi;

const GENERAL_PHONE_PATTERN =
  /(?<![\d₹$€£])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?[\d\s.-]{4,14}\d|\d{3,5}[\s.-]\d{3,5}(?:[\s.-]\d{2,5})?|\d{10,13})(?!\d)/g;

export function prepareReviewTextForModel(rawText = '', metadata = {}) {
  // Always redact against the full original string BEFORE truncating
  let prepared = String(rawText || '').trim();
  if (!prepared) return '';

  const emails = Array.isArray(metadata?.emails) ? metadata.emails : [];
  for (const email of emails) {
    const clean = String(email || '').trim();
    if (!clean) continue;
    const pat = new RegExp(
      `(?<![A-Za-z0-9._%+-])${escapeRegExp(clean)}(?![A-Za-z0-9._%+-])`,
      'gi'
    );
    prepared = prepared.replace(pat, REDACTED_EMAIL_PLACEHOLDER);
  }

  const phones = Array.isArray(metadata?.phones) ? metadata.phones : [];
  for (const phone of phones) {
    prepared = redactPhoneValueFromMetadata(prepared, phone);
  }

  const orderRefs = Array.isArray(metadata?.orderRefs) ? metadata.orderRefs : [];
  for (const ref of orderRefs) {
    const clean = String(ref || '').trim();
    if (clean.length < 4) continue;
    const pat = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(clean)}(?![A-Za-z0-9_])`, 'gi');
    prepared = prepared.replace(pat, REDACTED_ORDER_REF_PLACEHOLDER);
  }

  const names = Array.isArray(metadata?.names) ? metadata.names : [];
  // Sort longest names first so multi-word names match before substrings
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    prepared = replaceWithUnicodeBoundaries(prepared, name, REDACTED_NAME_PLACEHOLDER);
  }

  // Pattern-based redaction for emails, order references, and phone numbers
  prepared = prepared.replace(EMAIL_PATTERN, REDACTED_EMAIL_PLACEHOLDER);
  prepared = prepared.replace(EXPLICIT_ORDER_PREFIX_PATTERN, REDACTED_ORDER_REF_PLACEHOLDER);
  prepared = prepared.replace(GATEWAY_REF_PATTERN, REDACTED_ORDER_REF_PLACEHOLDER);
  prepared = prepared.replace(
    LABELED_ORDER_REF_PATTERN,
    (_m, label) => `${label}${REDACTED_ORDER_REF_PLACEHOLDER}`
  );

  prepared = prepared.replace(LABELED_PHONE_PATTERN, (match, prefix, candidate) => {
    if (isIsoOrCalendarDate(candidate)) return match;
    const digits = candidate.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return match;
    return `${prefix}${REDACTED_PHONE_PLACEHOLDER}`;
  });

  prepared = prepared.replace(GENERAL_PHONE_PATTERN, (match) => {
    if (isIsoOrCalendarDate(match)) return match;
    const digits = match.replace(/\D/g, '');
    const hasIntlOrArea = match.trim().startsWith('+') || /\(\d{2,5}\)/.test(match);
    const minDigits = hasIntlOrArea ? 8 : 10;
    if (digits.length < minDigits || digits.length > 15) return match;
    return REDACTED_PHONE_PLACEHOLDER;
  });

  prepared = prepared.replace(/\s+/g, ' ').trim();

  if (prepared.length > REVIEW_MAX_MODEL_CHARS) {
    let sliced = prepared.slice(0, REVIEW_MAX_MODEL_CHARS);
    // Avoid slicing inside an incomplete [REDACTED_*] placeholder at the end
    const lastOpen = sliced.lastIndexOf('[REDACTED_');
    if (lastOpen !== -1 && sliced.indexOf(']', lastOpen) === -1) {
      sliced = sliced.slice(0, lastOpen);
    }
    prepared = sliced.trim();
  }

  return prepared;
}

export function containsPotentialPii(text = '', metadata = {}) {
  const withoutPlaceholders = stripRedactionPlaceholders(String(text || ''));
  if (!withoutPlaceholders.trim()) return false;

  if (new RegExp(EMAIL_PATTERN.source, 'i').test(withoutPlaceholders)) return true;
  if (new RegExp(EXPLICIT_ORDER_PREFIX_PATTERN.source, 'i').test(withoutPlaceholders)) return true;
  if (new RegExp(GATEWAY_REF_PATTERN.source).test(withoutPlaceholders)) return true;
  if (new RegExp(LABELED_ORDER_REF_PATTERN.source, 'i').test(withoutPlaceholders)) return true;

  const phoneMatches = [
    ...withoutPlaceholders.matchAll(new RegExp(GENERAL_PHONE_PATTERN.source, 'g')),
  ];
  for (const m of phoneMatches) {
    if (isIsoOrCalendarDate(m[0])) continue;
    const digits = m[0].replace(/\D/g, '');
    const minDigits = m[0].trim().startsWith('+') || /\(\d{2,5}\)/.test(m[0]) ? 8 : 10;
    if (digits.length >= minDigits && digits.length <= 15) return true;
  }

  const emails = Array.isArray(metadata?.emails) ? metadata.emails : [];
  for (const email of emails) {
    const clean = String(email || '').trim().toLowerCase();
    if (clean && withoutPlaceholders.toLowerCase().includes(clean)) return true;
  }

  const phones = Array.isArray(metadata?.phones) ? metadata.phones : [];
  for (const phone of phones) {
    if (redactPhoneValueFromMetadata(withoutPlaceholders, phone) !== withoutPlaceholders) return true;
  }

  const names = Array.isArray(metadata?.names) ? metadata.names : [];
  for (const name of names) {
    if (replaceWithUnicodeBoundaries(withoutPlaceholders, name, '') !== withoutPlaceholders) {
      return true;
    }
  }

  const orderRefs = Array.isArray(metadata?.orderRefs) ? metadata.orderRefs : [];
  for (const ref of orderRefs) {
    const clean = String(ref || '').trim();
    if (clean.length >= 4) {
      const pat = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(clean)}(?![A-Za-z0-9_])`, 'i');
      if (pat.test(withoutPlaceholders)) return true;
    }
  }

  return false;
}

export function buildMinimalReviewsForAnalysis(reviews = [], { usersById = null } = {}) {
  return (Array.isArray(reviews) ? reviews : [])
    .filter((r) => {
      if (!r || !r.id) return false;
      const candidate = r.comment ?? r.text;
      return typeof candidate === 'string' && candidate.trim().length > 0;
    })
    .map((r) => {
      const uid = r.userId ? String(r.userId) : '';
      const userMeta =
        uid && usersById
          ? typeof usersById.get === 'function'
            ? usersById.get(uid)
            : usersById[uid]
          : null;
      const metadata = extractKnownReviewerMetadata(r, userMeta);
      const rawText = r.comment ?? r.text ?? '';
      return {
        id: String(r.id),
        text: prepareReviewTextForModel(rawText, metadata),
      };
    })
    .filter((row) => row.text.length > 0);
}

export function computeReviewTextSignature(text = '') {
  const clean = String(text || '').trim();
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `sig-${(hash >>> 0).toString(16)}`;
}

function normalizeForQuoteMatch(value = '') {
  return String(value || '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function verifyEvidenceExcerpts(
  rawExcerpts = [],
  sourceText = '',
  { allowFallback = false } = {}
) {
  const cleanSource = String(sourceText || '').trim();
  const normalizedSource = normalizeForQuoteMatch(cleanSource);
  if (!cleanSource) return [];

  const list = Array.isArray(rawExcerpts) ? rawExcerpts : [];
  const verified = [];
  const seen = new Set();

  for (const item of list) {
    const cleanExcerpt = String(item || '')
      .replace(/^["'\u201C\u201D]+|["'\u201C\u201D]+$/g, '')
      .trim()
      .slice(0, 160);
    if (!cleanExcerpt) continue;
    const normExcerpt = normalizeForQuoteMatch(cleanExcerpt);
    if (normExcerpt.length < 3) continue;
    if (normalizedSource.includes(normExcerpt) && !seen.has(normExcerpt)) {
      seen.add(normExcerpt);
      verified.push(cleanExcerpt);
    }
    if (verified.length >= 3) break;
  }

  // Fallback only for UI manual correction preview when explicitly requested
  if (allowFallback && verified.length === 0 && cleanSource.length > 0) {
    verified.push(cleanSource.length > 120 ? `${cleanSource.slice(0, 117).trim()}...` : cleanSource);
  }

  return verified;
}

export function validateTopicAnalysisOutput(
  rawOutput,
  submittedReviews = [],
  { canonicalReviews = null, knownMetadata = {} } = {}
) {
  if (!rawOutput || typeof rawOutput !== 'object' || Array.isArray(rawOutput)) {
    const err = new Error('Invalid review topic analysis output from AI service.');
    err.statusCode = 502;
    throw err;
  }

  const submittedMap = new Map(
    (Array.isArray(submittedReviews) ? submittedReviews : []).map((r) => [String(r.id), r])
  );
  const canonicalMap = new Map(
    (Array.isArray(canonicalReviews) ? canonicalReviews : []).map((r) => [String(r.id), r])
  );
  const rawList = Array.isArray(rawOutput.classifications) ? rawOutput.classifications : null;
  if (!rawList) {
    const err = new Error('Review topic output must include a classifications array.');
    err.statusCode = 502;
    throw err;
  }

  const topicSet = new Set(ALLOWED_REVIEW_TOPICS);
  const sentimentSet = new Set(REVIEW_SENTIMENTS);
  const classificationsById = {};
  const seenIds = new Set();

  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') {
      const err = new Error('Malformed classification entry in model output.');
      err.statusCode = 502;
      throw err;
    }
    const reviewId = String(entry.reviewId || '').trim();
    if (!reviewId || !submittedMap.has(reviewId)) {
      const err = new Error(`Rejected unknown review ID in model output: "${reviewId || '(empty)'}".`);
      err.statusCode = 502;
      throw err;
    }
    if (seenIds.has(reviewId)) continue;
    seenIds.add(reviewId);

    const rawTopics = Array.isArray(entry.topics) ? entry.topics : [];
    const validTopics = [...new Set(rawTopics.map((t) => String(t || '').trim().toLowerCase()).filter((t) => topicSet.has(t)))];
    if (validTopics.length === 0) {
      const err = new Error(`Model output returned no valid topics for review "${reviewId}".`);
      err.statusCode = 502;
      throw err;
    }

    const sentiment = String(entry.sentiment || '').trim().toLowerCase();
    if (!sentimentSet.has(sentiment)) {
      const err = new Error(`Invalid sentiment "${sentiment}" for review "${reviewId}".`);
      err.statusCode = 502;
      throw err;
    }

    const submittedReview = submittedMap.get(reviewId);
    const preparedText = String(submittedReview.text ?? '');
    const evidence = verifyEvidenceExcerpts(entry.evidence, preparedText, { allowFallback: false });
    if (evidence.length === 0) {
      const err = new Error(
        `Model output contained unverified or fabricated evidence for review "${reviewId}".`
      );
      err.statusCode = 502;
      throw err;
    }
    for (const excerpt of evidence) {
      if (containsPotentialPii(excerpt, knownMetadata)) {
        const err = new Error(
          `Model output evidence contained unredacted personal or contact details for review "${reviewId}".`
        );
        err.statusCode = 502;
        throw err;
      }
    }

    const toneNote = String(entry.toneNote || '').trim().slice(0, 140);
    if (toneNote && containsPotentialPii(toneNote, knownMetadata)) {
      const err = new Error(
        `Model output tone note contained disallowed personal or contact details for review "${reviewId}".`
      );
      err.statusCode = 502;
      throw err;
    }

    // Store signature against untouched canonical review text when available
    const canonicalReview = canonicalMap.get(reviewId);
    const canonicalText = canonicalReview
      ? String(canonicalReview.comment ?? canonicalReview.text ?? '')
      : preparedText;

    classificationsById[reviewId] = {
      reviewId,
      topics: validTopics,
      sentiment,
      evidence,
      toneNote,
      textSignature: computeReviewTextSignature(canonicalText),
    };
  }

  const unanalysedIds = [];
  for (const [id] of submittedMap) {
    if (!classificationsById[id]) {
      unanalysedIds.push(id);
    }
  }

  return {
    classificationsById,
    analysedIds: Object.keys(classificationsById),
    unanalysedIds,
  };
}

export function validateOwnerTopicCorrection(payload = {}) {
  const rawTopics = Array.isArray(payload.topics) ? payload.topics : [];
  const topicSet = new Set(ALLOWED_REVIEW_TOPICS);
  const topics = [...new Set(rawTopics.map((t) => String(t || '').trim().toLowerCase()).filter((t) => topicSet.has(t)))];
  if (topics.length === 0) {
    const err = new Error('Select at least one topic when correcting review labels.');
    err.statusCode = 400;
    throw err;
  }

  const sentiment = String(payload.sentiment || '').trim().toLowerCase();
  if (!REVIEW_SENTIMENTS.includes(sentiment)) {
    const err = new Error('Sentiment must be positive, negative, mixed, or unclear.');
    err.statusCode = 400;
    throw err;
  }

  const note = String(payload.note || '').trim().slice(0, 240);
  return { topics, sentiment, note };
}

export function filterReviewsByDateRange(reviews = [], { dateFrom = '', dateTo = '' } = {}) {
  const fromClean = String(dateFrom || '').trim();
  const toClean = String(dateTo || '').trim();
  const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(fromClean) ? new Date(`${fromClean}T00:00:00.000Z`).getTime() : null;
  const toMs = /^\d{4}-\d{2}-\d{2}$/.test(toClean) ? new Date(`${toClean}T23:59:59.999Z`).getTime() : null;

  return (Array.isArray(reviews) ? reviews : []).filter((r) => {
    if (!r) return false;
    if (fromMs === null && toMs === null) return true;
    const createdMs = new Date(r.createdAt || '').getTime();
    if (!Number.isFinite(createdMs)) return false;
    if (fromMs !== null && createdMs < fromMs) return false;
    if (toMs !== null && createdMs > toMs) return false;
    return true;
  });
}

export function computeWhatGuestsAreSayingSummary({
  reviews = [],
  aiAnalysesById = {},
  correctionsById = {},
  dateFrom = '',
  dateTo = '',
  lastAnalysedAt = null,
  lastRunErrorsById = {},
} = {}) {
  const filtered = filterReviewsByDateRange(reviews, { dateFrom, dateTo });
  const topicCounts = Object.fromEntries(ALLOWED_REVIEW_TOPICS.map((k) => [k, 0]));
  const sentimentCounts = Object.fromEntries(REVIEW_SENTIMENTS.map((k) => [k, 0]));

  let analysedCount = 0;
  let unanalysedCount = 0;
  let errorCount = 0;
  let correctedCount = 0;
  let demoCount = 0;
  let liveGuestCount = 0;

  const items = [];

  for (const rev of filtered) {
    if (!rev || !rev.id) continue;
    const isDemo = isSeededDemoReview(rev);
    if (isDemo) demoCount += 1;
    else liveGuestCount += 1;

    const currentSig = computeReviewTextSignature(rev.comment || '');
    const storedAi = aiAnalysesById?.[rev.id] || null;
    const aiValidForText = Boolean(
      storedAi && (!storedAi.textSignature || storedAi.textSignature === currentSig)
    );
    const aiResult = aiValidForText ? storedAi : null;
    const correction = correctionsById?.[rev.id] || null;
    const runError = !aiResult ? String(lastRunErrorsById?.[rev.id] || '') : '';

    const effective = correction
      ? {
          topics: correction.topics || [],
          sentiment: correction.sentiment || 'unclear',
          evidence: aiResult?.evidence || verifyEvidenceExcerpts([], rev.comment || '', { allowFallback: true }),
          toneNote: correction.note || aiResult?.toneNote || '',
          source: 'owner_corrected',
        }
      : aiResult
        ? {
            topics: aiResult.topics || [],
            sentiment: aiResult.sentiment || 'unclear',
            evidence: aiResult.evidence || [],
            toneNote: aiResult.toneNote || '',
            source: 'ai',
          }
        : null;

    let coverageStatus = 'unanalysed';
    if (correction) {
      coverageStatus = 'corrected';
      correctedCount += 1;
      analysedCount += 1;
    } else if (aiResult) {
      coverageStatus = 'analysed';
      analysedCount += 1;
    } else if (runError) {
      coverageStatus = 'error';
      errorCount += 1;
      unanalysedCount += 1;
    } else {
      coverageStatus = 'unanalysed';
      unanalysedCount += 1;
    }

    if (effective) {
      for (const topic of effective.topics) {
        if (Object.prototype.hasOwnProperty.call(topicCounts, topic)) {
          topicCounts[topic] += 1;
        }
      }
      if (Object.prototype.hasOwnProperty.call(sentimentCounts, effective.sentiment)) {
        sentimentCounts[effective.sentiment] += 1;
      }
    }

    items.push({
      reviewId: rev.id,
      rating: Number(rev.rating || 0),
      comment: String(rev.comment || ''),
      dishId: rev.dishId || '',
      createdAt: rev.createdAt || '',
      isDemo,
      coverageStatus,
      runError,
      aiResult,
      ownerCorrection: correction,
      effective,
    });
  }

  const topicBreakdown = REVIEW_TOPIC_DEFS.map((def) => {
    const count = topicCounts[def.key] || 0;
    const percentage = analysedCount > 0 ? Math.round((count / analysedCount) * 100) : 0;
    return {
      key: def.key,
      label: def.label,
      count,
      percentage,
    };
  });

  const sentimentBreakdown = REVIEW_SENTIMENTS.map((key) => {
    const count = sentimentCounts[key] || 0;
    const percentage = analysedCount > 0 ? Math.round((count / analysedCount) * 100) : 0;
    return {
      key,
      label: key.charAt(0).toUpperCase() + key.slice(1),
      count,
      percentage,
    };
  });

  return {
    totalReviewsInStore: Array.isArray(reviews) ? reviews.length : 0,
    totalInRange: filtered.length,
    analysedCount,
    unanalysedCount,
    errorCount,
    correctedCount,
    demoCount,
    liveGuestCount,
    dateFrom: String(dateFrom || ''),
    dateTo: String(dateTo || ''),
    analysedAt: lastAnalysedAt || null,
    isEmpty: filtered.length === 0,
    isSmallSample: analysedCount > 0 && analysedCount < 5,
    overlapExplanation: MULTI_TOPIC_OVERLAP_NOTE,
    topicBreakdown,
    sentimentBreakdown,
    items,
  };
}
