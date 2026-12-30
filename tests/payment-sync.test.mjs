import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = new Map();
function moduleUrl(file) {
  if (cache.has(file)) return cache.get(file);
  let source = readFileSync(file, 'utf8');
  if (file === resolve(root, 'lib/server.ts')) source = `
    export const db=()=>globalThis.__paymentSyncDb;
    export const bucket=()=>({delete:async ids=>globalThis.__paymentSyncDb.deleted.push(...[ids].flat())});
    export const sameOrigin=()=>{};
    export const failure=e=>Response.json({error:e.message},{status:400});`;
  if (file === resolve(root, 'lib/auth.ts')) source = `
    export const requireUser=async()=>({id:'user',name:'Teste'});
    export const audit=async()=>{};`;
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText.replace(/from\s+['"]([^'"]+)['"]/g, (_, specifier) => {
    const path = specifier.startsWith('@/') ? resolve(root, specifier.slice(2)) : resolve(dirname(file), specifier);
    return 'from ' + JSON.stringify(moduleUrl(path.endsWith('.mjs') ? path : path + '.ts'));
  });
  const url = 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
  cache.set(file, url);
  return url;
}

const importer = await import(moduleUrl(resolve(root, 'app/api/import/route.ts')));
const board = await import(moduleUrl(resolve(root, 'app/api/board/route.ts')));
const payments = await import(moduleUrl(resolve(root, 'app/api/payment-history/route.ts')));
const migrations = readdirSync(resolve(root, 'drizzle')).filter(f => /^000\d_.*\.sql$/.test(f)).sort();
const migration = file => readFileSync(resolve(root, 'drizzle', file), 'utf8');
function setup(t, beforeHistory) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => { sql.close(); delete globalThis.__paymentSyncDb; });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T12:00:00Z') });
  sql.exec('PRAGMA foreign_keys=ON');
  for (const file of migrations) {
    if (file.startsWith('0009_')) beforeHistory?.(sql);
    sql.exec(migration(file));
  }
  sql.exec(`INSERT INTO users(id,name,login,password_hash,created_at,updated_at)
    VALUES('user','Teste','teste','unused','2026-12-01','2026-12-01');
    INSERT INTO customers(id,tax_id,name,payer_name,phone,payer_contact,delivery_address,created_at,updated_at)
    VALUES('c','123','Cliente','Teste','','','','2026-12-01','2026-12-01')`);
  const db = globalThis.__paymentSyncDb = {
    deleted: [],
    prepare(query) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        all: () => ({ results: sql.prepare(query).all(...args) }),
        first: () => sql.prepare(query).get(...args) ?? null,
        run() {
          const results = sql.prepare(query).all(...args);
          return { results, meta: { changes: sql.prepare('SELECT changes() AS n').get().n } };
        },
      };
    },
    async batch(operations) {
      const before = this.beforeBatch;
      delete this.beforeBatch;
      if (before) await before();
      sql.exec('BEGIN');
      try {
        const results = operations.map(op => op.run());
        sql.exec('COMMIT');
        return results;
      } catch (e) { sql.exec('ROLLBACK'); throw e; }
    },
  };
  return {
    sql, db,
    at: time => t.mock.timers.setTime(Date.parse(time)),
    history: doc => sql.prepare('SELECT * FROM payment_history WHERE document=?').get(doc),
    card: doc => sql.prepare('SELECT * FROM cards WHERE document=?').get(doc),
  };
}

const row = (document, extra = {}) => ({
  document, customer: 'Cliente', customer_id: 'c', issue_date: '2026-12-01', due: '2026-12-20',
  amount: 12300, balance_display: '123,00', charge_type: 'PIX', seller: '', ...extra,
});
const post = (api, body) => api.POST(new Request('https://test/api', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}));
async function success(response) {
  const r = await response;
  const result = await r.json();
  assert.equal(r.status, 200, JSON.stringify(result));
  return result;
}
const send = (rows, extra = {}) => post(importer, { rows, presentDocuments: rows.map(r => r.document), ...extra });
const sync = (rows, extra) => success(send(rows, extra));
const edit = body => success(post(board, body));
const dates = h => [h.status, h.last_seen_on, h.closed_on, h.paid_on];

