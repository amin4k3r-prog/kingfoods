'use client';
import Image from 'next/image';
import {reportIssueDate} from '@/lib/seller-report';
import {ChargeTypeBadge} from './charge-type';
import {useEffect,useState} from 'react';
import {NeveraButton} from './nevera-button';
import {CreditAssessment} from './credit-assessment';
import {Plus,Wallet,MapPin,Phone,UserRound,ImagePlus,Upload,Search,Trash2} from 'lucide-react';
import {AlertDialog,AlertDialogAction,AlertDialogCancel,AlertDialogContent,AlertDialogDescription,AlertDialogFooter,AlertDialogHeader,AlertDialogTitle} from '@/components/ui/alert-dialog';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';
import {Customer,Card,money,today,daysLate} from '@/lib/board';
import {readApiResponse} from '@/lib/api-response';
import {isTemporaryCode,isTemporaryName} from '@/lib/customer-registration.mjs';
import {toast} from 'sonner';
import {decodeCsv,parseCustomersCsv,type ParsedCustomersCsv,type CustomerImportPlan} from '@/lib/csv-import';
import './customer-wallet.css';

type CustomerCsvPreview = ParsedCustomersCsv & Pick<CustomerImportPlan,'existing'|'duplicates'>;
type Props={cards:Card[];onSaved:()=>Promise<unknown>;onOpenTitle:(card:Card)=>void};
type FormState={customer_code:string;tax_id:string;name:string;payer_name:string;phone:string;payer_contact:string;delivery_address:string;address_confirmed:boolean;risk_class:string;credit_limit:string};
const empty:FormState={customer_code:'',tax_id:'',name:'',payer_name:'',phone:'',payer_contact:'',delivery_address:'',address_confirmed:false,risk_class:'',credit_limit:'0,00'};
function formatTax(value:string){return value.length===11?value.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/,'$1.$2.$3-$4'):value.length===14?value.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/,'$1.$2.$3/$4-$5'):value;}
function parseLimit(raw:string){let value=raw.trim().replace(/\s|R\$/gi,'');if(!value)return 0;if(!/^[\d.,]+$/.test(value))return null;const comma=value.lastIndexOf(','),dot=value.lastIndexOf('.');if(comma>=0&&dot>=0){const decimal=comma>dot?comma:dot;value=value.slice(0,decimal).replace(/[.,]/g,'')+'.'+value.slice(decimal+1);}else if(comma>=0)value=value.slice(0,comma).replace(/,/g,'')+'.'+value.slice(comma+1);else if(dot>=0&&value.length-dot<=3)value=value.slice(0,dot)+'.'+value.slice(dot+1);else value=value.replace(/\./g,'');const amount=Number(value);return Number.isFinite(amount)&&amount>=0&&Number.isSafeInteger(Math.round(amount*100))?Math.round(amount*100):null;}
function limitInput(cents:number){return (cents/100).toFixed(2).replace('.',',');}

