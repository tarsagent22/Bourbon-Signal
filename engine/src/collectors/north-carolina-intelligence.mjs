import { parseNcDatedAnnouncements } from './nc-dated-announcements.mjs';
import { optionalSuspendedFetch } from './optional-source-suspensions.mjs';
import { ncShipmentWatchEligible } from '../nc-shipment-policy.mjs';
import { DROP_TIERS, isLibraryDetectionTarget } from '../core/library-catalog.mjs';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { collectionRequestSignal, throwIfCollectionAborted, withCollectionContext, writeCollectionFile as writeFile } from '../core/collection-context.mjs';
import { readBoundedCollectionBody, fetchCollectionResponse } from '../core/collection-http.mjs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { extractLinks, stableId, stripHtml, titleCase } from '../core/text.mjs';
import { NC_REVIEWED_BOARD_WEBSITES, ncBoardKey, ncRouteKey, selectNcBoardRoutes, updateNcBoardRegistry, summarizeNcBoardSources, fetchNcBoardPage, ncPublicPageResponse } from '../nc-board-discovery.mjs';

const OUT = path.resolve('out');
const NC_STOCK_SHIPPED_DATA_URL = 'https://abc2.nc.gov/Search/StockShippedData';
const NC_STOCK_SHIPPED_PAGE_URL = 'https://abc2.nc.gov/Search/StockShipped';
const NC_WAREHOUSE_STOCK_URL = 'https://abc2.nc.gov/StoresBoards/Stocks';
const NC_BOARD_LIST_URL = 'https://abc2.nc.gov/StoresBoards/BoardList';
const NC_OFFICIAL_REPORT_ORIGIN = 'https://report.abc.nc.gov/';
const NC_CONTROLLED_DISTRIBUTION_XLSX_URL = 'https://www.abc.nc.gov/local-abc-boards/public-allocated-and-limited-distribution-list/open';
const NC_PRICE_EXPORT_URL = 'https://abc2.nc.gov/Pricing/ExportData';
const NC_BOARD_HISTORY_DIR = path.join(OUT, 'history', 'nc-board-intelligence');
const NC_WAREHOUSE_HISTORY_DIR = path.join(OUT, 'history', 'nc-warehouse');
const NC_BOARD_WEBSITE_MAX = Number(process.env.BOURBON_SIGNAL_NC_BOARD_WEBSITE_MAX || 80);
const NC_BOARD_WEBSITE_URL_MAX = Number(process.env.BOURBON_SIGNAL_NC_BOARD_WEBSITE_URL_MAX || 12);
const NC_BOARD_WEBSITE_TIMEOUT_MS = Number(process.env.BOURBON_SIGNAL_NC_BOARD_WEBSITE_TIMEOUT_MS || 5000);
const NEW_HANOVER_BARREL_URL = 'https://www.newhanovercountyabc.com/barrels/';
const NEW_HANOVER_WORDPRESS_POSTS_URL = 'https://www.newhanovercountyabc.com/wp-json/wp/v2/posts?search=barrel&per_page=100';
const DURHAM_STRUCTURED_PRODUCTS_URL = 'https://www.durhamabc.com/4552233';
const CUMBERLAND_HOME_URL = 'https://www.cumberlandabc.com/';
const CUMBERLAND_UPDATES_URL = 'https://www.cumberlandabc.com/sales-special-orders-new-discontinued';
const CUMBERLAND_STORE_LOCATIONS_URL = 'https://www.cumberlandabc.com/store-locations';
const CUMBERLAND_WESTWOOD_URL = 'https://www.cumberlandabc.com/morganton-rd';
const CUMBERLAND_PRODUCTS_URL = 'https://www.cumberlandabc.com/products';
const CUMBERLAND_SPECIAL_ORDERS_URL = 'https://www.cumberlandabc.com/about-3';

