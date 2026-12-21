import {requireUser, audit} from '@/lib/auth';
import {db,bucket,failure,sameOrigin} from '@/lib/server';
import type {Customer} from '@/lib/board';
import {normalizeCustomerName,validTaxId} from '@/lib/policy';
import {allowsNameMatch,isTemporaryCode,temporaryCode,temporaryName} from '@/lib/customer-registration.mjs';

const imageTypes=new Map([['image/jpeg','jpg'],['image/png','png'],['image/webp','webp']]);

export async function GET(request: Request) {
 try {
  await requireUser(request);
  const params = new URL(request.url).searchParams;
  const page = Math.max(1, Math.min(100000, Number(params.get('page')) || 1));
  if (!Number.isInteger(page)) return Response.json({error:'Página inválida.'},{status:400});
  const query = (params.get('q') ?? '').trim().slice(0,200);
  const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
  const where = query ? "WHERE (c.name LIKE ? ESCAPE '\\' OR c.customer_code LIKE ? ESCAPE '\\' OR c.tax_id LIKE ? ESCAPE '\\' OR c.seller_name LIKE ? ESCAPE '\\' OR c.city LIKE ? ESCAPE '\\')" : '';
  const taxQuery = /^[\d./\s-]+$/.test(query) ? query.replace(/[^0-9]/g,'') : '';
  const values = query ? [pattern,pattern,taxQuery ? `%${taxQuery}%` : pattern,pattern,pattern] : [];
  const titleCount = "(SELECT COUNT(*) FROM cards t WHERE t.customer_id=c.id AND t.kind='title' AND t.paid=0 AND t.archived_at IS NULL)";
  const sort = params.get('sort');
  const order = sort==='titles' ? 'title_count DESC,c.name COLLATE NOCASE,c.id' : sort==='rank' ? "CASE c.risk_class WHEN 'A' THEN 0 WHEN 'B' THEN 1 WHEN 'C' THEN 2 WHEN 'D' THEN 3 WHEN 'E' THEN 4 ELSE 5 END,c.name COLLATE NOCASE,c.id" : 'c.name COLLATE NOCASE,c.id';
  const d=db();
  const total=await d.prepare(`SELECT COUNT(*) AS total FROM customers c ${where}`).bind(...values).first<{total:number}>();
  const all = query ? await d.prepare('SELECT COUNT(*) AS total FROM customers').first<{total:number}>() : total;
  const pages=Math.max(1,Math.ceil(Number(total?.total??0)/10));
  const currentPage=Math.min(page,pages);
  const priority = query ? 'CASE WHEN c.customer_code=? THEN 0 ELSE 1 END,' : '';
  const rows=await d.prepare(`SELECT c.*,${titleCount} AS title_count FROM customers c ${where} ORDER BY ${priority}${order} LIMIT 10 OFFSET ?`).bind(...values,...(query?[query]:[]),(currentPage-1)*10).all();
  const customers=rows.results.map(({photo_key,...customer})=>({...customer,photo_url:photo_key?'/api/customer-photo?id='+encodeURIComponent(String(photo_key)):null}));
  return Response.json({customers,page:currentPage,pages,total:Number(total?.total??0),totalCustomers:Number(all?.total??0)},{headers:{'Cache-Control':'private, no-store'}});
 } catch(e) { return failure(e); }
}

