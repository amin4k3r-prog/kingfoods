import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { pendingTitles } from '../lib/receivables.ts';

test('seller report defaults to overdue and includes all unpaid titles only for scope=open', async t => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => { sql.close(); delete globalThis.__sellerReportDb; });
  sql.exec(`
    CREATE TABLE customers(id TEXT PRIMARY KEY, customer_code TEXT, name TEXT, seller_name TEXT);
    INSERT INTO customers VALUES ('c1', '001', 'Mercado Teste', 'Ana');
    CREATE TABLE cards(id TEXT PRIMARY KEY, due TEXT, kind TEXT, paid INTEGER, archived_at TEXT,
      customer_id TEXT, document TEXT, title TEXT, customer TEXT, amount INTEGER, seller TEXT, issue_date TEXT, charge_type TEXT);
    INSERT INTO cards(id,due,kind,paid,archived_at,customer_id,amount) VALUES
      ('overdue','2026-10-01','title',0,NULL,'c1',1000),
      ('today','2026-10-02','title',0,NULL,NULL,2000),
      ('future','2026-10-03','title',0,NULL,'c1',3000),
      ('paid','2026-10-01','title',1,NULL,'c1',4000),
      ('archived','2026-10-01','title',0,'2026-10-02','c1',5000),
      ('task','2026-10-01','task',0,NULL,NULL,6000);
    UPDATE cards SET issue_date='2026-09-24', charge_type='PIX' WHERE id='overdue';
    UPDATE cards SET charge_type='Débito em conta' WHERE id='future';
  `);
  globalThis.__sellerReportDb = {
    day: '2026-10-02',
    prepare(query) {
      const statement = sql.prepare(query);
      return { bind: (...args) => ({ all: () => ({ results: statement.all(...args) }) }) };
    },
  };
  const source = readFileSync(new URL('../app/api/seller-report/route.ts', import.meta.url), 'utf8')
    .replace("import {requireUser} from '@/lib/auth';", `
      const requireUser = async request => { if (!request.headers.has('cookie')) throw Error('Unauthenticated'); };`)
    .replace("import {db,failure} from '@/lib/server';", `
      const db = () => globalThis.__sellerReportDb;
      const failure = e => Response.json({ error: e.message }, { status: e.message === 'Unauthenticated' ? 401 : 400 });`)
    .replace("import {reportDay} from '@/lib/seller-report';", "const reportDay = () => globalThis.__sellerReportDb.day;")
    .replace("'@/lib/business-days.mjs'",JSON.stringify(new URL('../lib/business-days.mjs',import.meta.url).href));
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  const { GET } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
  const getRows = async query => {
    const response = await GET(new Request('https://test/api/seller-report' + query, { headers: { cookie: 'test=1' } }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return (await response.json()).rows;
  };
  const ids = rows => rows.map(row => row.id);
  assert.equal((await GET(new Request('https://test/api/seller-report?scope=open'))).status, 401);
  assert.deepEqual(ids(await getRows('')), ['overdue']);
  assert.deepEqual(ids(await getRows('?scope=unknown')), ['overdue']);
  const open = await getRows('?scope=open');
  assert.deepEqual(ids(open), ['overdue', 'today', 'future']);
  assert.deepEqual(ids(open), ids(pendingTitles(sql.prepare('SELECT * FROM cards ORDER BY due,id').all())));
  assert.deepEqual(open.map(row => row.charge_type), ['PIX', null, 'Débito em conta']);
  assert.equal(open[0].issue_date, '2026-09-24');
  assert.equal(open[1].issue_date, null);
  assert.equal(open[1].customer_id, null);
  assert.equal(open[2].customer_name, 'Mercado Teste');
  sql.exec("INSERT INTO cards(id,due,kind,paid,amount) VALUES ('sunday','2026-10-04','title',0,2000)");
  for(const day of ['2026-10-03','2026-10-04','2026-10-05','2026-10-06']){
    globalThis.__sellerReportDb.day=day;
    const all=['overdue','today','future','sunday'];
    const expected=day==='2026-10-06'?all:day==='2026-10-05'?all.slice(0,2):all.slice(0,1);
    assert.deepEqual(ids(await getRows('')),expected,day);
    assert.deepEqual(ids(await getRows('?scope=open')),all,day);
  }
  sql.exec("DELETE FROM cards WHERE id='sunday'");
  sql.exec("UPDATE cards SET paid=1 WHERE id='today'");
  assert.deepEqual(ids(await getRows('?scope=open')), ['overdue', 'future']);
});