const STRICT_TRACKED_RE = /buffalo trace|blanton|eagle rare|weller|stagg|e\.?h\.?\s*taylor|colonel\s*taylor|old fitz|fitzgerald|willett|pappy|van winkle|blood oath|old carter|elmer t|rock hill|george t|william larue|thomas h|elijah craig\s+barrel proof|four roses\s+(limited|limited edition|single barrel\s+(?:OES|OBS))|michter'?s\s+10|henry\s+mckenna\s+(?:10|single\s+barrel|bottled[ -]?in[ -]?bond|bib)|booker'?s|baker'?s|little book|parker'?s\s+heritage|old forester\s+(?:birthday|president'?s choice)|russell'?s\s+reserve\s+(?:13|15)|1792\s+(?:sweet wheat|single barrel|full proof|bottled in bond|12\s*year)|heaven hill\s+(?:heritage|grain to glass|18|17|90th)|knob creek\s+(?:12|15|18)|woodford reserve\s+(?:double double|masters collection|barrel strength)|jack daniel'?s\s+(?:10|12|14)|remus repeal|holladay|shenk'?s|bomberger'?s/i;
const STRICT_TRACKED_EXCLUDE_RE = /cream|liqueur|cordial|cocktail|ready[ -]?to[ -]?drink|rtd|vodka|gin|rum|tequila|mezcal|cognac|brandy|wine|beer|seltzer/i;
const NC_CONTROLLED_PRODUCT_RE = /bourbon|whiskey|whisky|rye|blanton|weller|eagle rare|stagg|taylor|buffalo trace|pappy|van winkle|michter|willett|old fitz|fitzgerald|elmer|rock hill|blood oath|four roses|1792|russell|old forester|heaven hill|knob creek|booker|baker|parker|little book|woodford|maker|sazerac|holladay|remus|jack daniel|shenk|bomberger|ben holladay/i;
const NC_CONTROLLED_EXCLUDE_RE = /tequila|vodka|gin|rum|liqueur|cordial|cognac|hennessy|crown royal|cream|wine|beer|cocktail|mezcal|scotch|single malt|irish|brandy|absinthe|schnapps|moonshine/i;
const RELEASE_LANGUAGE_RE = /allocated|allocation|lottery|limited|bourbon|barrel|drop|specialty|special release|rare|whiskey|whisky|product search|inventory|stock|coming soon|release calendar/i;
const STRONG_RELEASE_LANGUAGE_RE = /allocated|allocation|lottery|limited|specialty|special release|bourbon blast|barrel pick|release calendar|drops?\b|raffle|rare/i;
const NEW_HANOVER_BARREL_SPIRIT_RE = /bourbon|whiskey|whisky|rye|1792|maker[’']?s mark|jack daniel|old forester|heaven hill|four roses|woodford|still austin|bardstown|yellowstone|wilderness trail|knob creek|elijah craig|ezra brooks/i;
const DURHAM_STRUCTURED_SPIRIT_RE = /bourbon|whiskey|whisky|rye|blanton|eagle rare|weller|stagg|taylor|old fitz|fitzgerald|michter|willett|pappy|van winkle|parker|little book|heaven hill|four roses|woodford|old forester|knob creek|elijah craig|blood oath|old carter|rock hill|elmer/i;
const SOURCE_POLICY = 'Official/public online sources only. No community sightings, rumors, secondary forums, or user-submitted reports.';

export function applyNcBoardShipmentPolicy(signal) {
  return {
    ...signal,
    confidence: 0.9,
    policyMode: 'board_shipment_watch',
    canAlertAsInventory: false,
    canAlertAsWatch: ncShipmentWatchEligible(signal),
    inventorySemantics: 'Board-level shipment intelligence; exact store and shelf status remain unknown.',
    raw: {
      ...(signal.raw || {}),
      policyMode: 'board_shipment_watch',
      shipmentScope: 'board_level_not_store_inventory',
    },
  };
}

export const NC_STATIC_BOARD_TARGETS = [
  { boardName: 'Wake County ABC Board', urls: ['https://wakeabc.com/search-our-inventory/', 'https://wakeabc.com/search-results/', 'https://wakeabc.com/lottery/'], capability: 'store_inventory_search' },
  { boardName: 'Durham County ABC Board', urls: ['https://www.durhamabc.com/drops', 'https://www.durhamabc.com/news', 'https://www.durhamabc.com/lottery', 'https://www.durhamabc.com/search', 'https://www.durhamabc.com/specials'], capability: 'board_drop_posts' },
  { boardName: 'Mecklenburg County ABC Board', urls: ['https://www.meckabc.com/store_operations/specialty_products_lottery.php', 'https://www.meckabc.com/products/index.php'], capability: 'lottery_and_product_search' },
  { boardName: 'High Point ABC Board', urls: ['https://www.highpointabc.com/products', 'https://www.highpointabc.com/pages/view-inventory'], capability: 'inventory_or_product_search_page' },
  { boardName: 'Dunn ABC Board', urls: ['https://dunnabc.com/', 'https://dunnabc.com/allocation-policy/', 'https://dunnabc.com/store-locations-hours/'], signalUrls: ['https://dunnabc.com/allocation-policy/'], capability: 'allocation_policy_and_store_directory' },
  { boardName: 'New Hanover County ABC Board', urls: ['https://www.newhanovercountyabc.com/bourbon-blast/', 'https://www.newhanovercountyabc.com/sales/', 'https://www.newhanovercountyabc.com/feed/', 'https://nh.abcgo.app/'], capability: 'board_release_notifications' },
  { boardName: 'New Hanover County ABC Board', urls: ['https://www.newhanovercountyabc.com/barrels/', 'https://www.newhanovercountyabc.com/wp-json/wp/v2/posts'], capability: 'official_barrel_pick_item_cards' },
  { boardName: 'Greensboro ABC Board', urls: ['https://www.greensboroabc.com/greensboro-abc-lottery/'], capability: 'lottery_page' },
  { boardName: 'Orange County ABC Board', urls: ['https://orangeabc.com/specialty-lottery/'], capability: 'lottery_page' },
  {
    boardName: 'Cumberland County ABC Board',
    urls: [CUMBERLAND_HOME_URL, CUMBERLAND_UPDATES_URL, CUMBERLAND_STORE_LOCATIONS_URL, CUMBERLAND_WESTWOOD_URL, CUMBERLAND_PRODUCTS_URL, CUMBERLAND_SPECIAL_ORDERS_URL],
    signalUrls: [CUMBERLAND_UPDATES_URL],
    capability: 'product_updates_and_exact_store_directory',
  },
  { boardName: 'Wayne County ABC Board', urls: ['https://wayneabc.com/allocation-policy/'], capability: 'allocation_policy' },
  { boardName: 'Weaverville ABC Board', urls: ['https://weaverville.ncabcboards.com/blog/', 'https://weaverville.ncabcboards.com/abc-policy-for-allocation-and-sale-of-special-liquors/'], capability: 'lottery_and_policy_posts' },
  { boardName: 'Concord ABC Board', urls: ['https://concordabcboard.com/announcements'], capability: 'lottery_page' }
];

const STATIC_BOARD_TARGETS = NC_STATIC_BOARD_TARGETS;

const CANDIDATE_PATHS = [
  '/', '/products', '/product-search', '/inventory', '/feed', '/wp-json/wp/v2/posts', '/search-our-inventory', '/search-results',
  '/allocation-policy', '/lottery', '/bourbon-blast', '/barrels', '/sales', '/drops', '/news', '/announcements', '/feed', '/wp-json/wp/v2/posts',
  '/specialty-products', '/limited-release', '/release-calendar', '/pages/view-inventory', '/blog', '/abc-policy-for-allocation-and-sale-of-special-liquors',
  '/store_operations/specialty_products_lottery.php', '/products/index.php', '/sitemap.xml', '/wp-sitemap.xml'
];

function decodeHtml(text = '') {
  return String(text)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function normalizeNcCode(value = '') {
  return String(value || '').replace(/[^0-9]/g, '').padStart(5, '0').slice(-5);
}

function parseMoney(value = '') {
  const n = Number(String(value || '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function csvRows(text = '') {
  const rows = [];
  let row = [], cell = '', quote = false;
  const input = String(text || '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i], next = input[i + 1];
    if (ch === '"' && quote && next === '"') { cell += '"'; i += 1; continue; }
    if (ch === '"') { quote = !quote; continue; }
    if (ch === ',' && !quote) { row.push(cell); cell = ''; continue; }
    if ((ch === '\n' || ch.charCodeAt(0) === 13) && !quote) {
      if (cell || row.length) { row.push(cell); rows.push(row); row = []; cell = ''; }
      if (ch.charCodeAt(0) === 13 && next === '\n') i += 1;
      continue;
    }
    cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  const header = (rows.shift() || []).map((h) => String(h || '').trim());
  return rows
    .filter((values) => values.some((value) => String(value || '').trim()))
    .map((values) => Object.fromEntries(header.map((h, i) => [h || `column_${i}`, values[i] ?? ''])));
}

async function bufferFetch(url, options = {}) {
  const timeout = withTimeout(options.timeoutMs || 30000);
  try {
    const signal = collectionRequestSignal(AbortSignal.any([timeout.signal, options.signal].filter(Boolean)));
    const fetched = await fetchCollectionResponse(url, {
      reviewedSeedUrls: options.reviewedSeedUrls,
      signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (BourbonSignal NC official-source collector; +https://bourbonsignal.com)',
        accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream,*/*',
        referer: options.referer || 'https://www.abc.nc.gov/',
        ...(options.headers || {})
      }
    });
    const res = fetched.response;
    return { ok: res.ok, status: res.status, url: fetched.url, contentType: res.headers.get('content-type') || '', buffer: await readBoundedCollectionBody(res, { maxBytes: options.maxBytes, signal }) };
  } finally {
    timeout.done();
  }
}

async function safeBufferFetch(url, options = {}) {
  try {
    return await bufferFetch(url, options);
  } catch (error) {
    return { ok: false, status: 0, url, contentType: '', buffer: Buffer.alloc(0), error: error.name === 'AbortError' ? 'timeout' : error.message };
  }
}

function zipEntries(buffer) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP end-of-central-directory not found');
  const entryCount = buffer.readUInt16LE(eocd + 10);
  let ptr = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < entryCount; i += 1) {
    if (buffer.readUInt32LE(ptr) !== 0x02014b50) throw new Error('Invalid ZIP central directory');
    const method = buffer.readUInt16LE(ptr + 10);
    const compressedSize = buffer.readUInt32LE(ptr + 20);
    const fileNameLength = buffer.readUInt16LE(ptr + 28);
    const extraLength = buffer.readUInt16LE(ptr + 30);
    const commentLength = buffer.readUInt16LE(ptr + 32);
    const localOffset = buffer.readUInt32LE(ptr + 42);
    const name = buffer.slice(ptr + 46, ptr + 46 + fileNameLength).toString('utf8');
    entries.set(name, { method, compressedSize, localOffset });
    ptr += 46 + fileNameLength + extraLength + commentLength;
  }
  return entries;
}

function unzipEntry(buffer, entries, name) {
  const entry = entries.get(name);
  if (!entry) return null;
  const ptr = entry.localOffset;
  if (buffer.readUInt32LE(ptr) !== 0x04034b50) throw new Error(`Invalid ZIP local header for ${name}`);
  const fileNameLength = buffer.readUInt16LE(ptr + 26);
  const extraLength = buffer.readUInt16LE(ptr + 28);
  const start = ptr + 30 + fileNameLength + extraLength;
  const compressed = buffer.slice(start, start + entry.compressedSize);
  if (entry.method === 0) return compressed.toString('utf8');
  if (entry.method === 8) return inflateRawSync(compressed).toString('utf8');
  throw new Error(`Unsupported ZIP compression method ${entry.method} for ${name}`);
}

function attrValue(attrs = '', name) {
  return attrs.match(new RegExp(`\\b${name}=["']([^"']*)`, 'i'))?.[1] || null;
}

function columnIndex(cellRef = '') {
  const letters = String(cellRef || '').match(/^[A-Z]+/i)?.[0] || '';
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return Math.max(0, n - 1);
}

function sharedStringsXml(xml = '') {
  const strings = [];
  for (const si of String(xml || '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
    const parts = [...si[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((m) => decodeHtml(m[1]));
    strings.push(parts.join(''));
  }
  return strings;
}

function parseXlsxRows(buffer) {
  const entries = zipEntries(buffer);
  const shared = sharedStringsXml(unzipEntry(buffer, entries, 'xl/sharedStrings.xml') || '');
  const sheet = unzipEntry(buffer, entries, 'xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('XLSX sheet1.xml not found');
  const rows = [];
  for (const rowMatch of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/gi)) {
    const rowNumber = Number(attrValue(rowMatch[1], 'r') || rows.length + 1) || rows.length + 1;
    const values = [];
    for (const cellMatch of rowMatch[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
      const attrs = cellMatch[1];
      const body = cellMatch[2];
      const ref = attrValue(attrs, 'r') || '';
      const t = attrValue(attrs, 't') || '';
      let value = body.match(/<v>([\s\S]*?)<\/v>/i)?.[1] || '';
      if (t === 's') value = shared[Number(value)] || '';
      else if (t === 'inlineStr') value = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((m) => decodeHtml(m[1])).join('');
      else value = decodeHtml(value);
      values[columnIndex(ref)] = value;
    }
    rows.push({ rowNumber, values });
  }
  return rows;
}

function parseNcDateLabel(value = '') {
  const text = String(value || '').trim();
  const match = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!match) return null;
  const d = new Date(Date.UTC(Number(match[3]), Number(match[1]) - 1, Number(match[2])));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function controlledDistributionKind(category = '') {
  return /allocated/i.test(category) ? 'allocated' : /limited/i.test(category) ? 'limited_distribution' : 'controlled_distribution';
}

function relevantControlledProduct(row, bible) {
  const text = `${row.product || ''} ${row.ncCode || ''}`;
  if (!NC_CONTROLLED_PRODUCT_RE.test(text) || NC_CONTROLLED_EXCLUDE_RE.test(text)) return false;
  return Boolean(bible.match(row.product)?.record || STRICT_TRACKED_RE.test(text) || /bourbon|rye|whiskey|whisky/i.test(text));
}

function enrichWithPrice(row, priceByCode) {
  const price = priceByCode.get(normalizeNcCode(row.ncCode));
  return {
    ...row,
    supplier: price?.supplier || null,
    proof: price?.proof || null,
    size: price?.size || null,
    price: price?.price || null,
    mixedBeveragePrice: price?.mixedBeveragePrice || null,
    priceName: price?.brandName || null
  };
}

function normalizeWebsite(website = '') {
  const raw = String(website || '').trim();
  if (!raw || /^n\/?a$/i.test(raw)) return null;
  const cleaned = raw.replace(/^http:\/\/https?:\/\//i, 'https://').replace(/\s+/g, '').replace(/\/$/, '');
  if (!cleaned || /@/.test(cleaned)) return null;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (/\.[a-z]{2,}/i.test(cleaned)) return `https://${cleaned}`;
  return null;
}

function withTimeout(ms = 18000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

async function textFetch(url, options = {}) {
  const suspended=optionalSuspendedFetch('NC',url);
  if(suspended)return suspended;
  const timeout = withTimeout(options.timeoutMs || 18000);
  try {
    const signal = collectionRequestSignal(AbortSignal.any([timeout.signal, options.signal].filter(Boolean)));
    const fetched = await fetchCollectionResponse(url, {
      reviewedSeedUrls: options.reviewedSeedUrls,
      reviewedRedirectUrls: options.reviewedRedirectUrls,
      method: options.method || 'GET',
      body: options.body,
      signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (BourbonSignal NC official-source collector; +https://bourbonsignal.com)',
        accept: 'text/html,application/json,application/xml,text/xml,*/*',
        referer: options.referer || 'https://abc2.nc.gov/',
        ...(options.headers || {})
      }
    });
    const res = fetched.response;
    return { ok: res.ok, status: res.status, url: fetched.url, contentType: res.headers.get('content-type') || '', text: (await readBoundedCollectionBody(res, { maxBytes: options.maxBytes, signal })).toString('utf8') };
  } finally {
    timeout.done();
  }
}

async function safeTextFetch(url, options = {}) {
  try {
    return ncPublicPageResponse(await textFetch(url, options));
  } catch (error) {
    return { ok: false, status: 0, url, contentType: '', text: '', error: error.name === 'AbortError' ? 'timeout' : error.message };
  }
}

async function readLatestJson(dir) {
  try {
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
    if (!files.length) return null;
    const file = path.join(dir, files[files.length - 1]);
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

function tsSlug(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function isoFromNcExtract(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const normalized = text.replace(' ', 'T');
  const d = new Date(`${normalized}-04:00`);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function strictTrackedProduct(name) {
  const text = String(name || '');
  return STRICT_TRACKED_RE.test(text) && !STRICT_TRACKED_EXCLUDE_RE.test(text);
}

// Structured official rows can use the reviewed catalog without inheriting its
// fuzzy fallback. NC's trailing .75L packaging is not part of the expression.
export function ncReviewedProductMatch(name, bible) {
  if (STRICT_TRACKED_EXCLUDE_RE.test(String(name || ''))) return null;
  const product = String(name || '').trim().replace(/\s+(?:\.75|0\.75|1\.00|1\.75)\s*l$/i, '');
  const match = bible.match(product);
  if (!match || match.confidence !== 1
    || !['exact-normalized-alias', 'exact-library-identity'].includes(match.method)) return null;
  const record = match.record;
  return DROP_TIERS.has(record.tier) || record.libraryIdentities?.some(isLibraryDetectionTarget) ? match : null;
}

function signalBase(config, sourceLabel, sourceUrl, rawName, bible, confidence = 0.72, match = bible.match(rawName)) {
  const record = match?.record || null;
  return {
    state: config.id,
    sourceLabel,
    sourceUrl,
    rawName,
    canonicalBottleId: record?.id || null,
    canonicalName: record?.canonical || titleCase(rawName),
    confidence: Math.max(confidence, match?.confidence || 0),
    fetchedAt: new Date().toISOString()
  };
}

function boardKey(boardName = '') {
  return String(boardName).toLowerCase().replace(/\s+abc\s+board$/i, '').replace(/\s+county$/i, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function createBoardRecord(boardName, seed = {}) {
  return {
    boardName,
    website: seed.website || null,
    shipmentRows: 0,
    trackedShipmentRows: 0,
    trackedUnits: 0,
    capabilities: new Set(seed.capabilities || ['official_stock_shipped_data']),
    precisionLevel: 'board_listed',
    sourceUrls: new Set(seed.sourceUrls || []),
    officialPageReports: []
  };
}

function addCapability(board, capability) {
  if (capability) board.capabilities.add(capability);
}

function classifyBoard(board) {
  if ([...board.capabilities].some((cap) => /store_inventory_search|store_level/i.test(cap))) return 'store_inventory_search';
  if (board.trackedShipmentRows > 0) return 'board_shipment';
  if ([...board.capabilities].some((cap) => /lottery|drop|release|allocation/i.test(cap))) return 'board_release_policy';
  if (board.website) return 'board_website_watch';
  return 'board_listed';
}

function pageCapability(url, text = '', linkLabels = '') {
  const hay = `${url} ${text.slice(0, 3000)} ${linkLabels}`.toLowerCase();
  const caps = [];
  if (/inventory|product search|search our inventory|store inventory|in stock|stock status/i.test(hay)) caps.push('inventory_or_product_search_page');
  if (/lottery|raffle/i.test(hay)) caps.push('lottery_page');
  if (/allocated|allocation/i.test(hay)) caps.push('allocation_policy_page');
  if (/drops?\b|bourbon blast|release calendar|special release|limited release/i.test(hay)) caps.push('release_or_drop_page');
  if (/barrel pick|single barrel/i.test(hay)) caps.push('barrel_program_page');
  if (/news|announcement|blog|post/i.test(hay)) caps.push('news_or_announcement_page');
  return [...new Set(caps)];
}

function eventTypeForReport(report) {
  const hay = `${report.url || ''} ${(report.capabilities || []).join(' ')}`.toLowerCase();
  if (/lottery|raffle/.test(hay)) return 'nc_board_lottery_surface';
  if (/barrel/.test(hay)) return 'nc_board_barrel_pick_surface';
  if (/inventory|product_search/.test(hay)) return 'nc_board_inventory_surface';
  if (/allocation|allocated|limited|release|drop|bourbon-blast|bourbon_blast|specialty/.test(hay)) return 'nc_board_release_surface';
  return 'nc_board_release_surface';
}

function surfaceLabelForReport(report) {
  const type = eventTypeForReport(report);
  if (type === 'nc_board_lottery_surface') return 'official lottery / raffle page';
  if (type === 'nc_board_barrel_pick_surface') return 'official barrel-pick page';
  if (type === 'nc_board_inventory_surface') return 'official product/inventory page';
  return 'official release-watch page';
}

function interestingLink(link) {
  const hay = `${link.href} ${link.label}`;
  if (!/^https?:/i.test(link.href)) return false;
  if (/facebook|instagram|twitter|x\.com|youtube|tiktok|reddit|discord/i.test(link.href)) return false;
  return /inventory|product|stock|allocated|allocation|lottery|drop|bourbon|barrel|special|limited|release|news|announcement|blog|feed|sitemap/i.test(hay);
}

function normalizedWebOrigin(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return `${url.hostname.toLowerCase().replace(/^www\./, '')}${url.port ? `:${url.port}` : ''}`;
  } catch {
    return null;
  }
}

export function ncBoardPageSourceIdentity(requestedUrl, finalUrl, reviewedSeedUrls = []) {
  const requestedOrigin = normalizedWebOrigin(requestedUrl);
  const finalOrigin = normalizedWebOrigin(finalUrl);
  const allowedOrigins = new Set(reviewedSeedUrls.map(normalizedWebOrigin).filter(Boolean));
  let finalProtocol = null;
  try { finalProtocol = new URL(finalUrl).protocol; } catch {}
  if (!requestedOrigin || !finalOrigin || finalProtocol !== 'https:') {
    return { verified: false, reason: 'NC board source pages must finish on HTTPS.' };
  }
  if (!allowedOrigins.has(requestedOrigin)) {
    return { verified: false, reason: 'NC board source page was not reached from a reviewed first-party seed.' };
  }
  if (!allowedOrigins.has(finalOrigin) || finalOrigin !== requestedOrigin) {
    return { verified: false, reason: 'NC board source page redirected outside the reviewed first-party origins.' };
  }
  return { verified: true, reason: null };
}

export function ncWestwoodOfficialStoreIdentity(requestedUrl, finalUrl, html = '', reviewedSeedUrls = [CUMBERLAND_WESTWOOD_URL], directoryEvidence = {}) {
  const sourceIdentity = ncBoardPageSourceIdentity(requestedUrl, finalUrl, reviewedSeedUrls);
  if (!sourceIdentity.verified) return sourceIdentity;
  let requested;
  let final;
  try {
    requested = new URL(requestedUrl);
    final = new URL(finalUrl);
  } catch {
    return { verified: false, reason: 'Cumberland Westwood identity requires the exact reviewed HTTPS route.' };
  }
  if (String(requestedUrl) !== CUMBERLAND_WESTWOOD_URL || String(finalUrl) !== CUMBERLAND_WESTWOOD_URL) {
    return { verified: false, reason: 'Cumberland Westwood identity requires the exact reviewed HTTPS route without a same-origin redirect.' };
  }
  const directorySourceIdentity = ncBoardPageSourceIdentity(directoryEvidence.requestedUrl, directoryEvidence.finalUrl, reviewedSeedUrls);
  if (!directorySourceIdentity.verified) {
    return { verified: false, reason: 'Cumberland Westwood identity requires the exact reviewed first-party store-directory route.' };
  }
  let directoryRequested;
  let directoryFinal;
  try {
    directoryRequested = new URL(directoryEvidence.requestedUrl);
    directoryFinal = new URL(directoryEvidence.finalUrl);
  } catch {
    return { verified: false, reason: 'Cumberland Westwood identity requires the exact reviewed first-party store-directory route.' };
  }
  if (String(directoryEvidence.requestedUrl) !== CUMBERLAND_STORE_LOCATIONS_URL || String(directoryEvidence.finalUrl) !== CUMBERLAND_STORE_LOCATIONS_URL) {
    return { verified: false, reason: 'Cumberland Westwood identity requires the exact reviewed first-party store-directory route.' };
  }
  const text = stripHtml(String(html || '')).replace(/&(?:#39|apos);/gi, "'").replace(/\s+/g, ' ').trim();
  const westwoodAddressMatch = text.match(/(?:102\s+Westwood\s+Shopping\s+Cent(?:er|re)|Westwood\s+Shopping\s+Cent(?:er|re),?\s+Suite\s+102)/i);
  const hasWestwoodAddress = Boolean(westwoodAddressMatch);
  const hasStoreIdentity = /Morganton\s+Rd\.?\s+ABC|relocated\s+to\s+the\s+Westwood\s+Shopping\s+Cent(?:er|re)/i.test(text);
  const westwoodAddressOffset = westwoodAddressMatch?.index ?? -1;
  const westwoodAddressContext = westwoodAddressOffset >= 0
    ? text.slice(Math.max(0, westwoodAddressOffset - 220), westwoodAddressOffset + westwoodAddressMatch[0].length + 220)
    : '';
  const contextWithoutReviewedLocality = westwoodAddressContext.replace(/Fayetteville\s*,?\s*NC\s+28314\b/gi, '');
  const conflictingWestwoodLocality = /\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\b|\b\d{5}\b/i.test(contextWithoutReviewedLocality);
  const directoryText = stripHtml(String(directoryEvidence.html || '')).replace(/&(?:#39|apos);/gi, "'").replace(/\s+/g, ' ').trim();
  const westwoodDirectoryEntry = directoryText.match(/Store\s*#\s*6\b[\s\S]{0,300}?(?=Store\s*#\s*\d+\b|$)/i)?.[0] || '';
  const completeDirectoryAddress = /Morganton\s+Rd[\s\S]{0,120}102\s+Westwood\s+Shopping\s+Cent(?:er|re)[\s\S]{0,120}Fayetteville\s*,?\s*NC\s+28314\b/i.test(westwoodDirectoryEntry);
  const directoryContextWithoutReviewedLocality = westwoodDirectoryEntry.replace(/Fayetteville\s*,?\s*NC\s+28314\b/gi, '');
  const conflictingDirectoryLocality = /\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\b|\b\d{5}\b/i.test(directoryContextWithoutReviewedLocality);
  if (!hasWestwoodAddress || !hasStoreIdentity || conflictingWestwoodLocality || !completeDirectoryAddress || conflictingDirectoryLocality) {
    return { verified: false, reason: 'Cumberland first-party page did not contain the reviewed Westwood store identity and complete Fayetteville address.' };
  }
  return { verified: true, reason: null };
}

export function ncGenericBoardWebsiteWatchEligibility() {
  return false;
}

export function ncBoardWebsiteSignalEligible(boardName, sourceUrl) {
  const targets = STATIC_BOARD_TARGETS.filter((candidate) => boardKey(candidate.boardName) === boardKey(boardName));
  if (!targets.length || targets.every((target) => !target.signalUrls)) return true;
  return targets.some((target) => target.signalUrls?.includes(sourceUrl));
}

export function prioritizeNcBoardWebsiteTargets(boardValues, maxBoards = NC_BOARD_WEBSITE_MAX, registry = {}) {
  const staticOrder = new Map();
  for (const [index, target] of STATIC_BOARD_TARGETS.entries()) {
    const key = boardKey(target.boardName);
    if (!staticOrder.has(key)) staticOrder.set(key, index);
  }
  return [...boardValues]
    .filter((board) => board.website || staticOrder.has(boardKey(board.boardName)))
    .sort((a, b) => {
      const aOrder = staticOrder.get(boardKey(a.boardName));
      const bOrder = staticOrder.get(boardKey(b.boardName));
      if (aOrder !== undefined || bOrder !== undefined) {
        if (aOrder === undefined) return 1;
        if (bOrder === undefined) return -1;
        if (aOrder !== bOrder) return aOrder - bOrder;
      }
      const aChecked = Date.parse(registry[ncBoardKey(a.boardName)]?.lastCheckedAt || '') || 0;
      const bChecked = Date.parse(registry[ncBoardKey(b.boardName)]?.lastCheckedAt || '') || 0;
      return aChecked - bChecked || Number(b.trackedUnits || 0) - Number(a.trackedUnits || 0) || a.boardName.localeCompare(b.boardName);
    })
    .slice(0, Math.max(0, Number(maxBoards) || 0));
}

export function candidateUrlsForBoard(board) {
  const urls = new Set();
  const staticTargets = STATIC_BOARD_TARGETS.filter((target) => boardKey(target.boardName) === boardKey(board.boardName));
  for (const staticTarget of staticTargets) {
    for (const url of staticTarget.urls || []) urls.add(url);
  }
  if (board.website) {
    urls.add(board.website);
    for (const p of CANDIDATE_PATHS) {
      try { urls.add(new URL(p, `${board.website}/`).toString()); } catch {}
    }
  }
  return [...urls];
}

function strictBottleMentions(text, bible) {
  const mentions = [];
  const hay = String(text || '');
  if (!STRICT_TRACKED_RE.test(hay)) return mentions;
  for (const record of bible.scanText(hay)) {
    if (strictTrackedProduct(record.canonical) || (record.aliases || []).some(strictTrackedProduct)) mentions.push(record);
  }
  return [...new Map(mentions.map((r) => [r.id, r])).values()];
}

export function parseNewHanoverBarrelItems(html = '') {
  const rows = [];
  for (const match of html.matchAll(/NC Code:\s*<\/(?:strong|b)>\s*(\d+)\s*<br\s*\/?>([\s\S]{0,180}?)(?=<\/p>)/gi)) {
    const before = html.slice(Math.max(0, match.index - 1400), match.index);
    const titleMatches = [...before.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi)];
    const titleHtml = titleMatches[titleMatches.length - 1]?.[1] || '';
    const rawName = decodeHtml(stripHtml(titleHtml.replace(/<br\s*\/?\s*>/gi, ' '))).replace(/\s+/g, ' ').trim();
    if (!rawName || !NEW_HANOVER_BARREL_SPIRIT_RE.test(rawName) || /tequila|corazon|herradura|codigo|reposado|a[ñn]ejo|blanco/i.test(rawName)) continue;
    const details = decodeHtml(stripHtml(match[2])).replace(/\s+/g, ' ').trim();
    const price = Number(details.match(/\$([\d,]+\.\d{2})/)?.[1]?.replace(/,/g, '')) || null;
    const proof = Number(details.match(/([\d.]+)\s*Proof/i)?.[1]) || null;
    const size = details.match(/(?:^|\|)\s*(\.\d+L|\d+(?:\.\d+)?\s*(?:ML|L))\b/i)?.[1]?.replace(/\s+/g, '') || null;
    rows.push({ rawName, ncCode: match[1], details, price, proof, size });
  }
  return [...new Map(rows.map((row) => [row.ncCode, row])).values()];
}

export function newHanoverProductWatchEligibility() {
  return false;
}

export function parseDurhamPublicProductCards(html = '', sourceUrl = 'https://www.durhamabc.com/search') {
  const rows = [];
  for (const match of String(html).matchAll(/<a\b[^>]*href=["'](\/products\/(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const card = match[3];
    const rawName = decodeHtml(stripHtml(card.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i)?.[1] || ''));
    if (!rawName || !NC_CONTROLLED_PRODUCT_RE.test(rawName) || NC_CONTROLLED_EXCLUDE_RE.test(rawName)) continue;
    const text = decodeHtml(stripHtml(card));
    const stock = text.match(/\bIn Stock\s*\(\s*([\d,]+)\s*\)/i);
    rows.push({ rawName, ncCode: match[2], price: parseMoney(text.match(/\$([\d,]+\.\d{2})/)?.[1]),
      sourceReportedBoardQuantity: stock ? Number(stock[1].replace(/,/g, '')) : /out of stock/i.test(text) ? 0 : null,
      sourceUrl: new URL(match[1], sourceUrl).href,
    });
  }
  return [...new Map(rows.map(row => [row.ncCode, row])).values()];
}

export function ncProductParserHealth(html, parsedCount, expectedPattern = /NC Code:\s*<\/(?:strong|b)>\s*\d+/gi) {
  const expectedCardCount = [...String(html).matchAll(expectedPattern)].length;
  return { expectedCardCount, parsedCount, status: expectedCardCount && !parsedCount ? 'parser_drift' : 'parsed',
    unparsedCardCount: Math.max(0, expectedCardCount - parsedCount) };
}

export function newHanoverFailureOutcome({ page = {}, fallback = null, fallbackParseError = null, fallbackEmpty = false } = {}) {
  const capturedSkip = page.ok === false && page.status === 'source_policy_disabled' && page.requestCount === 0 && Boolean(page.policyId)
    && optionalSuspendedFetch('NC', page.url)?.policyId === page.policyId;
  if (capturedSkip && fallback?.ok === true && fallback.status === 200 && fallback.url === NEW_HANOVER_WORDPRESS_POSTS_URL
    && fallbackEmpty === true && !fallbackParseError) return {
    status: 'source_policy_disabled', primaryStatus: null, fallbackStatus: 200, fallbackEmpty: true,
    sourcePolicyId: page.policyId, primaryRequestCount: 0, historicalPrimaryHttpStatus: page.historicalHttpStatus,
    error: 'The primary barrel page was skipped under its captured denial policy; no HTTP request was made. The independent first-party WordPress REST search returned a valid empty array. No product cards or stock are confirmed.',
  };
  const primaryStatus = Number(page?.status || 0);
  const fallbackStatus = fallback ? Number(fallback.status || 0) : null;
  const primaryDetail = page?.ok
    ? `primary page HTTP ${primaryStatus || 200} returned no parsable cards`
    : `primary page failed (HTTP ${primaryStatus || 0}): ${String(page?.error || page?.text || 'unknown failure').slice(0, 180)}`;
  if (fallback) {
    if (!fallback.ok) {
      return {
        status: fallbackStatus ?? primaryStatus ?? 0,
        primaryStatus,
        fallbackStatus,
        error: `WordPress REST route failed (HTTP ${fallbackStatus || 0}): ${String(fallback.error || fallback.text || 'unknown failure').slice(0, 180)}; ${primaryDetail}.`,
      };
    }
    if (fallbackParseError) {
      return {
        status: fallbackStatus || 0,
        primaryStatus,
        fallbackStatus,
        error: `WordPress REST route returned invalid JSON: ${String(fallbackParseError).slice(0, 180)}; ${primaryDetail}.`,
      };
    }
    return {
      status: fallbackStatus || primaryStatus || 0,
      primaryStatus,
      fallbackStatus,
      error: `WordPress REST route returned no parsable bourbon/whiskey barrel-pick cards; ${primaryDetail}.`,
    };
  }
  return { status: primaryStatus || 0, primaryStatus, fallbackStatus, error: `${primaryDetail}.` };
}

export function parseNewHanoverWordPressPosts(posts) {
  if (!Array.isArray(posts)) return [];
  const rowsByCode = new Map();
  for (const post of posts) {
    const sourceUrl = /^https:\/\/www\.newhanovercountyabc\.com\//i.test(String(post?.link || '')) ? post.link : NEW_HANOVER_BARREL_URL;
    const modified = String(post?.modified_gmt || post?.date_gmt || '').trim();
    const sourceEventAt = Number.isFinite(Date.parse(modified)) ? new Date(modified.endsWith('Z') ? modified : `${modified}Z`).toISOString() : null;
    for (const row of parseNewHanoverBarrelItems(String(post?.content?.rendered || ''))) {
      const candidate = { ...row, sourceUrl, sourceEventAt };
      const existing = rowsByCode.get(row.ncCode);
      const candidateAt = Date.parse(candidate.sourceEventAt || 0);
      const existingAt = Date.parse(existing?.sourceEventAt || 0);
      if (!existing || (Number.isFinite(candidateAt) && (!Number.isFinite(existingAt) || candidateAt > existingAt))) {
        rowsByCode.set(row.ncCode, candidate);
      }
    }
  }
  return [...rowsByCode.values()];
}

function extractWixWarmupData(html = '') {
  const match = String(html).match(/<script[^>]+id=["']wix-warmup-data["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return null;
  try {
    return JSON.parse(decodeHtml(match[1]));
  } catch {
    try { return JSON.parse(match[1]); } catch { return null; }
  }
}

function findStructuredProductRows(value, pathParts = [], found = []) {
  if (!value || typeof value !== 'object') return found;
  if (Array.isArray(value)) {
    const productRows = value.filter((row) => row && typeof row === 'object' && row.productName && row.ncCode);
    if (productRows.length) found.push({ path: pathParts.join('/'), rows: productRows });
    for (const item of value) findStructuredProductRows(item, pathParts, found);
    return found;
  }
  for (const [key, child] of Object.entries(value)) findStructuredProductRows(child, [...pathParts, key], found);
  return found;
}

function parseDurhamStructuredProducts(html = '') {
  const warmup = extractWixWarmupData(html);
  const rowSets = findStructuredProductRows(warmup);
  const rows = [];
  for (const set of rowSets) {
    for (const row of set.rows) {
      const rawName = decodeHtml(stripHtml(row.productName)).replace(/\s+/g, ' ').trim();
      if (!rawName || !DURHAM_STRUCTURED_SPIRIT_RE.test(rawName) || /tequila|corazon|expresiones|reposado|a[ñn]ejo|vodka|gin|rum|liqueur|cordial|beer|wine|cocktail/i.test(rawName)) continue;
      const ncCode = String(row.ncCode || '').trim();
      const price = Number(row.price || 0) || null;
      const updatedAt = row._updatedDate || row._createdDate || null;
      rows.push({ rawName, ncCode, price, updatedAt, datasetPath: set.path, rowId: row._id || null });
    }
  }
  return [...new Map(rows.map((row) => [`${row.ncCode}|${row.rawName}`, row])).values()];
}

async function collectBoardDirectory(config, roadblocks, dossier, boards) {
  const res = await safeTextFetch(NC_BOARD_LIST_URL, { timeoutMs: 45000 });
  if (!res.ok) {
    roadblocks.push({ state: config.id, source: 'NC ABC Board List', url: NC_BOARD_LIST_URL, status: res.status, error: res.error || res.text.slice(0, 300), nextRoute: 'Retry official board list page or inspect updated NC ABC board directory markup.' });
    dossier.boardDirectory = { sourceUrl: NC_BOARD_LIST_URL, status: res.status, parsedBoardCount: 0, health: 'unreachable', observedAt: new Date().toISOString() };
    return;
  }
  let parsed = 0;
  for (const match of res.text.matchAll(/<div class=["']row\s*["'][\s\S]*?(?=<div class=["']row\s*["']|<\/body>)/gi)) {
    const block = match[0];
    const nameRaw = stripHtml(block.match(/<b>\s*<a[^>]+href=["']\/Districts\/Board\/\d+["'][^>]*>([\s\S]*?)<\/a>\s*<\/b>/i)?.[1] || '');
    if (!nameRaw) continue;
    const boardName = nameRaw.replace(/\s+-\s+\d+\s*$/i, '').trim();
    const website = normalizeWebsite(block.match(/Website:\s*<a[^>]+href=["']([^"']+)["']/i)?.[1] || '');
    const board = boards.get(boardName) || createBoardRecord(boardName, { capabilities: ['official_board_directory'] });
    addCapability(board, 'official_board_directory');
    if (website) {
      board.website ||= website;
      board.sourceUrls.add(website);
      addCapability(board, 'official_board_website');
    }
    boards.set(boardName, board);
    parsed += 1;
  }
  const health = parsed >= 150 ? 'healthy' : 'parser_drift';
  if (health !== 'healthy') roadblocks.push({ state: config.id, source: 'NC ABC Board List', url: NC_BOARD_LIST_URL, status: res.status, error: `Board directory parsed only ${parsed} boards; expected the statewide directory.`, nextRoute: 'Inspect changed official board directory markup.' });
  dossier.boardDirectory = { sourceUrl: NC_BOARD_LIST_URL, status: res.status, health, parsedBoardCount: parsed, websiteCount: [...boards.values()].filter((b) => b.website).length, observedAt: new Date().toISOString() };
}

async function collectCurrentPriceList(config, roadblocks, dossier) {
  const res = await safeTextFetch(NC_PRICE_EXPORT_URL, { headers: { accept: 'text/csv,*/*' }, referer: 'https://abc2.nc.gov/Pricing/PriceList', timeoutMs: 45000 });
  if (!res.ok) {
    roadblocks.push({ state: config.id, source: 'NC ABC current quarterly price export', url: NC_PRICE_EXPORT_URL, status: res.status, error: res.error || res.text.slice(0, 240), nextRoute: 'Retry official Pricing/ExportData CSV or inspect current quarterly price page form.' });
    dossier.currentPriceList = { sourceUrl: NC_PRICE_EXPORT_URL, status: res.status, rowCount: 0, observedAt: new Date().toISOString() };
    return new Map();
  }

  const rows = csvRows(res.text).map((row) => ({
    ncCode: normalizeNcCode(row['NC Code']),
    supplier: String(row.Supplier || '').trim() || null,
    brandName: String(row['Brand Name'] || '').trim(),
    age: String(row.Age || '').trim() || null,
    proof: String(row.Proof || '').trim() || null,
    size: String(row['Bottle Size'] || '').trim() || null,
    price: parseMoney(row['Retail Bottle Price']),
    mixedBeveragePrice: parseMoney(row['Mixed Beverage Price'])
  })).filter((row) => row.ncCode && row.brandName);

  const priceByCode = new Map(rows.map((row) => [row.ncCode, row]));
  dossier.currentPriceList = {
    sourceUrl: NC_PRICE_EXPORT_URL,
    status: res.status,
    rowCount: rows.length,
    bourbonOrWhiskeyRowCount: rows.filter((row) => NC_CONTROLLED_PRODUCT_RE.test(row.brandName) && !NC_CONTROLLED_EXCLUDE_RE.test(row.brandName)).length,
    observedAt: new Date().toISOString(),
    note: 'Official current quarterly price CSV used to enrich controlled-distribution, shipment, and warehouse rows by NC Code.'
  };
  return priceByCode;
}

async function collectControlledDistributionList(config, bible, signals, roadblocks, dossier, priceByCode) {
  const res = await safeBufferFetch(NC_CONTROLLED_DISTRIBUTION_XLSX_URL, { timeoutMs: 45000 });
  if (!res.ok) {
    roadblocks.push({ state: config.id, source: 'NC ABC controlled distribution product spreadsheet', url: NC_CONTROLLED_DISTRIBUTION_XLSX_URL, status: res.status, error: res.error || `HTTP ${res.status}`, nextRoute: 'Retry official public allocated/limited distribution spreadsheet or inspect NC ABCC pricing reports page for moved document.' });
    dossier.controlledDistributionList = { sourceUrl: NC_CONTROLLED_DISTRIBUTION_XLSX_URL, status: res.status, itemCount: 0, observedAt: new Date().toISOString() };
    return new Map();
  }

  let rows;
  try {
    rows = parseXlsxRows(res.buffer);
  } catch (error) {
    roadblocks.push({ state: config.id, source: 'NC ABC controlled distribution product spreadsheet', url: NC_CONTROLLED_DISTRIBUTION_XLSX_URL, status: 'xlsx_parse_failed', error: error.message, nextRoute: 'Inspect XLSX workbook structure and update the lightweight sheet parser.' });
    dossier.controlledDistributionList = { sourceUrl: NC_CONTROLLED_DISTRIBUTION_XLSX_URL, status: 'xlsx_parse_failed', itemCount: 0, observedAt: new Date().toISOString() };
    return new Map();
  }

  let category = null;
  let updatedLabel = null;
  const rawItems = [];
  for (const row of rows) {
    const [a = '', b = ''] = row.values.map((value) => String(value || '').replace(/\s+/g, ' ').trim());
    if (row.rowNumber === 1 && b) updatedLabel = b;
    if (b && !a && /ITEMS|DISTRIBUTION/i.test(b)) { category = b; continue; }
    if (!a || !b || /^NC\s*Code$/i.test(a)) continue;
    if (!/^\d{3,6}$/.test(a.replace(/[^0-9]/g, ''))) continue;
    rawItems.push({
      ncCode: normalizeNcCode(a),
      product: b,
      category: category || 'Controlled Distribution Items',
      controlledDistributionType: controlledDistributionKind(category || ''),
      sourceRow: row.rowNumber
    });
  }

  const items = rawItems.map((row) => enrichWithPrice(row, priceByCode));
  const relevantItems = items.filter((row) => relevantControlledProduct(row, bible));
  const updatedAt = parseNcDateLabel(updatedLabel);
  const observedAt = new Date().toISOString();

  for (const row of relevantItems) {
    const base = signalBase(config, 'NC ABC controlled distribution product list', NC_CONTROLLED_DISTRIBUTION_XLSX_URL, row.product, bible, 0.68);
    signals.push({
      id: stableId([config.id, 'controlled-distribution-product', row.ncCode, row.product, row.controlledDistributionType, updatedAt || updatedLabel || 'current']),
      ...base,
      eventType: 'nc_controlled_distribution_product_reference',
      locationPrecision: 'statewide_catalog',
      locationName: 'NC ABC controlled distribution product list',
      ncCode: row.ncCode,
      controlledDistributionType: row.controlledDistributionType,
      price: row.price,
      proof: row.proof,
      size: row.size,
      supplier: row.supplier,
      observedAt,
      sourceEventAt: updatedAt,
      canAlertAsInventory: false,
      canAlertAsWatch: false,
      inventorySemantics: 'Official NC ABC product-control reference. This confirms the bottle is managed specially by the state, but it is not shipment or shelf availability by itself.',
      evidence: `NC ABC public product-control spreadsheet includes ${row.product} (NC Code ${row.ncCode})${row.price ? ` at $${row.price.toFixed(2)}` : ''}. Use this as bottle-intelligence context; pair it with shipment, warehouse, board, or store signals for availability.`,
      raw: { ...row, sourceUrl: NC_CONTROLLED_DISTRIBUTION_XLSX_URL, updatedLabel, precisionCaveat: 'product-control reference only; no board/store quantity' }
    });
  }

  dossier.controlledDistributionList = {
    sourceUrl: NC_CONTROLLED_DISTRIBUTION_XLSX_URL,
    status: res.status,
    updatedLabel,
    updatedAt,
    itemCount: items.length,
    relevantBourbonOrWhiskeyItemCount: relevantItems.length,
    allocatedItemCount: items.filter((row) => row.controlledDistributionType === 'allocated').length,
    limitedDistributionItemCount: items.filter((row) => row.controlledDistributionType === 'limited_distribution').length,
    relevantItems: relevantItems.slice(0, 300),
    observedAt,
    note: 'Official public spreadsheet linked from NC ABCC Pricing Reports. It identifies product-control status only; it does not claim current stock, shipment, lottery, or store availability.'
  };
  return new Map(items.map((row) => [row.ncCode, row]));
}

function controlledContext(controlledByCode, code) {
  return controlledByCode.get(normalizeNcCode(code || '')) || null;
}

function priceContext(priceByCode, code) {
  return priceByCode.get(normalizeNcCode(code || '')) || null;
}

function controlledEvidence(controlled) {
  if (!controlled) return '';
  return ` NC ABC also flags this NC Code in its product-control spreadsheet (${controlled.controlledDistributionType.replace(/_/g, ' ')}), which helps distinguish ordinary replenishment from high-demand controlled-product movement.`;
}

async function collectStockShipped(config, bible, signals, roadblocks, dossier, boards, controlledByCode = new Map(), priceByCode = new Map(), persist = true) {
  const res = await textFetch(NC_STOCK_SHIPPED_DATA_URL, { headers: { accept: 'application/json,*/*' }, referer: NC_STOCK_SHIPPED_PAGE_URL, timeoutMs: 45000 });
  if (!res.ok) {
    roadblocks.push({ state: config.id, source: 'NC ABC Stock Shipped Data', url: NC_STOCK_SHIPPED_DATA_URL, status: res.status, error: res.text.slice(0, 300), nextRoute: 'Retry official StockShippedData JSON endpoint or inspect browser network for changed route.' });
    return [];
  }
  let json;
  try {json=JSON.parse(res.text);}catch {throw new Error('malformed_stock_shipped_json');}
  if (!Array.isArray(json.records) || !Array.isArray(json.lookups?.boards)) throw new Error('malformed_stock_shipped_schema');
  const sourceEventAt = isoFromNcExtract(json.metadata?.extractDatetime);
  if (!sourceEventAt) {
    roadblocks.push({
      state: config.id,
      source: 'NC ABC Stock Shipped Data',
      url: NC_STOCK_SHIPPED_DATA_URL,
      status: 'missing_extract_datetime',
      error: 'StockShippedData metadata.extractDatetime missing or invalid; refusing to emit shipment signals with crawler-time freshness.',
      nextRoute: 'Inspect NC StockShippedData response metadata and parser.'
    });
    return [];
  }
  const observedAt = sourceEventAt;
  for (const boardName of json.lookups?.boards || []) {
    if (!boards.has(boardName)) boards.set(boardName, createBoardRecord(boardName));
  }

  const trackedRows = [];
  const reviewedProducts = new Map();
  for (const row of json.records || []) {
    const boardName = row.boardName || 'Unknown NC ABC Board';
    const board = boards.get(boardName) || createBoardRecord(boardName);
    board.shipmentRows += 1;
    board.website ||= normalizeWebsite(row.website);
    if (board.website) {
      addCapability(board, 'official_board_website');
      board.sourceUrls.add(board.website);
    }
    boards.set(boardName, board);

    if (!reviewedProducts.has(row.ProductName)) reviewedProducts.set(row.ProductName, ncReviewedProductMatch(row.ProductName, bible));
    const reviewedMatch = reviewedProducts.get(row.ProductName);
    if (!strictTrackedProduct(row.ProductName) && !reviewedMatch) continue;
    const ncCode = normalizeNcCode(row.NCcode);
    const quantity = Number(row.NUMUNITS || 0) || 0;
    const controlled = controlledContext(controlledByCode, ncCode);
    const price = priceContext(priceByCode, ncCode);
    board.trackedShipmentRows += 1;
    board.trackedUnits += quantity;
    addCapability(board, 'tracked_board_shipments');
    addCapability(board, 'official_board_shipment_rows');

    const sourceUrl = row.item_id ? `https://abc2.nc.gov/Pricing/ViewItemDetails/${row.item_id}` : NC_STOCK_SHIPPED_PAGE_URL;
    const signal = applyNcBoardShipmentPolicy({
      id: stableId([config.id, 'stock-shipped', row.NCcode, row.item_id, boardName, quantity, observedAt]),
      ...signalBase(config, 'NC ABC Stock Shipped Data', sourceUrl, row.ProductName, bible, 0.82, reviewedMatch || bible.match(row.ProductName)),
      eventType: 'nc_board_shipment_snapshot',
      locationPrecision: 'board_county',
      locationName: boardName,
      county: boardName.replace(/\s+ABC\s+Board$/i, '').replace(/\s+County$/i, ''),
      ncCode,
      controlledDistributionType: controlled?.controlledDistributionType || null,
      price: price?.price || controlled?.price || null,
      proof: price?.proof || controlled?.proof || null,
      size: price?.size || controlled?.size || null,
      supplier: price?.supplier || controlled?.supplier || null,
      quantity,
      observedAt,
      sourceEventAt,
      evidence: `NC ABC Stock Shipped Data reports ${quantity} unit(s) of ${row.ProductName} shipped to ${boardName}. This is board-level shipment intelligence from the official state feed; it does not prove a specific store shelf quantity.${controlledEvidence(controlled)}`,
      raw: { ...row, ncCode, controlledDistribution: controlled, priceList: price, precisionCaveat: 'board shipment; exact store and shelf status unknown', extractDatetime: json.metadata?.extractDatetime }
    });
    trackedRows.push(signal);
    signals.push(signal);
  }

  dossier.stockShipped = {
    sourceUrl: NC_STOCK_SHIPPED_DATA_URL,
    observedAt,
    retrievedAt: new Date().toISOString(),
    boardCount: boards.size,
    productCount: json.lookups?.products?.length || 0,
    recordCount: json.records?.length || 0,
    trackedSignalCount: trackedRows.length,
    controlledDistributionSignalCount: trackedRows.filter((signal) => signal.controlledDistributionType).length,
    priceEnrichedSignalCount: trackedRows.filter((signal) => signal.price || signal.proof || signal.size || signal.supplier).length,
    strictProductPolicy: 'Explicit tracked names or exact reviewed catalog targets; fuzzy catalog matches cannot admit new shipment products.'
  };
  if (persist) await mkdir(NC_BOARD_HISTORY_DIR, { recursive: true });
  if (persist) await writeFile(path.join(NC_BOARD_HISTORY_DIR, `${tsSlug(new Date())}.json`), JSON.stringify({ generatedAt: new Date().toISOString(), observedAt, signals: trackedRows }, null, 2));
  return trackedRows;
}

function parseWarehouseRows(html) {
  const rows = [];
  for (const match of html.matchAll(/<tr[^>]*id=["']StockItemDetails["'][\s\S]*?<\/tr>/gi)) {
    const rowHtml = match[0];
    const itemId = rowHtml.match(/item_id=["']?(\d+)/i)?.[1] || rowHtml.match(/ViewItemDetails\/(\d+)/i)?.[1] || null;
    const cells = [...rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => decodeHtml(stripHtml(m[1])).replace(/\s+/g, ' ').trim());
    if (cells.length < 4) continue;
    rows.push({ ncCode: cells[0], productName: cells[1], listingType: cells[2], totalAvailable: Number(String(cells[3]).replace(/,/g, '')) || 0, size: cells[4] || null, casesPerPallet: Number(cells[5]) || null, supplier: cells[6] || null, supplierAllotment: Number(String(cells[7] || '').replace(/,/g, '')) || null, brokerName: cells[8] || null, itemId });
  }
  return rows;
}

function warehouseDelta(row, previousByCode) {
  const previous = previousByCode.get(row.ncCode);
  if (!previous) return { kind: row.totalAvailable > 0 ? 'new_tracked_warehouse_row' : 'first_seen_out_of_stock', previousQty: null, deltaQty: row.totalAvailable };
  const deltaQty = row.totalAvailable - Number(previous.totalAvailable || 0);
  if (deltaQty > 0) return { kind: 'warehouse_qty_increase', previousQty: previous.totalAvailable, deltaQty };
  if (deltaQty < 0) return { kind: 'warehouse_qty_decrease', previousQty: previous.totalAvailable, deltaQty };
  return { kind: 'warehouse_qty_unchanged', previousQty: previous.totalAvailable, deltaQty: 0 };
}

async function collectWarehouse(config, bible, signals, roadblocks, dossier, controlledByCode = new Map(), priceByCode = new Map()) {
  const res = await textFetch(NC_WAREHOUSE_STOCK_URL, { timeoutMs: 45000 });
  if (!res.ok) {
    roadblocks.push({ state: config.id, source: 'NC ABC Warehouse Stock Status', url: NC_WAREHOUSE_STOCK_URL, status: res.status, error: res.text.slice(0, 300), nextRoute: 'Retry official Stocks page or inspect form/export endpoint.' });
    return [];
  }
  const rows = parseWarehouseRows(res.text);
  const previous = await readLatestJson(NC_WAREHOUSE_HISTORY_DIR);
  const previousByCode = new Map((previous?.rows || []).map((row) => [row.ncCode, row]));
  const trackedRows = rows.filter((row) => strictTrackedProduct(row.productName) || ncReviewedProductMatch(row.productName, bible));
  const observedAt = new Date().toISOString();
  const warehouseSignals = [];

  for (const row of trackedRows) {
    const sourceUrl = row.itemId ? `https://abc2.nc.gov/Pricing/ViewItemDetails/${row.itemId}` : NC_WAREHOUSE_STOCK_URL;
    const delta = warehouseDelta(row, previousByCode);
    const ncCode = normalizeNcCode(row.ncCode);
    const controlled = controlledContext(controlledByCode, ncCode);
    const price = priceContext(priceByCode, ncCode);
    const signal = {
      id: stableId([config.id, 'warehouse-stock', row.ncCode, row.totalAvailable, row.itemId]),
      ...signalBase(config, 'NC ABC Warehouse Stock Status', sourceUrl, row.productName, bible, 0.74, ncReviewedProductMatch(row.productName, bible) || bible.match(row.productName)),
      eventType: row.totalAvailable > 0 ? 'nc_statewide_warehouse_stock' : 'nc_statewide_warehouse_out_of_stock',
      locationPrecision: 'board_warehouse',
      locationName: 'NC ABC state warehouse',
      ncCode,
      controlledDistributionType: controlled?.controlledDistributionType || null,
      price: price?.price || controlled?.price || null,
      proof: price?.proof || controlled?.proof || null,
      size: row.size || price?.size || controlled?.size || null,
      supplier: row.supplier || price?.supplier || controlled?.supplier || null,
      warehouseQty: row.totalAvailable,
      quantity: row.totalAvailable,
      observedAt,
      evidence: `NC ABC warehouse stock page shows ${row.totalAvailable} unit(s) available statewide for ${row.productName}${delta.previousQty == null ? '' : ` (${delta.deltaQty >= 0 ? '+' : ''}${delta.deltaQty} since previous Bourbon Signal snapshot)`}. This is early-warning radar only; it does not identify receiving boards or shelf inventory.${controlledEvidence(controlled)}`,
      raw: { ...row, ncCode, controlledDistribution: controlled, priceList: price, ...delta, precisionCaveat: 'state warehouse availability; no board/store assignment' }
    };
    warehouseSignals.push(signal);
    signals.push(signal);
  }

  const increases = warehouseSignals.filter((s) => s.raw?.deltaQty > 0).map((s) => ({ productName: s.rawName, ncCode: s.raw.ncCode, quantity: s.quantity, previousQty: s.raw.previousQty, deltaQty: s.raw.deltaQty }));
  dossier.warehouse = {
    sourceUrl: NC_WAREHOUSE_STOCK_URL,
    rowCount: rows.length,
    trackedRowCount: trackedRows.length,
    positiveTrackedRowCount: trackedRows.filter((row) => row.totalAvailable > 0).length,
    observedAt,
    increaseCount: increases.length,
    controlledDistributionSignalCount: warehouseSignals.filter((signal) => signal.controlledDistributionType).length,
    priceEnrichedSignalCount: warehouseSignals.filter((signal) => signal.price || signal.proof || signal.size || signal.supplier).length,
    topIncreases: increases.sort((a, b) => b.deltaQty - a.deltaQty).slice(0, 25),
    updateNote: 'Official page states warehouse stock status is refreshed frequently; treat as statewide radar, not store inventory.'
  };
  await mkdir(NC_WAREHOUSE_HISTORY_DIR, { recursive: true });
  await writeFile(path.join(NC_WAREHOUSE_HISTORY_DIR, `${tsSlug(new Date())}.json`), JSON.stringify({ generatedAt: observedAt, sourceUrl: NC_WAREHOUSE_STOCK_URL, rows: trackedRows }, null, 2));
  return warehouseSignals;
}

export function ncOfficialPricingReportIdentity(requestedUrl, finalUrl, seeds) {
  try {
    const requested = new URL(requestedUrl);
    const final = new URL(finalUrl);
    return ncBoardPageSourceIdentity(requestedUrl, requestedUrl, seeds).verified
      && /\/(?:monthly-specials|sales)\/?$/i.test(requested.pathname)
      && final.origin === new URL(NC_OFFICIAL_REPORT_ORIGIN).origin
      && final.pathname.toLowerCase() === '/build_pdf.aspx'
      && final.searchParams.get('type') === 'pricing'
      && final.searchParams.get('report') === 'reduced_retail_list';
  } catch { return false; }
}

export function ncReviewedPricingReportUrls(now = new Date()) {
  return [0, 1].map(offset => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
    return `${NC_OFFICIAL_REPORT_ORIGIN}build_pdf.aspx?type=pricing&params=1&report=reduced_retail_list&param0=${encodeURIComponent(`${date.getUTCMonth() + 1}/1/${date.getUTCFullYear()}`)}`;
  });
}

export async function discoverBoardPages(board, { previous = {}, fetchPage = safeTextFetch } = {}) {
  const reports = [];
  const seedUrls = candidateUrlsForBoard(board);
  // Board sales links can redirect to the Commission's public pricing PDFs.
  // Review that fixed official host explicitly; do not follow arbitrary hosts.
  const fetchSeeds = [...seedUrls, NC_OFFICIAL_REPORT_ORIGIN];
  const homeUrls = board.website ? [board.website] : seedUrls.filter((url) => /\/$/.test(new URL(url).pathname)).slice(0, 1);
  const pageOptions = { reviewedSeedUrls: fetchSeeds, referer: board.website || seedUrls[0], timeoutMs: NC_BOARD_WEBSITE_TIMEOUT_MS };
  const retrieve = url => fetchNcBoardPage(url, { fetchPage, fetchOptions: {
    ...pageOptions,
    reviewedRedirectUrls: /\/(?:monthly-specials|sales)\/?$/i.test(new URL(url).pathname) ? ncReviewedPricingReportUrls() : [],
  }, signal: collectionRequestSignal() });
  const homeResponses = await Promise.all(homeUrls.map(retrieve));
  const discovered = [];
  for (let i = 0; i < homeResponses.length; i += 1) {
    const res = homeResponses[i];
    const sourceIdentity = ncBoardPageSourceIdentity(homeUrls[i], res.url || homeUrls[i], fetchSeeds);
    if (res.ok && sourceIdentity.verified) {
      discovered.push(...extractLinks(res.text, res.url || homeUrls[i])
        .filter(interestingLink)
        .map((link) => link.href)
        .filter((url) => ncBoardPageSourceIdentity(url, url, seedUrls).verified));
    }
  }

  const pinned = STATIC_BOARD_TARGETS.filter(t => boardKey(t.boardName) === boardKey(board.boardName)).flatMap(t => t.urls || []);
  const plan = selectNcBoardRoutes({ pinned: [...homeUrls, ...pinned], discovered, previous, guesses: seedUrls, seeds: seedUrls, limit: NC_BOARD_WEBSITE_URL_MAX });
  const routes = new Map();
  for (const url of [...homeUrls, ...plan.urls]) {
    const key = ncRouteKey(url);
    if (!routes.has(key)) routes.set(key, url);
  }
  const urls = [...routes.values()];
  const responses = [];
  // Six boards run together; three pages per board bounds fanout at eighteen
  // requests instead of sending an entire board crawl simultaneously.
  for (let i = 0; i < urls.length; i += 3) {
    responses.push(...await Promise.all(urls.slice(i, i + 3).map(url => {
      const homeIndex = homeUrls.indexOf(url);
      return homeIndex >= 0 ? homeResponses[homeIndex] : retrieve(url);
    })));
  }
  const directoryIndex = urls.indexOf(CUMBERLAND_STORE_LOCATIONS_URL);
  const directoryResponse = directoryIndex >= 0 ? responses[directoryIndex] : null;
  const westwoodDirectoryEvidence = directoryResponse ? {
    requestedUrl: CUMBERLAND_STORE_LOCATIONS_URL,
    finalUrl: directoryResponse.url || CUMBERLAND_STORE_LOCATIONS_URL,
    html: directoryResponse.ok ? directoryResponse.text : '',
  } : {};
  for (let i = 0; i < responses.length; i += 1) {
    const url = urls[i];
    const res = responses[i];
    const isPricingReport = ncOfficialPricingReportIdentity(url, res.url || url, seedUrls);
    let sourceIdentity = ncBoardPageSourceIdentity(url, res.url || url, fetchSeeds);
    if (!sourceIdentity.verified && isPricingReport) {
      sourceIdentity = { verified: true, reason: null };
    }
    const verifiedResponse = res.ok && sourceIdentity.verified && !(res.status === 202 && res.text.length < 1000);
    const text = isPricingReport ? '' : stripHtml(res.text).replace(/\s+/g, ' ').trim();
    const links = verifiedResponse ? extractLinks(res.text, res.url || url).filter(interestingLink).slice(0, 30) : [];
    const caps = verifiedResponse ? isPricingReport ? ['official_state_pricing_report_reference'] : pageCapability(url, text, links.map((l) => l.label).join(' ')) : [];
    const westwoodIdentity = boardKey(board.boardName) === boardKey('Cumberland County ABC Board') && url === CUMBERLAND_WESTWOOD_URL
      ? ncWestwoodOfficialStoreIdentity(url, res.url || url, res.text, seedUrls, westwoodDirectoryEvidence)
      : null;
    if (westwoodIdentity?.verified) caps.push('official_exact_store_directory_page');
    reports.push({ boardName: board.boardName, url, finalUrl: res.url, ok: verifiedResponse, status: res.status, checkedAt: new Date().toISOString(), attemptCount: res.attemptCount || 1, bytes: res.text.length, contentType: res.contentType, sourceIdentityVerified: sourceIdentity.verified, exactStoreIdentityVerified: westwoodIdentity?.verified ?? null, capabilities: [...new Set(caps)], releaseLanguage: verifiedResponse && RELEASE_LANGUAGE_RE.test(text), strongReleaseLanguage: verifiedResponse && STRONG_RELEASE_LANGUAGE_RE.test(text), interestingLinks: links.slice(0, 12), datedAnnouncements: verifiedResponse ? parseNcDatedAnnouncements(res.text) : [], textSample: verifiedResponse ? text.slice(0, 12000) : '', error: res.error || (!res.ok ? `HTTP ${res.status}` : null) || sourceIdentity.reason || westwoodIdentity?.reason || null });
  }
  reports.registry = updateNcBoardRegistry(previous, reports, { seeds: seedUrls, pinned: [...pinned, ...homeUrls], discovered, cursor: plan.nextCursor });
  return reports;
}

async function collectBoardWebsiteWatch(config, bible, signals, roadblocks, dossier, boards) {
  const reports = [];
  let previous;
  try { previous = JSON.parse(await readFile(path.join(OUT, 'nc-board-intelligence.json'), 'utf8')); } catch { previous = null; }
  let oldRegistry = previous?.sourceRegistry || {};
  try { oldRegistry = JSON.parse(await readFile(path.join(OUT, 'nc-source-registry.json'), 'utf8')).boards || oldRegistry; } catch { /* First run has no learned routes. */ }
  const registry = { ...oldRegistry };
  const boardList = prioritizeNcBoardWebsiteTargets(boards.values(), NC_BOARD_WEBSITE_MAX, oldRegistry);

  const batchSize = 6;
  for (let i = 0; i < boardList.length; i += batchSize) {
    const batch = boardList.slice(i, i + batchSize);
    const results = await Promise.allSettled(batch.map((board) => discoverBoardPages(board, { previous: oldRegistry[ncBoardKey(board.boardName)] || {} })));
    for (let j = 0; j < results.length; j += 1) {
      const board = batch[j];
      const result = results[j];
      if (result.status !== 'fulfilled') {
        roadblocks.push({ state: config.id, source: `NC board website discovery - ${board.boardName}`, url: board.website, status: 0, error: result.reason?.message || String(result.reason), nextRoute: 'Retry with browser automation or inspect board site manually.' });
        continue;
      }
      registry[ncBoardKey(board.boardName)] = result.value.registry;
      for (const report of result.value) {
        reports.push(report);
        board.officialPageReports.push({ url: report.url, finalUrl: report.finalUrl, ok: report.ok, status: report.status, checkedAt: report.checkedAt, error: report.error, sourceIdentityVerified: report.sourceIdentityVerified, exactStoreIdentityVerified: report.exactStoreIdentityVerified, capabilities: report.capabilities, releaseLanguage: report.releaseLanguage, strongReleaseLanguage: report.strongReleaseLanguage, matchedBottles: [] });
        for (const capability of report.capabilities) addCapability(board, capability);
        const matched = strictBottleMentions(`${report.textSample} ${report.url}`, bible);
        board.officialPageReports[board.officialPageReports.length - 1].matchedBottles = matched.map((m) => m.canonical);
        if (report.strongReleaseLanguage) addCapability(board, 'official_release_language_found');

        if (!report.ok) continue;
        for(const announcement of report.datedAnnouncements || []) {
          for(const record of strictBottleMentions(`${announcement.name} ${announcement.description}`,bible)) {
            signals.push({id:stableId(['NC','dated-board-announcement',board.boardName,report.finalUrl,record.id,announcement.eventDate || announcement.entryDeadline]),
              state:'NC',sourceLabel:`NC board announcement - ${board.boardName}`,sourceUrl:report.finalUrl || report.url,
              rawName:record.canonical,canonicalName:record.canonical,canonicalBottleId:record.id,tier:record.tier,
              eventType:announcement.eventType,eventDate:announcement.eventDate,entryDeadline:announcement.entryDeadline,sourceEventAt:announcement.sourceEventAt,
              observedAt:new Date().toISOString(),locationName:board.boardName,locationPrecision:'board_county',confidence:0.86,
              canAlertAsInventory:false,canAlertAsWatch:true,inventorySemantics:'Official dated announcement; not live shelf inventory.',
              evidence:`${board.boardName}: ${announcement.name}. Check the official source for eligibility and purchase rules.`,raw:{announcement}});
          }
        }
        const signalEligible = ncBoardWebsiteSignalEligible(board.boardName, report.url);
        if (signalEligible && (report.strongReleaseLanguage || report.capabilities.some((cap) => /lottery|release|drop|allocation|barrel|inventory|product_search/i.test(cap)))) {
          const eventType = eventTypeForReport(report);
          signals.push({
            id: stableId([config.id, 'board-release-surface', board.boardName, report.finalUrl || report.url, eventType]),
            state: config.id,
            sourceLabel: `NC board release watch - ${board.boardName}`,
            sourceUrl: report.finalUrl || report.url,
            rawName: `${board.boardName} ${surfaceLabelForReport(report)}`,
            canonicalBottleId: null,
            canonicalName: `${board.boardName} ${surfaceLabelForReport(report)}`,
            confidence: eventType === 'nc_board_inventory_surface' ? 0.66 : 0.7,
            eventType,
            locationPrecision: eventType === 'nc_board_inventory_surface' ? 'store_aggregate' : 'board_county',
            locationName: board.boardName,
            county: board.boardName.replace(/\s+ABC\s+Board$/i, '').replace(/\s+County$/i, ''),
            observedAt: new Date().toISOString(),
            canAlertAsInventory: false,
            canAlertAsWatch: ncGenericBoardWebsiteWatchEligibility(),
            inventorySemantics: 'Official NC board release/event/product page discovery only; not live shelf inventory.',
            evidence: `${board.boardName} exposes an ${surfaceLabelForReport(report)} at ${report.finalUrl || report.url}. Bourbon Signal treats this as a release-watch source surface; users should verify current rules and dates at the source.`,
            raw: { url: report.finalUrl || report.url, capabilities: report.capabilities, precisionCaveat: 'official board source surface; event timing/product details may require page visit' }
          });
        }
        for (const record of signalEligible ? matched.slice(0, 10) : []) {
          const inventoryLike = report.capabilities.some((cap) => /inventory|product_search/i.test(cap));
          signals.push({
            id: stableId([config.id, 'board-site-watch', board.boardName, report.finalUrl || report.url, record.id]),
            state: config.id,
            sourceLabel: `NC board website watch - ${board.boardName}`,
            sourceUrl: report.finalUrl || report.url,
            rawName: record.canonical,
            canonicalBottleId: record.id,
            canonicalName: record.canonical,
            confidence: inventoryLike ? 0.72 : 0.6,
            eventType: inventoryLike ? 'nc_board_inventory_page_match' : 'nc_board_release_page_match',
            locationPrecision: inventoryLike ? 'store_aggregate' : 'board_county',
            locationName: board.boardName,
            observedAt: new Date().toISOString(),
            canAlertAsInventory: false,
            canAlertAsWatch: ncGenericBoardWebsiteWatchEligibility(),
            inventorySemantics: inventoryLike ? 'Board product/inventory page mention; exact store quantity unknown.' : 'Board release-page bottle mention; not live shelf inventory.',
            evidence: `${board.boardName} official website page references ${record.canonical}. This is a board website intelligence signal; exact shipment/store status requires the specific board feed or state shipment data.`,
            raw: { url: report.finalUrl || report.url, capabilities: report.capabilities, precisionCaveat: 'board website page match' }
          });
        }
      }
    }
  }

  dossier.boardWebsiteWatch = reports.map(({ textSample, ...report }) => report);
  dossier.sourceRegistry = registry;
  await mkdir(OUT, { recursive: true });
  await writeFile(path.join(OUT, 'nc-source-registry.json'), JSON.stringify({ version: 1, boards: registry }, null, 2));
}

async function collectNewHanoverPublicProducts(config, bible, signals, roadblocks, dossier, boards) {
  const boardName = 'New Hanover County ABC Board';
  const board = boards.get(boardName) || createBoardRecord(boardName, { website: 'https://www.newhanovercountyabc.com', capabilities: ['official_board_website'] });
  board.website ||= 'https://www.newhanovercountyabc.com';
  board.sourceUrls.add(NEW_HANOVER_BARREL_URL);
  board.sourceUrls.add(NEW_HANOVER_WORDPRESS_POSTS_URL);
  addCapability(board, 'official_barrel_pick_item_cards');
  boards.set(boardName, board);

  const page = await safeTextFetch(NEW_HANOVER_BARREL_URL, { referer: board.website, timeoutMs: NC_BOARD_WEBSITE_TIMEOUT_MS });
  let rows = page.ok ? parseNewHanoverBarrelItems(page.text).map((row) => ({ ...row, sourceUrl: page.url || NEW_HANOVER_BARREL_URL, sourceEventAt: null })) : [];
  let selectedSource = page.url || NEW_HANOVER_BARREL_URL;
  let selectedStatus = page.status;
  let route = 'wordpress_page';
  let fallbackStatus = null;
  let fallback = null;
  let fallbackParseError = null;
  let fallbackEmpty = false;

  if (!rows.length) {
    fallback = await safeTextFetch(NEW_HANOVER_WORDPRESS_POSTS_URL, {
      referer: board.website,
      timeoutMs: NC_BOARD_WEBSITE_TIMEOUT_MS,
      headers: { accept: 'application/json,*/*' },
    });
    fallbackStatus = fallback.status;
    if (fallback.ok) {
      try {
        const posts = JSON.parse(fallback.text);
        if (!Array.isArray(posts)) throw new Error('WordPress posts response must be an array');
        fallbackEmpty = posts.length === 0;
        rows = parseNewHanoverWordPressPosts(posts);
      } catch (error) {
        fallbackParseError = error?.message || String(error);
      }
    }
    if (rows.length) {
      selectedSource = fallback.url || NEW_HANOVER_WORDPRESS_POSTS_URL;
      selectedStatus = fallback.status;
      route = 'wordpress_rest_fallback';
      addCapability(board, 'official_wordpress_rest_product_fallback');
    }
  }

  if (!rows.length) {
    const failure = newHanoverFailureOutcome({ page, fallback, fallbackParseError, fallbackEmpty });
    board.parserWarnings = [{ url: NEW_HANOVER_BARREL_URL, status: failure.status, parserStatus: page.ok && fallback?.ok ? 'parser_drift' : 'unreachable', reason: failure.error }];
    board.officialPageReports.push({ url: NEW_HANOVER_BARREL_URL, ok: false, checkedAt: new Date().toISOString(), status: page.status, error: failure.error, capabilities: [] });
    if (fallback) board.officialPageReports.push({ url: NEW_HANOVER_WORDPRESS_POSTS_URL, ok: false, checkedAt: new Date().toISOString(), status: fallback.status, error: failure.error, capabilities: [] });
    roadblocks.push({
      state: config.id,
      source: 'New Hanover County ABC barrel-pick item cards',
      url: fallback ? NEW_HANOVER_WORDPRESS_POSTS_URL : NEW_HANOVER_BARREL_URL,
      status: failure.status,
      error: failure.error,
      primaryStatus: failure.primaryStatus,
      fallbackStatus: failure.fallbackStatus,
      nextRoute: 'Retry the public page and first-party WordPress REST route; do not bypass access controls or promote ABCgo without public evidence.',
    });
    dossier.newHanoverPublicProducts = {
      sourceUrl: NEW_HANOVER_BARREL_URL,
      fallbackSourceUrl: NEW_HANOVER_WORDPRESS_POSTS_URL,
      status: failure.status,
      primaryStatus: failure.primaryStatus,
      fallbackStatus: failure.fallbackStatus,
      fallbackParseError,
      fallbackEmpty: failure.fallbackEmpty === true,
      sourcePolicyId: failure.sourcePolicyId || null,
      primaryRequestCount: failure.primaryRequestCount ?? null,
      historicalPrimaryHttpStatus: failure.historicalPrimaryHttpStatus ?? null,
      itemCount: 0,
      observedAt: new Date().toISOString(),
    };
    return;
  }

  for (const row of rows) {
    const rowSource = row.sourceUrl || selectedSource;
    const base = signalBase(config, 'New Hanover County ABC barrel-pick item cards', rowSource, row.rawName, bible, 0.74);
    signals.push({
      id: stableId([config.id, 'new-hanover-barrel-card', row.ncCode, row.rawName, row.price]),
      ...base,
      confidence: Math.max(base.confidence, 0.74),
      eventType: 'nc_board_barrel_pick_item',
      locationPrecision: 'board_county',
      locationName: boardName,
      county: 'New Hanover',
      ncCode: row.ncCode,
      price: row.price,
      proof: row.proof,
      size: row.size,
      sourceEventAt: row.sourceEventAt || null,
      observedAt: base.fetchedAt,
      canAlertAsInventory: false,
      canAlertAsWatch: newHanoverProductWatchEligibility({ route, sourceEventAt: row.sourceEventAt }),
      inventorySemantics: 'Official New Hanover County ABC barrel-pick product card; page does not publish per-store shelf quantity.',
      evidence: `New Hanover County ABC lists ${row.rawName} as a barrel-pick offering${row.ncCode ? ` (NC Code ${row.ncCode})` : ''}${row.price ? ` at $${row.price.toFixed(2)}` : ''}. This is an official board product-card signal, not current store-level inventory.`,
      raw: { ...row, sourceUrl: rowSource, sourceRoute: route, precisionCaveat: 'official barrel-pick card; exact store and current shelf quantity unknown' },
    });
  }

  const cardHealth = route === 'wordpress_page' ? ncProductParserHealth(page.text, rows.length) : null;
  if (cardHealth?.unparsedCardCount) board.parserWarnings = [{ url: selectedSource, ...cardHealth }];
  board.officialPageReports.push({ url: selectedSource, ok: true, checkedAt: new Date().toISOString(), status: selectedStatus, sourceIdentityVerified: true, capabilities: ['barrel_program_page', 'official_barrel_pick_item_cards', ...(route === 'wordpress_rest_fallback' ? ['official_wordpress_rest_product_fallback'] : [])], releaseLanguage: true, strongReleaseLanguage: true, matchedBottles: rows.map((row) => row.rawName).slice(0, 20) });
  dossier.newHanoverPublicProducts = {
    sourceUrl: selectedSource,
    primarySourceUrl: NEW_HANOVER_BARREL_URL,
    fallbackSourceUrl: NEW_HANOVER_WORDPRESS_POSTS_URL,
    route,
    status: selectedStatus,
    primaryStatus: page.status,
    fallbackStatus,
    itemCount: rows.length,
    parserHealth: route === 'wordpress_page' ? ncProductParserHealth(page.text, rows.length) : null,
    bourbonOrWhiskeyItemCount: rows.length,
    items: rows,
    observedAt: new Date().toISOString(),
    note: 'Parsed official New Hanover barrel-pick cards from the public page or its first-party WordPress REST representation. Product cards are not current shelf inventory.',
  };
}

async function collectDurhamStructuredProducts(config, bible, signals, roadblocks, dossier, boards) {
  const boardName = 'Durham County ABC Board';
  const board = boards.get(boardName) || createBoardRecord(boardName, { website: 'https://www.durhamabc.com', capabilities: ['official_board_website'] });
  board.website ||= 'https://www.durhamabc.com';
  board.sourceUrls.add(DURHAM_STRUCTURED_PRODUCTS_URL);
  addCapability(board, 'official_wix_structured_allocated_product_table');
  addCapability(board, 'allocation_policy_page');
  boards.set(boardName, board);

  const modernResponses = await Promise.all(['bourbon', 'rye', 'whiskey'].map(async term => {
    const url = `https://www.durhamabc.com/search?q=${term}`;
    const res = await fetchNcBoardPage(url, { fetchPage: safeTextFetch, fetchOptions: { reviewedSeedUrls: [board.website], referer: board.website, timeoutMs: NC_BOARD_WEBSITE_TIMEOUT_MS * 2 }, signal: collectionRequestSignal() });
    const checkedAt = new Date().toISOString();
    const rows = res.ok ? parseDurhamPublicProductCards(res.text, res.url || url) : [];
    const parserHealth = ncProductParserHealth(res.text, rows.length, /<a\b[^>]*href=["']\/products\/\d+/gi);
    board.officialPageReports.push({ url, finalUrl: res.url, ok: res.ok, status: res.status, error: res.error || null, checkedAt, capabilities: res.ok ? ['official_public_product_search'] : [], parserHealth });
    return { url, res, rows, checkedAt, parserHealth };
  }));
  const modernRows = [...new Map(modernResponses.flatMap(result => result.rows).map(row => [row.ncCode, row])).values()];
  if (modernRows.length) {
    for (const row of modernRows) {
      const base = signalBase(config, 'Durham ABC official public product search', row.sourceUrl, row.rawName, bible, 0.76);
      signals.push({ id: stableId([config.id, 'durham-public-product', row.ncCode, row.rawName]), ...base,
        eventType: 'nc_board_inventory_page_match', locationPrecision: 'board_county', locationName: boardName, county: 'Durham',
        ncCode: row.ncCode, price: row.price, quantity: null, sourceReportedBoardQuantity: row.sourceReportedBoardQuantity,
        observedAt: base.fetchedAt, canAlertAsInventory: false, canAlertAsWatch: false,
        inventorySemantics: 'Official Durham public product search reports board-wide availability; individual store quantities, shelf status and release eligibility are unverified.',
        evidence: `Durham ABC publicly lists ${row.rawName}${row.price ? ` at $${row.price.toFixed(2)}` : ''}${row.sourceReportedBoardQuantity !== null ? ` with ${row.sourceReportedBoardQuantity} reported across its board` : ''}. Confirm the specific store and allocation rules.`,
        raw: { ...row, precisionCaveat: 'board aggregate; never exact-store inventory' },
      });
    }
    const warnings = modernResponses.filter(result => !result.res.ok || result.parserHealth.status === 'parser_drift');
    board.parserWarnings = warnings.map(result => ({ url: result.url, status: result.res.status, parserStatus: result.parserHealth.status }));
    dossier.durhamStructuredProducts = { sourceUrl: 'https://www.durhamabc.com/search', route: 'public_html_product_search',
      status: 200, itemCount: modernRows.length, items: modernRows, observedAt: new Date().toISOString(),
      sourceChecks: modernResponses.map(({ url, res, rows, parserHealth, checkedAt }) => ({ url, status: res.status, ok: res.ok, itemCount: rows.length, parserHealth, checkedAt })),
      note: 'Modern first-party product cards. Counts are board-wide public reporting, not individual-store shelf confirmation.' };
    addCapability(board, 'official_public_product_search');
    return;
  }

  const res = await safeTextFetch(DURHAM_STRUCTURED_PRODUCTS_URL, { reviewedSeedUrls: [board.website], referer: board.website, timeoutMs: NC_BOARD_WEBSITE_TIMEOUT_MS * 2 });
  if (!res.ok) {
    board.parserWarnings = modernResponses.map(result => ({ url: result.url, status: result.res.status, parserStatus: result.parserHealth.status }));
    board.officialPageReports.push({ url: DURHAM_STRUCTURED_PRODUCTS_URL, ok: false, status: res.status, checkedAt: new Date().toISOString(), error: res.error || `HTTP ${res.status}`, capabilities: [] });
    roadblocks.push({ state: config.id, source: 'Durham ABC structured allocated product table', url: DURHAM_STRUCTURED_PRODUCTS_URL, status: res.status, error: res.error || res.text.slice(0, 240), nextRoute: 'Retry Durham Wix page and inspect wix-warmup-data / Velo datasets.' });
    dossier.durhamStructuredProducts = { sourceUrl: DURHAM_STRUCTURED_PRODUCTS_URL, status: res.status, itemCount: 0, observedAt: new Date().toISOString() };
    return;
  }

  const rows = parseDurhamStructuredProducts(res.text);
  if (!rows.length) {
    board.parserWarnings = [{ url: res.url || DURHAM_STRUCTURED_PRODUCTS_URL, status: 'parser_drift', reason: 'Neither modern public product cards nor the legacy structured table could be parsed.' }];
    roadblocks.push({ state: config.id, source: 'Durham ABC public products', url: res.url || DURHAM_STRUCTURED_PRODUCTS_URL, status: 'parser_drift', error: 'HTTP success without recognized modern or legacy product data.', nextRoute: 'Inspect official public search markup; sibling boards continue.' });
  }
  for (const row of rows) {
    const base = signalBase(config, 'Durham ABC structured allocated product table', res.url || DURHAM_STRUCTURED_PRODUCTS_URL, row.rawName, bible, 0.76);
    signals.push({
      id: stableId([config.id, 'durham-structured-allocated-product', row.ncCode, row.rawName, row.price, row.updatedAt]),
      ...base,
      confidence: Math.max(base.confidence, 0.76),
      eventType: 'nc_board_structured_allocated_product_release',
      locationPrecision: 'board_county',
      locationName: boardName,
      county: 'Durham',
      ncCode: row.ncCode,
      price: row.price,
      observedAt: row.updatedAt || base.fetchedAt,
      canAlertAsInventory: false,
      canAlertAsWatch: false,
      inventorySemantics: 'Official Durham ABC structured product table from Wix warmup data. Product/price/NC code intelligence only; no store-level shelf quantity is published. Verify rules before driving.',
      evidence: `Durham ABC publishes ${row.rawName}${row.ncCode ? ` (NC Code ${row.ncCode})` : ''}${row.price ? ` at $${row.price.toFixed(2)}` : ''} in a structured allocated-product table. This is official board product intelligence, not exact shelf inventory.`,
      raw: { ...row, sourceUrl: res.url || DURHAM_STRUCTURED_PRODUCTS_URL, precisionCaveat: 'structured official product row; store and shelf quantity not exposed' }
    });
  }

  board.officialPageReports.push({ url: res.url || DURHAM_STRUCTURED_PRODUCTS_URL, status: res.status, capabilities: ['official_wix_structured_allocated_product_table', 'allocated_product_release_page'], releaseLanguage: true, strongReleaseLanguage: true, matchedBottles: rows.map((row) => row.rawName).slice(0, 30) });
  dossier.durhamStructuredProducts = {
    sourceUrl: res.url || DURHAM_STRUCTURED_PRODUCTS_URL,
    status: res.status,
    itemCount: rows.length,
    items: rows,
    observedAt: new Date().toISOString(),
    note: 'Parsed hidden Wix warmup dataset rows with productName / ncCode / price fields. No per-store quantity is exposed.'
  };
}

function finalizeBoards(boards) {
  return [...boards.values()].map((board) => {
    board.precisionLevel = classifyBoard(board);
    return {
      boardName: board.boardName,
      website: board.website,
      shipmentRows: board.shipmentRows,
      trackedShipmentRows: board.trackedShipmentRows,
      trackedUnits: board.trackedUnits,
      capabilities: [...board.capabilities].filter(Boolean).sort(),
      precisionLevel: board.precisionLevel,
      sourceUrls: [...board.sourceUrls].filter(Boolean).slice(0, 30),
      parserWarnings: board.parserWarnings || [],
      officialPageReports: board.officialPageReports.slice(0, 30)
    };
  }).sort((a, b) => b.trackedUnits - a.trackedUnits || b.trackedShipmentRows - a.trackedShipmentRows || a.boardName.localeCompare(b.boardName));
}

function coverageSummary(boards) {
  const list = finalizeBoards(boards);
  const withWebsite = list.filter((b) => b.website).length;
  const withTrackedShipments = list.filter((b) => b.trackedShipmentRows > 0).length;
  const withReleasePages = list.filter((b) => b.capabilities.some((cap) => /release|drop|lottery|allocation/i.test(cap))).length;
  const withInventoryPages = list.filter((b) => b.capabilities.some((cap) => /inventory|product_search/i.test(cap))).length;
  return { boardCount: list.length, withWebsite, withTrackedShipments, withReleasePages, withInventoryPages, noWebsiteYet: list.filter((b) => !b.website).map((b) => b.boardName).slice(0, 50) };
}

export function ncPrecisionResult(signals, roadblocks) {
  return {
    signals,
    roadblocks,
    // This combines changing shipment extracts with bounded store searches and
    // board-page probes, not a census. Preserve fresh positives through the
    // existing state partial-continuity guard; missing identities remain stale.
    metadata: { complete: false, scope: 'nc_bounded_official_observations' },
  };
}

export async function collectNorthCarolinaIntelligence(config, bible, collectStoreInventoryFn, options = {}) {
  return withCollectionContext(options, () => collectNorthCarolinaIntelligenceDirect(config, bible, collectStoreInventoryFn));
}

async function collectNorthCarolinaIntelligenceDirect(config, bible, collectStoreInventoryFn) {
  const signals = [];
  const roadblocks = [];
  const boards = new Map();
  const dossier = {
    generatedAt: new Date().toISOString(),
    sourcePolicy: SOURCE_POLICY,
    precisionModel: {
      store_level: 'specific store inventory when an official board exposes it',
      store_aggregate: 'official board product/inventory page reference, exact store may be unclear',
      board_county: 'official board shipment/release signal; exact store/shelf unknown',
      board_warehouse: 'statewide NC ABC warehouse radar; board/store unknown',
      statewide_catalog: 'catalog/listing context only'
    }
  };

  await collectBoardDirectory(config, roadblocks, dossier, boards);
  const priceByCode = await collectCurrentPriceList(config, roadblocks, dossier);
  const controlledByCode = await collectControlledDistributionList(config, bible, signals, roadblocks, dossier, priceByCode);
  await collectStockShipped(config, bible, signals, roadblocks, dossier, boards, controlledByCode, priceByCode);
  for (const [boardName, website] of Object.entries(NC_REVIEWED_BOARD_WEBSITES)) {
    const board = [...boards.values()].find(b => ncBoardKey(b.boardName) === ncBoardKey(boardName));
    if (board) { board.website = website; board.sourceUrls.add(website); addCapability(board, 'reviewed_official_board_website'); }
  }
  await collectWarehouse(config, bible, signals, roadblocks, dossier, controlledByCode, priceByCode);
  await collectBoardWebsiteWatch(config, bible, signals, roadblocks, dossier, boards);
  await collectDurhamStructuredProducts(config, bible, signals, roadblocks, dossier, boards);
  await collectNewHanoverPublicProducts(config, bible, signals, roadblocks, dossier, boards);

  if (collectStoreInventoryFn) {
    const storeInventory = await collectStoreInventoryFn(config, bible);
    signals.push(...(storeInventory.signals || []));
    roadblocks.push(...(storeInventory.roadblocks || []));
    dossier.storeLevelProbes = storeInventory.probeReports || [];

    const boardCapabilities = storeInventory.boardCapabilities || [];
    for (const probe of boardCapabilities) {
      const board = [...boards.values()].find((b) => boardKey(b.boardName) === boardKey(probe.boardName));
      if (!board) continue;
      for (const capability of probe.capabilities || []) addCapability(board, capability);
      if (probe.precisionLevel) board.precisionLevel = probe.precisionLevel;
    }
  }

  // Include specialized adapters in the durable route ledger. The final report
  // for a route wins, so a verified fallback clears an earlier fetch failure.
  for (const board of boards.values()) {
    if (!board.officialPageReports.length) continue;
    const key = ncBoardKey(board.boardName);
    const previous = dossier.sourceRegistry?.[key] || {};
    const reports = [...new Map(board.officialPageReports.map(report => [ncRouteKey(report.url), report])).values()];
    const newChecks = reports.filter(report => report.checkedAt && report.checkedAt !== previous.routes?.[ncRouteKey(report.url)]?.lastCheckedAt);
    dossier.sourceRegistry ||= {};
    dossier.sourceRegistry[key] = updateNcBoardRegistry(previous, newChecks, {
      seeds: candidateUrlsForBoard(board),
      pinned: reports.filter(report => !previous.routes?.[ncRouteKey(report.url)] || previous.routes[ncRouteKey(report.url)].kind === 'pinned').map(report => report.url),
      cursor: previous.cursor || 0,
    });
  }
  await writeFile(path.join(OUT, 'nc-source-registry.json'), JSON.stringify({ version: 1, boards: dossier.sourceRegistry || {} }, null, 2));
  dossier.boards = finalizeBoards(boards);
  dossier.sourceHealth = summarizeNcBoardSources(boards.values(), dossier.sourceRegistry, { shipmentObservedAt: dossier.stockShipped?.observedAt, shipmentRetrievedAt: dossier.stockShipped?.retrievedAt });
  dossier.sourceHealth.statewideFailures = [
    ...(dossier.boardDirectory?.health !== 'healthy' ? [{ source: 'NC ABC Board List', status: dossier.boardDirectory?.health || 'missing' }] : []),
    ...(!dossier.stockShipped?.observedAt ? [{ source: 'NC ABC StockShippedData', status: 'missing_valid_source_extract' }] : []),
  ];
  dossier.coverage = coverageSummary(boards);
  dossier.signalCounts = signals.reduce((acc, signal) => { acc[signal.eventType] = (acc[signal.eventType] || 0) + 1; return acc; }, {});
  dossier.roadblockCount = roadblocks.length;
  await mkdir(OUT, { recursive: true });
  await writeFile(path.join(OUT, 'nc-board-intelligence.json'), JSON.stringify(dossier, null, 2));

  const seen = new Map();
  for (const signal of signals) seen.set(signal.id, signal);
  return ncPrecisionResult([...seen.values()], roadblocks);
}

// Independently scheduled read of the existing official shipment source.
export async function collectNorthCarolinaShipments(bible, options = {}) {
  return withCollectionContext(options, async () => {
    const signals = [], roadblocks = [], dossier = {}, boards = new Map();
    await collectStockShipped({ id: 'NC' }, bible, signals, roadblocks, dossier, boards, new Map(), new Map(), false);
    if (roadblocks.length) {
      const error=new Error(String(roadblocks[0].status));
      error.status=Number(roadblocks[0].status) || null;throw error;
    }
    if (!dossier.stockShipped?.observedAt) throw new Error('missing_extract_datetime');
    return { signals, accounting: dossier.stockShipped };
  });
}
