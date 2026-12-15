/**
 * Lab Inventory API: Google Apps Script backend (single file).
 * Paste this whole file into Code.gs of the Apps Script project. See README.md for setup.
 */

// =============================================================================
// Config
// =============================================================================

/**
 * Lab Inventory API — configuration and table definitions.
 *
 * Every Postgres table of the old Supabase database is one sheet here.
 * Row 1 of each sheet is the header (the column names below, in this order).
 * Column types: str (default), int, bool, ts (ISO 8601 timestamp, UTC).
 *
 * Script Properties (Project Settings → Script Properties):
 *   SPREADSHEET_ID             the Google Sheet that holds the data (optional when the
 *                              script is bound to the sheet: Extensions → Apps Script)
 *   SUPABASE_URL               https://<ref>.supabase.co   (login is still Supabase Auth)
 *   SUPABASE_ANON_KEY          the public anon/publishable key, used to check login tokens
 *   SUPABASE_SERVICE_ROLE_KEY  ONLY while running migrateFromSupabase(); delete it afterwards
 */

const SCHEMA = {
  locations: {
    cols: ['id', 'code', 'name', 'type'],
    types: { id: 'int' },
  },
  workstations: {
    cols: ['id', 'location_id', 'pc_number', 'is_instructor', 'label', 'notes'],
    types: { location_id: 'int', pc_number: 'int', is_instructor: 'bool' },
  },
  categories: {
    cols: ['id', 'name', 'is_setup_part'],
    types: { id: 'int', is_setup_part: 'bool' },
  },
  profiles: {
    cols: ['id', 'full_name', 'created_at'],
    types: { created_at: 'ts' },
  },
  items: {
    cols: ['id', 'category_id', 'brand', 'model', 'description', 'serial_no', 'property_tag',
      'serial_key', 'tag_key', 'quantity', 'status', 'location_id', 'workstation_id', 'remarks',
      'created_at', 'updated_at'],
    types: { category_id: 'int', quantity: 'int', location_id: 'int', created_at: 'ts', updated_at: 'ts' },
  },
  item_history: {
    cols: ['id', 'item_id', 'action', 'from_location_id', 'to_location_id', 'from_workstation_id',
      'to_workstation_id', 'old_status', 'new_status', 'old_quantity', 'new_quantity', 'remarks',
      'performed_by', 'performed_at'],
    types: {
      id: 'int', from_location_id: 'int', to_location_id: 'int',
      old_quantity: 'int', new_quantity: 'int', performed_at: 'ts',
    },
  },
  missing_items: {
    cols: ['id', 'category_id', 'brand', 'model', 'description', 'serial_no', 'property_tag',
      'serial_key', 'tag_key', 'last_known_location_id', 'last_known_pc', 'inventory_year', 'status',
      'found_item_id', 'remarks', 'created_by', 'created_at', 'resolved_at', 'resolved_by'],
    types: {
      category_id: 'int', last_known_location_id: 'int', inventory_year: 'int',
      created_at: 'ts', resolved_at: 'ts',
    },
  },
};

/** Parents before children: the order setup and migration use. */
const TABLE_ORDER = ['locations', 'categories', 'workstations', 'profiles', 'items', 'item_history', 'missing_items'];

const ITEM_STATUSES = ['in_use', 'good', 'defective', 'returned'];
const STOCK_STATUSES = ['good', 'defective', 'returned'];
const STATUS_LABEL = { in_use: 'In use', good: 'Good', defective: 'Defective', returned: 'Returned' };
const ACTION_LABEL = {
  added: 'Added', installed: 'Installed', removed: 'Removed', moved: 'Moved',
  status_changed: 'Status changed', quantity_changed: 'Quantity changed', edited: 'Edited',
  replaced_out: 'Replaced (taken out)', replaced_in: 'Replaced (put in)', taken_from_stock: 'Taken from stock',
};

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

function props_() {
  return PropertiesService.getScriptProperties().getProperties();
}

let SPREADSHEET_ = null;
function ss_() {
  if (SPREADSHEET_) return SPREADSHEET_;
  const id = props_().SPREADSHEET_ID;
  SPREADSHEET_ = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!SPREADSHEET_) throw apiError_('setup', 'No spreadsheet: set SPREADSHEET_ID in Script Properties.');
  return SPREADSHEET_;
}

/** An error whose message is safe to show to the user. */
function apiError_(code, message) {
  const e = new Error(message);
  e.apiCode = code;
  return e;
}

function nowIso_() {
  return new Date().toISOString();
}

// =============================================================================
// Db
// =============================================================================

/**
 * Sheet-backed tables. Each request gets a fresh Db; a table is read from its sheet once
 * per request, the first time it is used, and kept in memory for the rest of the request.
 * Writes go straight to the sheet and update the in-memory copy.
 */

class Db {
  constructor() { this.tables = {}; }
  table(name) {
    if (!this.tables[name]) this.tables[name] = new Table_(name);
    return this.tables[name];
  }
}

class Table_ {
  constructor(name) {
    this.name = name;
    this.def = SCHEMA[name];
    this.cols = this.def.cols;
    this.sheet = ss_().getSheetByName(name);
    if (!this.sheet) {
      throw apiError_('setup', 'Sheet "' + name + '" not found. Run setup() in the Apps Script editor.');
    }
    this.rows_ = null;
    this.byId_ = null;
  }

  all() {
    if (this.rows_) return this.rows_;
    const last = this.sheet.getLastRow();
    const values = last < 2 ? [] : this.sheet.getRange(2, 1, last - 1, this.cols.length).getValues();
    this.rows_ = [];
    values.forEach((raw, i) => {
      if (raw.every((v) => v === '' || v === null)) return;
      const rec = decodeRow_(this.def, raw);
      setRowNum_(rec, i + 2);
      this.rows_.push(rec);
    });
    return this.rows_;
  }

  byId(id) {
    if (id === null || id === undefined || id === '') return null;
    if (!this.byId_) {
      this.byId_ = new Map();
      this.all().forEach((r) => this.byId_.set(String(r.id), r));
    }
    return this.byId_.get(String(id)) || null;
  }

  nextIntId() {
    let max = 0;
    this.all().forEach((r) => { if (typeof r.id === 'number' && r.id > max) max = r.id; });
    return max + 1;
  }

  insert(obj) {
    const rows = this.all();
    const rowNum = Math.max(this.sheet.getLastRow(), 1) + 1;
    this.ensureRows_(rowNum);
    const rec = pickCols_(this.cols, obj);
    this.sheet.getRange(rowNum, 1, 1, this.cols.length).setNumberFormat('@').setValues([encodeRow_(this.def, rec)]);
    setRowNum_(rec, rowNum);
    rows.push(rec);
    if (this.byId_) this.byId_.set(String(rec.id), rec);
    return rec;
  }

  /** Changes the given columns of an existing record (one sheet write). */
  update(rec, patch) {
    this.cols.forEach((c) => { if (c !== 'id' && Object.prototype.hasOwnProperty.call(patch, c)) rec[c] = patch[c]; });
    this.sheet.getRange(rec._row, 1, 1, this.cols.length).setNumberFormat('@').setValues([encodeRow_(this.def, rec)]);
    return rec;
  }

