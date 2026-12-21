import { chargeType } from './charge-type.mjs';
import { effectiveDue, titleAge } from './business-days.mjs';

export type SellerTitle={id:string;document:string|null;title:string;customer_id:string|null;customer:string|null;charge_type?:string|null;issue_date?:string|null;due:string;amount:number;seller:string|null;customer_code:string|null;customer_name:string|null;customer_seller:string|null};
export type ReportTitle=SellerTitle&{sellerLabel:string;clientLabel:string;days:number;status:string;level:number};
export type ReportScope='overdue'|'open';
export type ReportFormat='customer'|'consolidated';
const moneyFormatter=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
export const reportMoney=(cents:number)=>moneyFormatter.format(cents/100);
export const reportDate=(date:string)=>date.split('-').reverse().join('/');
export function reportIssueDate(date?:string|null){
  if(!date||!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '—';
  const timestamp=Date.parse(date);
  return Number.isFinite(timestamp)&&new Date(timestamp).toISOString().slice(0,10)===date?reportDate(date):'—';
}
export const reportDay=(now=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
export const daysLabel=(days:number)=>`${days} ${days===1?'dia útil':'dias úteis'}`;
const sellerName=(value:string|null)=>value?.trim()&& !['não informado','nao informado'].includes(value.trim().toLocaleLowerCase('pt-BR'))?value.trim():'';
export function prepareSellerTitles(rows:SellerTitle[],day=reportDay(),scope:ReportScope='overdue'):ReportTitle[]{
 return [...new Map(rows.map(row=>[row.id,row])).values()].map(row=>{
  const days=Math.max(0,titleAge(row.due,day));
  if(!Number.isFinite(days)||!Number.isSafeInteger(row.amount)||row.amount<0)throw new Error('Há um título com data ou valor inválido. Confira o cadastro antes de exportar.');
  const due=effectiveDue(row.due);
  const status=days>0?'Vencido':due===day?'Vence hoje':due>day?'A vencer':'Em dia';
  return {...row,sellerLabel:sellerName(row.seller)||sellerName(row.customer_seller)||'Sem vendedor informado',clientLabel:row.customer_name||row.customer||'Cliente não informado',days,status,level:days>=30?3:days>=15?2:days>=5?1:0};
 }).filter(row=>scope==='open'||row.days>0).sort((a,b)=>b.due.localeCompare(a.due)||(a.document??a.title).localeCompare(b.document??b.title,'pt-BR')||a.id.localeCompare(b.id));
}
const searchText=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
export function filterSellerTitles(rows:ReportTitle[], seller:string, search=''){
  const query=searchText(search.trim());
  return rows.filter(row=>(!seller||row.sellerLabel===seller) && (!query ||
    [row.clientLabel,row.customer_code,row.document,row.title,chargeType(row.charge_type).label].some(value=>value && searchText(value).includes(query))));
}

export function groupSellerTitles(rows:ReportTitle[]){
 const groups=new Map<string,ReportTitle[]>();
 for(const row of rows){const list=groups.get(row.sellerLabel)??[];list.push(row);groups.set(row.sellerLabel,list);}
 return [...groups].sort(([a],[b])=>a.localeCompare(b,'pt-BR'));
}

// Small client-side vector PDF writer: no server rendering or external service.
// Standard PDF font encoding supports Portuguese and selectable text.
const winAnsi:Record<string,number>={'–':150,'—':151,'‘':145,'’':146,'“':147,'”':148,'€':128,'•':149};
function pdfText(value:string){return '('+Array.from(value.normalize('NFC').replace(/[\r\n\t]/g,' ')).map(char=>{const code=winAnsi[char]??char.charCodeAt(0);return code>255?'?':code<32?' ':`\\${code.toString(8).padStart(3,'0')}`;}).join('')+')';}
function textWidth(value:string,size:number){
  return Array.from(value).reduce((sum,c)=>{
    // Use Helvetica's digit and hyphen widths for installment numbers.
    if(/[0-9]/.test(c)) return sum+0.556*size;
    if(c==='-') return sum+0.333*size;
    return sum+(/[MWmw@%]/.test(c)?1:/[ilI.,:;!'| /]/.test(c)?.3:/[A-ZÀ-Ý]/.test(c)?.78:.62)*size;
  },0);
}
function wrap(value:string,width:number,size:number){
 const lines:string[]=[];let line='';
 for(const word of value.replace(/\s+/g,' ').trim().split(' ')){
  if(line&&textWidth(line+' '+word,size)>width){lines.push(line);line='';}
  for(const char of (line?' ':'')+word){if(textWidth(line+char,size)>width&&line){lines.push(line);line='';}line+=char;}
 }if(line)lines.push(line);return lines.length?lines:[''];
}
// Flatten the dashboard logo on the same charcoal as the PDF header.
// Keep exports usable (with a text wordmark) if the static image is unavailable.
export async function loadSellerLogo():Promise<string | undefined> {
  try {
    const image = new Image();
    image.src = '/king-foods-logo-transparent.png';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 328;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#161616';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', 0.94);
    if (data.startsWith('data:image/jpeg;base64,')) return atob(data.split(',')[1]);
  } catch {
    return;
  }
}

// Widths in thousandths of an em for Helvetica and Helvetica Bold.
// Use the actual advance of the currency string to align cents at the right edge.
function moneyWidth(value:string, size:number) {
  return Array.from(value).reduce((n,c)=>n+(c==='R'?722:/[\s.,]/.test(c)?278:556),0)*size/1000;
}

// Never combine unrelated titles on the basis of a display name alone.
export function customerPdfKey(row:SellerTitle){
  return row.customer_id?.trim() ? 'customer:'+row.customer_id : 'title:'+row.id;
}

const ink='0.086 0.086 0.086', muted='0.33 0.33 0.34', white='1 1 1';
const line='0.87 0.86 0.85', red='0.79 0.075 0.04', gold='1 0.72 0.24';
const ages=['0.25 0.32 0.29','0.55 0.32 0.04','0.78 0.22 0.025',red];
const green='0.06 0.40 0.29';
const statusText=(row:ReportTitle)=>row.days>0?'Vencido · '+daysLabel(row.days):row.status;
const statusSize=(row:ReportTitle,max:number)=>Math.min(max,110/textWidth(statusText(row),1));
const statusColor=(row:ReportTitle)=>row.days>0?red:row.status==='Vence hoje'?'0.60 0.34 0.03':green;

function createReportPdf(issued:Date,logo?:string){
  const clock=issued.toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hour12:false});
  const generatedAt=reportDate(reportDay(issued))+' às '+clock+' (Brasília)';
  const pages:string[][]=[];
  let commands:string[]=[];
  const rect=(x:number,top:number,w:number,h:number,color:string)=>{
    commands.push(color+' rg '+x+' '+(842-top-h)+' '+w+' '+h+' re f');
  };
  const text=(value:string,x:number,top:number,size=10,bold=false,color=ink,spacing=0)=>{
    commands.push('BT /'+(bold?'F2':'F1')+' '+size+' Tf '+spacing+' Tc '+color+' rg 1 0 0 1 '+x+' '+(842-top-size)+' Tm '+pdfText(value)+' Tj ET');
  };
  const label=(value:string,x:number,top:number,color=muted)=>text(value,x,top,8,true,color,0.85);
  function columnLabels(top:number,status='SITUAÇÃO'){
    label('TÍTULO / COBRANÇA',44,top,white);
    label('EMISSÃO',166,top,white);
    label('VENCIMENTO',248,top,white);
    label(status,341,top,white);
    label('VALOR',518,top,white);
  }
  // Keep the document, its payment method and its dates together across page breaks.
  function titleCell(row:ReportTitle,compact=false){
    const size=compact?9.5:11, step=compact?12:14;
    const methodSize=compact?8:8.5, methodStep=compact?10:11;
    const doc=wrap(row.document||row.title,112,size);
    const {label,method}=chargeType(row.charge_type);
    const lines=wrap(label,112,methodSize);
    const color=method==='pix'?green:method==='boleto'?'0.09 0.32 0.61':muted;
    return {
      height:(compact?10:17)+step*doc.length+methodStep*lines.length,
      draw(top:number){
        doc.forEach((part,i)=>text(part,44,top+i*step,size,true));
        lines.forEach((part,i)=>text(part,44,top+doc.length*step+i*methodStep,methodSize,true,color));
        text(reportIssueDate(row.issue_date),166,top,size);
        text(reportDate(row.due),248,top,size);
      },
    };
  }
  const amount=(cents:number,right:number,top:number,width:number,size:number,color=ink)=>{
    const value=reportMoney(cents);
    const fontSize=Math.min(size,width/moneyWidth(value,1));
    text(value,right-moneyWidth(value,fontSize),top+(size-fontSize)/2,fontSize,true,color);
  };
  function newPage(heading?:string){
    commands=[];
    pages.push(commands);
    rect(0,0,595,106,ink);
    if(logo) commands.push('q 123 0 0 90 9 744 cm /Logo Do Q');
    else text('KING FOODS',26,46,12,true,white);
    rect(127,26,0.6,54,'0.32 0.31 0.3');
    if(heading){
      label('CONSOLIDADO  /  USO INTERNO',148,21,gold);
      text(heading,148,37,20,true,white);
      text('Gerado em '+generatedAt,148,69,10,false,'0.86 0.86 0.86');
    }else{
      label('RELATÓRIO GERADO EM',148,33,gold);
      text(generatedAt,148,49,14,true,white);
    }
    // Layered vector flames, clipped to the right of the masthead.
    commands.push('q 1 0 0 1 440 736 cm 0 0 155 106 re W n',
      '0.43 0.055 0.035 rg 0 0 m 37 9 52 19 66 46 c 69 34 65 22 60 19 c 94 31 114 58 107 84 c 136 70 149 53 146 40 c 167 62 174 87 173 115 c 172 0 l f',
      '0.83 0.08 0.02 rg 22 0 m 58 8 80 24 90 56 c 94 44 91 33 86 25 c 122 44 141 76 129 103 c 149 87 157 65 158 56 c 168 38 165 20 160 0 c f',
      '1 0.32 0.035 rg 55 0 m 88 7 101 20 105 35 c 115 25 107 11 107 11 c 135 22 147 50 144 72 c 165 54 170 20 160 0 c f',
      gold+' rg 98 0 m 123 4 132 15 134 23 c 137 18 137 12 136 8 c 151 13 155 24 159 39 c 161 25 l 159 0 l f',
      '1 0.37 0.08 rg 48 37 m 51 44 56 48 55 56 c 48 51 46 44 48 37 c f',
      gold+' rg 83 66 m 89 74 89 80 87 84 c 82 77 81 72 83 66 c f 33 24 m 39 27 40 31 41 34 c 36 32 33 29 33 24 c f Q');
    rect(0,106,595,2,red);
    rect(435,106,100,2,'1 0.32 0.035');
    rect(535,106,60,2,gold);
  }
  function finish(singlePageHeight=842){
    const pageHeight=pages.length===1?Math.min(842,singlePageHeight):842;
    pages.forEach((p,index)=>{
      commands=p;
      rect(32,pageHeight-48,531,0.6,line);
      text('KING FOODS',32,pageHeight-35,8,true,red,0.5);
      text('Financeiro',100,pageHeight-35,8.5,false,muted);
      text('Página '+(index+1)+' de '+pages.length,495,pageHeight-35,8.5,true,muted);
    });
    return serializePdf(pages,pageHeight,logo);
  }
  return {newPage,rect,text,label,columnLabels,titleCell,amount,finish};
}

function serializePdf(pages:string[][],pageHeight:number,logo?:string){
 const objects:string[]=['<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
 // The JPEG is a binary string. Every character in the PDF maps to one byte.
 if(logo) objects.push(`<< /Type /XObject /Subtype /Image /Width 328 /Height 240 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.length} >>\nstream\n${logo}\nendstream`);
 const kids:number[]=[];
 for(const p of pages){const stream=p.join('\n'),pageId=objects.length+1; kids.push(pageId);objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 ${842-pageHeight} 595 842] /Resources << ${logo?'/XObject << /Logo 5 0 R >>':''} /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId+1} 0 R >>`,`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);}
 objects[1]=`<< /Type /Pages /Kids [${kids.map(id=>id+' 0 R').join(' ')}] /Count ${kids.length} >>`;
 let pdf='%PDF-1.4\n';const offsets=[0];objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});const start=pdf.length;
 pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
 const bytes=new Uint8Array(pdf.length);
 for(let i=0;i<pdf.length;i++) bytes[i]=pdf.charCodeAt(i);
 return bytes;
}

