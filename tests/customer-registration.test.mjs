import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
function moduleUrl(file) {
  let source = readFileSync(file, 'utf8');
  if (file === resolve(root, 'lib/server.ts')) source = `
    export const db = () => globalThis.__registration;
    export const bucket = () => db().photos;
    export function sameOrigin(r) { if (r.headers.get('origin') !== new URL(r.url).origin) throw Error('Origem inválida'); }
    export const failure = e => Response.json({error:e.message},{status:e.name==='Unauthenticated'?401:400});`;
  if (file === resolve(root, 'lib/auth.ts')) source = `
    export async function requireUser(r) {
      if (!r.headers.has('cookie')) throw Object.assign(Error('Sem acesso'),{name:'Unauthenticated'});
      return {id:'user',name:'Teste'};
    }
    export const audit = async () => {};`;
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText.replace(/from\s+['"]([^'"]+)['"]/g, (_, specifier) => {
    const path = specifier.startsWith('@/') ? resolve(root,specifier.slice(2)) : resolve(dirname(file),specifier);
    return 'from ' + JSON.stringify(moduleUrl(path.endsWith('.mjs') ? path : path + '.ts'));
  });
  return 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
}
const api = await import(moduleUrl(resolve(root, 'app/api/customers/route.ts')));
const importer = await import(moduleUrl(resolve(root, 'app/api/customers/import/route.ts')));
const {parseCustomersCsv,previewReceivablesCsv} = await import(moduleUrl(resolve(root, 'lib/csv-import.ts')));
const endpoint = 'https://test/api/customers';
const headers = { origin:'https://test', cookie:'session=test' };
function post(fields, requestHeaders = headers) {
  const body = new FormData();
  for (const [key,value] of Object.entries(fields)) body.set(key,value);
  return api.POST(new Request(endpoint,{method:'POST',headers:requestHeaders,body}));
}
async function success(request) {
  const response = await request;
  const result = await response.json();
  assert.equal(response.status,200,JSON.stringify(result));
  return result;
}
const save = fields => success(post(fields));
const search = q => success(api.GET(new Request(endpoint + '?' + new URLSearchParams({q}),{headers})));

function fixture(t,beforeOptional) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => {sql.close(); delete globalThis.__registration;});
  sql.exec('PRAGMA foreign_keys=ON');
  const migrations = resolve(root,'drizzle');
  for (const file of readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort()) {
    if (file.startsWith('0010_')) beforeOptional?.(sql);
    sql.exec(readFileSync(resolve(migrations,file),'utf8'));
  }
  const objects = new Set();
  globalThis.__registration = {
    photos: {put: async key => objects.add(key), delete: async key => objects.delete(key)},
    prepare(query) {
      let args = [];
      return {
        bind(...values) {args=values; return this;},
        first: () => sql.prepare(query).get(...args) ?? null,
        all: () => ({results:sql.prepare(query).all(...args)}),
        run: () => ({meta:sql.prepare(query).run(...args)}),
      };
    },
    batch(operations) {
      sql.exec('BEGIN');
      try {
        const results = operations.map(op=>op.run());
        sql.exec('COMMIT');
        return results;
      } catch (e) {sql.exec('ROLLBACK'); throw e;}
    },
  };
  const customer = id => sql.prepare('SELECT * FROM customers WHERE id=?').get(id);
  return {sql, customer, objects};
}

