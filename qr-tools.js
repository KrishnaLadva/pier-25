export const PUBLIC_SITE_URL = 'https://ais-pre-kqeeut2cjnzqaq65imjzzy-347087806233.asia-northeast1.run.app';

export const FLOOR_PLAN_TABLES = [
  { id: 'table-01', label: 'Table 01', zone: 'Main Dining', seats: 2, shape: 'round' },
  { id: 'table-02', label: 'Table 02', zone: 'Main Dining', seats: 2, shape: 'round' },
  { id: 'table-03', label: 'Table 03', zone: 'Main Dining', seats: 4, shape: 'square' },
  { id: 'table-04', label: 'Table 04', zone: 'Main Dining', seats: 4, shape: 'square' },
  { id: 'table-05', label: 'Table 05', zone: 'Main Dining', seats: 4, shape: 'square' },
  { id: 'table-06', label: 'Table 06', zone: 'Main Dining', seats: 4, shape: 'square' },
  { id: 'table-07', label: 'Table 07', zone: 'Main Dining', seats: 6, shape: 'banquette' },
  { id: 'table-08', label: 'Table 08', zone: 'Main Dining', seats: 6, shape: 'banquette' },
  { id: 'courtyard-a1', label: 'Courtyard A1', zone: 'Open Courtyard', seats: 4, shape: 'square' },
  { id: 'courtyard-a2', label: 'Courtyard A2', zone: 'Open Courtyard', seats: 4, shape: 'square' },
  { id: 'lounge-l1', label: 'Lounge L1', zone: 'Lounge', seats: 4, shape: 'lounge' },
  { id: 'lounge-l2', label: 'Lounge L2', zone: 'Lounge', seats: 6, shape: 'lounge' },
];

export const DEFAULT_TABLE_PRESETS = [
  'General Menu',
  ...FLOOR_PLAN_TABLES.map((t) => t.label),
];

export function isLoopbackHostname(hostname = '') {
  const host = String(hostname || '').trim().toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1' || host === '[::1]';
}

