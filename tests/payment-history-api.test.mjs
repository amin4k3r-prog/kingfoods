import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../app/api/payment-history/route.ts', import.meta.url), 'utf8')
  .replace("import { requireUser } from '@/lib/auth';", `
    const requireUser = async request => {
      if (!request.headers.has('cookie')) throw Object.assign(new Error('Sem acesso'), {name:'Unauthenticated'});
      return {id:'u', name:'Teste'};
    };`)
  .replace("import { today } from '@/lib/board';", "const today=()=> '2026-12-21';")
  .replace("import { db, failure, sameOrigin } from '@/lib/server';", `
    const db=()=>globalThis.__paymentsDb;
    const failure=e=>Response.json({error:e.message},{status:e.name==='Unauthenticated'?401:400});
    const sameOrigin=r=>{if(r.headers.get('origin')!==new URL(r.url).origin)throw Error('Origem inválida')};`);
const js = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const api = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const endpoint = 'https://test/api/payment-history';
const headers = { origin: 'https://test', cookie: 'test' };
const get = (params, h=headers) => api.GET(new Request(endpoint + '?' + new URLSearchParams(params), { headers:h }));
const post = (body, h=headers) => api.POST(new Request(endpoint, { method:'POST', headers:h, body:JSON.stringify(body) }));
const read = async params => {
  const response = await get(params);
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  return body;
};
const revision = '2026-12-21T09:00:00.001Z';
const edit = {customer:'c:a', document:'A1', updated_at:revision, action:'confirm', paid_on:'2026-12-16'};

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => {sql.close(); delete globalThis.__paymentsDb;});
  const migrations = new URL('../drizzle/', import.meta.url);
  for (const name of readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(new URL(name, migrations),'utf8'));
  }
  sql.exec(`
    INSERT INTO users(id,name,login,password_hash,created_at,updated_at) VALUES('u','Teste','teste','unused','2026-10-01','2026-10-01');
    INSERT INTO cards(id,document,title,due,amount,created) VALUES('card','A3','A3','2026-12-15',25000,'2026-12-02');
  `);
  const client = (id,name,code,tax) => sql.prepare(`INSERT INTO customers
    (id,name,customer_code,tax_id,payer_name,phone,payer_contact,delivery_address,created_at,updated_at)
    VALUES(?,?,?,?,'','','','','2026-10-01','2026-10-01')`).run(id,name,code,tax);
  client('a','Loja Norte','1','12345678000190');
  client('b','Loja Sul','27','32165498701');
  const add = (id,document,status,paid=null) => sql.prepare(`INSERT INTO payment_history
    (document,customer_id,customer,due,issue_date,amount,last_seen_on,closed_on,paid_on,status,updated_at)
    VALUES(?,?,?,'2026-12-15','2026-12-02',25000,'2026-12-14',?,?,?,?)`)
    .run(document,id,'Loja Norte',status==='open'?null:'2026-12-21',paid,status,revision);
  add('a','A1','pending');
  add('a','A2','confirmed','2026-12-12');
  add('a','A3','open');
  add('a','A4','excluded');
  add('a','9007 - 1 - 2','estimated','2026-12-21');
  add('b','B1','confirmed','2026-12-15');
  add(null,'U1','pending');
  add(null,'U2','confirmed','2026-12-18');
  const prepared=[];
  const db = {
    prepare(query) {
      prepared.push(query);
      const statement = sql.prepare(query);
      return { bind: (...args) => ({
        first: () => statement.get(...args),
        all: () => ({results:statement.all(...args)}),
        run: () => ({meta:statement.run(...args)}),
      }) };
    },
    batch(operations) {
      sql.exec('BEGIN');
      try {
        const results = operations.map(op=>op.run());
        sql.exec('COMMIT');
        return results;
      } catch(e){sql.exec('ROLLBACK');throw e;}
    },
  };
  globalThis.__paymentsDb = db;
  return {sql, add, client, prepared, db};
}

test('search is opt-in, paginated, literal and isolates unlinked titles with identical names', async t => {
  const {prepared,client} = fixture(t);
  assert.equal((await get({q:'loja'},{})).status,401);
  assert.equal((await read({})).total,0);
  assert.equal(prepared.length,0);
  assert.equal((await get({customer:'a'})).status,400);
  assert.equal((await get({customer:'c:a',page:'1.1'})).status,400);
  const find = async q => (await read({q})).customers.map(c=>c.id);
  assert.deepEqual(await find('Norte'),['c:a','d:U1','d:U2']);
  assert.equal((await find('1'))[0],'c:a');
  assert.deepEqual(await find('12.345.678/0001-90'),['c:a']);
  assert.deepEqual(await find('9007-1-2'),['c:a']);
  assert.deepEqual(await find('u2'),['d:U2']);
  assert.deepEqual(await find('%'),[]);
  assert.deepEqual(await find('_'),[]);
  assert.deepEqual(await find("' OR 1=1 --"),[]);
  for(let i=0;i<12;i++)client('x'+i,'Comercial '+i,'X'+i,'T'+i);
  const first=await read({q:'comercial'});
  const last=await read({q:'comercial',page:10});
  assert.equal(first.total,12);assert.equal(first.customers.length,10);
  assert.equal(last.page,2);assert.equal(last.customers.length,2);
  assert.equal(new Set([...first.customers,...last.customers].map(c=>c.id)).size,12);
});