  /** Replaces every data row (used by migration and seeding). Re-running gives no duplicates. */
  replaceAll(objs) {
    const last = this.sheet.getLastRow();
    if (last > 1) this.sheet.getRange(2, 1, last - 1, this.sheet.getMaxColumns()).clearContent();
    this.ensureRows_(objs.length + 1);
    const CHUNK = 2000;
    for (let i = 0; i < objs.length; i += CHUNK) {
      const part = objs.slice(i, i + CHUNK).map((o) => encodeRow_(this.def, pickCols_(this.cols, o)));
      this.sheet.getRange(2 + i, 1, part.length, this.cols.length).setNumberFormat('@').setValues(part);
    }
    this.rows_ = null;
    this.byId_ = null;
  }

  ensureRows_(n) {
    const max = this.sheet.getMaxRows();
    if (n > max) this.sheet.insertRowsAfter(max, Math.max(n - max, 200));
  }
}

function setRowNum_(rec, n) {
  // not enumerable, so it never ends up in a JSON response
  Object.defineProperty(rec, '_row', { value: n, writable: true, enumerable: false });
}

function pickCols_(cols, obj) {
  const rec = {};
  cols.forEach((c) => { rec[c] = obj[c] === undefined ? null : obj[c]; });
  return rec;
}

function decodeRow_(def, raw) {
  const rec = {};
  def.cols.forEach((c, j) => {
    const v = raw[j];
    const type = def.types[c] || 'str';
    if (v === '' || v === null || v === undefined) { rec[c] = null; return; }
    if (type === 'int') {
      const n = Number(v);
      rec[c] = isFinite(n) ? Math.trunc(n) : null;
    } else if (type === 'bool') {
      rec[c] = v === true || String(v).toUpperCase() === 'TRUE';
    } else if (v instanceof Date) {
      rec[c] = v.toISOString();
    } else {
      rec[c] = String(v);
    }
  });
  return rec;
}

function encodeRow_(def, rec) {
  return def.cols.map((c) => {
    const v = rec[c];
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    return String(v);
  });
}

// =============================================================================
// Auth
// =============================================================================

/**
 * Login stays on Supabase Auth. The website sends the user's Supabase access token with every
 * request; we ask Supabase who it belongs to, and cache the answer until the token expires
 * (at most 5 minutes) so most requests skip that round trip.
 */

function authenticate_(token) {
  if (!token || typeof token !== 'string') {
    throw apiError_('unauthorized', 'Your session has ended. Please log in again.');
  }
  const cache = CacheService.getScriptCache();
  const key = 'tok:' + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  const p = props_();
  if (!p.SUPABASE_URL || !p.SUPABASE_ANON_KEY) {
    throw apiError_('setup', 'SUPABASE_URL and SUPABASE_ANON_KEY are not set in Script Properties.');
  }
  const res = UrlFetchApp.fetch(p.SUPABASE_URL.replace(/\/+$/, '') + '/auth/v1/user', {
    headers: { apikey: p.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    throw apiError_('unauthorized', 'Your session has ended. Please log in again.');
  }
  const u = JSON.parse(res.getContentText());
  const user = {
    id: u.id,
    email: u.email || '',
    name: (u.user_metadata && u.user_metadata.full_name) || '',
  };

  const ttl = Math.min(300, secondsLeft_(token));
  if (ttl > 5) cache.put(key, JSON.stringify(user), ttl);
  return user;
}

/** Seconds until the JWT's exp claim (0 if it cannot be read). */
function secondsLeft_(token) {
  try {
    const part = token.split('.')[1];
    const pad = part + '==='.slice((part.length + 3) % 4);
    const payload = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(pad)).getDataAsString());
    return Math.floor(payload.exp - Date.now() / 1000);
  } catch (e) {
    return 0;
  }
}

/** Replaces the old handle_new_user() trigger: every user has a profile row. */
function ensureProfile_(ctx) {
  const profiles = ctx.db.table('profiles');
  let p = profiles.byId(ctx.user.id);
  if (!p) {
    p = profiles.insert({ id: ctx.user.id, full_name: ctx.user.name || ctx.user.email || '', created_at: nowIso_() });
  }
  return p;
}

// =============================================================================
// Api
// =============================================================================

/**
 * Web App entry point.
 *
 * Request  (POST, body is JSON sent as text/plain so the browser skips the CORS preflight):
 *   { "action": "items.stock", "token": "<supabase access token>", "params": { ... } }
 * Response (always HTTP 200; check "ok"):
 *   { "ok": true,  "data": ... }
 *   { "ok": false, "error": { "code": "duplicate", "message": "This serial number is already encoded. ..." } }
 */

/** Built on first use: Apps Script loads files one by one, so a top-level table could
 * reference functions from files that are not loaded yet. */
function routes_() {
  return {
    // reference data, profile, dashboard, laboratories          (Reference.gs)
    'me': { fn: me_ },
    'profile.update': { fn: profileUpdate_, write: true },
    'ref': { fn: refData_ },
    'category.create': { fn: categoryCreate_, write: true },
    'dashboard.counts': { fn: dashboardCounts_ },
    'lab.parts': { fn: labParts_ },
    // items                                                       (Items.gs)
    'items.get': { fn: itemGet_ },
    'items.byWorkstation': { fn: itemsByWorkstation_ },
    'items.stock': { fn: itemsStock_ },
    'items.spares': { fn: itemsSpares_ },
    'items.search': { fn: itemsSearch_ },
    'items.create': { fn: itemCreate_, write: true },
    'items.update': { fn: itemUpdate_, write: true },
    'items.replace': { fn: itemReplace_, write: true },
    // history                                                     (History.gs)
    'history.list': { fn: historyList_ },
    // missing items                                               (Missing.gs)
    'missing.list': { fn: missingList_ },
    'missing.create': { fn: missingCreate_, write: true },
    'missing.update': { fn: missingUpdate_, write: true },
    'missing.confirmFound': { fn: missingConfirmFound_, write: true },
  };
}

function doGet() {
  return jsonOut_({ ok: true, data: { service: 'lab-inventory-api', version: 1 } });
}

