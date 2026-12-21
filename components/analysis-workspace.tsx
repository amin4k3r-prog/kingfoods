'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {CalendarClock,CalendarDays,ClockAlert,UsersRound,UserRoundSearch,UserRound,ChevronLeft,ChevronRight,ListFilter,Search,ShieldAlert} from 'lucide-react';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';
import {money} from '@/lib/board';
import type {AnalysisCustomer,AnalysisRecord,AnalysisState} from '@/lib/analysis';
import {toast} from 'sonner';
import {CreditAssessment} from './credit-assessment';
import {displayNotes} from '@/lib/credit-policy';
import {readApiResponse} from '@/lib/api-response';

import './analysis-workspace.css';

function remaining(days:number){
 const n=Math.abs(days);
 if(n===0)return 'Hoje';
 return (days<0?'Há ':'Em ')+n+(n===1?' dia':' dias');
}

type Item=AnalysisCustomer&ReturnType<typeof import('@/lib/analysis').summary>;
type Event={id:string;event_type:string;from_state:string|null;to_state:string;responsible:string;note:string;occurred_at:string};
const stateName:Record<AnalysisState,string>={unclassified:'Sem rank',pending_first:'Aguardando primeira análise',current:'Em dia',soon:'Próxima do vencimento',overdue:'Vencida',in_progress:'Em análise',awaiting_approval:'Aguardando aprovação'};
const outcomeName:Record<string,string>={manter:'Manter condições',aprovar:'Aprovar crédito',reduzir:'Reduzir limite',suspender:'Suspender prazo',sem_credito:'Sem crédito'};
const date=(value:string|null)=>value?value.slice(0,10).split('-').reverse().join('/'):'—';
const timestamp=(value:string)=>new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(value));
type Props={onChanged:()=>Promise<unknown>};