// Only the customer being saved can gain links. A provisional name, or a name
// shared with any other profile, never establishes a financial relationship.
async function linkUnassignedTitles(d:D1Database, profile:{id:string;name:string;customer_code:string;tax_id:string}){
 if(!allowsNameMatch(profile))return false;
 const key=normalizeCustomerName(profile.name);
 if(!key)return false;
 const titles=await d.prepare("SELECT id,customer FROM cards WHERE kind='title' AND customer_id IS NULL AND document IS NOT NULL AND customer IS NOT NULL").all<{id:string;customer:string}>();
 const ids=titles.results.filter(t=>normalizeCustomerName(t.customer)===key).map(t=>t.id);
 if(!ids.length)return false;
 const others=await d.prepare('SELECT name FROM customers WHERE id<>?').bind(profile.id).all<{name:string}>();
 if(others.results.some(p=>normalizeCustomerName(p.name)===key))return false;
 const group=JSON.stringify(ids);
 await d.batch([
  d.prepare(`UPDATE cards SET customer_id=? WHERE id IN (SELECT value FROM json_each(?)) AND customer_id IS NULL`).bind(profile.id,group),
  d.prepare(`UPDATE payment_history SET customer_id=c.customer_id,updated_at=?
    FROM cards c WHERE payment_history.document=c.document AND payment_history.customer_id IS NULL
    AND c.customer_id=? AND c.id IN (SELECT value FROM json_each(?))`).bind(new Date().toISOString(),profile.id,group),
 ]);
 return true;
}