export function buildSellerPdf(input:SellerTitle[],issued=new Date(),logo?:string,scope:ReportScope='overdue'){
  const rows=prepareSellerTitles(input,reportDay(issued),scope);
  return customerPdf(rows,issued,logo);
}

function customerPdf(rows:ReportTitle[],issued:Date,logo?:string){
  if(!rows.length) throw new Error('Selecione ao menos um título.');
  const client=rows[0];
  if(rows.some(row=>customerPdfKey(row)!==customerPdfKey(client))){
    throw new Error('Gere um PDF separado para cada cliente.');
  }
  const statement=rows.some(row=>row.days<=0);
  const {newPage,rect,text,label,columnLabels,titleCell,amount,finish}=createReportPdf(issued,logo);
  let y=0;
  const total=reportMoney(rows.reduce((sum,row)=>sum+row.amount,0));
  const names=wrap(client.clientLabel,306,16);
  if(names.length>12) throw new Error('O nome do cliente é muito extenso. Confira o cadastro.');
  function startPage(){
    newPage();
    label('CLIENTE',32,134);
    names.forEach((name,i)=>text(name,32,148+i*19,16,true));
    label('TOTAL EM ABERTO',365,134);
    text(total,365,146,Math.min(20,198/moneyWidth(total,1)),true,red);
    y=194+(names.length-1)*19;
    rect(32,y,531,28,ink);
    columnLabels(y+10,statement?'SITUAÇÃO':'ATRASO');
    y+=28;
  }
  function customerNote(top:number){
    rect(32,top,531,90,'0.976 0.968 0.956');
    rect(32,top,2.5,90,red);
    text('Olá! Tudo bem?',48,top+13,12,true);
    if(statement){
      text('Segue o extrato dos títulos em aberto para sua conferência.',48,top+34,11);
      text('Para calcular o atraso, vencimentos no fim de semana passam para segunda-feira.',48,top+50,11);
    }else{
      text('Poderia nos informar a previsão de pagamento, por favor?',48,top+34,11);
      text('Se já realizou o pagamento, pedimos que nos envie o comprovante para conferência.',48,top+50,11);
    }
    text('Agradecemos a sua atenção.',48,top+66,11);
  }

  startPage();
  for(const [index,row] of rows.entries()){
    const {height,draw}=titleCell(row);
    const reserve=index===rows.length-1?115:0;
    if(y+height+reserve>784 && y>222+(names.length-1)*19) startPage();
    if(y+height+reserve>784) throw new Error('O título contém texto muito extenso para uma página. Confira o documento.');
    const top=y+8;
    draw(top);
    if(statement) text(statusText(row),341,top,statusSize(row,9.5),true,statusColor(row));
    else text(daysLabel(row.days),341,top,11,true,ages[row.level]);
    amount(row.amount,551,top,95,11.5);
    y+=height;
    rect(32,y-0.5,531,0.5,line);
  }
  customerNote(y+24);
  // Short statements fit on a phone without the blank bottom of an A4 page.
  return finish(y+189);
}

