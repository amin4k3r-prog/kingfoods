export type SellerTitle={id:string;document:string|null;title:string;customer_id:string|null;customer:string|null;due:string;amount:number;seller:string|null;customer_code:string|null;customer_name:string|null;customer_seller:string|null};
export type DueOrder='oldest'|'newest';
export type ReportTitle=SellerTitle&{sellerLabel:string;clientLabel:string;days:number;status:string;level:number};
export const reportMoney=(cents:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
export const reportDate=(date:string)=>date.split('-').reverse().join('/');
export const reportDay=(now=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
export const daysLabel=(days:number)=>`${days} ${days===1?'dia':'dias'}`;
const sellerName=(value:string|null)=>value?.trim()&& !['não informado','nao informado'].includes(value.trim().toLocaleLowerCase('pt-BR'))?value.trim():'';
export function prepareSellerTitles(rows:SellerTitle[],day=reportDay(),order:DueOrder='oldest'):ReportTitle[]{
 return [...new Map(rows.map(row=>[row.id,row])).values()].map(row=>{
  const days=Math.max(0,Math.floor((Date.parse(day+'T12:00:00Z')-Date.parse(row.due+'T12:00:00Z'))/86400000));
  if(!Number.isFinite(days)||!Number.isSafeInteger(row.amount)||row.amount<0)throw new Error('Há um título com data ou valor inválido. Confira o cadastro antes de exportar.');
  return {...row,sellerLabel:sellerName(row.seller)||sellerName(row.customer_seller)||'Sem vendedor informado',clientLabel:row.customer_name||row.customer||'Cliente não informado',days,status:row.due<day?'Vencido':row.due===day?'Vence hoje':'A vencer',level:days>=30?3:days>=15?2:days>=5?1:0};
 }).filter(row=>row.days>0).sort((a,b)=>(order==='newest'?b.due.localeCompare(a.due):a.due.localeCompare(b.due))||(a.document??a.title).localeCompare(b.document??b.title,'pt-BR')||a.id.localeCompare(b.id));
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
function textWidth(value:string,size:number){return Array.from(value).reduce((sum,c)=>sum+(/[MWmw@%]/.test(c)?1:/[ilI.,:;!'| ]/.test(c)?.3:/[A-ZÀ-Ý]/.test(c)?.78:.62)*size,0);}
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

export function buildSellerPdf(input:SellerTitle[], issued=new Date(), order:DueOrder='oldest', logo?:string):Uint8Array {
  const day=reportDay(issued);
  const rows=prepareSellerTitles(input,day,order);
  if(!rows.length) throw new Error('Selecione ao menos um título.');
  const groups=groupSellerTitles(rows);
  const clock=issued.toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hour12:false});
  const emission=reportDate(day)+' às '+clock+' (Brasília)';
  const ink='0.086 0.086 0.086', muted='0.33 0.33 0.34', white='1 1 1';
  const line='0.87 0.86 0.85', red='0.79 0.075 0.04', gold='1 0.72 0.24';
  const ages=['0.25 0.32 0.29','0.55 0.32 0.04','0.78 0.22 0.025',red];
  const pages:string[][]=[];
  let commands:string[]=[], y=0;
  const rect=(x:number,top:number,w:number,h:number,color:string)=>{
    commands.push(color+' rg '+x+' '+(842-top-h)+' '+w+' '+h+' re f');
  };
  const text=(value:string,x:number,top:number,size=10,bold=false,color=ink,spacing=0)=>{
    commands.push('BT /'+(bold?'F2':'F1')+' '+size+' Tf '+spacing+' Tc '+color+' rg 1 0 0 1 '+x+' '+(842-top-size)+' Tm '+pdfText(value)+' Tj ET');
  };
  const label=(value:string,x:number,top:number,color=muted)=>text(value,x,top,8,true,color,0.85);
  const amount=(cents:number,right:number,top:number,width:number,size:number,color=ink)=>{
    const value=reportMoney(cents);
    const fontSize=Math.min(size,width/moneyWidth(value,1));
    text(value,right-moneyWidth(value,fontSize),top+(size-fontSize)/2,fontSize,true,color);
  };
  function masthead(){
    rect(0,0,595,106,ink);
    if(logo) commands.push('q 123 0 0 90 9 744 cm /Logo Do Q');
    else text('KING FOODS',26,46,12,true,white);
    rect(127,26,0.6,54,'0.32 0.31 0.3');
    label('FINANCEIRO   /   KING FOODS',146,28,gold);
    text('Relatório de cobrança',145,43,25,true,white);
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
  function startPage(seller:string,count:number,total:string,maxDays:number,continued:boolean){
    commands=[];
    pages.push(commands);
    masthead();
    label(continued?'VENDEDOR  /  CONTINUAÇÃO':'VENDEDOR',32,128);
    label('EMISSÃO',421,128);
    const names=wrap(seller,365,15);
    if(names.length>15) throw new Error('O nome do vendedor é muito extenso. Confira o cadastro.');
    names.forEach((name,i)=>text(name,32,140+i*17,15,true));
    text(emission,421,143,10);
    y=171+(names.length-1)*17;
    rect(32,y,531,0.6,line);
    label('TOTAL VENCIDO',32,y+14);
    label('TÍTULOS VENCIDOS',263,y+14);
    label('MAIOR ATRASO',421,y+14);
    rect(239,y+15,0.6,38,line);
    rect(398,y+15,0.6,38,line);
    text(total,31,y+25,Math.min(23,196/moneyWidth(total,1)),true,red);
    text(String(count),263,y+26,21,true);
    text(daysLabel(maxDays),421,y+26,21,true);
    y+=70;
    rect(32,y,531,27,ink);
    ['CLIENTE','TÍTULO','VENCIMENTO','ATRASO','VALOR'].forEach((item,i)=>{
      label(item,[42,231,311,398,520][i],y+9,white);
    });
    y+=27;
  }
  function messages(top:number){
    rect(32,top,531,124,'0.976 0.968 0.956');
    rect(32,top,2.5,124,red);
    text('Mensagens para o cliente',48,top+12,13,true);
    label('PRIMEIRO CONTATO',48,top+38,red);
    label('PAGAMENTO INFORMADO',310,top+38,red);
    rect(293,top+39,0.6,69,line);
    const notes=[
      ['Olá! Tudo bem? Aqui é da King Foods. Nosso','sistema indica um pagamento em aberto.','Você poderia me informar a previsão de','pagamento, por favor?'],
      ['Agradeço pelo retorno! Poderia me enviar o','comprovante, por favor? Vou encaminhá-lo','ao financeiro para que a equipe confira o','pagamento e confirme a baixa.'],
    ];
    notes.forEach((lines,i)=>lines.forEach((s,n)=>text(s,i?310:48,top+55+n*13,10.2)));
  }

  for(const [seller,titles] of groups){
    const total=reportMoney(titles.reduce((sum,row)=>sum+row.amount,0));
    const maxDays=titles.reduce((max,row)=>Math.max(max,row.days),0);
    const begin=(continued:boolean)=>startPage(seller,titles.length,total,maxDays,continued);
    begin(false);
    let first=true;
    const isLast=groups.length>1 && seller===groups[groups.length-1][0];
    // Reserve space for the contact scripts only once per seller.
    // The combined total belongs with the last title, never on a blank page.
    for(const row of titles){
      const client=wrap(row.clientLabel,181,10);
      const code=row.customer_code?wrap('Cód. '+row.customer_code,181,8.5):[];
      const doc=wrap(row.document||row.title,73,9.5);
      const height=Math.max(39,16+12*Math.max(client.length+code.length,doc.length));
      const reserve=isLast && row===titles[titles.length-1]?42:0;
      if(y+height+reserve>(first?650:785)){
        if(first) messages(Math.min(y+28,662));
        first=false;
        begin(true);
      }
      if(y+height+reserve>785) throw new Error('O título contém texto muito extenso para uma página. Confira o cadastro do cliente e do documento.');
      const middle=y+height/2;
      const top=middle-6*(client.length+code.length);
      client.forEach((s,n)=>text(s,42,top+n*12,10,true));
      code.forEach((s,n)=>text(s,42,top+(n+client.length)*12+1,8.5,false,muted));
      doc.forEach((s,n)=>text(s,231,middle-6*doc.length+n*12,9.5));
      text(reportDate(row.due),311,middle-6,10);
      if(row.level===3) rect(390,middle-10,66,20,'1 0.927 0.9');
      text(daysLabel(row.days),398,middle-6,10,true,ages[row.level]);
      amount(row.amount,553,middle-6,90,10.5);
      y+=height;
      rect(32,y-0.5,531,0.5,line);
    }
    if(isLast){
      rect(32,y+6,531,32,ink);
      text('Total geral   /   '+groups.length+' vendedores   /   '+rows.length+' títulos',42,y+16,10,true,white);
      amount(rows.reduce((sum,r)=>sum+r.amount,0),553,y+14,205,12,white);
      y+=42;
    }
    if(first) messages(Math.min(y+28,662));
  }
  pages.forEach((p,index)=>{
    commands=p;
    rect(32,799,531,0.6,line);
    text('KING FOODS',32,810,8,true,red,0.5);
    text('Uso interno   /   '+(order==='oldest'?'Vencimentos mais antigos primeiro':'Vencimentos mais recentes primeiro'),100,810,8.5,false,muted);
    text('Página '+(index+1)+' de '+pages.length,495,810,8.5,true,muted);
  });
 const objects:string[]=['<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
 // The JPEG is a binary string. Every character in the PDF maps to one byte.
 if(logo) objects.push(`<< /Type /XObject /Subtype /Image /Width 328 /Height 240 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.length} >>\nstream\n${logo}\nendstream`);
 const kids:number[]=[];
 for(const p of pages){const stream=p.join('\n'),pageId=objects.length+1; kids.push(pageId);objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << ${logo?'/XObject << /Logo 5 0 R >>':''} /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId+1} 0 R >>`,`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);}
 objects[1]=`<< /Type /Pages /Kids [${kids.map(id=>id+' 0 R').join(' ')}] /Count ${kids.length} >>`;
 let pdf='%PDF-1.4\n',offsets=[0];objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});const start=pdf.length;
 pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
 return Uint8Array.from(pdf,char=>char.charCodeAt(0));
}