test('initial migration only seeds observed open titles, without inventing past payments', t => {
  const { sql, history } = setup(t, db => db.exec(`
    INSERT INTO audit_events(id,user_name,action,entity_type,details,occurred_at)
      VALUES('log','Teste','import_titles','card','','2026-12-21T02:00:00Z');
    INSERT INTO cards(id,title,document,due,created,paid,archived_at) VALUES
      ('1','A','A','2026-12-10','2026-12-01',0,NULL),
      ('2','B','B','2026-12-10','2026-12-01',1,NULL),
      ('3','C','C','2026-12-10','2026-12-01',0,'2026-12-10'),
      ('4','D','D','2026-12-10','2026-12-21T15:00:00Z',0,NULL)`));
  sql.exec(migration('0009_payment_history.sql'));
  assert.deepEqual(dates(history('A')), ['open', '2026-12-20', null, null]);
  assert.deepEqual(dates(history('D')), ['open', null, null, null]);
  assert.equal(history('B'), undefined);
  assert.equal(history('C'), undefined);
});

test('calendar dates use São Paulo, due changes follow the installment and reappearance removes the prior estimate', async t => {
  const { at, history, card, sql } = setup(t);
  const first = row('501-1'), second = row('501-2');
  await sync([first, second]);
  at('2026-12-22T02:55:00Z'); // Still the 21st in São Paulo.
  const amended = { ...first, due: '2026-12-19', amount: 8900, customer_id: null, issue_date: null };
  await sync([amended, second]);
  assert.deepEqual(dates(history(first.document)), ['open', '2026-12-21', null, null]);
  at('2026-12-22T03:05:00Z');
  await sync([second]);
  const closed = history(first.document);
  assert.equal(card(first.document), undefined);
  assert.deepEqual(dates(closed), ['estimated', '2026-12-21', '2026-12-22', '2026-12-22']);
  assert.deepEqual([closed.customer_id, closed.due, closed.issue_date, closed.amount], ['c', '2026-12-19', '2026-12-01', 8900]);
  await sync([second]);
  assert.deepEqual(history(first.document), closed);
  await sync([first, second]);
  assert.deepEqual(dates(history(first.document)), ['open', '2026-12-22', null, null]);
  await sync([second]);
  assert.deepEqual(dates(history(first.document)), ['estimated', '2026-12-22', '2026-12-22', '2026-12-22']);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM payment_history').get().n, 2);
});

test('a skipped day leaves missing titles pending, while observed titles may close normally the following day', async t => {
  const { at, history } = setup(t);
  const a = row('A'), b = row('B'), c = row('C');
  await sync([a,b,c]);
  at('2026-12-23T12:00:00Z');
  const skipped = await sync([b,c], { expectedAbsent: ['A'] });
  assert.deepEqual([skipped.removed, skipped.pending], [1,1]);
  assert.deepEqual(dates(history('A')), ['pending', '2026-12-21', '2026-12-23', null]);
  at('2026-12-24T12:00:00Z');
  const consecutive = await sync([c]);
  assert.deepEqual([consecutive.removed, consecutive.pending], [1,0]);
  assert.deepEqual(dates(history('A')), ['pending', '2026-12-21', '2026-12-23', null]);
  assert.deepEqual(dates(history('B')), ['estimated', '2026-12-23', '2026-12-24', '2026-12-24']);
  const detail = () => success(payments.GET(new Request('https://test/api/payment-history?customer=c:c')));
  const pending = await detail();
  assert.equal(pending.rows.find(r => r.document === 'A').days, null);
  assert.equal(pending.summary.averageDays, 4); // Only B counts, from Sunday the 20th to Thursday the 24th.
  await success(post(payments, {
    customer: 'c:c', document: 'A', updated_at: history('A').updated_at,
    action: 'confirm', paid_on: '2026-12-22',
  }));
  const reviewed = await detail();
  assert.equal(reviewed.summary.averageDays, 3); // A took 2 days and B took 4.
  assert.equal(reviewed.summary.pending, 0);
  assert.deepEqual(dates(history('A')), ['confirmed', '2026-12-21', '2026-12-23', '2026-12-22']);
});

