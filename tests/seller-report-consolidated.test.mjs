import {test} from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync} from 'fflate';
import {buildSellerDownload,buildSellerPdf,prepareSellerTitles} from '../lib/seller-report.ts';

const day='2026-12-18';
const issued=new Date('2026-12-19T01:00:00Z'); // Still the 18th in Brasília.
const title=(id,customer,due,amount)=>({
  id,title:id,document:id,customer_id:customer,customer,customer_name:customer,
  customer_code:null,seller:'Ana Lima',customer_seller:null,due,amount,
});
const selection=prepareSellerTitles([
  title('NF-01','Mercado Central','2026-12-17',1100),
  title('NF-02','Mercado Central','2026-12-18',2200),
  title('NF-03','Mercado Central','2026-12-19',3300),
  title('NF-04','Loja Sul','2026-11-18',4400),
],'2026-12-18','open');
const decode=bytes=>new TextDecoder().decode(bytes)
  .replace(/\\([0-7]{3})/g,(_,v)=>String.fromCharCode(parseInt(v,8))).replace(/\u00a0/g,' ');
const download=(rows,format='consolidated',scope='open')=>buildSellerDownload(rows,issued,undefined,format,scope);

test('a single internal PDF groups selected open titles and reconciles all balances',async()=>{
  const file=await download([...selection].reverse());
  assert.equal(file.type,'application/pdf');
  assert.match(file.name,/Uso-Interno-2026-12-18\.pdf$/);
  const pdf=decode(file.bytes);
  assert.match(pdf,/^%PDF-.*USO INTERNO.*Títulos em aberto/s);
  assert.match(pdf,/TOTAL SELECIONADO.*R\$ 110,00.*VENCIDOS.*R\$ 55,00.*EM DIA.*R\$ 55,00/s);
  assert.match(pdf,/Loja Sul.*SUBTOTAL.*R\$ 44,00.*NF-04.*Ana Lima.*18\/11\/2026.*Vencido · 30 dias/s);
  assert.match(pdf,/Mercado Central.*SUBTOTAL.*R\$ 66,00.*NF-03.*A vencer.*NF-02.*Vence hoje.*NF-01.*Vencido · 1 dia/s);
  assert.doesNotMatch(pdf,/previsão de pagamento|comprovante|\b0 dias/);
  assert.deepEqual(pdf.match(/NF-\d+/g),['NF-04','NF-03','NF-02','NF-01']);
});

test('the consolidated report respects the scope, unchecked rows and separate unlinked accounts',async()=>{
  const pdf=decode((await download(selection.filter(row=>row.id!=='NF-04'),'consolidated','overdue')).bytes);
  assert.match(pdf,/Títulos vencidos.*R\$ 11,00.*NF-01/s);
  assert.doesNotMatch(pdf,/NF-0[234]|Loja Sul/);
  const unlinked=selection.slice(0,2).map(row=>({...row,customer_id:null}));
  const unlinkedPdf=decode((await download(unlinked)).bytes);
  assert.equal(unlinkedPdf.match(/SUBTOTAL/g)?.length,2);
  await assert.rejects(download([]),/Selecione/);
});

test('open customer statements remain isolated and never solicit early payment',async()=>{
  const file=await download(selection,'customer');
  assert.equal(file.type,'application/zip');
  const files=Object.values(unzipSync(file.bytes)).map(decode);
  assert.equal(files.length,2);
  const statement=files.find(pdf=>pdf.includes('Mercado Central'));
  assert.match(statement,/R\$ 66,00.*SITUAÇÃO.*A vencer.*Vence hoje.*Vencido · 1 dia.*extrato/s);
  assert.doesNotMatch(statement,/Loja Sul|NF-04|Ana Lima|USO INTERNO|previsão de pagamento|comprovante/);
  const customer=files.find(pdf=>pdf.includes('Loja Sul'));
  assert.match(customer,/R\$ 44,00.*NF-04.*previsão de pagamento/s);
  assert.doesNotMatch(customer,/Mercado Central|NF-0[123]|Ana Lima|USO INTERNO/);
  const onlyFuture=await download(selection.filter(row=>row.due>day),'customer');
  assert.equal(onlyFuture.type,'application/pdf');
  assert.match(decode(onlyFuture.bytes),/NF-03.*A vencer.*extrato/s);
  assert.throws(()=>buildSellerPdf(selection,issued,undefined,'open'),/separado/);
});

test('continuation pages retain the client and column headings without duplicating totals or titles',async()=>{
  const rows=Array.from({length:60},(_,i)=>title('REF'+String(i).padStart(3,'0'),'Distribuidora de Alimentos','2026-12-18',100));
  const pdf=decode((await download(prepareSellerTitles(rows,day,'open'))).bytes);
  const pages=pdf.split('stream\n').filter(p=>p.includes('USO INTERNO'));
  assert.ok(pages.length>1);
  for(const [i,page] of pages.entries()){
    assert.match(page,/TOTAL SELECIONADO.*R\$ 60,00.*VENDEDOR.*VENCIMENTO.*Distribuidora de Alimentos.*REF/s);
    assert.ok(page.includes('Página '+(i+1)+' de '+pages.length));
  }
  assert.equal(pdf.match(/SUBTOTAL/g)?.length,1);
  assert.equal(pdf.match(/CONTINUAÇÃO/g)?.length,pages.length-1);
  assert.deepEqual(pdf.match(/REF\d{3}/g),rows.map(row=>row.id));
});