// Internal statements share the PDF drawing primitives, never the customer-facing note.
function consolidatedPdf(rows:ReportTitle[],groups:Map<string,ReportTitle[]>,issued:Date,scope:ReportScope,logo?:string){
  const {newPage,rect,text,label,columnLabels,titleCell,amount,finish}=createReportPdf(issued,logo);
  const total=rows.reduce((sum,row)=>sum+row.amount,0);
  const late=rows.filter(row=>row.days>0);
  const overdue=late.reduce((sum,row)=>sum+row.amount,0);
  const clients=[...groups.values()].sort(([a],[b])=>a.clientLabel.localeCompare(b.clientLabel,'pt-BR'));
  const pageBottom=782;
  let y=0;

  function summary(x:number,title:string,cents:number,count:number,color:string){
    label(title,x,128);
    const value=reportMoney(cents);
    text(value,x,141,Math.min(17,155/moneyWidth(value,1)),true,color);
    text(count===1?'1 título':count+' títulos',x,165,9,false,muted);
  }
  function startPage(){
    newPage(scope==='open'?'Títulos em aberto':'Títulos vencidos');
    summary(32,'TOTAL SELECIONADO',total,rows.length,ink);
    summary(217,'VENCIDOS',overdue,late.length,red);
    summary(402,'EM DIA',total-overdue,rows.length-late.length,green);
    rect(201,128,0.6,46,line);
    rect(386,128,0.6,46,line);
    rect(32,193,531,26,ink);
    columnLabels(201);
    y=219;
  }

  startPage();
  for(const titles of clients){
    const first=titles[0];
    const name=wrap(first.clientLabel,334,10.5);
    const headerHeight=19+name.length*13;
    const subtotal=titles.reduce((sum,row)=>sum+row.amount,0);
    for(const [index,row] of titles.entries()){
      const {height,draw}=titleCell(row,true);
      // Keep the group name with its first row and repeat it on continuation pages.
      const pageBreak=y+height+(index===0?headerHeight:0)>pageBottom;
      if(pageBreak) startPage();
      if(index===0||pageBreak){
        if(y+headerHeight+height>pageBottom) throw new Error('O nome ou o título é muito extenso. Confira o cadastro.');
        rect(32,y,531,headerHeight,'0.968 0.963 0.948');
        rect(32,y,2,headerHeight,'0.77 0.57 0.22');
        name.forEach((part,i)=>text(part,44,y+9+i*13,10.5,true));
        if(index===0){
          label('SUBTOTAL',388,y+headerHeight/2-5);
          amount(subtotal,551,y+headerHeight/2-6,100,10.5);
        }else label('CONTINUAÇÃO',468,y+headerHeight/2-5);
        y+=headerHeight;
      }
      const top=y+5;
      draw(top);
      text(statusText(row),341,top,statusSize(row,9),true,statusColor(row));
      amount(row.amount,551,top,95,9.5);
      y+=height;
      rect(32,y-0.5,531,0.5,line);
    }
  }
  return finish();
}