test('Friday and Monday are consecutive observations, but missing a weekday still requires review', async t => {
  const { at, history } = setup(t);
  const a = row('A', {due:'2027-01-08'}), b = row('B', {due:'2027-01-09'}), c = row('C');
  at('2027-01-08T13:00:00Z'); // Friday
  await sync([a,b,c]);
  at('2027-01-11T13:00:00Z'); // Monday
  assert.equal((await sync([c], { presentDocuments: ['B','C'] })).pending, 0);
  assert.deepEqual(dates(history('A')), ['estimated','2027-01-08','2027-01-11','2027-01-11']);
  const detail = await success(payments.GET(new Request('https://test/api/payment-history?customer=c:c')));
  assert.equal(detail.summary.averageDays, 3); // Consecutive imports, but three calendar days elapsed.
  at('2027-01-12T13:00:00Z'); // B was not valid in the Monday report.
  assert.equal((await sync([c])).pending, 1);
  assert.deepEqual(dates(history('B')), ['pending','2027-01-08','2027-01-12',null]);
});

test('an extra weekend CSV preserves its date and never hides a skipped Friday', async t => {
  const { at, history } = setup(t);
  const a = row('A'), b = row('B'), c = row('C');
  at('2027-01-07T13:00:00Z'); // Thursday
  await sync([a,b,c]);
  at('2027-01-09T13:00:00Z'); // Saturday
  assert.equal((await sync([b,c])).pending, 1);
  assert.deepEqual(dates(history('A')), ['pending','2027-01-07','2027-01-09',null]);
  at('2027-01-10T13:00:00Z'); // Sunday
  assert.equal((await sync([c])).pending, 0);
  assert.deepEqual(dates(history('B')), ['estimated','2027-01-09','2027-01-10','2027-01-10']);
  at('2027-01-11T13:00:00Z');
  assert.equal((await sync([row('D')])).pending, 0);
  assert.deepEqual(dates(history('C')), ['estimated','2027-01-10','2027-01-11','2027-01-11']);
});

test('manual payment, reopening and deletion stay distinct and tasks never enter the ledger', async t => {
  const { at, card, history, sql } = setup(t);
  await sync([row('A'),row('B'),row('C')]);
  at('2026-12-24T13:00:00Z');
  const id = card('A').id;
  await edit({ action: 'paid', id, paid: 1 });
  assert.deepEqual(dates(history('A')), ['confirmed', '2026-12-21', '2026-12-24', '2026-12-24']);
  await edit({ action: 'paid', id, paid: 0 });
  assert.deepEqual(dates(history('A')), ['open', null, null, null]);
  await edit({ action: 'delete', id });
  assert.equal(history('A').status, 'excluded');
  await edit({ action: 'paid', id: card('B').id, paid: 1 });
  const task = await edit({ action: 'save', card: { title: 'Ligar', kind: 'task', notes: '', due: '2026-12-22', amount: 0 } });
  await edit({ action: 'paid', id: task.id, paid: 1 });
  await edit({ action: 'delete_all_titles' });
  assert.equal(history('B').status, 'confirmed');
  assert.equal(history('C').status, 'excluded');
  assert.equal(history('C').paid_on, null);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM payment_history').get().n, 3);
});

