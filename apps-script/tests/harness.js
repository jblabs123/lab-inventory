// Minimal in-memory fakes of the Google Apps Script services the backend uses,
// so the real .gs files can run under Node.
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const crypto = require('crypto')

class FakeRange {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }) }
  getValues() {
    const out = []
    for (let i = 0; i < this.nr; i++) {
      const row = []
      for (let j = 0; j < this.nc; j++) {
        const v = (this.sheet.data[this.r - 1 + i] || [])[this.c - 1 + j]
        row.push(v === undefined ? '' : v)
      }
      out.push(row)
    }
    return out
  }
  setValues(vals) {
    if (vals.length !== this.nr || vals[0].length !== this.nc) throw new Error('setValues size mismatch')
    if (this.r - 1 + this.nr > this.sheet.maxRows) throw new Error('Range out of bounds')
    for (let i = 0; i < this.nr; i++) {
      const rr = this.r - 1 + i
      this.sheet.data[rr] = this.sheet.data[rr] || []
      for (let j = 0; j < this.nc; j++) {
        const v = vals[i][j]
        if (typeof v !== 'string') throw new Error('non-string written: ' + typeof v)
        this.sheet.data[rr][this.c - 1 + j] = v
      }
    }
    this.sheet.writes++
    return this
  }
  setNumberFormat() { return this }
  setFontWeight() { return this }
  clearContent() {
    for (let i = 0; i < this.nr; i++) { const rr = this.r - 1 + i; if (this.sheet.data[rr]) this.sheet.data[rr] = [] }
    return this
  }
}
class FakeSheet {
  constructor(name) { this.name = name; this.data = []; this.maxRows = 1000; this.writes = 0 }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some((v) => v !== '' && v !== undefined)) return i + 1
    return 0
  }
  getMaxRows() { return this.maxRows }
  getMaxColumns() { return 26 }
  insertRowsAfter(_, n) { this.maxRows += n }
  getRange(r, c, nr = 1, nc = 1) { return new FakeRange(this, r, c, nr, nc) }
  setFrozenRows() {}
}
class FakeBook {
  constructor() { this.sheets = new Map() }
  getSheetByName(n) { return this.sheets.get(n) || null }
  insertSheet(n) { const s = new FakeSheet(n); this.sheets.set(n, s); return s }
  getSheets() { return [...this.sheets.values()] }
  deleteSheet(s) { this.sheets.delete(s.name) }
}

function load({ users }) {
  const book = new FakeBook()
  const cache = new Map()
  let uuid = 0
  const fetchLog = []
  const sandbox = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => book, openById: () => book, flush: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperties: () => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon' }) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) || null, put: (k, v) => cache.set(k, v) }) },
    Session: { getScriptTimeZone: () => 'Asia/Singapore' },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this } }) },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchLog.push(url)
        const tok = opts.headers.Authorization.slice(7)
        const u = users[tok]
        return { getResponseCode: () => (u ? 200 : 401), getContentText: () => JSON.stringify(u || {}) }
      },
    },
    Utilities: {
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (_, s) => [...crypto.createHash('sha256').update(s).digest()],
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64url'),
      base64DecodeWebSafe: (s) => [...Buffer.from(s, 'base64url')],
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') }),
      formatDate: (d, tz, fmt) => {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
          .formatToParts(d).map((x) => [x.type, x.value]))
        const mm = String(new Date(d.toLocaleString('en-US', { timeZone: tz })).getMonth() + 1)
        const map = {
          'yyyy-MM-dd': `${p.year}-${mm.padStart(2, '0')}-${p.day.padStart(2, '0')}`,
          'MMM d, yyyy': `${p.month.slice(0, 3)} ${p.day}, ${p.year}`,
          'MMMM d, yyyy': `${p.month} ${p.day}, ${p.year}`,
          'MM/dd/yyyy': `${mm.padStart(2, '0')}/${p.day.padStart(2, '0')}/${p.year}`,
          'M/d/yyyy': `${mm}/${p.day}/${p.year}`,
          'h:mm a': `${p.hour}:${p.minute} ${p.dayPeriod}`,
        }
        return map[fmt]
      },
    },
  }
  vm.createContext(sandbox)
  const dir = path.resolve(__dirname, process.env.GAS_DIR || '..')
  // load in reverse-alphabetical order on purpose: proves no file depends on load order
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.gs')).sort().reverse()) {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), sandbox, { filename: f })
  }
  const call = (token, action, params) => {
    const out = sandbox.doPost({ postData: { contents: JSON.stringify({ action, token, params }) } })
    return JSON.parse(out.text)
  }
  return { sandbox, book, call, fetchLog }
}
module.exports = { load }