export function AnalysisWorkspace({onChanged}:Props){
 const [items,setItems]=useState<Item[]>([]),[loaded,setLoaded]=useState(false),[loadError,setLoadError]=useState('');
 const [page,setPage]=useState(1),[pages,setPages]=useState(1),[total,setTotal]=useState(0);
 const [totalCustomers,setTotalCustomers]=useState<number>();
 const [counts,setCounts]=useState<Partial<Record<AnalysisState,number>>>({});
 const requestVersion=useRef(0),historyVersion=useRef(0);
 const invalidate=useCallback(()=>{requestVersion.current++;},[]);
 const [detailSnapshot,setDetailSnapshot]=useState<Item|null>(null);
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[selected,setSelected]=useState<string[]>([]),[detailId,setDetailId]=useState<string|null>(null),[bulkOpen,setBulkOpen]=useState(false);
 const [history,setHistory]=useState<Event[]>([]),[analyses,setAnalyses]=useState<AnalysisRecord[]>([]),[historyError,setHistoryError]=useState('');
 const [responsible,setResponsible]=useState(''),[busy,setBusy]=useState(false),[actionError,setActionError]=useState('');
 function changePage(next:number){
   setLoaded(false);
   setSelected([]);
   setPage(next);
 }
 const refresh=useCallback(async()=>{const version=++requestVersion.current;try{const response=await fetch('/api/analyses?'+new URLSearchParams({q:query,state:filter,page:String(page)}),{cache:'no-store'});const result=await readApiResponse<{customers:Item[];page:number;pages:number;total:number;overdue:number;totalCustomers:number;counts:Record<AnalysisState,number>}>(response);if(version!==requestVersion.current)return;setItems(result.customers);if(result.page!==page)setSelected([]);setPage(result.page);setPages(result.pages);setTotal(result.total);setCounts(result.counts??{overdue:result.overdue});setTotalCustomers(result.totalCustomers);setLoadError('');setLoaded(true);}catch(e){if(version!==requestVersion.current)return;setLoadError((e as Error).message);setLoaded(true);}},[query,filter,page,setSelected]);
 useEffect(()=>{const timer=setTimeout(()=>void refresh(),300);const interval=setInterval(()=>{if(document.visibilityState==='visible')void refresh();},120000);return()=>{invalidate();clearTimeout(timer);clearInterval(interval);};},[refresh,invalidate]);
 const loadHistory=useCallback(async(id:string)=>{const version=++historyVersion.current;try{const response=await fetch(`/api/analyses?customer_id=${encodeURIComponent(id)}`,{cache:'no-store'});const result=await response.json() as {events?:Event[];analyses?:AnalysisRecord[];error?:string};if(!response.ok)throw new Error(result.error??'Histórico indisponível.');if(version!==historyVersion.current)return;setHistory(result.events??[]);setAnalyses(result.analyses??[]);setHistoryError('');}catch(e){if(version!==historyVersion.current)return;setHistoryError((e as Error).message);}},[]);
 const customer=items.find(item=>item.id===detailId)??(detailSnapshot?.id===detailId?detailSnapshot:null);
 const ordered=items;
 const batchItems=selected.map(id=>items.find(item=>item.id===id)).filter((item):item is Item=>!!item);
 const batchAction=batchItems.length&&batchItems.every(item=>item.mode==='batch')&&batchItems.every(item=>(item.risk_class==='E')===(batchItems[0].risk_class==='E'))?batchItems.every(item=>item.open_analysis?.status==='in_progress')?null:batchItems.every(item=>item.open_analysis?.status==='awaiting_approval')?null:batchItems.every(item=>!item.open_analysis)?'start':null:null;
 const resetForm=()=>setActionError('');
 const openDetail=(item:Item)=>{resetForm();setHistoryError('');setHistory([]);setAnalyses([]);setDetailSnapshot(item);setDetailId(item.id);void loadHistory(item.id);};
 async function act(action:string,ids:string[],extra:Record<string,unknown>={}){setBusy(true);setActionError('');try{if(!responsible.trim())throw new Error('Informe o responsável.');const body={action,customer_ids:ids,responsible:responsible.trim(),...extra};const response=await fetch('/api/analyses',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const result=await response.json() as {error?:string;affected?:number};if(!response.ok)throw new Error(result.error??'Não foi possível salvar a análise.');await refresh();await onChanged();if(detailId)await loadHistory(detailId);setSelected([]);setBulkOpen(false);resetForm();toast.success(`${result.affected??1} cliente(s) atualizado(s).`);}catch(e){setActionError((e as Error).message);}finally{setBusy(false);}}
 const actionControls=(ids:string[],action:string|null)=>action==='start'?<button className="primary" disabled={busy} onClick={()=>void act('start',ids)}>Iniciar análises</button>:null;

 const shortcuts = [
  {key:'all',label:'Clientes',value:totalCustomers,icon:UsersRound},
  {key:'overdue',label:'Vencidas',value:counts.overdue,icon:ClockAlert},
  {key:'soon',label:'Próximos 30 dias',value:counts.soon,icon:CalendarDays},
  {key:'unclassified',label:'Sem rank',value:counts.unclassified,icon:UserRoundSearch},
 ] as const;
 function selectState(value:string) {
  if(value===filter)return;
  setFilter(value);changePage(1);
 }
 function resetSearch(){
  setQuery('');setFilter('all');changePage(1);
 }
 const pagination=(position:string)=><nav className="an-pager" aria-label={'Páginas de análises · '+position}>
  <button type="button" disabled={!loaded||busy||!!loadError||page<=1} aria-label="Página anterior" onClick={()=>changePage(page-1)}><ChevronLeft size={16}/></button>
  <span>{page} de {pages}</span>
  <button type="button" disabled={!loaded||busy||!!loadError||page>=pages} aria-label="Próxima página" onClick={()=>changePage(page+1)}><ChevronRight size={16}/></button>
 </nav>;
 return <section className="analysis-workspace an-root">
  <div className="kf-heading an-heading">
   <h1>Análises de crédito</h1>
  </div>
  <div className="an-summary" role="group" aria-label="Filtrar por situação na carteira">
   {shortcuts.map(({key,label,value,icon:Icon})=>
    <button key={key} type="button" className="kf-panel an-metric" data-kind={key} aria-pressed={filter===key}
      onClick={()=>selectState(key===filter?'all':key)}>
     <span><Icon size={18}/>{label}</span><strong>{value==null?'—':value.toLocaleString('pt-BR')}</strong>
     <ChevronRight className="an-arrow" size={17} aria-hidden="true"/>
    </button>)}
  </div>
  <div className="kf-panel an-list">
   <div className="an-controls">
    <label className="an-search"><Search size={18}/>
     <input type="search" value={query} maxLength={200} aria-label="Buscar cliente" placeholder="Nome, código, CPF/CNPJ, rank"
      onChange={e=>{setQuery(e.target.value);changePage(1);}}/>
    </label>
    <label className="an-filter"><ListFilter size={17}/>
     <select aria-label="Situação da análise" value={filter} onChange={e=>selectState(e.target.value)}>
      <option value="all">Todas as situações</option>
      {Object.entries(stateName).map(([key,label])=><option key={key} value={key}>{label}</option>)}
     </select>
    </label>
   </div>
   <div className="an-tools">
    <div className="an-match">
     <span role="status">{!loaded?'Buscando…':loadError?'Consulta indisponível':total===0?'Sem resultados':
      `${(page-1)*10+1}–${(page-1)*10+ordered.length} de ${total.toLocaleString('pt-BR')} ${total===1?'cliente':'clientes'}`}</span>
     {(query||filter!=='all')&&<button className="an-clear" type="button" onClick={resetSearch}>Limpar filtros</button>}
    </div>
    {pages>1&&pagination('início')}
   </div>
   {!!selected.length&&<div className="an-batch">
    <strong>{selected.length} {selected.length===1?'cliente selecionado':'clientes selecionados'}</strong>
    <button type="button" className="an-clear" onClick={()=>setSelected([])}>Limpar seleção</button>
    {batchAction?<button type="button" className="an-action" onClick={()=>{resetForm();setBulkOpen(true)}}>Iniciar lote <ChevronRight size={16}/></button>
     :<span>Selecione clientes elegíveis da mesma etapa.</span>}
   </div>}
   {loadError?<div className="an-empty" role="alert">{loadError}<button className="an-action" onClick={()=>void refresh()}>Tentar novamente</button></div>
    :!loaded?<div className="an-empty">Carregando análises…</div>
    :!ordered.length?<div className="an-empty"><CalendarClock size={26}/>
     {query||filter!=='all'?'Nenhum cliente corresponde aos filtros.':'Os clientes cadastrados aparecerão aqui.'}
    </div>
    :<>
     <div className="an-row an-head" aria-hidden="true">
      <span>Cliente e rank</span><span>Situação</span><span className="an-value">Limite</span>
      <span>Última análise</span><span>Próxima análise</span><span> </span>
     </div>
     <div className="an-items">
      {ordered.map(item=>{
       const picked=selected.includes(item.id);
       const cycle=item.period_months?`A cada ${item.period_months} ${item.period_months===1?'mês':'meses'}`:'';
       return <article key={item.id} className="an-row an-item" data-selected={picked} data-state={item.state}>
        <div className="an-client">
         <span className="an-rank" data-rank={item.risk_class} aria-label={'Rank '+(item.risk_class??'não informado')}>
          {item.risk_class||<UserRound size={17} aria-hidden="true"/>}
         </span>
         <div><h3>{item.name}</h3>
          <small>#{item.customer_code}{item.portfolio_curve?' · Curva '+item.portfolio_curve:''}</small>
         </div>
        </div>
        <div className="an-state">
         <span className="an-pill" data-state={item.state}>{stateName[item.state]}</span>
         {cycle&&<small>{item.mode==='batch'?'Em lote':'Individual'} · {cycle}</small>}
        </div>
        <div className="an-value an-data"><small>Limite</small><strong>{money(item.credit_limit)}</strong></div>
        <div className="an-data an-last"><small>Última análise</small><span>{date(item.last_analysis)}</span></div>
        <div className="an-data an-next"><small>Próxima análise</small><span>{date(item.next_analysis)}</span>
         {item.days_remaining!=null&&['overdue','soon'].includes(item.state)&&
          <small className="an-time">{remaining(item.days_remaining)}</small>}
        </div>
        <div className="an-actions">
         {item.mode==='batch'&&<label className="an-pick"><input type="checkbox" aria-label={'Lote · '+item.name}
          checked={picked} onChange={e=>setSelected(current=>e.target.checked?[...current,item.id]:current.filter(id=>id!==item.id))}/> Lote</label>}
         <button type="button" className="an-action" onClick={()=>openDetail(item)} aria-label={'Ver análise de '+item.name}>
          Ver análise<ChevronRight size={15}/>
         </button>
        </div>
        {item.automatic_increase_blocked&&<p className="an-alert"><ShieldAlert size={15}/>
         {item.risk_class==='E'?'Uma nova análise é necessária para voltar a vender a prazo.':'A revisão vencida bloqueia o aumento automático do limite ou do prazo.'}
        </p>}
       </article>;
      })}
     </div>
     {pages>1&&<div className="an-bottom">{pagination('fim')}</div>}
    </>}
  </div>
  <Dialog open={!!detailId} onOpenChange={value=>{if(!value&&!busy){historyVersion.current++;setDetailId(null);}}}>
   <DialogContent className="editor analysis-dialog an-detail">
    <DialogTitle>{customer?.name??'Análise do cliente'}</DialogTitle>
    <DialogDescription>Cliente #{customer?.customer_code} · {customer?.tax_id?'CPF/CNPJ '+customer.tax_id:'CPF/CNPJ não informado'}</DialogDescription>
    {customer&&<>
     <div className="an-detail-summary">
      <div><small>Rank</small><strong>{customer.risk_class||'Sem rank'}</strong></div>
      <div><small>Limite atual</small><strong>{money(customer.credit_limit)}</strong></div>
      <div><small>Prazo</small><strong>{customer.credit_term_days?`${customer.credit_term_days} dias`:'Sem prazo'}</strong></div>
      <div><small>Próxima análise</small><strong>{date(customer.next_analysis)}</strong></div>
     </div>
     <details className="an-contact"><summary>Dados do cliente e contatos</summary>
      <dl>
       {[['Última análise',date(customer.last_analysis)],['Modalidade',customer.mode==='batch'?'Em lote':'Individual'],
         ['Contato',customer.phone],['Cidade',customer.city],['Segmento',customer.category],['Vendedor',customer.seller_name],
         ['Responsável pelo pagamento',customer.payer_name],['Contato do pagador',customer.payer_contact],
         ['Endereço',customer.address||customer.delivery_address]].map(([key,value])=>
        <div key={key}><dt>{key}</dt><dd>{value||'—'}</dd></div>)}
      </dl>
     </details>
     <CreditAssessment key={customer.id} customerId={customer.id} onChanged={async()=>{await refresh();await onChanged();await loadHistory(customer.id);}}/>
     <details className="an-contact an-log"><summary>Movimentações do cliente ({history.length})</summary>
      {historyError?<p className="error">{historyError}</p>:!history.length?<p>Ainda não há registros para este cliente.</p>:
        history.map(event=><article key={event.id}>
         <strong>{stateName[event.to_state as AnalysisState]??event.to_state}</strong>
         <time>{timestamp(event.occurred_at)} · {event.responsible}</time><p>{displayNotes(event.note)}</p>
        </article>)}
      {analyses.length>0&&<small>{analyses.length} {analyses.length===1?'ciclo de análise registrado':'ciclos de análise registrados'}.</small>}
     </details>
    </>}
   </DialogContent>
  </Dialog>
 <Dialog open={bulkOpen} onOpenChange={value=>{if(!busy)setBulkOpen(value)}}><DialogContent className="editor analysis-dialog an-bulk-dialog"><DialogTitle>Análise em lote · {selected.length} cliente(s)</DialogTitle><DialogDescription>A ação gera um registro e uma decisão próprios para cada cliente selecionado.</DialogDescription><label className="analysis-responsible">Responsável<input value={responsible} maxLength={120} onChange={e=>setResponsible(e.target.value)} placeholder="Nome do responsável"/></label>{actionError&&<p className="error" role="alert">{actionError}</p>}{actionControls(selected,batchAction??null)}<div className="analysis-batch-names">{batchItems.map(item=><span key={item.id}>#{item.customer_code} · {item.name} · Rank {item.risk_class}{item.open_analysis?.outcome?` · ${outcomeName[item.open_analysis.outcome]??item.open_analysis.outcome} · ${item.open_analysis.notes}`:''}</span>)}</div></DialogContent></Dialog>
 </section>;
}
