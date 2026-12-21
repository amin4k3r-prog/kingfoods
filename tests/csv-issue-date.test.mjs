import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../lib/csv-import.ts', import.meta.url), 'utf8')
  .replace('"./customer-registration.mjs"', JSON.stringify(new URL('../lib/customer-registration.mjs', import.meta.url).href))
  .replace('"./policy"',  JSON.stringify(new URL('../lib/policy.ts', import.meta.url).href));
const js = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const { decodeCsv, previewReceivablesCsv } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('reads issue dates for existing and new installments in a Windows-1252 receivables export', () => {
  const csv = [
    'Contas a receber por cliente',
    'Razão Social;Fantasia;Documento;Emissão;Vencimento;Tipo cobrança;Vendedor;Op. Faturamento;Valor;Desconto;Juros;Valor pago;Saldo',
    '123 - Loja Exemplo;Loja;"=""09999 - 1 - 1""";2026-12-05;12/12/2026;Boleto;Teste;Venda;950,00;0;0;100;850,00',
    '123 - Loja Exemplo;Loja;"=""09999 - 1 - 2""";2026-12-05;19/12/2026;Boleto;Teste;Venda;950,00;0;0;0;950,00',
  ].join('\r\n');
  const text = decodeCsv(Uint8Array.from(Buffer.from(csv, 'latin1')).buffer);
  const preview = previewReceivablesCsv(text, [{ document: '09999 - 1 - 1', customer_id: 'client' }], []);
  assert.deepEqual(preview.invalid, []);
  assert.equal(preview.valid.length, 1);
  assert.equal(preview.rows[0].customer_id, 'client');
  assert.deepEqual(preview.rows.map(r => [r.document, r.issue_date, r.due, r.amount]), [
    ['09999 - 1 - 1', '2026-12-05', '2026-12-12', 85000],
    ['09999 - 1 - 2', '2026-12-05', '2026-12-19', 95000],
  ]);
});

test('preserves each installment’s payment method from the ERP without guessing missing values', () => {
  const methods = ['BOLETO', 'PIX', 'DEPOSITO EM CONTA', 'Débito em conta', 'DINHEIRO', ''];
  const csv = [
    'Documento;Fantasia;Vencimento;Saldo;Tipo cobrança',
    ...methods.map((method, i) => `1001 - 1 - ${i+1};Loja;15/03/2026;30,00;${method}`),
  ].join('\n');
  const { rows, invalid } = previewReceivablesCsv(csv, [], []);
  assert.deepEqual(invalid, []);
  assert.deepEqual(rows.map(r => r.charge_type), methods.map(value => value || 'Não informado'));
});

test('matches issue date aliases regardless of accents and converts Brazilian dates', () => {
  for (const label of ['Data de emissão', 'Data Emissão', 'Emissao', 'DATA  DE EMISSAO']) {
    const csv = 'Documento;Fantasia;Vencimento;Saldo;' + label + '\nA;Loja;01/03/2024;50,00;29/02/2024';
    const { rows } = previewReceivablesCsv(csv, [], []);
    assert.equal(rows[0].issue_date, '2024-02-29');
    assert.equal(rows[0].due, '2024-03-01');
  }
});

test('absent, blank or invalid issue dates keep the title without guessing the date', () => {
  for (const value of [undefined, '', '2026-02-29', '31/02/2026', 'inválida']) {
    const csv = 'Documento;Fantasia;Vencimento;Saldo' + (value === undefined ? '' : ';Emissão')
      + '\nA;Loja;15/03/2026;50,00' + (value === undefined ? '' : ';' + value);
    const { rows, invalid } = previewReceivablesCsv(csv, [], []);
    assert.deepEqual(invalid, []);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].issue_date, null);
    assert.equal(rows[0].due, '2026-03-15');
  }
});

test('migrating and reimporting a title preserves balances, issue dates and the original record', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const { readdirSync } = await import('node:fs');
  const sql = new DatabaseSync(':memory:');
  t.after(() => { sql.close(); delete globalThis.__issueDb; });
  const migrations = new URL('../drizzle/', import.meta.url);
  for (const name of readdirSync(migrations).filter(n => /^000[0-7].*\.sql$/.test(n)).sort()) {
    sql.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }
  sql.exec("INSERT INTO cards(id,title,document,due,amount,created) VALUES('card1','A','A','2026-12-18',2200,'2026-12-16')");
  sql.exec(readFileSync(new URL('0008_title_issue_date.sql',migrations),'utf8'));
  sql.exec(readFileSync(new URL('0009_payment_history.sql',migrations),'utf8'));
  assert.equal(sql.prepare("SELECT issue_date FROM cards WHERE id='card1'").get().issue_date,null);
  globalThis.__issueDb = {
    prepare(query) {
      const statement = sql.prepare(query);
      let args = [];
      return {
        bind(...values) { args=values; return this; },
        all() { return {results:statement.all(...args)}; },
        run() { return statement.run(...args); },
      };
    },
    batch(operations) { return operations.map(op=>op.run()); },
  };
  const route=readFileSync(new URL('../app/api/import/route.ts',import.meta.url),'utf8')
    .replace("'@/lib/payment-ledger'", JSON.stringify(new URL('../lib/payment-ledger.ts',import.meta.url).href))
    .replace(/import .* from ['"]@\/lib\/auth['"];/, 'const requireUser=async()=>({}); const recordAudit=async()=>{};')
    .replace(/import .* from ['"]@\/lib\/server['"];/, `
      const db=()=>globalThis.__issueDb;
      const sameOrigin=()=>{};
      const failure=e=>Response.json({error:e.message},{status:400});`);
  const code=ts.transpileModule(route, {
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},
  }).outputText;
  const {POST}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  const send=rows=>POST(new Request('https://test/api/import',{
    method:'POST',body:JSON.stringify({rows,presentDocuments:rows.map(row=>row.document)}),
  }));
  const {rows}=previewReceivablesCsv(
    'Documento;Fantasia;Emissão;Vencimento;Saldo\nA;Loja A;2026-12-04;18/12/2026;22,00\nB;Loja B;2026-12-09;23/12/2026;13,00',[],[],
  );
  assert.equal((await send(rows)).status,200);
  const records=()=>sql.prepare('SELECT document,issue_date,amount FROM cards ORDER BY document').all().map(r=>[r.document,r.issue_date,r.amount]);
  assert.deepEqual(records(),[['A','2026-12-04',2200],['B','2026-12-09',1300]]);
  assert.equal((await send([{...rows[0],issue_date:null},{...rows[1],issue_date:'2026-12-08'}])).status,200);
  assert.equal((await send([{...rows[0],issue_date:'2026-02-30'},rows[1]])).status,400);
  assert.deepEqual(records(),[['A','2026-12-04',2200],['B','2026-12-08',1300]]);
  assert.equal(sql.prepare("SELECT created FROM cards WHERE id='card1'").get().created,'2026-12-16');
});