test('a stale preview or a failing history write cannot remove a title or record a false payment', async t => {
  const { sql, history, card, at } = setup(t);
  const a = row('A'), b = row('B');
  await sync([a,b]);
  at('2026-12-22T12:00:00Z');
  assert.equal((await send([b], { expectedAbsent: [] })).ok, false);
  assert.ok(card('A'));
  sql.exec(`CREATE TRIGGER simulate_failure BEFORE UPDATE OF status ON payment_history
    WHEN NEW.status='estimated' BEGIN SELECT RAISE(ABORT, 'Simulated failure'); END`);
  assert.equal((await send([b])).ok, false);
  assert.ok(card('A'));
  assert.deepEqual(dates(history('B')), ['open', '2026-12-21', null, null]);
  assert.deepEqual(dates(history('A')), ['open', '2026-12-21', null, null]);
  sql.exec('DROP TRIGGER simulate_failure');
  at('2026-12-23T12:00:00Z');
  await sync([b]);
  assert.deepEqual(dates(history('A')), ['pending', '2026-12-21', '2026-12-23', null]);
});

test('large imports keep every installment and invalid lines cannot produce an artificial observation', async t => {
  const { at, sql, history, card } = setup(t);
  const rows = Array.from({ length: 601 }, (_, i) => row('D-' + i, { customer_id: i ? 'c' : null }));
  assert.equal((await sync(rows)).created, rows.length);
  at('2026-12-22T12:00:00Z');
  // D-0 was in the file but not among its valid rows. Leave its original snapshot intact.
  const retained = rows.slice(1, 301).map(r => ({ ...r, due: '2026-12-25' }));
  const result = await sync(retained, { presentDocuments: rows.slice(0,301).map(r => r.document) });
  assert.deepEqual([result.updated, result.removed, result.pending], [300,300,0]);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM cards').get().n, 301);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM payment_history').get().n, 601);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM payment_history WHERE status='estimated'").get().n, 300);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM title_events WHERE event_type='report_updated'").get().n, 300);
  assert.equal(history('D-300').due, '2026-12-25');
  assert.equal(card('D-0').customer_id, null);
  assert.deepEqual(dates(history('D-0')), ['open', '2026-12-21', null, null]);
  at('2026-12-23T12:00:00Z');
  assert.equal((await sync(retained)).pending, 1);
  assert.deepEqual(dates(history('D-0')), ['pending', '2026-12-21', '2026-12-23', null]);
  assert.equal(history('D-0').customer, 'Cliente');
});

test('a concurrent manual settlement keeps its date, event and attachments while the other closure succeeds', async t => {
  const { sql, db, card, history, at } = setup(t);
  await sync([row('A'), row('B'), row('C')]);
  const keep = card('A').id, remove = card('C').id;
  sql.prepare(`INSERT INTO files(id,card_id,name,size) VALUES('keep',?,'keep.pdf',10),('remove',?,'remove.pdf',10)`).run(keep, remove);
  at('2026-12-22T12:00:00Z');
  // Another session marks A as paid after import's read and before its transaction.
  db.beforeBatch = () => edit({ action: 'paid', id: keep, paid: 1 });
  const result = await sync([row('B')]);
  assert.equal(result.removed, 1);
  assert.equal(result.pending, 0);
  assert.equal(card('A').paid, 1);
  assert.deepEqual(dates(history('A')), ['confirmed', '2026-12-21', '2026-12-22', '2026-12-22']);
  assert.equal(sql.prepare('SELECT event_type FROM title_events WHERE card_id=?').get(keep).event_type, 'payment_confirmed');
  assert.equal(sql.prepare('SELECT id FROM files WHERE card_id=?').get(keep).id, 'keep');
  assert.equal(card('C'), undefined);
  assert.equal(history('C').status, 'estimated');
  assert.deepEqual(db.deleted, ['remove']);
});