export function normalizeTableLabel(raw) {
  const cleaned = String(raw ?? '')
    .replace(/[^a-zA-Z0-9\s\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  if (!cleaned || /^general(\s+menu)?$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function tableLabelToId(rawLabel) {
  const clean = normalizeTableLabel(rawLabel);
  if (!clean) return '';
  return clean
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

export function findFloorPlanTableMeta(rawLabel) {
  const clean = normalizeTableLabel(rawLabel);
  if (!clean) return null;
  const slug = tableLabelToId(clean);
  const preset = FLOOR_PLAN_TABLES.find(
    (t) => t.id === slug || t.label.toLowerCase() === clean.toLowerCase()
  );
  if (preset) return { ...preset, isCustom: false };
  return {
    id: slug,
    label: clean,
    zone: 'Custom Seating',
    seats: 4,
    shape: 'square',
    isCustom: true,
  };
}

export function normalizeQrCodeId(raw) {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 48);
}

export function buildTableQrCodeId(tableLabelOrId) {
  const cleanId = tableLabelToId(tableLabelOrId);
  if (!cleanId) return '';
  return `P25-QR-${cleanId.toUpperCase()}`.slice(0, 48);
}

export const DEFAULT_QR_TABLE_MAPPINGS = FLOOR_PLAN_TABLES.map((t) => ({
  qrCodeId: buildTableQrCodeId(t.id),
  tableId: t.id,
  tableLabel: t.label,
  zone: t.zone,
  seats: t.seats,
  active: true,
}));

export function resolveQrCodeToTable(rawQrCodeId, mappings = DEFAULT_QR_TABLE_MAPPINGS) {
  const cleanQrId = normalizeQrCodeId(rawQrCodeId);
  if (!cleanQrId) return null;

  const list = Array.isArray(mappings) && mappings.length > 0 ? mappings : DEFAULT_QR_TABLE_MAPPINGS;
  const direct = list.find(
    (m) => m && m.active !== false && normalizeQrCodeId(m.qrCodeId) === cleanQrId
  );
  if (direct) {
    const meta = findFloorPlanTableMeta(direct.tableLabel || direct.tableId);
    return {
      qrCodeId: normalizeQrCodeId(direct.qrCodeId),
      tableId: direct.tableId || meta?.id || tableLabelToId(direct.tableLabel),
      tableLabel: meta?.label || direct.tableLabel || direct.tableId,
      zone: direct.zone || meta?.zone || 'Main Dining',
      seats: Number(direct.seats || meta?.seats || 4),
    };
  }

  if (cleanQrId.startsWith('P25-QR-')) {
    const suffixSlug = cleanQrId.slice('P25-QR-'.length).toLowerCase();
    const preset = FLOOR_PLAN_TABLES.find((t) => t.id === suffixSlug);
    if (preset) {
      return {
        qrCodeId: cleanQrId,
        tableId: preset.id,
        tableLabel: preset.label,
        zone: preset.zone,
        seats: preset.seats,
      };
    }
    const readableLabel = normalizeTableLabel(
      suffixSlug.replace(/-/g, ' ').replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
    );
    if (readableLabel) {
      const meta = findFloorPlanTableMeta(readableLabel);
      return {
        qrCodeId: cleanQrId,
        tableId: meta?.id || tableLabelToId(readableLabel),
        tableLabel: meta?.label || readableLabel,
        zone: meta?.zone || 'Custom Seating',
        seats: meta?.seats || 4,
      };
    }
  }

  return null;
}

export function sanitizeMenuOrigin(rawOrigin) {
  const candidate = String(rawOrigin || '').trim().replace(/\/+$/, '');
  if (!candidate) return PUBLIC_SITE_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      if (isLoopbackHostname(parsed.hostname)) {
        return PUBLIC_SITE_URL;
      }
      return parsed.origin;
    }
  } catch {
    // Fall through to public website URL
  }
  return PUBLIC_SITE_URL;
}

export function buildTableMenuUrl({
  origin,
  tableLabel = '',
  qrCodeId = '',
  orderType = 'dine_in',
  sectionHash = '#interactive-menu',
} = {}) {
  const baseOrigin = sanitizeMenuOrigin(origin);
  const cleanTable = normalizeTableLabel(tableLabel);
  const resolvedQrId = cleanTable ? normalizeQrCodeId(qrCodeId) || buildTableQrCodeId(cleanTable) : '';
  const hash = String(sectionHash || '#interactive-menu').startsWith('#')
    ? sectionHash || '#interactive-menu'
    : `#${sectionHash}`;

  const url = new URL(baseOrigin);
  if (cleanTable) {
    url.searchParams.set('table', cleanTable);
    if (resolvedQrId) {
      url.searchParams.set('qrId', resolvedQrId);
    }
    if (orderType && ['dine_in', 'pickup', 'delivery'].includes(orderType)) {
      url.searchParams.set('orderType', orderType);
    }
  }
  url.hash = hash;
  return url.toString();
}

export function parseTableQueryFromSearch(search = '', hash = '', mappings = DEFAULT_QR_TABLE_MAPPINGS) {
  const rawSearch = String(search || '').startsWith('?') ? search.slice(1) : String(search || '');
  const params = new URLSearchParams(rawSearch);
  let tableLabel = normalizeTableLabel(params.get('table') || '');
  let qrCodeId = normalizeQrCodeId(params.get('qrId') || params.get('qrCodeId') || '');

  if (!tableLabel && qrCodeId) {
    const mapped = resolveQrCodeToTable(qrCodeId, mappings);
    if (mapped?.tableLabel) {
      tableLabel = mapped.tableLabel;
    }
  }
  if (tableLabel && !qrCodeId) {
    qrCodeId = buildTableQrCodeId(tableLabel);
  }

  const rawOrderType = String(params.get('orderType') || '').trim();
  const orderType = ['dine_in', 'pickup', 'delivery'].includes(rawOrderType)
    ? rawOrderType
    : tableLabel
      ? 'dine_in'
      : '';

  return {
    hasTable: Boolean(tableLabel),
    tableLabel,
    tableId: tableLabel ? tableLabelToId(tableLabel) : '',
    qrCodeId,
    orderType,
    openMenu: Boolean(tableLabel) || hash === '#interactive-menu',
  };
}

export function parseScannedQrPayload(rawText, mappings = DEFAULT_QR_TABLE_MAPPINGS) {
  const text = String(rawText || '').trim();
  if (!text) {
    return { valid: false, error: 'QR payload is empty.' };
  }

  // Try parsing full URL or relative URL with query parameters
  if (/^https?:\/\//i.test(text) || text.startsWith('/?') || text.startsWith('?')) {
    try {
      const parsedUrl = new URL(text, PUBLIC_SITE_URL);
      const queryInfo = parseTableQueryFromSearch(parsedUrl.search, parsedUrl.hash, mappings);
      if (!queryInfo.hasTable) {
        return {
          valid: false,
          error: 'QR link does not specify a Pier 25 table seat.',
        };
      }
      const meta = findFloorPlanTableMeta(queryInfo.tableLabel);
      return {
        valid: true,
        tableLabel: meta ? meta.label : queryInfo.tableLabel,
        tableId: meta ? meta.id : tableLabelToId(queryInfo.tableLabel),
        qrCodeId: queryInfo.qrCodeId || buildTableQrCodeId(queryInfo.tableLabel),
        zone: meta?.zone || 'Main Dining',
        orderType: 'dine_in',
        raw: text,
      };
    } catch {
      return { valid: false, error: 'Unable to parse QR code URL.' };
    }
  }

  // Try direct unique QR Code ID (e.g. "P25-QR-TABLE-05" or mapped custom QR code)
  const resolvedQr = resolveQrCodeToTable(text, mappings);
  if (resolvedQr) {
    return {
      valid: true,
      tableLabel: resolvedQr.tableLabel,
      tableId: resolvedQr.tableId,
      qrCodeId: resolvedQr.qrCodeId,
      zone: resolvedQr.zone,
      orderType: 'dine_in',
      raw: text,
    };
  }

  // Try direct pier25 table string (e.g. "Table 05", "Courtyard A1", "Lounge L1", "Patio 12")
  const normalized = normalizeTableLabel(text);
  const directMatch = FLOOR_PLAN_TABLES.find(
    (t) => t.label.toLowerCase() === normalized.toLowerCase() || t.id === tableLabelToId(normalized)
  );
  if (
    directMatch ||
    /^(table|courtyard|lounge|patio|terrace|booth|bar|seat)\s*[a-z0-9\-]{1,12}$/i.test(normalized)
  ) {
    const meta = findFloorPlanTableMeta(normalized);
    return {
      valid: true,
      tableLabel: meta ? meta.label : normalized,
      tableId: meta ? meta.id : tableLabelToId(normalized),
      qrCodeId: buildTableQrCodeId(meta ? meta.id : normalized),
      zone: meta?.zone || 'Main Dining',
      orderType: 'dine_in',
      raw: text,
    };
  }

  return {
    valid: false,
    error: 'Unrecognized QR code. Scan a Pier 25 table standee or paste a table link.',
  };
}