test('pending client filter is opt-in, deduplicates customers and omits payment details', async t => {
  const {add,sql} = fixture(t);
  add('a','A5','pending');
  const review = async q => (await read({pending:1,q})).customers;
  const results = await review('');
  assert.deepEqual(results.map(c=>c.id), ['c:a','d:U1']);
  assert.ok(results.every(c=>!('rows' in c) && !('amount' in c) && !('summary' in c)));
  assert.deepEqual(await review('Sul'), []);
  assert.deepEqual((await review('A5')).map(c=>c.id), ['c:a']);
  assert.deepEqual(await review('U2'), []);
  sql.exec("UPDATE payment_history SET status='excluded' WHERE status='pending'");
  assert.deepEqual(await review(''), []);
});

test('one customer only, counting estimated and confirmed dates, including early and on-time payments as zero', async t => {
  const {add} = fixture(t);
  const result=await read({customer:'c:a'});
  assert.equal(result.today,'2026-12-21');
  assert.deepEqual(result.summary,{averageDays:3,settled:2,late:1,pending:1,open:1,estimated:1});
  assert.deepEqual(result.rows.map(r=>[r.document,r.days]),[['A1',null],['9007 - 1 - 2',6],['A2',0],['A3',null],['A4',null]]);
  const filtered=await read({customer:'c:a',pending:1});
  assert.deepEqual(filtered.summary,result.summary);
  assert.equal(filtered.total,1);assert.equal(filtered.rows[0].document,'A1');
  assert.equal((await read({customer:'c:b'})).summary.averageDays,0);
  const unlinked=await read({customer:'d:U1'});
  assert.equal(unlinked.total,1);assert.equal(unlinked.summary.averageDays,null);
  assert.equal((await read({customer:'d:A1'})).total,0);
  for(let i=0;i<16;i++)add('a','M'+i,'pending');
  const next=await read({customer:'c:a',page:2});
  assert.equal(next.total,21);assert.equal(next.page,2);assert.equal(next.rows.length,1);
  assert.equal(next.summary.averageDays,3);
});

test('history counts Saturdays and Sundays from the original due date, including weekend due dates', async t => {
  const {sql,client} = fixture(t);
  client('w','Fim de semana','99','999');
  const insert = sql.prepare(`INSERT INTO payment_history
    (document, customer_id, due, amount, closed_on, paid_on, status, updated_at)
    VALUES(?, 'w', ?, 1000, ?, ?, ?, ?)`);
  const cases = [
    ['2026-12-17','2026-12-20',3],
    ['2026-12-18','2026-12-19',1],
    ['2026-12-18','2026-12-20',2],
    ['2026-12-18','2026-12-21',3],
    ['2026-12-19','2026-12-21',2],
    ['2026-12-20','2026-12-21',1],
    ['2026-12-12','2026-12-15',3],
    ['2026-12-13','2026-12-15',2],
  ];
  cases.forEach(([due,paid],i)=>insert.run('W'+i,due,paid,paid,i%2?'confirmed':'estimated',revision));
  const result = await read({customer:'c:w'});
  assert.deepEqual(result.summary,{averageDays:2.13,settled:8,late:8,pending:0,open:0,estimated:4});
  for(const row of result.rows)
    assert.deepEqual([row.due,row.paid_on,row.days],cases[Number(row.document.slice(1))]);
});

test('history follows the payment date even when the title disappeared from the CSV later', async t => {
  const {sql,client} = fixture(t);
  client('w','Conta de teste','99','999');
  const insert = sql.prepare(`INSERT INTO payment_history
    (document, customer_id, due, amount, closed_on, paid_on, status, updated_at)
    VALUES(?, 'w', ?, 1000, ?, ?, ?, ?)`);
  insert.run('W1','2026-12-11','2026-12-30','2026-12-29','confirmed',revision);
  insert.run('W2','2026-12-15','2026-12-24','2026-12-24','estimated',revision);
  insert.run('W3','2026-12-21',null,null,'open',revision);
  const estimate = await read({customer:'c:w'});
  assert.deepEqual(estimate.rows.map(row=>row.days),[null,9,18]);
  assert.equal(estimate.summary.averageDays,13.5);
  sql.exec("UPDATE payment_history SET paid_on='2026-12-23', status='confirmed' WHERE document='W2'");
  const confirmed = await read({customer:'c:w'});
  assert.deepEqual(confirmed.rows.map(row=>row.days),[null,8,18]);
  assert.equal(confirmed.rows[1].closed_on,'2026-12-24');
  assert.deepEqual(confirmed.summary,{averageDays:13,settled:2,late:2,pending:0,open:1,estimated:0});
});

