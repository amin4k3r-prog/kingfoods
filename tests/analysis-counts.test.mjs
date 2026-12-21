import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

function compile(source) {
  const js = ts.transpileModule(source, {
    compilerOptions: { target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.ESNext },
  }).outputText;
  return 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
}
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const clock = "const today=()=> '2026-12-21';";
const analysis = compile(read('lib/analysis.ts').replace("import {today} from './board';", clock));
const api = await import(compile(read('app/api/analyses/route.ts')
  .replace("import {today} from '@/lib/board';", clock)
  .replace("'@/lib/analysis'", JSON.stringify(analysis))
  .replace("import {requireUser, audit} from '@/lib/auth';", "const requireUser=async()=>({id:'test'});")
  .replace("import {db,failure,sameOrigin} from '@/lib/server';",
    "const db=()=>globalThis.__analysisCounts;const failure=e=>Response.json({error:e.message},{status:400});")));

function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(()=>{sql.close();delete globalThis.__analysisCounts;});
  for (const file of readdirSync(new URL('../drizzle/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort()) {
    sql.exec(read('drizzle/' + file));
  }
  const sizes = [];
  globalThis.__analysisCounts = {
    prepare(query) {
      const statement = sql.prepare(query);
      return {bind:(...args)=>({
        first:()=>statement.get(...args),
        all() {
          const results = statement.all(...args);
          sizes.push(results.length);
          return {results};
        },
      })};
    },
  };
  const add = (id,name,date,risk='A',status=null) => {
    const time=date+'T12:00:00Z';
    sql.prepare(`INSERT INTO customers(id,name,customer_code,tax_id,created_at,updated_at,risk_class,
      payer_name,phone,payer_contact,delivery_address) VALUES(?,?,?,?,?,?,?,'','','','')`)
      .run(id,name,'C-'+id,id,time,time,risk);
    if (status) sql.prepare(`INSERT INTO credit_analyses(id,customer_id,status,mode,started_at,started_by,approved_at)
      VALUES(?,?,?,'individual',?,'Teste',?)`).run('a-'+id,id,status,time,status==='approved'?time:null);
  };
  return {sizes, add};
}

async function get(query='') {
  const response=await api.GET(new Request('https://test/api/analyses?'+query));
  const data=await response.json();
  assert.equal(response.status,200,JSON.stringify(data));
  return data;
}

const empty={unclassified:0,pending_first:0,current:0,soon:0,overdue:0,in_progress:0,awaiting_approval:0};
test('analysis counts are complete for an empty portfolio', async t=>{
  setup(t);
  const result=await get();
  assert.deepEqual(result.counts,empty);
  assert.deepEqual([result.total,result.totalCustomers,result.overdue,result.page,result.pages],[0,0,0,1,1]);
});

test('analysis counts stay global across pagination, text search and state filters', async t=>{
  const {add,sizes}=setup(t);
  for(let i=0;i<13;i++) add('u'+i,'Loja '+i,'2026-11-02',null);
  add('1','Primeira','2026-11-01');
  add('2','Em dia','2026-11-01','A','approved');
  add('3','Loja Sul','2026-07-19');
  add('4','Armazém','2026-04-01');
  add('5','Aberta','2026-04-10','A','in_progress');
  add('6','Aprovação','2026-04-20','A','awaiting_approval');
  const counts={...empty,unclassified:13,pending_first:1,current:1,soon:1,overdue:1,in_progress:1,awaiting_approval:1};
  const page1=await get();
  assert.deepEqual(page1.counts,counts);
  assert.deepEqual([page1.totalCustomers,page1.total,page1.overdue,page1.pages],[19,19,1,2]);
  assert.equal(page1.customers.length,10);
  assert.deepEqual(sizes,[7,10,2]); // seven groups, ten profiles, two open records
  const page2=await get('page=99');
  assert.equal(page2.page,2);
  assert.deepEqual(page2.counts,counts);
  const profiles=[...page1.customers,...page2.customers];
  assert.equal(new Set(profiles.map(c=>c.id)).size,19);
  for(const [state,count] of Object.entries(counts)) {
    assert.equal(profiles.filter(c=>c.state===state).length,count);
    const filtered=await get('state='+state);
    assert.equal(filtered.total,count);
    assert.deepEqual(filtered.counts,counts);
  }
  const search=await get('q=loja&state=unclassified&page=2');
  assert.deepEqual([search.total,search.pages,search.customers.length],[13,2,3]);
  assert.deepEqual(search.counts,counts);
  assert.equal((await get('q=armazem')).customers[0].id,'4');
  const none=await get('q=armazem&state=soon');
  assert.equal(none.total,0);
  assert.deepEqual(none.counts,counts);
  // The existing alert badge includes overdue deadlines for open reviews too.
  assert.deepEqual(await get('summary=1'),{overdue:3});
  const detail=await get('customer_id=5');
  assert.deepEqual(Object.keys(detail).sort(),['analyses','events']);
  assert.equal(detail.analyses[0].status,'in_progress');
});