export async function POST(request:Request){
 try{
  const authUser=await requireUser(request);
  sameOrigin(request);
  const form=await request.formData();
  const field=(key:string)=>String(form.get(key)??'').trim();
  const d=db(),editing=field('id'),id=editing||crypto.randomUUID();
  const existing=editing?await d.prepare('SELECT * FROM customers WHERE id=?').bind(id)
   .first<Omit<Customer,'photo_url'> & {photo_key:string|null}>():null;
  if(editing&&!existing)throw new Error('Cadastro não encontrado. Atualize a carteira e tente novamente.');

  const code=field('customer_code');
  if(code.length>80||isTemporaryCode(code)&&code!==existing?.customer_code)
   throw new Error('Informe um código de cliente válido com até 80 caracteres.');
  if(code&&existing?.customer_code&&code!==existing.customer_code&&!isTemporaryCode(existing.customer_code))
   throw new Error('O código definitivo deste cliente não pode ser alterado.');
  const customerCode=code||existing?.customer_code||temporaryCode(id);
  const name=field('name')||existing?.name||temporaryName(id);
  const rawTax=field('tax_id');
  const taxId=rawTax?rawTax.replace(/\D/g,''):existing?.tax_id??'';
  if(rawTax&&(!/^[\d\s./-]+$/.test(rawTax)||!validTaxId(taxId)))throw new Error('Informe um CPF ou CNPJ válido ou deixe o campo em branco.');
  const payer=field('payer_name')||existing?.payer_name||'';
  const phone=field('phone')||existing?.phone||'';
  const contact=field('payer_contact')||existing?.payer_contact||'';
  const address=field('delivery_address')||existing?.delivery_address||'';
  const confirmed=address?Number(form.has('address_confirmed')?field('address_confirmed')==='1':
    address===existing?.delivery_address&&existing.address_confirmed===1):0;
  if(name.length>200||payer.length>160)throw new Error('Confira o tamanho do nome do cliente e do responsável.');
  if(phone.length>30||phone&&phone!==existing?.phone&&phone.replace(/\D/g,'').length<10)
   throw new Error('Informe o telefone com DDD ou deixe o campo em branco.');
  if(contact.length>200||contact&&contact!==existing?.payer_contact&&!contact.includes('@')&&contact.replace(/\D/g,'').length<10)
   throw new Error('Informe um WhatsApp com DDD ou e-mail, ou deixe o campo em branco.');
  if(address.length>500)throw new Error('O endereço deve ter até 500 caracteres.');

  // Class and approved credit never come from manual registration, including edits.
  const risk=field('risk_class').toUpperCase(),limit=field('credit_limit');
  if((risk&&risk!==existing?.risk_class)||(limit&&(!/^\d+$/.test(limit)||Number(limit)!==(existing?.credit_limit??0))))
   throw new Error('Classe e limite são preenchidos pela análise de crédito após aprovação. Abra a aba Análise de crédito.');
  if(taxId&&await d.prepare("SELECT id FROM customers WHERE tax_id=? AND tax_id<>'' AND id<>?").bind(taxId,id).first())
   throw new Error('Já existe um cliente cadastrado com este CPF ou CNPJ.');
  if(await d.prepare('SELECT id FROM customers WHERE customer_code=? AND id<>?').bind(customerCode,id).first())
   throw new Error('Já existe um cliente cadastrado com este código.');

  const photo=form.get('photo');
  let newPhotoKey:string|null=null;
  if(photo instanceof File&&photo.size>0){
   const ext=imageTypes.get(photo.type);
   if(!ext)throw new Error('Envie uma foto JPG, PNG ou WebP.');
   if(photo.size>10*1024*1024)throw new Error('A foto deve ter no máximo 10 MB.');
   newPhotoKey=`customer-photos/${id}/${crypto.randomUUID()}.${ext}`;
   await bucket().put(newPhotoKey,await photo.arrayBuffer(),{httpMetadata:{contentType:photo.type}});
  }
  const now=new Date().toISOString();
  const values=[customerCode,taxId,name,payer,phone,contact,address,confirmed,newPhotoKey??existing?.photo_key??null,now];
  try{
   if(existing){
    const saved=await d.prepare(`UPDATE customers SET customer_code=?,tax_id=?,name=?,payer_name=?,phone=?,payer_contact=?,
      delivery_address=?,address_confirmed=?,photo_key=?,updated_at=? WHERE id=? AND updated_at=?`)
     .bind(...values,id,existing.updated_at).run();
    if(!saved.meta.changes)throw new Error('O cadastro mudou. Atualize a carteira e tente novamente.');
   }else{
    await d.prepare(`INSERT INTO customers(customer_code,tax_id,name,payer_name,phone,payer_contact,
      delivery_address,address_confirmed,photo_key,updated_at,id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
     .bind(...values,id,now).run();
   }
  }catch(e){
   if(newPhotoKey)await bucket().delete(newPhotoKey).catch(()=>{});
   throw e;
  }
  const profile={id,name,customer_code:customerCode,tax_id:taxId};
  const linked=await linkUnassignedTitles(d,profile);
  if(existing?.photo_key&&newPhotoKey)await bucket().delete(existing.photo_key).catch(()=>{});
  await audit(authUser,existing?'edit_customer':'create_customer','customer',id,`${name} · ${customerCode}`);
  return Response.json({id,name,customer_code:customerCode,linked});
 }catch(e){
  const message=e instanceof Error?e.message:'';
  if(message.includes('UNIQUE constraint failed')&&message.includes('tax_id'))return Response.json({error:'Já existe um cliente cadastrado com este CPF ou CNPJ.'},{status:400});
  if(message.includes('UNIQUE constraint failed')&&message.includes('customer_code'))return Response.json({error:'Já existe um cliente cadastrado com este código.'},{status:400});
  return failure(e);
 }
}

export async function DELETE(request:Request){try{
    const authUser=await requireUser(request);
 sameOrigin(request);const {id}=await request.json() as {id?:unknown};if(typeof id!=='string'||!id.trim())throw new Error('Selecione um cliente válido.');
 const d=db();const customer=await d.prepare('SELECT id,photo_key FROM customers WHERE id=?').bind(id).first() as {id:string;photo_key:string|null}|null;
 if(!customer)return Response.json({error:'Cadastro não encontrado. Atualize a carteira.'},{status:404});
 const linked=await d.prepare('SELECT COUNT(*) AS total FROM cards WHERE customer_id=?').bind(id).first() as {total:number}|null;
 await d.batch([
  d.prepare('UPDATE payment_history SET customer_id=NULL,updated_at=? WHERE customer_id=?').bind(new Date().toISOString(),id),
  d.prepare('UPDATE cards SET customer_id=NULL WHERE customer_id=?').bind(id),
  d.prepare('DELETE FROM customers WHERE id=?').bind(id)
 ]);
 if(customer.photo_key)await bucket().delete(customer.photo_key).catch(e=>console.error('Não foi possível remover a foto do cliente:',e));
 await audit(authUser,'delete_customer','customer',id);return Response.json({deleted:true,unlinked:Number(linked?.total??0)});
}catch(e){return failure(e);}}
