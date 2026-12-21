import {test} from 'node:test';import assert from 'node:assert/strict';
import {unzipSync} from 'fflate';
import {buildSellerDownload,filterSellerTitles,selectedSellerTitles,verifyCustomerSelection,verifyChargeTypes,prepareSellerTitles,buildSellerPdf,reportDay,reportIssueDate,groupSellerTitles} from '../lib/seller-report.ts';
const row=(id,due,seller='Vendedor Teste')=>({id,document:id,title:id,customer_id:'c',customer:'Cliente Teste',due,amount:10000,seller,customer_code:'123',customer_name:'Cliente Teste',customer_seller:null});
const rows=[row('HOJE','2026-10-02'),row('FUTURO','2026-10-03'),row('RECENTE','2026-10-01'),row('ANTIGO','2026-09-01')];
test('only strictly overdue titles enter selection and totals',()=>{const r=prepareSellerTitles(rows,'2026-10-02');assert.deepEqual(r.map(x=>x.id),['RECENTE','ANTIGO']);assert.equal(r.reduce((n,x)=>n+x.amount,0),20000);assert.ok(r.every(x=>x.days>0&&x.status==='Vencido'));});
test('seller groups keep descending due dates without changing input',()=>{
  const r=prepareSellerTitles([...rows].reverse().concat(row('OUTRO','2026-09-15','Outro')),'2026-10-02');
  assert.deepEqual(r.map(x=>x.id),['RECENTE','OUTRO','ANTIGO']);
  assert.deepEqual(groupSellerTitles(r).find(([name])=>name==='Vendedor Teste')[1].map(x=>x.id),['RECENTE','ANTIGO']);
  assert.deepEqual(rows.map(x=>x.id),['HOJE','FUTURO','RECENTE','ANTIGO']);
});
test('Brazil day boundary excludes titles due today even after UTC midnight',()=>{assert.equal(reportDay(new Date('2026-10-03T01:00:00Z')),'2026-10-02');assert.deepEqual(prepareSellerTitles(rows,reportDay(new Date('2026-10-03T01:00:00Z'))).map(x=>x.id),['RECENTE','ANTIGO']);});
test('PDF defensively excludes not-yet-due rows and honors sort',()=>{const issued=new Date('2026-10-02T15:00:00Z');const raw=new TextDecoder().decode(buildSellerPdf(rows,issued));const decoded=raw.replace(/\\([0-7]{3})/g,(_,v)=>String.fromCharCode(parseInt(v,8)));assert.ok(!decoded.includes('HOJE'));assert.ok(!decoded.includes('FUTURO'));assert.ok(decoded.indexOf('RECENTE')<decoded.indexOf('ANTIGO'));assert.match(decoded,/TOTAL EM ABERTO/);assert.throws(()=>buildSellerPdf(rows.slice(0,2),issued));});

const readPdf=(titles)=>new TextDecoder().decode(buildSellerPdf(titles,new Date('2026-10-02T15:00:00Z')))
  .replace(/\\([0-7]{3})/g,(_,v)=>String.fromCharCode(parseInt(v,8)))
  .replace(/\u00a0/g,' ').replace(/\u0097/g,'—');

test('PDF shows the original document, its issue date, due date and report generation separately',()=>{
  const pdf=readPdf([
    {...row('12345 - 1 - A','2026-10-01'),issue_date:'2026-09-17'},
    {...row('12345 - 2 - A','2026-09-28'),issue_date:null},
    row('LEGADO','2026-09-24'),
  ]);
  assert.match(pdf,/RELATÓRIO GERADO EM.*02\/10\/2026.*TÍTULO.*EMISSÃO.*VENCIMENTO.*ATRASO/s);
  assert.match(pdf,/12345 - 1 - A.*17\/09\/2026.*01\/10\/2026.*1 dia/s);
  assert.match(pdf,/12345 - 2 - A.*—.*28\/09\/2026.*LEGADO.*—.*24\/09\/2026/s);
  assert.doesNotMatch(pdf,/DATA DE EMISSÃO|VENDEDOR|Vendedor Teste/);
  assert.equal(reportIssueDate('2026-02-29'),'—');
  assert.equal(reportIssueDate('2024-02-29'),'29/02/2024');
});