export function selectedSellerTitles(rows:ReportTitle[],selectedIds:ReadonlySet<string>){
  return rows.filter(row=>selectedIds.has(row.id));
}

export function groupCustomerTitles(rows:ReportTitle[]){
  const groups=new Map<string,ReportTitle[]>();
  for(const row of rows){
    const key=customerPdfKey(row);
    const group=groups.get(key);
    if(group) group.push(row);
    else groups.set(key,[row]);
  }
  return groups;
}

export function verifyCustomerSelection(expected:ReportTitle[],fresh:ReportTitle[]){
  const keys=new Map(expected.map(row=>[row.id,customerPdfKey(row)]));
  if(fresh.length!==keys.size || fresh.some(row=>keys.get(row.id)!==customerPdfKey(row))){
    throw new Error('O cadastro dos títulos mudou. Confira os clientes antes de exportar.');
  }
}

export function verifyChargeTypes(chosen:ReportTitle[],current:ReadonlyMap<string,ReportTitle>){
  if(chosen.some(row=>chargeType(row.charge_type).label!==chargeType(current.get(row.id)?.charge_type).label)){
    throw new Error('O tipo de cobrança de um título mudou. Confira a seleção antes de exportar.');
  }
}

function customerFileBase(label:string){
  const clean=label.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]+/gu,' ')
    .replace(/\s+/g,' ').trim().replace(/\.pdf$/i,'');
  // Reserve space for the extension and duplicate suffix without splitting UTF-8 characters.
  const {read}=new TextEncoder().encodeInto(clean,new Uint8Array(240));
  const base=clean.slice(0,read).replace(/^[. ]+|[. ]+$/g,'')||'Cliente';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(base)?'_'+base:base;
}