function doPost(e) {
  return jsonOut_(handleRequest_(e && e.postData ? e.postData.contents : ''));
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handleRequest_(body) {
  let lock = null;
  try {
    let req;
    try { req = JSON.parse(body || '{}'); } catch (e) { throw apiError_('bad_request', 'Request body is not valid JSON.'); }
    const routes = routes_();
    const route = has_(routes, req.action) ? routes[req.action] : null;
    if (!route) throw apiError_('bad_action', 'Unknown action: ' + req.action);

    const user = authenticate_(req.token);
    if (route.write) {
      // one writer at a time: checks like "serial already used" stay correct
      lock = LockService.getScriptLock();
      if (!lock.tryLock(20000)) throw apiError_('busy', 'The inventory is busy. Try again in a moment.');
    }
    const params = req.params && typeof req.params === 'object' ? req.params : {};
    const ctx = { user: user, db: new Db(), p: params };
    if (route.write) ensureProfile_(ctx);
    const data = route.fn(ctx);
    if (route.write) SpreadsheetApp.flush();
    return { ok: true, data: data === undefined ? null : data };
  } catch (err) {
    if (err && err.apiCode) return { ok: false, error: { code: err.apiCode, message: err.message } };
    console.error(err && err.stack ? err.stack : err);
    return { ok: false, error: { code: 'server', message: 'Server error: ' + (err && err.message ? err.message : String(err)) } };
  } finally {
    if (lock) lock.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// Input helpers (validation)
// ---------------------------------------------------------------------------

/** Trimmed text or null; '' becomes null. */
function str_(v, max) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (s === '') return null;
  if (s.length > (max || 500)) throw apiError_('invalid', 'Text is too long (max ' + (max || 500) + ' characters).');
  return s;
}

/** Whole number or null. */
function intOrNull_(v, what) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!isFinite(n) || Math.trunc(n) !== n) throw apiError_('invalid', what + ' must be a whole number.');
  return n;
}

function requireId_(v, what) {
  const s = str_(v, 100);
  if (!s) throw apiError_('invalid', (what || 'id') + ' is required.');
  return s;
}

/** Same cleaning the old database used for serial_key / tag_key ("ab-12 3" == "AB123"). */
function toKey_(v) {
  if (v === null || v === undefined) return null;
  const k = String(v).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return k === '' ? null : k;
}

function has_(obj, key) {
  return obj && Object.prototype.hasOwnProperty.call(obj, key);
}

// ---------------------------------------------------------------------------
// Pagination + search helpers
// ---------------------------------------------------------------------------