test('manual edits do not manufacture CSV observations and renaming never fabricates a settlement', async t => {
  const { at, history } = setup(t);
  const manual = { document: 'X', title: 'X', amount: 7200, due: '2026-12-21', customer_id: 'c', kind: 'title', notes: '' };
  const { id } = await edit({ action: 'save', card: manual });
  assert.deepEqual(dates(history('X')), ['open', null, null, null]);
  await edit({ action: 'save', card: { ...manual, id, document: 'Y', due: '2026-12-24' } });
  assert.deepEqual(dates(history('X')), ['excluded', null, '2026-12-21', null]);
  assert.equal(history('Y').due, '2026-12-24');
  at('2026-12-22T12:00:00Z');
  await sync([row('Z')]);
  assert.deepEqual(dates(history('Y')), ['pending', null, '2026-12-22', null]);
});

test('manual titles accept an optional issue date, including completion after creation', async t => {
  const { card, history } = setup(t);
  const manual = { document:'A', title:'A', amount:7200, due:'2026-12-21', customer_id:'c', kind:'title', notes:'' };
  await edit({ action:'save', card:{ ...manual, issue_date:manual.due } });
  assert.equal(card('A').issue_date, manual.due);
  assert.equal(history('A').issue_date, manual.due);
  const { id } = await edit({ action:'save', card:{ ...manual, document:'B', issue_date:'' } });
  assert.equal(card('B').issue_date, null);
  const update = { ...manual, id, document:'B' };
  await edit({ action:'save', card:{ ...update, issue_date:'2024-02-29' } });
  await edit({ action:'save', card:{ ...update, notes:'Ligar' } });
  assert.equal(card('B').issue_date, '2024-02-29');
  assert.equal(history('B').issue_date, '2024-02-29');
  assert.deepEqual(dates(history('B')), ['open', null, null, null]);
  assert.equal((await post(board,{ action:'save', card:{ ...update, document:'A' } })).status, 400);
});

test('manual issue dates reject invalid days and dates after maturity without changing the ledger', async t => {
  const { card, history } = setup(t);
  const manual = { document:'A', title:'A', amount:7200, due:'2026-12-21', customer_id:'c', kind:'title', notes:'' };
  for (const issue_date of ['2026-02-29', '2026-12-22', '01/12/2026', ['2026-12-01']]) {
    const response = await post(board,{ action:'save', card:{ ...manual, issue_date } });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /emissão/);
  }
  assert.equal(card('A'), undefined);
  assert.equal(history('A'), undefined);
});

test('a manual save cannot replace an imported issue date, even across a concurrent CSV update', async t => {
  const { db, card, history } = setup(t);
  await sync([row('A',{issue_date:null})]);
  const stale = card('A');
  db.beforeBatch = () => sync([row('A')]);
  await edit({ action:'save', card:{ ...stale, issue_date:'2026-11-11' } });
  assert.equal(card('A').issue_date, '2026-12-01');
  await edit({ action:'save', card:{ ...stale, notes:'Ligar' } });
  assert.equal(history('A').issue_date, '2026-12-01');
  await sync([row('A',{issue_date:'2026-12-21'})]);
  await edit({ action:'save', card:{ ...card('A'), notes:'Conferir documento' } });
  assert.equal(card('A').notes, 'Conferir documento');
  assert.equal(history('A').issue_date, '2026-12-21');
});

test('tasks never inherit an issue date from a title', async t => {
  const { sql, card, history } = setup(t);
  const task = { title:'Ligar', kind:'task', notes:'', due:'2026-12-22', issue_date:'2026-12-01', amount:0 };
  const issue = id => sql.prepare('SELECT issue_date FROM cards WHERE id=?').get(id).issue_date;
  const created = await edit({ action:'save', card:task });
  assert.equal(issue(created.id), null);
  await sync([row('A')]);
  const id = card('A').id;
  await edit({ action:'save', card:{ ...task, id } });
  assert.equal(issue(id), null);
  assert.equal(history('A').issue_date, '2026-12-01');
});