test('the statement contains only the customer and no internal sales information',()=>{
  const pdf=readPdf([row('DOC1','2026-09-01','Ana'),row('DOC2','2026-10-01','João')]);
  assert.match(pdf,/Cliente Teste.*R\$ 200,00.*DOC2.*1 dia útil.*DOC1.*23 dias úteis/s);
  assert.match(pdf,/previsão de pagamento.*comprovante/s);
  assert.doesNotMatch(pdf,/Ana|João|vendedor|relatório de cobrança|uso interno|primeiro contato|mensagens para o cliente/i);
});

test('a single PDF never combines different customers or unlinked titles with identical names',()=>{
  const a=row('DOC1','2026-09-01');
  const b=row('DOC2','2026-09-02');
  assert.throws(()=>readPdf([a,{...b,customer_id:'other'}]),/separado/);
  assert.throws(()=>readPdf([a,b].map(r=>({...r,customer_id:null}))),/separado/);
  assert.match(readPdf([{...a,customer_id:null}]),/DOC1/);
});

test('long portfolios repeat column labels and preserve each document exactly once',()=>{
  const titles=Array.from({length:40},(_,i)=>({
    ...row('COD'+String(i).padStart(3,'0'),'2026-09-15'),
    customer_name:'Distribuidora de Alimentos e Mercado da Praça Central'
  }));
  const pdf=readPdf(titles);
  const pages=pdf.split('stream\n').filter(p=>p.includes('TOTAL EM ABERTO'));
  assert.ok(pages.length>1);
  assert.doesNotMatch(pdf,/Vendedor Teste|relatório de cobrança/i);
  assert.equal(pdf.match(/previsão de pagamento/g)?.length,1);
  for(const page of pages) assert.match(page,/R\$ 4.000,00.*EMISSÃO.*VENCIMENTO.*COD/s);
  assert.deepEqual(pdf.match(/COD\d{3}/g),titles.map(t=>t.id));
});

const issued=new Date('2026-10-02T15:00:00Z');
const selection=prepareSellerTitles([
  row('DOC-OLD','2026-09-01','Bruno'),
  {...row('DOC-MIDDLE','2026-09-15','Ana'),customer_id:'b',customer_code:'456'},
  row('DOC-NEW','2026-10-01','Ana'),
  row('FUTURO','2026-10-03','Ana'),
],'2026-10-02');
const decodePdf=bytes=>new TextDecoder().decode(bytes)
  .replace(/\\([0-7]{3})/g,(_,v)=>String.fromCharCode(parseInt(v,8))).replace(/\u00a0/g,' ');

test('TODOS merges sellers in descending due date order and permits filtering',()=>{
  assert.deepEqual(filterSellerTitles(selection,'').map(r=>r.id),['DOC-NEW','DOC-MIDDLE','DOC-OLD']);
  assert.deepEqual(filterSellerTitles(selection,'Ana').map(r=>r.id),['DOC-NEW','DOC-MIDDLE']);
  assert.deepEqual(selectedSellerTitles(selection,new Set()),[]);
});

test('weekends freeze delays and the PDF retains the original due dates after deferral', async()=>{
  const titles=['2026-12-17','2026-12-18','2026-12-19','2026-12-20'].map(d=>row('NF'+d.slice(-2),d));
  for(const day of ['2026-12-19','2026-12-20']){
    const all=prepareSellerTitles(titles,day,'open');
    assert.deepEqual(all.map(r=>[r.id,r.days,r.status]),[
      ['NF20',0,'A vencer'],['NF19',0,'A vencer'],['NF18',0,'Em dia'],['NF17',1,'Vencido'],
    ]);
    assert.deepEqual(prepareSellerTitles(titles,day).map(r=>r.id),['NF17']);
  }
  const monday=prepareSellerTitles(titles,'2026-12-21','open');
  assert.deepEqual(monday.map(r=>[r.days,r.status]),[[0,'Vence hoje'],[0,'Vence hoje'],[1,'Vencido'],[2,'Vencido']]);
  for(const format of ['customer','consolidated']){
    const pdf=decodePdf((await buildSellerDownload(monday,new Date('2026-12-21T14:00:00Z'),undefined,format,'open')).bytes);
    assert.match(pdf,/NF20.*20\/12\/2026.*Vence hoje.*NF19.*19\/12\/2026.*Vence hoje.*NF18.*Vencido · 1 dia útil.*NF17.*Vencido · 2 dias úteis/s);
  }
  assert.deepEqual(prepareSellerTitles(titles,'2026-12-22').map(r=>r.days),[1,1,2,3]);
});