function clampInt_(v, dflt, min, max) {
  const n = Math.trunc(Number(v));
  if (!isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

/**
 * One page of rows. A page past the end (e.g. after the last record on it changed) is moved
 * back to the last page, and the page actually returned is reported.
 */
function paginate_(rows, p) {
  const pageSize = clampInt_(p.pageSize, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(clampInt_(p.page, 1, 1, 1000000), pages);
  return { rows: rows.slice((page - 1) * pageSize, page * pageSize), total: total, page: page, pageSize: pageSize, pages: pages };
}

/** Every word of the query appears somewhere in the text (case-insensitive). */
function matchesQuery_(text, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = text.toLowerCase();
  return words.every((w) => hay.indexOf(w) !== -1);
}

function joinText_(parts) {
  return parts.filter((x) => x !== null && x !== undefined && x !== '').join(' \u0001 ');
}

// =============================================================================
// Reference
// =============================================================================

/**
 * Reference data (locations, categories), the user's profile, the dashboard counts and the
 * laboratory PC grid.
 */

/** The logged-in user; creates their profile row the first time. */
function me_(ctx) {
  const p = ensureProfile_(ctx);
  return { id: ctx.user.id, email: ctx.user.email, full_name: p.full_name || '' };
}

/** params: { full_name } */
function profileUpdate_(ctx) {
  const name = str_(ctx.p.full_name, 120) || '';
  const p = ensureProfile_(ctx);
  ctx.db.table('profiles').update(p, { full_name: name });
  return { full_name: name };
}

function refData_(ctx) {
  const locations = ctx.db.table('locations').all().slice().sort((a, b) => a.id - b.id);
  const categories = ctx.db.table('categories').all().slice()
    .sort((a, b) => Number(b.is_setup_part) - Number(a.is_setup_part) || a.id - b.id);
  return { locations: locations, categories: categories };
}

/** params: { name } */
function categoryCreate_(ctx) {
  const name = str_(ctx.p.name, 80);
  if (!name) throw apiError_('invalid', 'Enter a category name.');
  const t = ctx.db.table('categories');
  if (t.all().some((c) => String(c.name).toLowerCase() === name.toLowerCase())) {
    throw apiError_('duplicate', 'That category already exists.');
  }
  return t.insert({ id: t.nextIntId(), name: name, is_setup_part: false });
}

function dashboardCounts_(ctx) {
  const db = ctx.db;
  const items = db.table('items').all();
  const byStatus = (s) => items.filter((i) => i.status === s).length;
  const missing = db.table('missing_items').all().filter((m) => m.status === 'missing');
  const perLab = {};
  db.table('locations').all().filter((l) => l.type === 'laboratory').forEach((l) => {
    perLab[l.code] = items.filter((i) => i.workstation_id && i.location_id === l.id).length;
  });
  return {
    inUse: byStatus('in_use'), good: byStatus('good'), defective: byStatus('defective'), returned: byStatus('returned'),
    missingOpen: missing.length,
    missingSuggested: missing.filter((m) => matchFor_(db, m)).length,
    perLab: perLab,
  };
}

/**
 * Every PC of a lab × every setup part (was the workstation_parts view).
 * item_id null = that part is not encoded yet. params: { lab: 'C6' }
 */
function labParts_(ctx) {
  const db = ctx.db;
  const code = str_(ctx.p.lab, 20);
  const lab = db.table('locations').all().find((l) => l.code === code);
  if (!lab) throw apiError_('not_found', 'Unknown laboratory ' + code + '.');
  const parts = db.table('categories').all().filter((c) => c.is_setup_part).sort((a, b) => a.id - b.id);
  const installed = new Map();
  db.table('items').all().forEach((i) => {
    if (i.workstation_id && i.location_id === lab.id) installed.set(i.workstation_id + '|' + i.category_id, i);
  });
  const out = [];
  db.table('workstations').all().filter((w) => w.location_id === lab.id).forEach((w) => {
    parts.forEach((c) => {
      const i = installed.get(w.id + '|' + c.id) || null;
      out.push({
        workstation_id: w.id, lab: lab.code, label: w.label, pc_number: w.pc_number, is_instructor: w.is_instructor,
        category_id: c.id, category: c.name,
        item_id: i ? i.id : null, brand: i ? i.brand : null, model: i ? i.model : null,
        serial_no: i ? i.serial_no : null, property_tag: i ? i.property_tag : null, remarks: i ? i.remarks : null,
      });
    });
  });
  return out;
}

// =============================================================================
// Items
// =============================================================================

/**
 * Items: every physical thing (installed parts, spares, tools).
 * Ports the old database rules:
 *   - installed in a PC  -> workstation_id set, status 'in_use', location = the PC's lab
 *   - in stock           -> workstation_id empty, status good / defective / returned
 *   - serial no. or property tag -> quantity 1, and unique across all items
 *   - one part per category per PC
 *   - every add / install / remove / replace / status change is written to item_history
 */

/** Item with the same joins the website used to ask Supabase for. */
function itemFull_(db, i) {
  const cat = db.table('categories').byId(i.category_id);
  const loc = db.table('locations').byId(i.location_id);
  const ws = i.workstation_id ? db.table('workstations').byId(i.workstation_id) : null;
  return Object.assign({}, i, {
    category: cat ? { name: cat.name } : null,
    location: loc ? { code: loc.code } : null,
    workstation: ws ? { label: ws.label } : null,
  });
}

/** "C6 – PC-03" or "OFFICE stock (good)". */
function whereIs_(db, i) {
  const loc = db.table('locations').byId(i.location_id);
  const code = loc ? loc.code : '?';
  const ws = i.workstation_id ? db.table('workstations').byId(i.workstation_id) : null;
  if (ws) return code + ' – ' + ws.label;
  return code + ' stock (' + (STATUS_LABEL[i.status] || i.status).toLowerCase() + ')';
}

/** Cleans the writable fields of an item from the request. Only keys present are returned. */
function cleanItemFields_(src) {
  const out = {};
  if (!src || typeof src !== 'object') return out;
  if (has_(src, 'category_id')) out.category_id = intOrNull_(src.category_id, 'Category');
  ['brand', 'model', 'description', 'serial_no', 'property_tag'].forEach((k) => {
    if (has_(src, k)) out[k] = str_(src[k], 200);
  });
  if (has_(src, 'remarks')) out.remarks = str_(src.remarks, 1000);
  if (has_(src, 'quantity')) out.quantity = intOrNull_(src.quantity, 'Quantity');
  if (has_(src, 'status')) out.status = str_(src.status, 20);
  if (has_(src, 'location_id')) out.location_id = intOrNull_(src.location_id, 'Location');
  if (has_(src, 'workstation_id')) out.workstation_id = str_(src.workstation_id, 100);
  return out;
}

/**
 * Checks a full item record before it is written. Fills location_id from the PC and the
 * normalized keys. ignoreIds: items that should not count as conflicts (itself, or a part
 * that is leaving the same PC in the same operation).
 */
function validateItem_(db, rec, ignoreIds) {
  const ignore = ignoreIds || [];
  if (!rec.category_id || !db.table('categories').byId(rec.category_id)) throw apiError_('invalid', 'Choose a category.');
  if (ITEM_STATUSES.indexOf(rec.status) === -1) throw apiError_('invalid', 'Unknown status: ' + rec.status);
  if (rec.quantity === null || rec.quantity === undefined || rec.quantity < 0) {
    throw apiError_('invalid', 'Quantity cannot be negative.');
  }

  if (rec.workstation_id) {
    const ws = db.table('workstations').byId(rec.workstation_id);
    if (!ws) throw apiError_('invalid', 'That PC does not exist.');
    rec.location_id = ws.location_id;
  }
  if (!rec.location_id || !db.table('locations').byId(rec.location_id)) throw apiError_('invalid', 'Choose a location.');
  if (Boolean(rec.workstation_id) !== (rec.status === 'in_use')) {
    throw apiError_('invalid', 'An installed part must be In use, and a stock item cannot be.');
  }

  rec.serial_key = toKey_(rec.serial_no);
  rec.tag_key = toKey_(rec.property_tag);
  if ((rec.serial_no || rec.property_tag) && rec.quantity !== 1) {
    throw apiError_('invalid', 'An item with a serial number or property tag is counted one by one (quantity 1).');
  }

  const others = db.table('items').all().filter((i) => i.id !== rec.id && ignore.indexOf(i.id) === -1);
  if (rec.serial_key) {
    const dup = others.find((i) => i.serial_key === rec.serial_key);
    if (dup) throw apiError_('duplicate', 'This serial number is already encoded. It is already in ' + whereIs_(db, dup) + '.');
  }
  if (rec.tag_key) {
    const dup = others.find((i) => i.tag_key === rec.tag_key);
    if (dup) throw apiError_('duplicate', 'This property tag is already encoded. It is already in ' + whereIs_(db, dup) + '.');
  }
  if (rec.workstation_id) {
    const taken = others.find((i) => i.workstation_id === rec.workstation_id && i.category_id === rec.category_id);
    if (taken) throw apiError_('duplicate', 'This PC already has a part in that category.');
  }
  return rec;
}

// ---------------------------------------------------------------------------
// History (replaces the items_log_history trigger)
// ---------------------------------------------------------------------------

function logHistory_(ctx, h) {
  const t = ctx.db.table('item_history');
  t.insert(Object.assign({ id: t.nextIntId(), performed_by: ctx.user.id, performed_at: nowIso_() }, h));
}

function insertItem_(ctx, rec, action, remarks) {
  const now = nowIso_();
  rec.id = rec.id || Utilities.getUuid();
  rec.created_at = now;
  rec.updated_at = now;
  const saved = ctx.db.table('items').insert(rec);
  logHistory_(ctx, {
    item_id: saved.id,
    action: action || (saved.workstation_id ? 'installed' : 'added'),
    to_location_id: saved.location_id,
    to_workstation_id: saved.workstation_id,
    new_status: saved.status,
    new_quantity: saved.quantity,
    remarks: remarks || saved.remarks,
  });
  return saved;
}

const TRACKED_ITEM_FIELDS = ['location_id', 'workstation_id', 'status', 'quantity', 'serial_no', 'property_tag', 'brand', 'model'];

function updateItem_(ctx, item, next, action, remarks) {
  const old = Object.assign({}, item);
  next.updated_at = nowIso_();
  ctx.db.table('items').update(item, next);
  const changed = TRACKED_ITEM_FIELDS.some((k) => (old[k] === undefined ? null : old[k]) !== (item[k] === undefined ? null : item[k]));
  if (!changed) return item;
  let derived = 'edited';
  if (old.workstation_id !== item.workstation_id && !item.workstation_id) derived = 'removed';
  else if (old.workstation_id !== item.workstation_id) derived = 'installed';
  else if (old.location_id !== item.location_id) derived = 'moved';
  else if (old.status !== item.status) derived = 'status_changed';
  else if (old.quantity !== item.quantity) derived = 'quantity_changed';
  logHistory_(ctx, {
    item_id: item.id,
    action: action || derived,
    from_location_id: old.location_id,
    to_location_id: item.location_id,
    from_workstation_id: old.workstation_id,
    to_workstation_id: item.workstation_id,
    old_status: old.status,
    new_status: item.status,
    old_quantity: old.quantity,
    new_quantity: item.quantity,
    remarks: remarks || null,
  });
  return item;
}

// ---------------------------------------------------------------------------
// Missing-list matching (replaces missing_items_view's lookup)
// ---------------------------------------------------------------------------

function itemKeyIndex_(db) {
  if (db.keyIndex_) return db.keyIndex_;
  const bySerial = new Map();
  const byTag = new Map();
  db.table('items').all().forEach((i) => {
    if (i.serial_key) bySerial.set(i.serial_key, i);
    if (i.tag_key) byTag.set(i.tag_key, i);
  });
  db.keyIndex_ = { bySerial: bySerial, byTag: byTag };
  return db.keyIndex_;
}

/** The item a missing record matches now: serial number first, then property tag. */
function matchFor_(db, m) {
  const idx = itemKeyIndex_(db);
  if (m.serial_key && idx.bySerial.has(m.serial_key)) return { item: idx.bySerial.get(m.serial_key), by: 'serial number' };
  if (m.tag_key && idx.byTag.has(m.tag_key)) return { item: idx.byTag.get(m.tag_key), by: 'property tag' };
  return null;
}

/** "This item is listed as missing (last seen C6 PC-12)." or null. */
function missingNotice_(db, itemId) {
  db.keyIndex_ = null; // items may have changed in this request
  const hit = db.table('missing_items').all().find((m) => {
    if (m.status !== 'missing') return false;
    const match = matchFor_(db, m);
    return match && match.item.id === itemId;
  });
  if (!hit) return null;
  const loc = db.table('locations').byId(hit.last_known_location_id);
  const seen = [loc ? loc.code : null, hit.last_known_pc].filter(Boolean).join(' ');
  return 'This item is listed as missing' + (seen ? ' (last seen ' + seen + ')' : '') + '.';
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** params: { id } */
function itemGet_(ctx) {
  const i = ctx.db.table('items').byId(ctx.p.id);
  return i ? itemFull_(ctx.db, i) : null;
}

/** params: { workstation_id } — everything installed on one PC. */
function itemsByWorkstation_(ctx) {
  const ws = requireId_(ctx.p.workstation_id, 'workstation_id');
  return ctx.db.table('items').all().filter((i) => i.workstation_id === ws).map((i) => itemFull_(ctx.db, i));
}

const STOCK_SORT = {
  category: (r) => (r.category ? r.category.name : ''),
  brand: (r) => [r.brand, r.model].filter(Boolean).join(' '),
  serial_no: (r) => r.serial_no || '',
  property_tag: (r) => r.property_tag || '',
  quantity: (r) => r.quantity,
  status: (r) => r.status,
  location: (r) => (r.location ? r.location.code : ''),
  remarks: (r) => r.remarks || '',
};

/**
 * Office stock table. params: { page, pageSize, search, status, category_id, sort: { id, desc } }
 * Filters, search and sort run over all stock records; only one page is sent back.
 */
function itemsStock_(ctx) {
  const p = ctx.p;
  const db = ctx.db;
  const status = str_(p.status, 20);
  const categoryId = intOrNull_(p.category_id, 'Category');
  let rows = db.table('items').all()
    .filter((i) => !i.workstation_id && (!status || i.status === status) && (!categoryId || i.category_id === categoryId))
    .map((i) => itemFull_(db, i));

  const q = str_(p.search, 200);
  if (q) {
    rows = rows.filter((r) => matchesQuery_(joinText_([
      r.category && r.category.name, r.brand, r.model, r.description, r.serial_no, r.property_tag,
      String(r.quantity), STATUS_LABEL[r.status], r.status, r.location && r.location.code, r.remarks,
    ]), q));
  }

  const sort = p.sort && STOCK_SORT[p.sort.id] ? p.sort : null;
  if (sort) {
    const key = STOCK_SORT[sort.id];
    const dir = sort.desc ? -1 : 1;
    rows.sort((a, b) => {
      const x = key(a); const y = key(b);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
      return c * dir;
    });
  } else {
    rows.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  }
  return paginate_(rows, p);
}

/** Good, in-stock items of one category: the Replace dialog's "pick from stock" list. */
function itemsSpares_(ctx) {
  const categoryId = intOrNull_(ctx.p.category_id, 'Category');
  return ctx.db.table('items').all()
    .filter((i) => !i.workstation_id && i.status === 'good' && i.category_id === categoryId && i.quantity >= 1)
    .sort((a, b) => String(a.brand || '').localeCompare(String(b.brand || '')))
    .slice(0, 500)
    .map((i) => itemFull_(ctx.db, i));
}

/**
 * Serial number / property tag search. params: { q, page, pageSize }
 * Returns a page of items (exact matches first) and the open missing records they match.
 */
function itemsSearch_(ctx) {
  const db = ctx.db;
  const key = toKey_(ctx.p.q) || '';
  if (key.length < 2) return Object.assign(paginate_([], ctx.p), { missing: {} });
  const hits = db.table('items').all().filter((i) =>
    (i.serial_key && i.serial_key.indexOf(key) !== -1) || (i.tag_key && i.tag_key.indexOf(key) !== -1));
  const exact = (i) => (i.serial_key === key || i.tag_key === key ? 1 : 0);
  hits.sort((a, b) => exact(b) - exact(a));
  const page = paginate_(hits, ctx.p);

  const ids = page.rows.map((i) => i.id);
  const missing = {};
  db.table('missing_items').all().forEach((m) => {
    if (m.status !== 'missing') return;
    const match = matchFor_(db, m);
    if (match && ids.indexOf(match.item.id) !== -1 && !missing[match.item.id]) missing[match.item.id] = missingView_(db, m);
  });
  page.rows = page.rows.map((i) => itemFull_(db, i));
  page.missing = missing;
  return page;
}

/** params: { item: {...} } → { id, notice } */
function itemCreate_(ctx) {
  const f = cleanItemFields_(ctx.p.item);
  const rec = {
    category_id: f.category_id, brand: f.brand || null, model: f.model || null, description: f.description || null,
    serial_no: f.serial_no || null, property_tag: f.property_tag || null, remarks: f.remarks || null,
    quantity: f.quantity === undefined || f.quantity === null ? 1 : f.quantity,
    status: f.status || (f.workstation_id ? 'in_use' : 'good'),
    location_id: f.location_id || null,
    workstation_id: f.workstation_id || null,
  };
  validateItem_(ctx.db, rec);
  const saved = insertItem_(ctx, rec);
  return { id: saved.id, notice: missingNotice_(ctx.db, saved.id) };
}

/** params: { id, patch: {...} } → { id, notice } */
function itemUpdate_(ctx) {
  const item = ctx.db.table('items').byId(requireId_(ctx.p.id));
  if (!item) throw apiError_('not_found', 'That item no longer exists.');
  const patch = cleanItemFields_(ctx.p.patch);
  const next = Object.assign({}, item, patch);
  validateItem_(ctx.db, next);
  updateItem_(ctx, item, next);
  return { id: item.id, notice: missingNotice_(ctx.db, item.id) };
}

/**
 * The Replace button (was the replace_item database function).
 * params: { old_item_id, old_item_status, new_item_id? | new_item?, remarks?, stock_location_code? }
 * Everything is checked first, then written, so a rejected replace changes nothing.
 */
function itemReplace_(ctx) {
  const db = ctx.db;
  const p = ctx.p;
  const items = db.table('items');
  const oldStatus = str_(p.old_item_status, 20);
  if (STOCK_STATUSES.indexOf(oldStatus) === -1) {
    throw apiError_('invalid', 'Status of the removed item must be good, defective or returned.');
  }
  const newId = str_(p.new_item_id, 100);
  const fresh = p.new_item && typeof p.new_item === 'object' ? p.new_item : null;
  if (Boolean(newId) === Boolean(fresh)) {
    throw apiError_('invalid', 'Choose a replacement from stock or encode a new one.');
  }
  const old = items.byId(requireId_(p.old_item_id, 'old_item_id'));
  if (!old || !old.workstation_id) throw apiError_('invalid', 'The item to replace is not installed in any workstation.');
  const stockCode = str_(p.stock_location_code, 20) || 'OFFICE';
  const stock = db.table('locations').all().find((l) => l.code === stockCode);
  if (!stock) throw apiError_('invalid', 'Unknown stock location ' + stockCode + '.');
  const remarks = str_(p.remarks, 1000);
  const slot = { workstation_id: old.workstation_id, location_id: old.location_id, category_id: old.category_id };

  // 1) check everything
  const oldNext = validateItem_(db, Object.assign({}, old, { workstation_id: null, location_id: stock.id, status: oldStatus }));
  let spare = null;
  let newRec = null;
  if (newId) {
    spare = items.byId(newId);
    if (!spare) throw apiError_('not_found', 'Replacement item not found.');
    if (spare.workstation_id || spare.status !== 'good' || spare.quantity < 1) {
      throw apiError_('invalid', 'Replacement must be a GOOD item that is in stock.');
    }
    if (spare.category_id !== old.category_id) throw apiError_('invalid', 'Replacement must be the same category as the old item.');
    if (spare.quantity > 1) {
      newRec = validateItem_(db, {
        category_id: spare.category_id, brand: spare.brand, model: spare.model, description: spare.description,
        serial_no: null, property_tag: null, remarks: null, quantity: 1, status: 'in_use',
        location_id: slot.location_id, workstation_id: slot.workstation_id,
      }, [old.id]);
    } else {
      validateItem_(db, Object.assign({}, spare, { workstation_id: slot.workstation_id, status: 'in_use' }), [old.id]);
    }
  } else {
    const f = cleanItemFields_(fresh);
    newRec = validateItem_(db, {
      category_id: old.category_id, brand: f.brand || null, model: f.model || null, description: f.description || null,
      serial_no: f.serial_no || null, property_tag: f.property_tag || null, remarks: f.remarks || null,
      quantity: 1, status: 'in_use', location_id: slot.location_id, workstation_id: slot.workstation_id,
    }, [old.id]);
  }

  // 2) write: old part to stock, then the new part into the PC
  updateItem_(ctx, old, oldNext, 'replaced_out', remarks);
  let newItemId;
  if (spare && spare.quantity > 1) {
    updateItem_(ctx, spare, Object.assign({}, spare, { quantity: spare.quantity - 1 }), 'taken_from_stock', remarks);
    newItemId = insertItem_(ctx, newRec, 'replaced_in', remarks).id;
  } else if (spare) {
    updateItem_(ctx, spare, Object.assign({}, spare, {
      workstation_id: slot.workstation_id, location_id: slot.location_id, status: 'in_use',
    }), 'replaced_in', remarks);
    newItemId = spare.id;
  } else {
    newItemId = insertItem_(ctx, newRec, 'replaced_in', remarks).id;
  }
  return { id: newItemId, notice: missingNotice_(db, newItemId) };
}

// =============================================================================
// History
// =============================================================================

/**
 * Item History: read-only log written by Items.gs on every change.
 */

/** Each history record with the joins the website shows. */
function historyRow_(db, h, tz) {
  const item = db.table('items').byId(h.item_id);
  const cat = item ? db.table('categories').byId(item.category_id) : null;
  const loc = (id) => { const l = db.table('locations').byId(id); return l ? { code: l.code } : null; };
  const ws = (id) => { const w = id ? db.table('workstations').byId(id) : null; return w ? { label: w.label } : null; };
  const by = h.performed_by ? db.table('profiles').byId(h.performed_by) : null;
  return {
    id: h.id, item_id: h.item_id, action: h.action,
    old_status: h.old_status, new_status: h.new_status,
    old_quantity: h.old_quantity, new_quantity: h.new_quantity,
    remarks: h.remarks, performed_at: h.performed_at,
    item: item ? {
      brand: item.brand, model: item.model, serial_no: item.serial_no, property_tag: item.property_tag,
      category: cat ? { name: cat.name } : null,
    } : null,
    from_loc: loc(h.from_location_id), to_loc: loc(h.to_location_id),
    from_ws: ws(h.from_workstation_id), to_ws: ws(h.to_workstation_id),
    by: by ? { full_name: by.full_name } : null,
  };
}

/** Everything a user might type to find this record. */
function historySearchText_(r, tz) {
  const d = new Date(r.performed_at);
  const dates = isNaN(d.getTime()) ? [] : [
    Utilities.formatDate(d, tz, 'yyyy-MM-dd'),
    Utilities.formatDate(d, tz, 'MMM d, yyyy'),
    Utilities.formatDate(d, tz, 'MMMM d, yyyy'),
    Utilities.formatDate(d, tz, 'MM/dd/yyyy'),
    Utilities.formatDate(d, tz, 'M/d/yyyy'),
    Utilities.formatDate(d, tz, 'h:mm a'),
  ];
  const it = r.item || {};
  return joinText_([
    r.item_id, r.action, ACTION_LABEL[r.action],
    it.category && it.category.name, it.brand, it.model, it.serial_no, it.property_tag,
    r.from_loc && r.from_loc.code, r.to_loc && r.to_loc.code,
    r.from_ws && r.from_ws.label, r.to_ws && r.to_ws.label,
    r.by && r.by.full_name,
    STATUS_LABEL[r.old_status], STATUS_LABEL[r.new_status],
    r.remarks,
  ].concat(dates));
}

/**
 * Newest first. params: { item_id?, action?, search?, page, pageSize }
 * Search covers item name, item ID, action, user, laboratory / PC, date and remarks,
 * across all records (not only the page on screen).
 */
function historyList_(ctx) {
  const db = ctx.db;
  const p = ctx.p;
  const itemId = str_(p.item_id, 100);
  const action = str_(p.action, 40);
  const q = str_(p.search, 200);
  const tz = Session.getScriptTimeZone();

  let rows = db.table('item_history').all()
    .filter((h) => (!itemId || h.item_id === itemId) && (!action || h.action === action));
  rows.sort((a, b) => (a.performed_at < b.performed_at ? 1 : a.performed_at > b.performed_at ? -1 : b.id - a.id));

  if (q) {
    rows = rows.map((h) => historyRow_(db, h, tz)).filter((r) => matchesQuery_(historySearchText_(r, tz), q));
    return paginate_(rows, p);
  }
  // no search: only build the joins for the page being returned
  const page = paginate_(rows, p);
  page.rows = page.rows.map((h) => historyRow_(db, h, tz));
  return page;
}

// =============================================================================
// Missing
// =============================================================================

/**
 * Missing items (encoded from the last paper inventory), with the live suggested match that
 * the old missing_items_view computed.
 */

function missingView_(db, m) {
  const cat = m.category_id ? db.table('categories').byId(m.category_id) : null;
  const last = m.last_known_location_id ? db.table('locations').byId(m.last_known_location_id) : null;
  const match = matchFor_(db, m);
  const hit = match ? match.item : null;
  const hitLoc = hit ? db.table('locations').byId(hit.location_id) : null;
  const hitWs = hit && hit.workstation_id ? db.table('workstations').byId(hit.workstation_id) : null;
  let suggested = null;
  if (m.status === 'found') suggested = m.remarks;
  else if (hit && hitWs) suggested = 'Found in ' + (hitLoc ? hitLoc.code : '?') + ' – ' + hitWs.label;
  else if (hit) suggested = 'Found in ' + (hitLoc ? hitLoc.code : '?') + ' stock (status: ' + hit.status + ')';
  return {
    id: m.id, category_id: m.category_id, category_name: cat ? cat.name : null,
    brand: m.brand, model: m.model, description: m.description, serial_no: m.serial_no, property_tag: m.property_tag,
    last_known_location: last ? last.code : null, last_known_pc: m.last_known_pc, inventory_year: m.inventory_year,
    status: m.status, remarks: m.remarks, created_at: m.created_at, resolved_at: m.resolved_at,
    match_item_id: hit ? hit.id : null,
    matched_by: match ? match.by : null,
    match_location: hitLoc ? hitLoc.code : null,
    match_pc: hitWs ? hitWs.label : null,
    match_status: hit ? hit.status : null,
    suggested_remark: suggested,
  };
}

const MISSING_FILTERS = {
  open: (r) => r.status === 'missing',
  suggested: (r) => r.status === 'missing' && Boolean(r.match_item_id),
  found: (r) => r.status === 'found',
  all: () => true,
};

/** params: { filter: open|suggested|found|all, search, page, pageSize } → page + counts per filter */
function missingList_(ctx) {
  const db = ctx.db;
  const p = ctx.p;
  const all = db.table('missing_items').all().map((m) => missingView_(db, m));
  all.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  const counts = {};
  Object.keys(MISSING_FILTERS).forEach((k) => { counts[k] = all.filter(MISSING_FILTERS[k]).length; });

  const filter = MISSING_FILTERS[p.filter] || MISSING_FILTERS.open;
  const q = str_(p.search, 200);
  const rows = all.filter((r) => filter(r) && (!q || matchesQuery_(joinText_([
    r.serial_no, r.property_tag, r.brand, r.model, r.category_name, r.last_known_location, r.last_known_pc,
  ]), q)));
  const page = paginate_(rows, p);
  page.counts = counts;
  return page;
}

function cleanMissing_(db, src) {
  const r = src && typeof src === 'object' ? src : {};
  const rec = {
    category_id: intOrNull_(r.category_id, 'Category') || null,
    brand: str_(r.brand, 200), model: str_(r.model, 200), description: str_(r.description, 200),
    serial_no: str_(r.serial_no, 200), property_tag: str_(r.property_tag, 200),
    last_known_location_id: intOrNull_(r.last_known_location_id, 'Lab') || null,
    last_known_pc: str_(r.last_known_pc, 50),
    inventory_year: intOrNull_(r.inventory_year, 'Inventory year'),
  };
  if (!rec.serial_no && !rec.property_tag) throw apiError_('invalid', 'Enter a serial number or a property tag.');
  if (rec.category_id && !db.table('categories').byId(rec.category_id)) throw apiError_('invalid', 'Unknown category.');
  if (rec.last_known_location_id && !db.table('locations').byId(rec.last_known_location_id)) throw apiError_('invalid', 'Unknown lab.');
  if (rec.inventory_year !== null && (rec.inventory_year < 2000 || rec.inventory_year > 2100)) throw apiError_('invalid', 'Enter a year.');
  rec.serial_key = toKey_(rec.serial_no);
  rec.tag_key = toKey_(rec.property_tag);
  return rec;
}

/** The same serial number / tag must not be on the open missing list twice. */
function assertNotListed_(db, rec, exceptId) {
  const dup = db.table('missing_items').all().find((m) => m.id !== exceptId && m.status === 'missing' &&
    ((rec.serial_key && m.serial_key === rec.serial_key) || (rec.tag_key && m.tag_key === rec.tag_key)));
  if (dup) throw apiError_('duplicate', 'This serial number or property tag is already on the missing list.');
}

/** params: { record: {...} } */
function missingCreate_(ctx) {
  const rec = cleanMissing_(ctx.db, ctx.p.record);
  assertNotListed_(ctx.db, rec, null);
  const saved = ctx.db.table('missing_items').insert(Object.assign(rec, {
    id: Utilities.getUuid(), status: 'missing', created_by: ctx.user.id, created_at: nowIso_(),
  }));
  return { id: saved.id };
}

/** params: { id, record: {...} } */
function missingUpdate_(ctx) {
  const t = ctx.db.table('missing_items');
  const row = t.byId(requireId_(ctx.p.id));
  if (!row) throw apiError_('not_found', 'That missing record no longer exists.');
  const rec = cleanMissing_(ctx.db, ctx.p.record);
  if (row.status === 'missing') assertNotListed_(ctx.db, rec, row.id);
  t.update(row, rec);
  return { id: row.id };
}

/** "Confirm found" (was confirm_missing_found). params: { id, remarks? } */
function missingConfirmFound_(ctx) {
  const db = ctx.db;
  const t = db.table('missing_items');
  const row = t.byId(requireId_(ctx.p.id));
  if (!row || row.status !== 'missing') throw apiError_('invalid', 'Missing record not found or already resolved.');
  const view = missingView_(db, row);
  if (!view.match_item_id) throw apiError_('invalid', 'No matching item found in the inventory yet.');
  t.update(row, {
    status: 'found',
    found_item_id: view.match_item_id,
    remarks: str_(ctx.p.remarks, 1000) || view.suggested_remark,
    resolved_at: nowIso_(),
    resolved_by: ctx.user.id,
  });
  return null;
}

// =============================================================================
// Setup
// =============================================================================

/**
 * Run these from the Apps Script editor (choose the function, click Run).
 *
 *   setup()               creates the 7 sheets with their header rows. Safe to run again:
 *                         existing data is kept.
 *   seedDefaults()        ONLY for a brand-new, empty system (no migration): the 4 labs + office,
 *                         51 PCs + Instructor per lab, and the default categories.
 *   migrateFromSupabase() see Migration.gs
 */

function setup() {
  const book = ss_();
  TABLE_ORDER.forEach((name) => {
    const cols = SCHEMA[name].cols;
    let sh = book.getSheetByName(name);
    if (!sh) sh = book.insertSheet(name);
    const header = sh.getRange(1, 1, 1, cols.length);
    const current = header.getValues()[0];
    if (current.some((v, i) => v !== '' && v !== cols[i])) {
      throw new Error('Sheet "' + name + '" has a different header row. Expected: ' + cols.join(', '));
    }
    header.setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
    // plain text everywhere: keeps leading zeros in serials and stops date/number guessing
    sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@');
  });
  const extra = book.getSheetByName('Sheet1');
  if (extra && book.getSheets().length > TABLE_ORDER.length && extra.getLastRow() === 0) book.deleteSheet(extra);
  console.log('Sheets ready: ' + TABLE_ORDER.join(', '));
}

function seedDefaults() {
  setup();
  const db = new Db();
  if (db.table('locations').all().length || db.table('items').all().length) {
    throw new Error('The sheets already have data. seedDefaults() is only for an empty system.');
  }
  const locations = [
    { id: 1, code: 'C5', name: 'Computer Laboratory C5', type: 'laboratory' },
    { id: 2, code: 'C6', name: 'Computer Laboratory C6', type: 'laboratory' },
    { id: 3, code: 'C7', name: 'Computer Laboratory C7', type: 'laboratory' },
    { id: 4, code: 'N301', name: 'Computer Laboratory N301', type: 'laboratory' },
    { id: 5, code: 'OFFICE', name: 'Office', type: 'office' },
  ];
  const workstations = [];
  locations.filter((l) => l.type === 'laboratory').forEach((l) => {
    for (let n = 1; n <= 51; n++) {
      workstations.push({ id: Utilities.getUuid(), location_id: l.id, pc_number: n, is_instructor: false, label: 'PC-' + (n < 10 ? '0' : '') + n });
    }
    workstations.push({ id: Utilities.getUuid(), location_id: l.id, pc_number: null, is_instructor: true, label: 'Instructor' });
  });
  const names = [['CPU', true], ['AVR', true], ['Monitor', true], ['Keyboard', true], ['Mouse', true],
    ['Screwdriver', false], ['LAN Tester', false], ['Crimping Tool', false],
    ['Projector', false], ['Network Switch', false], ['Cable', false], ['Other', false]];
  const categories = names.map((c, i) => ({ id: i + 1, name: c[0], is_setup_part: c[1] }));
  db.table('locations').replaceAll(locations);
  db.table('workstations').replaceAll(workstations);
  db.table('categories').replaceAll(categories);
  console.log('Seeded ' + locations.length + ' locations, ' + workstations.length + ' workstations, ' + categories.length + ' categories.');
}

// =============================================================================
// Migration
// =============================================================================

/**
 * One-time copy of the Supabase database into the sheets.
 *
 * 1. Script Properties: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (Supabase → Project Settings →
 *    API → service_role). The service-role key stays on Google's server; it is never sent to the
 *    website. Delete it from Script Properties when the migration is verified.
 * 2. Run migrateFromSupabase(). It copies every table with its original IDs, then runs
 *    verifyMigration() and prints the report in the execution log.
 *
 * Re-running replaces the sheet contents again (no duplicates). It does not change Supabase.
 */

function migrateFromSupabase() {
  setup();
  const db = new Db();
  TABLE_ORDER.forEach((name) => {
    const rows = supabaseFetchAll_(name, '*').map((r) => normalizeRow_(name, r));
    db.table(name).replaceAll(rows);
    console.log('Copied ' + rows.length + ' rows into ' + name);
  });
  SpreadsheetApp.flush();
  return verifyMigration();
}

/**
 * Compares every sheet with Supabase: same number of rows, the exact same set of IDs,
 * no duplicate IDs, and every reference (item → category, history → item, …) resolves.
 */
function verifyMigration() {
  const db = new Db();
  const report = [];
  let ok = true;
  TABLE_ORDER.forEach((name) => {
    const sheetRows = db.table(name).all();
    const sheetIds = sheetRows.map((r) => String(r.id));
    const remoteIds = supabaseFetchAll_(name, 'id').map((r) => String(r.id));
    const sheetSet = new Set(sheetIds);
    const remoteSet = new Set(remoteIds);
    const duplicates = sheetIds.length - sheetSet.size;
    const missing = remoteIds.filter((id) => !sheetSet.has(id));
    const extra = sheetIds.filter((id) => !remoteSet.has(id));
    const good = duplicates === 0 && missing.length === 0 && extra.length === 0 && sheetIds.length === remoteIds.length;
    if (!good) ok = false;
    report.push(name + ': supabase ' + remoteIds.length + ', sheet ' + sheetIds.length +
      (duplicates ? ', DUPLICATE IDS ' + duplicates : '') +
      (missing.length ? ', MISSING ' + missing.slice(0, 5).join(' ') : '') +
      (extra.length ? ', EXTRA ' + extra.slice(0, 5).join(' ') : '') + (good ? '  OK' : '  PROBLEM'));
  });

  const broken = referenceProblems_(db);
  if (broken.length) { ok = false; report.push('Broken references:\n  ' + broken.slice(0, 20).join('\n  ')); }
  else report.push('References: all resolve  OK');
  report.push(ok ? 'MIGRATION VERIFIED' : 'MIGRATION HAS PROBLEMS — see above');
  console.log(report.join('\n'));
  return { ok: ok, report: report };
}

function referenceProblems_(db) {
  const out = [];
  const check = (table, col, target) => {
    db.table(table).all().forEach((r) => {
      if (r[col] !== null && !db.table(target).byId(r[col])) out.push(table + ' ' + r.id + '.' + col + ' → ' + r[col] + ' not in ' + target);
    });
  };
  check('workstations', 'location_id', 'locations');
  check('items', 'category_id', 'categories');
  check('items', 'location_id', 'locations');
  check('items', 'workstation_id', 'workstations');
  check('item_history', 'item_id', 'items');
  check('item_history', 'from_location_id', 'locations');
  check('item_history', 'to_location_id', 'locations');
  check('item_history', 'from_workstation_id', 'workstations');
  check('item_history', 'to_workstation_id', 'workstations');
  check('item_history', 'performed_by', 'profiles');
  check('missing_items', 'category_id', 'categories');
  check('missing_items', 'last_known_location_id', 'locations');
  check('missing_items', 'found_item_id', 'items');
  return out;
}

/** Timestamps → ISO UTC, so sorting by text matches sorting by time. */
function normalizeRow_(name, r) {
  const types = SCHEMA[name].types;
  const out = Object.assign({}, r);
  Object.keys(types).forEach((c) => {
    if (types[c] === 'ts' && out[c]) out[c] = new Date(out[c]).toISOString();
  });
  return out;
}

/** All rows of a Supabase table through its REST API, 1000 at a time, ordered by id. */
function supabaseFetchAll_(table, select) {
  const p = props_();
  if (!p.SUPABASE_URL || !p.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Script Properties first.');
  }
  const base = p.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/' + table;
  const headers = { apikey: p.SUPABASE_SERVICE_ROLE_KEY, Authorization: 'Bearer ' + p.SUPABASE_SERVICE_ROLE_KEY };
  const cols = select === '*' ? SCHEMA[table].cols.join(',') : select;
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const url = base + '?select=' + encodeURIComponent(cols) + '&order=id.asc&offset=' + offset + '&limit=1000';
    const res = UrlFetchApp.fetch(url, { headers: headers, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) {
      throw new Error('Supabase ' + table + ': HTTP ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
    }
    const rows = JSON.parse(res.getContentText());
    rows.forEach((r) => out.push(r));
    if (rows.length < 1000) return out;
  }
}

