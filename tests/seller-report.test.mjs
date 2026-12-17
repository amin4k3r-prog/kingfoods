import {test} from 'node:test';import assert from 'node:assert/strict';
import {prepareSellerTitles,buildSellerPdf,reportDay,groupSellerTitles} from '../lib/seller-report.ts';
const row=(id,due,seller='Vendedor Teste')=>({id,document:id,title:id,customer_id:'c',customer:'Cliente Teste',due,amount:10000,seller,customer_code:'123',customer_name:'Cliente Teste',customer_seller:null});
const rows=[row('HOJE','2026-10-02'),row('FUTURO','2026-10-03'),row('RECENTE','2026-10-01'),row('ANTIGO','2026-09-01')];
test('only strictly overdue titles enter selection and totals',()=>{const r=prepareSellerTitles(rows,'2026-10-02');assert.deepEqual(r.map(x=>x.id),['ANTIGO','RECENTE']);assert.equal(r.reduce((n,x)=>n+x.amount,0),20000);assert.ok(r.every(x=>x.days>0&&x.status==='Vencido'));});
test('due ordering works both ways and retains seller groups',()=>{const r=prepareSellerTitles([...rows,row('OUTRO','2026-09-15','Outro')],'2026-10-02','newest');assert.deepEqual(groupSellerTitles(r).find(([name])=>name==='Vendedor Teste')[1].map(x=>x.id),['RECENTE','ANTIGO']);assert.deepEqual(rows.map(x=>x.id),['HOJE','FUTURO','RECENTE','ANTIGO']);});
test('Brazil day boundary excludes titles due today even after UTC midnight',()=>{assert.equal(reportDay(new Date('2026-10-03T01:00:00Z')),'2026-10-02');assert.deepEqual(prepareSellerTitles(rows,reportDay(new Date('2026-10-03T01:00:00Z'))).map(x=>x.id),['ANTIGO','RECENTE']);});
test('PDF defensively excludes not-yet-due rows and honors sort',()=>{const issued=new Date('2026-10-02T15:00:00Z');const raw=new TextDecoder().decode(buildSellerPdf(rows,issued,'newest'));const decoded=raw.replace(/\\([0-7]{3})/g,(_,v)=>String.fromCharCode(parseInt(v,8)));assert.ok(!decoded.includes('HOJE'));assert.ok(!decoded.includes('FUTURO'));assert.ok(decoded.indexOf('RECENTE')<decoded.indexOf('ANTIGO'));assert.match(decoded,/TÍTULOS VENCIDOS/);assert.throws(()=>buildSellerPdf(rows.slice(0,2),issued));});

const readPdf=(titles)=>new TextDecoder().decode(buildSellerPdf(titles,new Date('2026-10-02T15:00:00Z')))
  .replace(/\\([0-7]{3})/g,(_,v)=>String.fromCharCode(parseInt(v,8)))
  .replace(/\u00a0/g,' ');

test('seller pages separate portfolios and retain the selected totals and contact scripts',()=>{
  const pdf=readPdf([row('DOC1','2026-09-01','Ana'),row('DOC2','2026-09-01','Ana'),row('DOC3','2026-10-01','João')]);
  const pages=pdf.split('stream\n').filter(p=>p.includes('Relatório de cobrança'));
  assert.equal(pages.length,2);
  assert.match(pages[0],/Ana.*R\$ 200,00.*31 dias.*DOC1.*DOC2/s);
  assert.doesNotMatch(pages[0],/DOC3/);
  assert.match(pages[1],/João.*DOC3.*1 dia.*Total geral.*R\$ 300,00/s);
  for(const page of pages) {
    assert.match(page,/PRIMEIRO CONTATO/);
    assert.match(page,/PAGAMENTO INFORMADO/);
  }
});

test('long portfolios repeat column labels and preserve each document exactly once',()=>{
  const titles=Array.from({length:40},(_,i)=>({
    ...row('COD'+String(i).padStart(3,'0'),'2026-09-15'),
    customer_name:'Distribuidora de Alimentos e Mercado da Praça Central'
  }));
  const pdf=readPdf(titles);
  const pages=pdf.split('stream\n').filter(p=>p.includes('Relatório de cobrança'));
  assert.ok(pages.length>1);
  assert.equal(pdf.match(/PRIMEIRO CONTATO/g)?.length,1);
  for(const page of pages) assert.match(page,/R\$ 4.000,00.*VENCIMENTO.*COD/s);
  assert.deepEqual(pdf.match(/COD\d{3}/g),titles.map(t=>t.id));
});