test('report search matches names without accents, customer codes and titles within the seller filter',()=>{
  const items=selection.map(r=>r.customer_id==='b'?{...r,clientLabel:'Empório Goiás'}:r);
  for(const query of ['  EMPORIO goias ', '456', 'doc-middle']){
    assert.deepEqual(filterSellerTitles(items,'Ana',query).map(r=>r.id),['DOC-MIDDLE']);
    assert.deepEqual(filterSellerTitles(items,'Bruno',query),[]);
  }
  assert.deepEqual(filterSellerTitles(items,'','  '),items);
});

test('payment method search respects the seller filter and original ERP labels',()=>{
  const items=selection.map((r,i)=>({...r,charge_type:['PIX','Débito em conta','DINHEIRO'][i]}));
  assert.deepEqual(filterSellerTitles(items,'Ana',' pix '),[items[0]]);
  assert.deepEqual(filterSellerTitles(items,'Ana','DEBITO EM CONTA'),[items[1]]);
  assert.deepEqual(filterSellerTitles(items,'Ana','dinheiro'),[]);
  assert.deepEqual(filterSellerTitles(items,'','dinheiro'),[items[2]]);
  assert.deepEqual(filterSellerTitles(selection,'','nao informado'),selection);
});

test('both PDFs pair each document with its own payment method, including open and legacy titles',async()=>{
  const items=prepareSellerTitles(['BOLETO',' PiX ','DEPOSITO EM CONTA','Débito em conta','DINHEIRO',null].map(
    (charge_type,i)=>({...row('REF'+i,'2026-10-0'+(6-i)),charge_type})
  ),'2026-10-02','open');
  for(const format of ['customer','consolidated']){
    const pdf=decodePdf((await buildSellerDownload(items,issued,undefined,format,'open')).bytes);
    assert.match(pdf,/TÍTULO \/ COBRANÇA.*EMISSÃO.*VENCIMENTO/s);
    assert.match(pdf,/REF0.*Boleto.*06\/10\/2026.*REF1.*Pix.*05\/10\/2026.*REF2.*DEPOSITO EM CONTA.*04\/10\/2026/s);
    assert.match(pdf,/REF3.*Débito em conta.*03\/10\/2026.*REF4.*DINHEIRO.*02\/10\/2026.*REF5.*Não informado.*01\/10\/2026/s);
    assert.doesNotMatch(pdf,/Vendedor Teste/);
  }
});

test('wrapped methods stay on the same page as their documents in both PDFs',async()=>{
  const items=prepareSellerTitles(Array.from({length:32},(_,i)=>({
    ...row('DOC'+String(i).padStart(2,'0'),'2026-10-01'),
    charge_type:'Depósito ou transferência bancária em conta corrente',
  })),'2026-10-02');
  for(const format of ['customer','consolidated']){
    const pdf=decodePdf((await buildSellerDownload(items,issued,undefined,format)).bytes);
    const pages=pdf.split('stream\n').filter(page=>page.includes('TÍTULO / COBRANÇA'));
    assert.ok(pages.length>1);
    assert.deepEqual(pdf.match(/DOC\d{2}/g),items.map(row=>row.id));
    for(const page of pages){
      const count=page.match(/DOC\d{2}/g).length;
      assert.equal(page.match(/Depósito/g).length,count);
      assert.equal(page.match(/corrente/g).length,count);
    }
  }
});

test('a changed payment method requires reviewing the selection before downloading',()=>{
  const chosen=[{...selection[0],charge_type:'PIX'}];
  const current=charge_type=>new Map([[chosen[0].id,{...chosen[0],charge_type}]]);
  assert.doesNotThrow(()=>verifyChargeTypes(chosen,current(' Pix ')));
  assert.throws(()=>verifyChargeTypes(chosen,current('BOLETO')),/tipo de cobrança/);
});

test('checked titles across sellers produce a ZIP with individual customer totals and newest first',async()=>{
  const checked=new Set(['DOC-OLD','DOC-MIDDLE','DOC-NEW']);
  const download=await buildSellerDownload(selectedSellerTitles(selection,checked),issued);
  assert.equal(download.type,'application/zip');
  const files=unzipSync(download.bytes);
  assert.equal(Object.keys(files).length,2);
  const [first,second]=Object.values(files).map(decodePdf);
  assert.match(first,/R\$ 200,00.*DOC-NEW.*DOC-OLD/s);
  assert.doesNotMatch(first,/DOC-MIDDLE|Bruno|Ana|FUTURO/);
  assert.match(second,/R\$ 100,00.*DOC-MIDDLE/s);
  assert.doesNotMatch(second,/DOC-NEW|DOC-OLD|FUTURO/);
});

