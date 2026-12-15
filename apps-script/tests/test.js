const assert = require('assert/strict')
const { load } = require('./harness')

const jwt = (sub) => ['h', Buffer.from(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url'), 's'].join('.')
const A = jwt('a'); const B = jwt('b')
const users = {
  [A]: { id: 'user-a', email: 'a@example.test', user_metadata: { full_name: 'Ana Reyes' } },
  [B]: { id: 'user-b', email: 'b@example.test', user_metadata: {} },
}
const { sandbox, book, call, fetchLog } = load({ users })
let passed = 0
const t = (name, fn) => { fn(); passed++; console.log('ok -', name) }
const ok = (r) => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data }
const err = (r, code) => { assert.equal(r.ok, false, 'expected error'); if (code) assert.equal(r.error.code, code, r.error.message); return r.error }

sandbox.seedDefaults()

t('rejects missing / bad token', () => {
  err(call(null, 'ref', {}), 'unauthorized')
  err(call('nope', 'ref', {}), 'unauthorized')
  err(call(A, 'does.not.exist', {}), 'bad_action')
})
t('token check is cached', () => {
  const before = fetchLog.length
  ok(call(A, 'ref', {})); ok(call(A, 'ref', {}))
  assert.equal(fetchLog.length - before, 1)
})
t('me creates profile; profile.update', () => {
  assert.equal(ok(call(A, 'me', {})).full_name, 'Ana Reyes')
  assert.equal(ok(call(B, 'me', {})).full_name, 'b@example.test')
  ok(call(B, 'profile.update', { full_name: 'Ben Cruz' }))
  assert.equal(ok(call(B, 'me', {})).full_name, 'Ben Cruz')
  assert.equal(book.getSheetByName('profiles').getLastRow(), 3)
})
const ref = ok(call(A, 'ref', {}))
const loc = (c) => ref.locations.find((l) => l.code === c)
const cat = (n) => ref.categories.find((c) => c.name === n)
t('ref data', () => {
  assert.equal(ref.locations.length, 5)
  assert.equal(ref.categories[0].is_setup_part, true)
  assert.equal(typeof ref.locations[0].id, 'number')
})
t('category.create + duplicate', () => {
  const c = ok(call(A, 'category.create', { name: 'UPS' }))
  assert.equal(c.id, 13)
  err(call(A, 'category.create', { name: ' ups ' }), 'duplicate')
})

const parts = ok(call(A, 'lab.parts', { lab: 'C6' }))
const pc = (label) => parts.find((p) => p.label === label).workstation_id
t('lab.parts = 52 PCs x 5 parts', () => {
  assert.equal(parts.length, 52 * 5)
  assert.ok(parts.every((p) => p.item_id === null))
})

let mouse1
t('install part (encode) writes history', () => {
  const r = ok(call(A, 'items.create', { item: { category_id: cat('Mouse').id, brand: 'A4Tech', serial_no: 'ms-001', status: 'in_use', quantity: 1, workstation_id: pc('PC-01'), location_id: loc('C6').id } }))
  mouse1 = r.id
  const i = ok(call(A, 'items.get', { id: mouse1 }))
  assert.equal(i.serial_key, 'MS001'); assert.equal(i.location.code, 'C6'); assert.equal(i.workstation.label, 'PC-01')
  const h = ok(call(A, 'history.list', { item_id: mouse1 }))
  assert.equal(h.total, 1); assert.equal(h.rows[0].action, 'installed'); assert.equal(h.rows[0].by.full_name, 'Ana Reyes')
})
t('validation: duplicate serial (normalized), one part per PC, in_use rule, qty rule', () => {
  const e = err(call(A, 'items.create', { item: { category_id: cat('Mouse').id, serial_no: 'MS 001', status: 'good', quantity: 1, location_id: loc('OFFICE').id } }), 'duplicate')
  assert.match(e.message, /already in C6 – PC-01/)
  err(call(A, 'items.create', { item: { category_id: cat('Mouse').id, serial_no: 'X9', status: 'in_use', workstation_id: pc('PC-01'), location_id: loc('C6').id } }), 'duplicate')
  err(call(A, 'items.create', { item: { category_id: cat('Mouse').id, status: 'in_use', location_id: loc('OFFICE').id } }), 'invalid')
  err(call(A, 'items.create', { item: { category_id: cat('Cable').id, serial_no: 'C1', quantity: 5, status: 'good', location_id: loc('OFFICE').id } }), 'invalid')
  err(call(A, 'items.create', { item: { category_id: 999, status: 'good', location_id: loc('OFFICE').id } }), 'invalid')
})

// stock: 25 items
for (let n = 1; n <= 23; n++) {
  ok(call(B, 'items.create', { item: { category_id: cat(n % 2 ? 'Mouse' : 'Keyboard').id, brand: n % 3 ? 'Logitech' : 'A4Tech', model: 'M' + n, serial_no: 'SP-' + String(n).padStart(3, '0'), status: n % 5 === 0 ? 'defective' : 'good', quantity: 1, location_id: loc('OFFICE').id } }))
}
const bulk = ok(call(B, 'items.create', { item: { category_id: cat('Mouse').id, brand: 'Generic', model: 'Bulk', status: 'good', quantity: 4, location_id: loc('OFFICE').id } })).id
ok(call(B, 'items.create', { item: { category_id: cat('Cable').id, description: '5 m Cat6', status: 'good', quantity: 20, location_id: loc('OFFICE').id } }))

t('items.stock pagination', () => {
  const p1 = ok(call(A, 'items.stock', { page: 1, pageSize: 10 }))
  assert.equal(p1.total, 25); assert.equal(p1.rows.length, 10); assert.equal(p1.pages, 3)
  const p3 = ok(call(A, 'items.stock', { page: 3, pageSize: 10 }))
  assert.equal(p3.rows.length, 5)
  const past = ok(call(A, 'items.stock', { page: 99, pageSize: 10 }))
  assert.equal(past.page, 3)
  const ids = new Set([...p1.rows, ...ok(call(A, 'items.stock', { page: 2 })).rows, ...p3.rows].map((r) => r.id))
  assert.equal(ids.size, 25)
})
t('items.stock filters, search, sort', () => {
  assert.equal(ok(call(A, 'items.stock', { status: 'defective' })).total, 4)
  assert.equal(ok(call(A, 'items.stock', { category_id: cat('Keyboard').id })).total, 11)
  assert.equal(ok(call(A, 'items.stock', { search: 'logitech m1' })).total, ok(call(A, 'items.stock', { search: 'logitech m1', pageSize: 100 })).rows.length)
  const s = ok(call(A, 'items.stock', { search: 'cat6' })); assert.equal(s.total, 1)
  const asc = ok(call(A, 'items.stock', { sort: { id: 'quantity', desc: true } })); assert.equal(asc.rows[0].quantity, 20)
  const ser = ok(call(A, 'items.stock', { sort: { id: 'serial_no', desc: false }, pageSize: 100 })).rows.filter((r) => r.serial_no).map((r) => r.serial_no)
  assert.deepEqual(ser, [...ser].sort())
  assert.equal(ok(call(A, 'items.stock', { search: 'zzzz' })).total, 0)
  assert.equal(ok(call(A, 'items.stock', { search: 'zzzz' })).page, 1)
})
t('edit stock item: status change logged; remarks-only edit not logged', () => {
  const it = ok(call(A, 'items.stock', { search: 'SP-002' })).rows[0]
  ok(call(A, 'items.update', { id: it.id, patch: { status: 'defective' } }))
  ok(call(A, 'items.update', { id: it.id, patch: { remarks: 'scratched' } }))
  const h = ok(call(A, 'history.list', { item_id: it.id }))
  assert.equal(h.total, 2); assert.equal(h.rows[0].action, 'status_changed')
  assert.equal(ok(call(A, 'items.get', { id: it.id })).remarks, 'scratched')
})

t('replace: encode new', () => {
  const r = ok(call(A, 'items.replace', { old_item_id: mouse1, old_item_status: 'defective', new_item: { brand: 'HP', serial_no: 'NEW-1' }, remarks: 'left click broken' }))
  const old = ok(call(A, 'items.get', { id: mouse1 }))
  assert.equal(old.workstation_id, null); assert.equal(old.status, 'defective'); assert.equal(old.location.code, 'OFFICE')
  const neu = ok(call(A, 'items.get', { id: r.id }))
  assert.equal(neu.workstation.label, 'PC-01'); assert.equal(neu.status, 'in_use')
  const h = ok(call(A, 'history.list', { item_id: mouse1 }))
  assert.equal(h.rows[0].action, 'replaced_out'); assert.equal(h.rows[0].remarks, 'left click broken')
})
t('replace: rejected replace changes nothing', () => {
  const cur = ok(call(A, 'items.byWorkstation', { workstation_id: pc('PC-01') }))[0]
  const histBefore = book.getSheetByName('item_history').getLastRow()
  err(call(A, 'items.replace', { old_item_id: cur.id, old_item_status: 'good', new_item: { serial_no: 'sp-001' } }), 'duplicate')
  err(call(A, 'items.replace', { old_item_id: cur.id, old_item_status: 'in_use', new_item: { brand: 'x' } }), 'invalid')
  assert.equal(ok(call(A, 'items.get', { id: cur.id })).workstation_id, pc('PC-01'))
  assert.equal(book.getSheetByName('item_history').getLastRow(), histBefore)
})
t('replace: from bulk stock takes 1', () => {
  const cur = ok(call(A, 'items.byWorkstation', { workstation_id: pc('PC-01') }))[0]
  const spares = ok(call(A, 'items.spares', { category_id: cat('Mouse').id }))
  assert.ok(spares.some((s) => s.id === bulk)); assert.ok(spares.every((s) => s.status === 'good' && !s.workstation_id))
  const r = ok(call(A, 'items.replace', { old_item_id: cur.id, old_item_status: 'good', new_item_id: bulk }))
  assert.equal(ok(call(A, 'items.get', { id: bulk })).quantity, 3)
  assert.equal(ok(call(A, 'items.get', { id: r.id })).workstation.label, 'PC-01')
  assert.equal(ok(call(A, 'history.list', { item_id: bulk })).rows[0].action, 'taken_from_stock')
})
t('replace: from serialized stock moves the item', () => {
  const cur = ok(call(A, 'items.byWorkstation', { workstation_id: pc('PC-01') }))[0]
  const spare = ok(call(A, 'items.stock', { search: 'SP-001' })).rows[0]
  const r = ok(call(A, 'items.replace', { old_item_id: cur.id, old_item_status: 'returned', new_item_id: spare.id }))
  assert.equal(r.id, spare.id)
  const s = ok(call(A, 'items.get', { id: spare.id }))
  assert.equal(s.location.code, 'C6'); assert.equal(s.status, 'in_use')
})

t('dashboard counts', () => {
  const d = ok(call(A, 'dashboard.counts', {}))
  assert.equal(d.inUse, 1); assert.equal(d.perLab.C6, 1); assert.equal(d.perLab.C5, 0)
  assert.equal(d.good + d.defective + d.returned + d.inUse, 28)
})

t('missing items: create, duplicate, suggested match, confirm found', () => {
  ok(call(A, 'missing.create', { record: { serial_no: 'sp 001', last_known_location_id: loc('C5').id, last_known_pc: 'PC-09', inventory_year: 2025, category_id: cat('Mouse').id } }))
  ok(call(A, 'missing.create', { record: { property_tag: 'PT-777', inventory_year: 2025 } }))
  err(call(A, 'missing.create', { record: { serial_no: 'SP-001', inventory_year: 2025 } }), 'duplicate')
  err(call(A, 'missing.create', { record: { brand: 'x', inventory_year: 2025 } }), 'invalid')
  const l = ok(call(A, 'missing.list', { filter: 'suggested' }))
  assert.deepEqual(l.counts, { open: 2, suggested: 1, found: 0, all: 2 })
  assert.equal(l.rows[0].suggested_remark, 'Found in C6 – PC-01'); assert.equal(l.rows[0].matched_by, 'serial number')
  const s = ok(call(A, 'items.search', { q: 'sp-001' }))
  assert.equal(s.rows[0].serial_no, 'SP-001'); assert.ok(s.missing[s.rows[0].id])
  ok(call(A, 'missing.confirmFound', { id: l.rows[0].id }))
  const after = ok(call(A, 'missing.list', { filter: 'found' }))
  assert.equal(after.total, 1); assert.equal(after.rows[0].remarks, 'Found in C6 – PC-01')
  err(call(A, 'missing.confirmFound', { id: l.rows[0].id }), 'invalid')
  const open = ok(call(A, 'missing.list', { filter: 'open' })).rows[0]
  ok(call(A, 'missing.update', { id: open.id, record: { property_tag: 'PT-778', inventory_year: 2024 } }))
  assert.equal(ok(call(A, 'missing.list', { filter: 'open', search: 'pt-778' })).total, 1)
})
t('create returns missing notice', () => {
  const r = ok(call(A, 'items.create', { item: { category_id: cat('Other').id, property_tag: 'pt778', status: 'good', quantity: 1, location_id: loc('OFFICE').id } }))
  assert.match(r.notice, /listed as missing/)
})

t('items.search pagination + exact first', () => {
  const s = ok(call(A, 'items.search', { q: 'SP-0', pageSize: 10 }))
  assert.equal(s.total, 23); assert.equal(s.rows.length, 10)
  const e = ok(call(A, 'items.search', { q: 'SP-010' }))
  assert.equal(e.rows[0].serial_no, 'SP-010')
  assert.equal(ok(call(A, 'items.search', { q: 'x' })).total, 0)
})

t('history search across all records', () => {
  const all = ok(call(A, 'history.list', { pageSize: 10 }))
  assert.ok(all.total > 30); assert.equal(all.rows.length, 10)
  for (let i = 1; i < all.rows.length; i++) assert.ok(all.rows[i - 1].performed_at >= all.rows[i].performed_at)
  const byUser = ok(call(A, 'history.list', { search: 'ben cruz', pageSize: 100 }))
  assert.equal(byUser.total, 25)
  assert.ok(byUser.rows.every((r) => r.by.full_name === 'Ben Cruz'))
  assert.equal(ok(call(A, 'history.list', { search: 'left click' })).total >= 1, true)
  assert.ok(ok(call(A, 'history.list', { search: 'C6 PC-01' })).total >= 5)
  assert.ok(ok(call(A, 'history.list', { search: 'replaced' })).total >= 6)
  assert.equal(ok(call(A, 'history.list', { action: 'taken_from_stock' })).total, 1)
  assert.equal(ok(call(A, 'history.list', { search: mouse1.slice(-6) })).total, ok(call(A, 'history.list', { item_id: mouse1 })).total)
  const today = sandbox.Utilities.formatDate(new Date(), 'Asia/Singapore', 'yyyy-MM-dd')
  assert.equal(ok(call(A, 'history.list', { search: today })).total, all.total)
  const mon = sandbox.Utilities.formatDate(new Date(), 'Asia/Singapore', 'MMM d, yyyy')
  assert.equal(ok(call(A, 'history.list', { search: mon })).total, all.total)
  const none = ok(call(A, 'history.list', { search: 'no such thing' })); assert.equal(none.total, 0); assert.equal(none.rows.length, 0)
  const p2 = ok(call(A, 'history.list', { search: 'ben cruz', page: 3, pageSize: 10 }))
  assert.equal(p2.rows.length, 5); assert.equal(p2.page, 3)
})

t('sheet stores text only; leading zeros kept; no _row leak', () => {
  ok(call(A, 'items.create', { item: { category_id: cat('Other').id, serial_no: '000123', status: 'good', quantity: 1, location_id: loc('OFFICE').id } }))
  const r = ok(call(A, 'items.search', { q: '000123' })).rows[0]
  assert.equal(r.serial_no, '000123'); assert.equal(r._row, undefined)
  const ids = book.getSheetByName('item_history').data.slice(1).map((x) => x[0])
  assert.equal(new Set(ids).size, ids.length)
})

t('migration normalizer + reference check on current data', () => {
  assert.equal(sandbox.normalizeRow_('items', { created_at: '2026-12-13T00:16:12.345678+00:00' }).created_at, '2026-12-13T00:16:12.345Z')
  assert.equal(sandbox.referenceProblems_(require('vm').runInContext('new Db()', sandbox)).length, 0)
})

console.log(`\n${passed} tests passed`)