test('the migration preserves existing customers, approved credit and linked titles', async t => {
  const {sql,customer} = fixture(t, db => db.exec(`
    INSERT INTO customers(id,customer_code,tax_id,name,payer_name,phone,payer_contact,delivery_address,
        risk_class,credit_limit,created_at,updated_at)
      VALUES('c','42','52998224725','Mercado','Teste','','','','B',123400,'2026-12-01','2026-12-01');
    INSERT INTO cards(id,title,document,due,created,customer_id)
      VALUES('A','A','A','2026-12-21','2026-12-01','c');`));
  const saved = customer('c');
  assert.deepEqual([saved.customer_code,saved.tax_id,saved.risk_class,saved.credit_limit],['42','52998224725','B',123400]);
  await save({id:'c',phone:'62999999999'});
  const edited = customer('c');
  assert.deepEqual([edited.customer_code,edited.tax_id,edited.risk_class,edited.credit_limit],['42','52998224725','B',123400]);
  assert.equal((await search('Mercado')).customers[0].title_count,1);
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('blank registrations are independent, searchable and never invent a document or a confirmed address', async t => {
  const {customer,objects} = fixture(t);
  const first = await save({});
  const second = await save({customer_code:'',name:'  ',tax_id:'',phone:'',delivery_address:'',address_confirmed:'0'});
  assert.notEqual(first.id,second.id);
  assert.notEqual(first.customer_code,second.customer_code);
  for (const result of [first,second]) {
    const saved = customer(result.id);
    assert.match(result.customer_code,/^TEMP-/);
    assert.match(result.name,/^Cliente sem nome/);
    assert.equal(saved.customer_code,result.customer_code);
    assert.equal(saved.name,result.name);
    assert.equal(saved.tax_id,'');
    assert.equal(saved.address_confirmed,0);
    assert.equal(saved.photo_key,null);
    assert.equal(saved.credit_limit,0);
    assert.equal(saved.risk_class,null);
    const found = await search(result.customer_code);
    assert.deepEqual(found.customers.map(c=>c.id),[result.id]);
    assert.equal(found.totalCustomers,2);
  }
  assert.equal(objects.size,0);
});

test('a partial customer can be completed in place, retaining linked titles and original phone', async t => {
  const {sql,customer} = fixture(t);
  const {id} = await save({phone:'62999999999'});
  assert.equal(customer(id).phone,'62999999999');
  sql.prepare("INSERT INTO cards(id,title,document,due,created,customer_id) VALUES ('A','A','A','2026-12-21','2026-12-01',?)").run(id);
  const result = await save({id,name:'Mercado Teste',customer_code:'00123',tax_id:'529.982.247-25'});
  assert.equal(result.id,id);
  assert.equal(result.customer_code,'00123');
  assert.equal((await post({id, customer_code:'777'})).status,400);
  assert.equal(customer(id).tax_id,'52998224725');
  assert.equal(customer(id).phone,'62999999999');
  const found = await search('529.982.247-25');
  assert.equal(found.totalCustomers,1);
  assert.equal(found.customers[0].name,'Mercado Teste');
  assert.equal(found.customers[0].title_count,1);
});

test('an optional address is confirmed only when the operator selects the checkbox', async t => {
  const {customer} = fixture(t);
  const address = {delivery_address:'Rua de Teste, 10'};
  const {id} = await save(address);
  assert.equal(customer(id).delivery_address,address.delivery_address);
  assert.equal(customer(id).address_confirmed,0);
  await save({id,...address,address_confirmed:'1'});
  assert.equal(customer(id).address_confirmed,1);
  const confirmed = await save({...address,address_confirmed:'1'});
  assert.equal(customer(confirmed.id).address_confirmed,1);
  await save({id:confirmed.id,delivery_address:'Rua de Teste, 99'});
  assert.equal(customer(confirmed.id).address_confirmed,0);
  const missing = await save({address_confirmed:'1'});
  assert.equal(customer(missing.id).address_confirmed,0);
});

test('provided identifiers stay valid and unique for new customers and edits, including at database level', async t => {
  const {sql,customer} = fixture(t);
  await save({customer_code:'700',tax_id:'11.222.333/0001-81'});
  const partial = await save({});
  for (const fields of [{tax_id:'11222333000181'},{customer_code:'700'},{tax_id:'111.111.111-11'},{tax_id:'abc'}]) {
    assert.equal((await post(fields)).status,400);
    assert.equal((await post({id:partial.id,...fields})).status,400);
  }
  assert.equal(customer(partial.id).customer_code,partial.customer_code);
  assert.equal(customer(partial.id).tax_id,'');
  assert.equal((await search('')).total,2);
  assert.throws(()=>sql.prepare("UPDATE customers SET tax_id='11222333000181' WHERE id=?").run(partial.id),/UNIQUE/);
  assert.throws(()=>sql.prepare("UPDATE customers SET customer_code='700' WHERE id=?").run(partial.id),/UNIQUE/);
});

test('temporary names and names alone cannot attach unassigned receivables or payment history', async t => {
  const {sql} = fixture(t);
  const temporary = await save({});
  for (const [doc,name] of [['A',temporary.name],['B','Loja de Teste']]) {
    sql.prepare(`INSERT INTO cards(id,title,document,due,created,customer)
      VALUES(?,?,?,'2026-12-21','2026-12-01',?)`).run(doc,doc,doc,name);
    sql.prepare(`INSERT INTO payment_history(document,customer,due,amount,status,updated_at)
      VALUES(?,?,'2026-12-21',1200,'open','2026-12-01')`).run(doc,name);
  }
  await save({id:temporary.id,customer_code:'123'});
  const partial = await save({name:'Loja de Teste'});
  await save({name:'Outro cliente',customer_code:'456',tax_id:'52998224725'});
  assert.equal(sql.prepare('SELECT COUNT(customer_id) AS linked FROM cards').get().linked,0);
  assert.equal(sql.prepare('SELECT COUNT(customer_id) AS linked FROM payment_history').get().linked,0);
  const csv = ['Documento;Fantasia;Vencimento;Saldo',
    'A;'+temporary.name+';21/12/2026;12,00', 'B;Loja de Teste;21/12/2026;12,00'].join('\n');
  const preview = previewReceivablesCsv(csv,[],(await search('')).customers);
  assert.deepEqual(preview.rows.map(r=>r.customer_id),[null,null]);
  // Adding a real code enables a unique customer-name match on both records.
  assert.equal((await save({id:partial.id,customer_code:'222'})).linked,true);
  assert.equal(sql.prepare("SELECT customer_id FROM cards WHERE document='B'").get().customer_id,partial.id);
  assert.equal(sql.prepare("SELECT customer_id FROM payment_history WHERE document='B'").get().customer_id,partial.id);
  assert.equal(sql.prepare("SELECT customer_id FROM cards WHERE document='A'").get().customer_id,null);
});

test('saving a new real code and unique name links only matching unassigned titles and their history', async t => {
  const {sql} = fixture(t);
  const other = await save({name:'Outro cliente',customer_code:'01'});
  sql.prepare(`INSERT INTO cards(id,title,document,due,created,customer,customer_id) VALUES
    ('A','A','A','2026-12-21','2026-12-01','Armazém Azul',NULL),
    ('B','B','B','2026-12-21','2026-12-01','Armazém Azul',?),
    ('C','C','C','2026-12-21','2026-12-01','Outro cliente',NULL)`).run(other.id);
  sql.exec(`INSERT INTO payment_history(document,customer_id,customer,due,amount,status,updated_at)
    SELECT document,customer_id,customer,due,amount,'open',created FROM cards`);
  const saved = await save({customer_code:'02',name:'ARMAZEM AZUL'});
  assert.equal(saved.linked,true);
  for (const table of ['cards','payment_history']) {
    const ids = sql.prepare('SELECT customer_id FROM '+table+' ORDER BY document').all().map(r=>r.customer_id);
    assert.deepEqual(ids,[saved.id,other.id,null]);
  }
});

const sendCsv = (body, auth = headers) => importer.POST(new Request(endpoint+'/import',{
  method:'POST',headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify(body),
}));
const previewCsv = rows => success(sendCsv({preview:rows.map(({customer_code,tax_id})=>({customer_code,tax_id}))}));
const importCsv = rows => success(sendCsv({rows}));

test('customer CSV skips an existing document under 4361, existing codes and crossed identities without editing them', async t => {
  const {sql,customer} = fixture(t);
  const original = await save({customer_code:'72',tax_id:'52998224725',name:'Mercado',phone:'62999999999'});
  const other = await save({customer_code:'73',tax_id:'11222333000181',name:'Outra loja'});
  sql.prepare("UPDATE customers SET seller_name='Ana',credit_limit=150000,risk_class='B' WHERE id=?").run(original.id);
  sql.prepare("INSERT INTO cards(id,title,document,due,created,customer_id) VALUES ('A','A','A','2026-12-21','2026-12-01',?)").run(original.id);
  sql.prepare("INSERT INTO payment_history(document,customer_id,due,amount,status,updated_at) VALUES ('A',?,'2026-12-21',5000,'open','2026-12-01')").run(original.id);
  const before = [customer(original.id),customer(other.id)];
  const {rows,invalid} = parseCustomersCsv([
    'Código;Nome;CPF/CNPJ;Vendedor',
    '4361;Mesmo documento;529.982.247-25;Bruno',
    '72;Mesmo código;111.444.777-35;Bruno',
    '72;Identificadores cruzados;11.222.333/0001-81;Bruno',
    '72;Dados alterados;52998224725;Bruno',
    '0074;Mercado;04.252.011/0001-10;Carla',
    '75;Documento inválido;111.111.111-11;Carla',
  ].join('\n'));
  assert.equal(invalid.length,1);
  assert.equal(rows.length,5);
  const preview = await previewCsv(rows);
  assert.deepEqual(preview,{indexes:[4],existing:4,duplicates:0});
  assert.equal((await search('')).total,2);
  assert.deepEqual(await importCsv(preview.indexes.map(i=>rows[i])),{created:1,updated:0,skipped:0});
  assert.deepEqual(await importCsv(rows),{created:0,updated:0,skipped:5});
  assert.deepEqual([customer(original.id),customer(other.id)],before);
  for (const table of ['cards','payment_history'])
    assert.equal(sql.prepare('SELECT customer_id FROM '+table).get().customer_id,original.id);
  const added = sql.prepare("SELECT * FROM customers WHERE customer_code='0074'").get();
  assert.deepEqual([added.name,added.tax_id,added.seller_name],['Mercado','04252011000110','Carla']);
  assert.equal((await search('')).total,3);
});

test('CSV import never completes provisional or legacy profiles and succeeds with only existing customers', async t => {
  const {customer} = fixture(t);
  const draft = await save({tax_id:'52998224725',phone:'62999999999'});
  const legacy = await save({customer_code:'LEGACY-42',tax_id:'11222333000181'});
  const partial = await save({customer_code:'99',name:'Outra loja'});
  const ids = [draft.id,legacy.id,partial.id];
  const before = ids.map(customer);
  const {rows} = parseCustomersCsv('Código;Nome;CPF/CNPJ\n456;Mercado;529.982.247-25\n789;Loja;11222333000181\n99;Filial;11144477735');
  assert.deepEqual(await previewCsv(rows),{indexes:[],existing:3,duplicates:0});
  assert.deepEqual(await importCsv(rows),{created:0,updated:0,skipped:3});
  assert.deepEqual(ids.map(customer),before);
  assert.equal((await search('')).total,3);
});

test('only accepted CSV rows reserve their identifiers for subsequent duplicates', async t => {
  const {sql} = fixture(t);
  await save({customer_code:'80',tax_id:'11222333000181'});
  const {rows} = parseCustomersCsv([
    'Código;Nome;CPF/CNPJ',
    '80;Ignorar código;52998224725',
    '81;Ignorar documento;11222333000181',
    '81;Primeira;52998224725',
    '81;Código repetido;11144477735',
    '82;Documento repetido;529.982.247-25',
    '82;Segunda;11144477735',
  ].join('\n'));
  assert.equal(rows.length,6);
  assert.deepEqual(await previewCsv(rows),{indexes:[2,5],existing:2,duplicates:2});
  assert.deepEqual(await importCsv(rows),{created:2,updated:0,skipped:4});
  assert.deepEqual(sql.prepare("SELECT name FROM customers WHERE customer_code IN ('81','82') ORDER BY customer_code").all().map(c=>c.name),['Primeira','Segunda']);
});

test('concurrent customers before and during a CSV insert are skipped without losing the other rows', async t => {
  const {sql,customer} = fixture(t);
  const {rows} = parseCustomersCsv('Código;Nome;CPF/CNPJ\n81;Um;52998224725\n82;Dois;11144477735\n83;Três;11222333000181');
  assert.deepEqual((await previewCsv(rows)).indexes,[0,1,2]);
  const first = await save({customer_code:'81',name:'Salvo manualmente'});
  const db = globalThis.__registration;
  const batch = db.batch.bind(db);
  db.batch = operations => {
    db.batch = batch;
    sql.exec(`INSERT INTO customers(id,customer_code,tax_id,name,payer_name,phone,payer_contact,delivery_address,created_at,updated_at)
      VALUES('concurrent','99','11144477735','Concorrente','','','','','2026-12-01','2026-12-01')`);
    return batch(operations);
  };
  assert.deepEqual(await importCsv(rows),{created:1,updated:0,skipped:2});
  assert.equal(customer(first.id).name,'Salvo manualmente');
  assert.equal(customer('concurrent').customer_code,'99');
  assert.equal((await search('Três')).total,1);
});

test('CSV preview and confirmation reject unauthenticated, malformed and oversized requests before writing', async t => {
  fixture(t);
  const {rows} = parseCustomersCsv('Código;Nome;CPF/CNPJ\n81;Um;52998224725');
  assert.equal((await sendCsv({preview:rows,rows})).status,400);
  for (const key of ['preview','rows']) {
    assert.equal((await sendCsv({[key]:rows},{})).status,401);
    assert.equal((await sendCsv({[key]:rows},{...headers,origin:'https://other.test'})).status,400);
    assert.equal((await sendCsv({[key]:[...rows,{...rows[0],tax_id:'000'}]})).status,400);
    assert.equal((await sendCsv({[key]:Array(10001).fill(rows[0])})).status,400);
  }
  assert.equal((await search('')).total,0);
});

test('a failure in a later CSV chunk rolls back earlier inserts and the whole file can be retried', async t => {
  const {sql} = fixture(t);
  const lines = Array.from({length:85}, (_,index) => {
    // Generate distinct synthetic CPFs with valid check digits for a multi-chunk file.
    let cpf = String(100000000+index);
    while (cpf.length < 11) {
      const sum = [...cpf].reduce((total,digit,i)=>total+Number(digit)*(cpf.length+1-i),0);
      cpf += String((sum*10%11)%10);
    }
    return [index+1,'Loja '+index,cpf].join(';');
  });
  const {rows,invalid} = parseCustomersCsv(['Código;Nome;CPF/CNPJ',...lines].join('\n'));
  assert.deepEqual(invalid,[]);
  sql.exec(`CREATE TRIGGER stop_import BEFORE INSERT ON customers WHEN NEW.customer_code='84'
    BEGIN SELECT RAISE(ABORT,'simulated interruption'); END;`);
  assert.equal((await sendCsv({rows})).status,400);
  assert.equal((await search('')).total,0);
  sql.exec('DROP TRIGGER stop_import');
  assert.deepEqual(await importCsv(rows),{created:85,updated:0,skipped:0});
  assert.deepEqual(await previewCsv(rows),{indexes:[],existing:85,duplicates:0});
});

test('optional profile fields do not bypass access, origin, approval or upload checks', async t => {
  const {customer,objects} = fixture(t);
  assert.equal((await api.GET(new Request(endpoint))).status,401);
  assert.equal((await post({},{})).status,401);
  assert.equal((await post({},{...headers,origin:'https://other.test'})).status,400);
  for (const fields of [{risk_class:'A'},{credit_limit:'50000'},{id:'missing'}])
    assert.equal((await post(fields)).status,400);
  assert.equal((await post({photo:new File(['test'],'file.txt',{type:'text/plain'})})).status,400);
  assert.equal((await search('')).total,0);
  const {id} = await save({photo:new File(['test'],'file.jpg',{type:'image/jpeg'})});
  assert.ok(objects.has(customer(id).photo_key));
  assert.equal((await post({id,risk_class:'B'})).status,400);
  assert.equal((await post({id,credit_limit:'1'})).status,400);
  assert.equal(customer(id).credit_limit,0);
  assert.equal(customer(id).risk_class,null);
});