export async function buildSellerDownload(input:ReportTitle[],issued=new Date(),logo?:string,format:ReportFormat='customer',scope:ReportScope='overdue'){
  const day=reportDay(issued);
  const rows=prepareSellerTitles(input,day,scope);
  const groups=groupCustomerTitles(rows);
  if(!groups.size) throw new Error('Selecione ao menos um título.');
  if(format==='consolidated'){
    return {name:'King-Foods-Consolidado-Uso-Interno-'+day+'.pdf',type:'application/pdf',bytes:consolidatedPdf(rows,groups,issued,scope,logo)};
  }
  if(groups.size===1){
    return {name:customerFileBase(rows[0].clientLabel)+'.pdf',type:'application/pdf',bytes:customerPdf(rows,issued,logo)};
  }

  const {zipSync}=await import('fflate');
  const files:Record<string,Uint8Array>={};
  const statements=Array.from(groups.values(),titles=>({titles,name:customerFileBase(titles[0].clientLabel)}));
  // Reserve actual names like "Loja (2)" before numbering duplicates, even on Windows.
  const copies=new Map(statements.map(({name})=>[name.toUpperCase(),0]));
  for(const [index,{titles,name}] of statements.entries()){
    const key=name.toUpperCase();
    let copy=(copies.get(key)??0)+1;
    while(copy>1&&copies.has(key+' ('+copy+')')) copy++;
    copies.set(key,copy);
    const filename=copy===1?name+'.pdf':name+' ('+copy+').pdf';
    files[filename]=customerPdf(titles,issued,logo);
    if((index+1)%20===0) await new Promise(resolve=>setTimeout(resolve,0));
  }
  return {name:'King-Foods-Cobrancas-'+day+'.zip',type:'application/zip',bytes:zipSync(files,{level:1})};
}