export function CustomerWallet({cards,onSaved,onOpenTitle}:Props){
 const [customers,setCustomers]=useState<(Customer & {title_count:number})[]>([]),[page,setPage]=useState(1),[pages,setPages]=useState(1),[total,setTotal]=useState(0),[totalCustomers,setTotalCustomers]=useState(0),[loadedRequest,setLoadedRequest]=useState(''),[loadError,setLoadError]=useState(''),[revision,setRevision]=useState(0);
 const [open,setOpen]=useState(false),[editing,setEditing]=useState<Customer|null>(null),[form,setForm]=useState<FormState>(empty),[photo,setPhoto]=useState<File|null>(null),[query,setQuery]=useState(''),[sort,setSort]=useState<'name'|'titles'|'rank'>('name'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[deleteTarget,setDeleteTarget]=useState<Customer|null>(null),[deleting,setDeleting]=useState(false),[deleteError,setDeleteError]=useState('');
 const [csvOpen,setCsvOpen]=useState(false),[csvName,setCsvName]=useState(''),[csvPreview,setCsvPreview]=useState<CustomerCsvPreview|null>(null),[csvError,setCsvError]=useState(''),[csvBusy,setCsvBusy]=useState<'checking'|'saving'|null>(null);
 const [detailTab,setDetailTab]=useState<'profile'|'titles'|'analysis'>('profile');
 const activeTitles=cards.filter(c=>c.kind==='title'&&!c.paid&&!c.archived_at);
 const requestKey=JSON.stringify([page,query,sort,revision]);
 const loading=loadedRequest!==requestKey;
 useEffect(()=>{
  const controller=new AbortController();
  const timer=setTimeout(async()=>{
   try{
    const response=await fetch('/api/customers?'+new URLSearchParams({page:String(page),q:query,sort}),{signal:controller.signal,cache:'no-store'});
    const data=await readApiResponse<{customers:(Customer & {title_count:number})[];page:number;pages:number;total:number;totalCustomers:number}>(response);
    if(controller.signal.aborted)return;
    setCustomers(data.customers);setPages(data.pages);setTotal(data.total);setTotalCustomers(data.totalCustomers??data.total);setPage(data.page);setLoadError('');setLoadedRequest(requestKey);
   }catch(e){if(!controller.signal.aborted){setLoadError((e as Error).message);setLoadedRequest(requestKey);}}
  },300);
  return()=>{clearTimeout(timer);controller.abort();};
 },[page,query,sort,requestKey]);
 async function saved(){setRevision(value=>value+1);await onSaved();}
 const filtered=customers;
 const temporaryCode=editing && isTemporaryCode(editing.customer_code);
 const temporaryName=editing && isTemporaryName(editing.name, editing.id);
 function start(customer?:Customer) {
  setDetailTab('profile');
  setEditing(customer??null);
  setForm(customer ? {
   customer_code:isTemporaryCode(customer.customer_code)?'':customer.customer_code??'',
   tax_id:formatTax(customer.tax_id||''),
   name:isTemporaryName(customer.name,customer.id)?'':customer.name,
   payer_name:customer.payer_name??'',
   phone:customer.phone??'',
   payer_contact:customer.payer_contact??'',
   delivery_address:customer.delivery_address??'',
   address_confirmed:customer.address_confirmed===1,
   risk_class:customer.risk_class??'',
   credit_limit:limitInput(customer.credit_limit??0),
  } : {...empty});
  setPhoto(null);
  setError('');
  setOpen(true);
 }
 async function save(e:React.FormEvent) {
  e.preventDefault();
  if(busy||detailTab==='analysis')return;
  const limit=parseLimit(form.credit_limit);
  if(limit===null){setError('Informe um limite válido.');return;}
  setBusy(true);
  setError('');
  try{
   const data=new FormData();
   if(editing)data.append('id',editing.id);
   for(const [key,value] of Object.entries(form)) {
    if(key!=='credit_limit')data.append(key,key==='address_confirmed'?(value?'1':'0'):String(value));
   }
   data.set('credit_limit',String(limit));
   if(photo)data.append('photo',photo);
   const response=await fetch('/api/customers',{method:'POST',body:data});
   const result=await readApiResponse<{id:string;customer_code:string;name:string;linked:boolean}>(response);
   setOpen(false);
   if(!editing||editing.customer_code!==result.customer_code){
    setQuery(result.customer_code);
    setPage(1);
   }
   const provisional=isTemporaryCode(result.customer_code);
   toast.success(editing?'Cadastro atualizado':'Cliente cadastrado',{
    description:provisional?`Código provisório ${result.customer_code}. Você pode completar o cadastro depois.`:`Cliente #${result.customer_code}`,
   });
   // The write already succeeded. Retrying the refresh must never resubmit the form.
   void saved().catch(()=>toast.warning('Cadastro salvo. Atualize a página para recarregar os títulos.'));
  }catch(e){
   setDetailTab('profile');
   setError((e as Error).message);
  }finally{setBusy(false);}
 }
 async function deleteCustomer(){if(!deleteTarget)return;setDeleting(true);setDeleteError('');try{const response=await fetch('/api/customers',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:deleteTarget.id})});const result=await response.json() as {error?:string;unlinked?:number};if(!response.ok)throw new Error(result.error??'Não foi possível excluir o cadastro.');await saved();setDeleteTarget(null);setOpen(false);toast.success(result.unlinked?`Cadastro excluído. ${result.unlinked} título(s) preservado(s) sem vínculo.`:'Cadastro excluído.');}catch(e){setDeleteError((e as Error).message);}finally{setDeleting(false);}}
 function openCsv(){
  setCsvPreview(null);
  setCsvError('');
  setCsvName('');
  setCsvOpen(true);
 }
 async function readCsv(file?:File){
  if(!file||csvBusy)return;
  setCsvPreview(null);
  setCsvError('');
  setCsvName(file.name);
  setCsvBusy('checking');
  try{
   const {rows,invalid}=parseCustomersCsv(decodeCsv(await file.arrayBuffer()));
   if(rows.length>10000)throw new Error('Selecione um CSV com até 10.000 linhas válidas.');
   if(!rows.length){
    setCsvPreview({rows,invalid,existing:0,duplicates:0});
    return;
   }
   const response=await fetch('/api/customers/import',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({preview:rows.map(({customer_code,tax_id})=>({customer_code,tax_id}))}),
   });
   const {indexes,existing,duplicates}=await readApiResponse<CustomerImportPlan>(response);
   setCsvPreview({rows:indexes.map(i=>rows[i]),invalid,existing,duplicates});
  }catch(e){
   setCsvError((e as Error).message||'Não foi possível conferir este CSV.');
  }finally{setCsvBusy(null);}
 }
 async function importCsv(){
  if(!csvPreview?.rows.length||csvBusy)return;
  setCsvBusy('saving');
  setCsvError('');
  try{
   const response=await fetch('/api/customers/import',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({rows:csvPreview.rows}),
   });
   const {created,skipped}=await readApiResponse<{created:number;skipped:number}>(response);
   setCsvOpen(false);
   setCsvPreview(null);
   const ignored=csvPreview.existing+csvPreview.duplicates+csvPreview.invalid.length+skipped;
   const message=created===1?'1 cliente importado':created+' clientes importados';
   toast.success(message+' · '+ignored+(ignored===1?' linha ignorada':' linhas ignoradas'));
   if(created)void saved().catch(()=>toast.warning('Clientes salvos. Atualize a página para recarregar a carteira.'));
  }catch(e){setCsvError((e as Error).message);}
  finally{setCsvBusy(null);}
 }
 const linkedTitles=editing?activeTitles.filter(c=>c.customer_id===editing.id):[];
 const openAmount=linkedTitles.reduce((sum,c)=>sum+c.amount,0);
 const day=today();
 const overdueTitles=linkedTitles.filter(c=>daysLate(c.due,day)>0);
 const overdueAmount=overdueTitles.reduce((sum,c)=>sum+c.amount,0);
 const pagination=<nav aria-label="Páginas da carteira" className="customer-wallet-toolbar" style={{margin:'16px 0'}}><button type="button" className="secondary-button" disabled={loading||page<=1} onClick={()=>setPage(p=>p-1)}>Anterior</button><label>Página <select aria-label="Ir para página" value={page} disabled={loading} onChange={e=>setPage(Number(e.target.value))}>{Array.from({length:pages},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select> de {pages}</label><button type="button" className="secondary-button" disabled={loading||page>=pages} onClick={()=>setPage(p=>p+1)}>Próxima</button>{query&&<button type="button" className="secondary-button" onClick={()=>{setQuery('');setPage(1)}}>Limpar busca · ver todos</button>}</nav>;
 return <section className="customer-wallet"><div className="customer-page-heading"><div><h2><Wallet size={21}/> Carteira de clientes</h2><p>Cadastre com os dados disponíveis e complete as informações depois.</p></div><div className="customer-heading-actions"><button className="secondary-button" onClick={openCsv}><Upload size={17}/> Importar clientes CSV</button><button className="primary" onClick={()=>start()}><Plus size={18}/> Novo cliente</button></div></div><label className="customer-search"><Search size={16}/><input type="search" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}} placeholder="Código, nome, CPF/CNPJ, vendedor ou cidade" aria-label="Pesquisar cliente por código, nome, CNPJ, vendedor ou cidade"/></label><div className="customer-wallet-toolbar"><span>{loading?'Carregando…':`${totalCustomers} cadastros no total · ${total} encontrados · exibindo ${total ? (page-1)*10+1 : 0}–${Math.min(page*10,total)}`}</span><label>Ordenar por <select value={sort} onChange={e=>{setSort(e.target.value as typeof sort);setPage(1)}}><option value="name">Nome (A–Z)</option><option value="titles">Mais títulos em aberto</option><option value="rank">Rank (A–D)</option></select></label></div>{pagination}{loadError?<p role="alert">{loadError} <button onClick={()=>setRevision(v=>v+1)}>Tentar novamente</button></p>:loading?<p role="status">Carregando clientes…</p>:!total?<div className="empty-column"><span><Wallet size={24}/></span><p>Importe um relatório ou cadastre clientes para vincular os títulos.</p><button className="secondary-button" onClick={openCsv}>Importar clientes CSV</button></div>:!filtered.length?<div className="empty-column"><p>Nenhum cliente encontrado.</p></div>:<div className="customer-grid">{filtered.map(customer=>{const titleCount=customer.title_count??0;return <button className="customer-card" key={customer.id} onClick={()=>start(customer)}>{customer.photo_url?<Image unoptimized width={480} height={320} loading="lazy" src={customer.photo_url} alt={`Fachada ou local de entrega de ${customer.name}`}/>:<div className="customer-photo-placeholder"><Wallet size={25}/></div>}<div className="customer-card-content"><div className="customer-card-top"><span>{titleCount} título(s) em aberto</span><strong className={`risk-badge risk-${customer.risk_class??"none"}`} aria-label={customer.risk_class?`Classe de risco ${customer.risk_class}`:"Sem classe de risco"}>{customer.risk_class??"—"}</strong></div><span className="customer-code">{isTemporaryCode(customer.customer_code)?'Código provisório':'Cliente'} #{customer.customer_code}</span>
 <h3 title={customer.name}>{isTemporaryName(customer.name,customer.id)?'Nome não informado':customer.name}</h3>
 <span className="customer-document">{customer.tax_id?formatTax(customer.tax_id):'CPF/CNPJ não informado'}</span><span className="customer-curve">Curva {customer.portfolio_curve??"não informada"}</span><span><UserRound size={14}/>{customer.seller_name||customer.payer_name||'Responsável não informado'}</span>{customer.city&&<span>{customer.city}{customer.category?` · ${customer.category}`:''}</span>}<span><Phone size={14}/>{customer.phone||'Telefone não cadastrado'}{customer.payer_contact?` · ${customer.payer_contact}`:''}</span><span className="customer-address"><MapPin size={14}/>{customer.address||customer.delivery_address||'Endereço não informado'}</span><span className="customer-limit">Limite: {money(customer.credit_limit||0)}</span></div></button>})}</div>}
 {pagination}

 <Dialog open={open} onOpenChange={value=>{if(!busy)setOpen(value)}}><DialogContent className="editor customer-editor customer-editor-wide"><div className="customer-detail-heading"><span className="customer-detail-eyebrow">CARTEIRA • VISÃO DO CLIENTE</span><DialogTitle>{editing?`Cliente #${editing.customer_code}${temporaryName?'':' — '+editing.name}`:'Cadastrar cliente'}</DialogTitle><DialogDescription>{!editing?'Todos os campos são opcionais. Se deixar o código em branco, você receberá um código provisório.':temporaryCode?'Você pode substituir o código provisório pelo código do relatório quando quiser.':'Cadastro, crédito e cobranças em um só lugar.'}</DialogDescription></div>
 <div className="customer-detail-metrics">
  <article><span>Limite cadastrado</span><strong>{money(editing?.credit_limit??0)}</strong><small>Valor salvo no cadastro</small>{editing&&(temporaryCode||temporaryName||!editing.tax_id?<small>Complete nome, código e CPF/CNPJ para usar o Nevera.</small>:<NeveraButton customerId={editing.id}/>)}</article>
  <article><span>Em aberto</span><strong>{money(openAmount)}</strong><small>{linkedTitles.length} título(s) não pagos</small></article>
  <article className={overdueTitles.length?'metric-overdue':''}><span>Vencido</span><strong>{money(overdueAmount)}</strong><small>{overdueTitles.length} título(s) em atraso nos dias úteis</small></article>
  <article><span>Perfil de crédito</span><strong>{editing?.risk_class? 'Classe '+editing.risk_class:'Sem classe'}</strong><small>Curva {editing?.portfolio_curve??'não informada'}</small></article>
 </div>
 <div className="customer-detail-tabs" role="tablist" aria-label="Informações do cliente"><button type="button" role="tab" id="customer-profile-tab" aria-controls="customer-profile-panel" aria-selected={detailTab==='profile'} onClick={()=>setDetailTab('profile')}>Dados do cadastro</button><button type="button" role="tab" id="customer-titles-tab" aria-controls="customer-titles-panel" aria-selected={detailTab==='titles'} onClick={()=>setDetailTab('titles')}>Títulos em aberto ({linkedTitles.length})</button>{editing&&<button type="button" role="tab" aria-selected={detailTab==='analysis'} onClick={()=>setDetailTab('analysis')}>Análise de crédito</button>}</div>
 <div className="customer-detail-body">
{editing&&detailTab==='analysis'&&<CreditAssessment key={editing.id} customerId={editing.id} onChanged={async()=>{await saved();const r=await fetch('/api/credit-assessment?id='+encodeURIComponent(editing.id));const v=await readApiResponse<{customer:Customer}>(r);setEditing({...editing,...v.customer});setForm(f=>({...f,risk_class:v.customer.risk_class??'',credit_limit:limitInput(v.customer.credit_limit??0)}));}}/>}
 <div role="tabpanel" id="customer-profile-panel" aria-labelledby="customer-profile-tab" hidden={detailTab!=='profile'}>
 <form id="customer-profile-form" onSubmit={save}>
  <label>Código do cliente<input readOnly={!!editing&&!!editing.customer_code&&!temporaryCode} maxLength={80} value={form.customer_code} onChange={e=>setForm({...form,customer_code:e.target.value})} placeholder={temporaryCode?editing.customer_code:"Código do relatório CSV"}/></label>
  <label>Nome do titular<input placeholder={temporaryName?editing.name:"Nome do cliente"} maxLength={200} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>
  <label>CPF ou CNPJ<input inputMode="numeric" maxLength={18} value={form.tax_id} onChange={e=>setForm({...form,tax_id:e.target.value})} placeholder="Somente números ou formatado"/></label>
  <label>Classe de risco<select disabled value={form.risk_class} onChange={e=>setForm({...form,risk_class:e.target.value})}><option value="">Sem classe</option><option value="A">A — Estruturado</option><option value="B">B — Food Service</option><option value="C">C — Revenda de carne</option><option value="D">D — Consumo próprio</option><option value="E">E — Histórico anterior (recalcular)</option></select></label>
  <label>Limite aprovado (automático)<input readOnly inputMode="decimal" value={form.credit_limit} onChange={e=>setForm({...form,credit_limit:e.target.value})} placeholder="0,00"/></label>
  <label>Responsável pelo pagamento<input maxLength={160} value={form.payer_name} onChange={e=>setForm({...form,payer_name:e.target.value})}/></label>
  <div className="form-row">
  <label>Telefone<input type="tel" maxLength={30} value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/></label>
  <label>WhatsApp ou e-mail<input maxLength={200} value={form.payer_contact} onChange={e=>setForm({...form,payer_contact:e.target.value})}/></label></div>
  <label>Endereço de entrega<textarea rows={2} maxLength={500} value={form.delivery_address} onChange={e=>setForm({...form,delivery_address:e.target.value,address_confirmed:false})}/></label>
  <label className="confirm-address"><input type="checkbox" disabled={!form.delivery_address.trim()} checked={form.address_confirmed} onChange={e=>setForm({...form,address_confirmed:e.target.checked})}/> Confirmei o endereço de entrega no local.</label>
  <label className="customer-photo-upload"><ImagePlus size={18}/><span>{photo?.name??(editing?.photo_url?'Trocar foto do local de entrega':'Foto da fachada ou local de entrega')}</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>setPhoto(e.target.files?.[0]??null)}/></label>
  {editing?.photo_url&&!photo&&<Image unoptimized width={480} height={320} className="customer-photo-current" src={editing.photo_url} alt="Foto cadastrada do local de entrega"/>}{error&&<div className="error" role="alert">{error}</div>}
 </form></div><div role="tabpanel" id="customer-titles-panel" aria-labelledby="customer-titles-tab" hidden={detailTab!=='titles'}>{editing&&<section className="customer-title-section"><h3>Títulos em aberto</h3>{activeTitles.filter(c=>c.customer_id===editing.id).length===0?<p>Nenhum título em aberto vinculado.</p>:activeTitles.filter(c=>c.customer_id===editing.id).map(title=><button type="button" className="customer-title-row" key={title.id} onClick={()=>{setOpen(false);onOpenTitle(title)}}><span><b>Título #{title.document}</b><ChargeTypeBadge value={title.charge_type}/><small>{editing.name}</small><small className="customer-title-dates"><span>Emissão {reportIssueDate(title.issue_date)}</span><span>Vencimento {title.due.split('-').reverse().join('/')}</span></small></span><strong>{money(title.amount)}</strong></button>)}</section>}{editing&&<section className="customer-import-fields"><h3>Dados importados</h3><span>Vendedor: {editing.seller_name||'—'}</span><span>Última venda: {editing.last_sale_date||'—'}</span><span>Endereço: {editing.address||'—'}</span><span>Cidade: {editing.city||'—'}</span><span>Categoria: {editing.category||'—'}</span></section>}</div></div><div className="form-footer customer-detail-footer">{editing&&<button type="button" className="customer-delete-button" disabled={busy} onClick={()=>{setDeleteError('');setOpen(false);setDeleteTarget(editing)}}><Trash2 size={16}/> Excluir cadastro</button>}<button type="button" className="secondary-button" disabled={busy} onClick={()=>setOpen(false)}>Cancelar</button><button type="submit" form="customer-profile-form" className="primary" disabled={busy||detailTab==='analysis'}>{busy?'Salvando…':'Salvar cliente'}</button></div></DialogContent></Dialog>
 <Dialog open={csvOpen} onOpenChange={value=>{if(!csvBusy)setCsvOpen(value)}}>
  <DialogContent className="editor import-dialog customer-csv-dialog" showCloseButton={!csvBusy}>
   <DialogTitle>Importar clientes do CSV</DialogTitle>
   <DialogDescription>
    Somente clientes novos serão importados. Se o código ou o CPF/CNPJ já estiver na carteira, o cadastro será mantido como está.
   </DialogDescription>
   <label className="csv-upload">
    <Upload size={18}/><span>{csvName||'Escolher relatório CSV'}</span>
    <input type="file" accept=".csv,text/csv" disabled={!!csvBusy} onChange={e=>{
     const file=e.target.files?.[0];e.target.value='';void readCsv(file);
    }}/>
   </label>
   {csvBusy==='checking'&&<p role="status">Conferindo códigos e documentos na carteira…</p>}
   {csvError&&<div className="error" role="alert">{csvError}</div>}
   {csvPreview&&<>
    <div className="customer-import-summary" role="status">
     <span><b>{csvPreview.rows.length}</b>Novos</span>
     <span><b>{csvPreview.existing}</b>Já cadastrados</span>
     <span><b>{csvPreview.duplicates}</b>Repetidos no arquivo</span>
     <span><b>{csvPreview.invalid.length}</b>Inválidos</span>
    </div>
    {csvPreview.invalid.length>0&&<div className="import-invalid-list">
     <b>Linhas inválidas</b>
     {csvPreview.invalid.slice(0,5).map(item=><span key={item.line}>Linha {item.line} · {item.reason}</span>)}
    </div>}
    {csvPreview.rows.length>0?<div className="import-preview-wrap">
     <table className="import-preview-table" aria-label="Clientes novos para importar">
      <thead><tr><th>Código</th><th>Nome</th><th>CPF/CNPJ</th><th>Vendedor</th><th>Cidade</th></tr></thead>
      <tbody>{csvPreview.rows.slice(0,8).map(row=><tr key={row.customer_code}>
       <td data-label="Código">{row.customer_code}</td><td>{row.name}</td><td data-label="CPF/CNPJ">{row.tax_id}</td>
       <td data-label="Vendedor">{row.seller_name||'—'}</td><td data-label="Cidade">{row.city||'—'}</td>
      </tr>)}</tbody>
     </table>
     {csvPreview.rows.length>8&&<small>Exibindo os 8 primeiros de {csvPreview.rows.length} clientes novos.</small>}
    </div>:<p role="status">Nenhum cliente novo para importar.</p>}
    <div className="form-footer">
     <button className="secondary-button" onClick={()=>setCsvOpen(false)} disabled={!!csvBusy}>{csvPreview.rows.length?'Cancelar':'Fechar'}</button>
     {csvPreview.rows.length>0&&<button className="primary" onClick={()=>void importCsv()} disabled={!!csvBusy}>
      {csvBusy==='saving'?'Importando…':'Importar novos'}
     </button>}
    </div>
   </>}
  </DialogContent>
 </Dialog>
 <AlertDialog open={!!deleteTarget} onOpenChange={value=>{if(!value&&!deleting)setDeleteTarget(null)}}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Excluir cadastro de {deleteTarget?.name}?</AlertDialogTitle><AlertDialogDescription>O cadastro e a foto serão excluídos. Os títulos vinculados ({cards.filter(c=>c.customer_id===deleteTarget?.id).length}) serão preservados, mas ficarão sem vínculo com este cliente.</AlertDialogDescription></AlertDialogHeader>{deleteError&&<p className="error" role="alert">{deleteError}</p>}<AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel><AlertDialogAction disabled={deleting} onClick={e=>{e.preventDefault();void deleteCustomer()}} className="customer-delete-confirm">{deleting?'Excluindo…':'Excluir cadastro'}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
 </section>;
}