test('only checked titles enter each PDF even if another title belongs to the same customer',async()=>{
  const checked=new Set(['DOC-OLD','DOC-MIDDLE']);
  const chosen=selectedSellerTitles(selection,checked);
  const download=await buildSellerDownload(chosen,issued);
  const files=Object.values(unzipSync(download.bytes)).map(decodePdf);
  assert.equal(files.length,2);
  for(const pdf of files){
    assert.match(pdf,/R\$ 100,00/);
    assert.doesNotMatch(pdf,/DOC-NEW/);
  }
  assert.match(files[0],/DOC-MIDDLE/);
  assert.match(files[1],/DOC-OLD/);
  checked.delete('DOC-MIDDLE');
  const single=await buildSellerDownload(selectedSellerTitles(selection,checked),issued);
  assert.equal(single.type,'application/pdf');
  assert.match(decodePdf(single.bytes),/DOC-OLD/);
  assert.doesNotMatch(decodePdf(single.bytes),/DOC-MIDDLE|DOC-NEW/);
});

test('one recipient always gets a newest-first PDF even when input is reversed',async()=>{
  const single=selectedSellerTitles(selection,new Set(['DOC-OLD','DOC-NEW']));
  const file=await buildSellerDownload([...single].reverse(),issued);
  assert.equal(file.type,'application/pdf');
  assert.equal(file.name,'Cliente Teste.pdf');
  assert.match(decodePdf(file.bytes),/DOC-NEW.*DOC-OLD/s);
  assert.doesNotMatch(decodePdf(file.bytes),/DOC-MIDDLE/);
});

test('customer PDFs use just the displayed name, both directly and in a ZIP',async()=>{
  const a={...selection[0],customer_name:'Empório São José & Filhos'};
  const b={...selection[1],customer_name:null,customer:'Mercado Central - Loja 2'};
  const single=await buildSellerDownload([a],issued);
  assert.equal(single.name,'Empório São José & Filhos.pdf');
  const zip=await buildSellerDownload([a,b],issued);
  assert.equal(zip.name,'King-Foods-Cobrancas-2026-10-02.zip');
  const files=unzipSync(zip.bytes);
  assert.deepEqual(Object.keys(files),[single.name,'Mercado Central - Loja 2.pdf']);
  assert.deepEqual(files[single.name],single.bytes);
});

test('unlinked titles with identical names stay separate and filenames are safe',async()=>{
  const unlinked=selection.map(x=>({...x,customer_id:null,customer_name:'../Cliente / Teste',customer_code:null}));
  const files=unzipSync((await buildSellerDownload(unlinked,issued)).bytes);
  assert.deepEqual(Object.keys(files),['Cliente Teste.pdf','Cliente Teste (2).pdf','Cliente Teste (3).pdf']);
  for(const [name,bytes] of Object.entries(files)){
    assert.doesNotMatch(name,/[\\/]/);
    assert.equal(decodePdf(bytes).match(/DOC-(NEW|OLD|MIDDLE)/g)?.length,1);
  }
});

test('ZIP entries stay distinct on case-insensitive systems and respect existing suffixes',async()=>{
  const names=['Loja','LOJA','Loja (2)'];
  const input=selection.map((r,i)=>({...r,customer_id:String(i),customer_name:names[i]}));
  const files=unzipSync((await buildSellerDownload(input,issued)).bytes);
  assert.deepEqual(Object.keys(files),['Loja.pdf','LOJA (3).pdf','Loja (2).pdf']);
});

test('single PDFs keep a usable filename for unusual customer labels',async()=>{
  const file=customer_name=>buildSellerDownload([{...selection[0],customer_name}],issued);
  assert.equal((await file('  São João.PDF  ')).name,'São João.pdf');
  assert.equal((await file('.. / : * ? | \\')).name,'Cliente.pdf');
  assert.equal((await file('NUL')).name,'_NUL.pdf');
  const long=await file('A'+'ç'.repeat(160));
  assert.ok(Buffer.byteLength(long.name)<=255);
  assert.match(long.name,/^Aç+\.pdf$/);
});

test('a changed customer or missing title stops the download',async()=>{
  assert.doesNotThrow(()=>verifyCustomerSelection(selection,[...selection].reverse()));
  assert.throws(()=>verifyCustomerSelection(selection,selection.slice(1)),/cadastro/);
  assert.throws(()=>verifyCustomerSelection(selection,selection.map(r=>({...r,customer_id:'other'}))),/cadastro/);
  await assert.rejects(buildSellerDownload([],issued),/Selecione/);
});