test('per-client calendar days and totals are consistent across pages, leap days and year boundaries', async t => {
  const {sql,client} = fixture(t);
  client('w','Calendário','99','999');
  const insert = sql.prepare(`INSERT INTO payment_history
    (document, customer_id, due, amount, closed_on, paid_on, status, updated_at)
    VALUES(?, 'w', ?, 1000, ?, ?, 'confirmed', ?)`);
  const shift = (date,n) => new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
  let count=0;
  for(const start of ['2023-12-28','2024-02-26']) {
    for(let i=0;i<7;i++) {
      const due = shift(start,i);
      for(const delta of [-8,-1,0,1,2,3,4,5,6,7,8,11,14,31,365,800]) {
        const paid = shift(due,delta);
        insert.run('W'+count++,due,paid,paid,revision);
      }
    }
  }
  let totalDays=0, late=0, checked=0;
  const first = await read({customer:'c:w'});
  for(let page=1;page<=first.pages;page++) {
    const data = page===1 ? first : await read({customer:'c:w',page});
    for(const row of data.rows) {
      const expected = Math.max(0,(Date.parse(row.paid_on)-Date.parse(row.due))/86400000);
      assert.equal(row.days,expected,row.due+' / '+row.paid_on);
      totalDays+=expected;
      if(expected>0)late++;
      checked++;
    }
  }
  assert.equal(checked,count);
  assert.equal(first.summary.settled,count);
  assert.equal(first.summary.late,late);
  assert.equal(first.summary.averageDays,Math.round(100*totalDays/count)/100);
});

test('only closed titles in the selected scope can be confirmed, corrected or excluded, with audit and no card edits', async t => {
  const {sql} = fixture(t);
  const records=()=>sql.prepare('SELECT * FROM cards').all();
  const before=records();
  assert.equal((await post(edit,{})).status,401);
  assert.equal((await post(edit,{...headers,origin:'https://other'})).status,400);
  for(const patch of [{customer:'c:b'},{customer:'d:U1'},{document:'A3'},{updated_at:'old'}])
    assert.equal((await post({...edit,...patch})).status,409);
  for(const patch of [{paid_on:'2026-02-30'},{paid_on:'2026-12-01'},{paid_on:'2026-12-22'},
      {paid_on:null},{action:'exclude'},{action:'delete'},{action:'confirm',paid_on:'2026-12-1'}])
    assert.equal((await post({...edit,...patch})).status,400);
  const audit=()=>sql.prepare("SELECT * FROM audit_events WHERE entity_type='payment_history'").all();
  assert.equal(audit().length,0);
  assert.equal((await post(edit)).status,200);
  assert.equal((await post(edit)).status,409);
  const updated=await read({customer:'c:a'});
  assert.equal(updated.summary.pending,0);assert.equal(updated.summary.averageDays,2.33);
  const row=updated.rows.find(r=>r.document==='A1');
  assert.equal(row.status,'confirmed');assert.equal(row.days,1);
  assert.equal((await post({...edit,action:'exclude',paid_on:null,updated_at:row.updated_at})).status,200);
  const after=await read({customer:'c:a'});
  assert.equal(after.summary.averageDays,3);assert.equal(after.rows.find(r=>r.document==='A1').days,null);
  assert.equal((await post({...edit,customer:'d:U1',document:'U1'})).status,200);
  assert.equal((await read({customer:'d:U1'})).summary.averageDays,1);
  assert.deepEqual(audit().map(a=>[a.entity_id,a.user_id,a.action]),[
    ['A1','u','payment_confirm'],['A1','u','payment_exclude'],['U1','u','payment_confirm'],
  ]);
  assert.deepEqual(records(),before);
});

test('a concurrent reopening invalidates a pending confirmation and its audit together', async t => {
  const {db,sql} = fixture(t);
  const batch=db.batch;
  db.batch=ops=>{
    sql.exec("UPDATE payment_history SET status='open',closed_on=NULL WHERE document='A1'");
    return batch(ops);
  };
  assert.equal((await post(edit)).status,409);
  assert.equal(sql.prepare("SELECT status FROM payment_history WHERE document='A1'").get().status,'open');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM audit_events').get().n,0);
});
