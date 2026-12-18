'use client';
import {useEffect,useMemo,useState} from 'react';
import {FileDown} from 'lucide-react';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {readApiResponse} from '@/lib/api-response';
import {filterSellerTitles,groupCustomerTitles,selectedSellerTitles,verifyCustomerSelection,prepareSellerTitles,groupSellerTitles,reportDay,reportDate,reportMoney,daysLabel,type SellerTitle} from '@/lib/seller-report';

export function SellerReportDialog(){
 const [open,setOpen]=useState(false),[rows,setRows]=useState<SellerTitle[]>([]),[seller,setSeller]=useState(''),[selected,setSelected]=useState<Set<string>>(new Set()),[loading,setLoading]=useState(false),[generating,setGenerating]=useState(false),[error,setError]=useState('');
 const [day,setDay]=useState(reportDay);
 function openReport(){
  setLoading(true);
  setRows([]);
  setSeller('');
  setError('');
  setSelected(new Set());
  setDay(reportDay());
  setOpen(true);
 }
 useEffect(()=>{if(!open)return;const controller=new AbortController();
  fetch('/api/seller-report',{cache:'no-store',signal:controller.signal}).then(readApiResponse<{rows:SellerTitle[]}>).then(data=>{if(controller.signal.aborted)return;setRows(data.rows);}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[open]);
 const titles=useMemo(()=>prepareSellerTitles(rows,day),[rows,day]);
 const groups=useMemo(()=>groupSellerTitles(titles),[titles]);
 const visible=filterSellerTitles(titles,seller);
 const chosen=selectedSellerTitles(titles,selected);
 const pdfCount=groupCustomerTitles(chosen).size;
 const batch=pdfCount>1;
 function selectVisible(add:boolean){
  setSelected(current=>{
    const next=new Set(current);
    for(const row of visible){
      if(add) next.add(row.id);
      else next.delete(row.id);
    }
    return next;
  });
 }
 function toggle(id:string){setSelected(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});}
 async function generate(){setGenerating(true);setError('');try{
  const response=await fetch('/api/seller-report',{cache:'no-store'});
  const data=await readApiResponse<{rows:SellerTitle[]}>(response);
  const issued=new Date(),currentDay=reportDay(issued);
  const fresh=prepareSellerTitles(data.rows,currentDay);
  const available=selectedSellerTitles(fresh,selected);
  setRows(data.rows);
  setDay(currentDay);
  if(seller && !fresh.some(row=>row.sellerLabel===seller))setSeller('');
  if(available.length!==selected.size){
    setSelected(new Set(available.map(row=>row.id)));
    throw new Error('Alguns títulos saíram da seleção porque já não estão vencidos e em aberto. Confira os totais antes de exportar.');
  }
  try{
    verifyCustomerSelection(chosen,available);
  }catch(error){
    setSelected(new Set());
    throw error;
  }
  const {buildSellerDownload,loadSellerLogo}=await import('@/lib/seller-report');
  const file=await buildSellerDownload(available,issued,await loadSellerLogo());
  const url=URL.createObjectURL(new Blob([file.bytes as BlobPart],{type:file.type}));
  const anchor=document.createElement('a');
  anchor.href=url;
  anchor.download=file.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(e){setError((e as Error).message||'Não foi possível gerar o PDF.');}finally{setGenerating(false);}}
 return <><button type="button" className="secondary-button" onClick={openReport}><FileDown size={17}/> Emitir relatório de cobrança</button>
 <Dialog open={open} onOpenChange={value=>{if(!generating)setOpen(value);}}><DialogContent className="seller-report-dialog">
  <DialogTitle>Emitir relatório de cobrança</DialogTitle><DialogDescription>Marque os títulos vencidos na lista. Para um cliente, você recebe um PDF. Para vários, um ZIP com um PDF por cliente. Títulos sem cadastro vinculado geram PDFs individuais.</DialogDescription>
  {loading?<p role="status">Carregando títulos vencidos…</p>:<>
   <label>Vendedor
    <select value={seller} disabled={generating} onChange={e=>setSeller(e.target.value)}>
      <option value="">TODOS · {titles.length} títulos · {chosen.length} selecionados</option>
      {groups.map(([name,list])=><option key={name} value={name}>{name} · {list.length} títulos · {list.filter(row=>selected.has(row.id)).length} selecionados</option>)}
    </select>
   </label>
   <div className="seller-report-actions">
    <button type="button" className="secondary-button" disabled={!visible.length||generating} onClick={()=>selectVisible(true)}>Selecionar todos</button>
    <button type="button" className="secondary-button" disabled={!visible.some(row=>selected.has(row.id))||generating} onClick={()=>selectVisible(false)}>Limpar seleção</button>
    <small>{seller?'As ações afetam só o vendedor exibido. A seleção dos demais é preservada.':'As ações afetam os títulos de todos os vendedores.'}</small>
   </div>
   <div className="seller-report-legend"><span className="report-age report-age-0">1–4 dias</span><span className="report-age report-age-1">5–14 dias</span><span className="report-age report-age-2">15–29 dias</span><span className="report-age report-age-3">30+ dias</span><small>Dias de atraso desde o vencimento.</small></div>
   <div className="seller-report-table"><table><thead><tr>{['Selecionar','Título','Código do cliente','Cliente / Razão Social','Vencimento','Dias em Aberto','Valor','Status','Vendedor'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{visible.map(row=><tr key={row.id}><td><input type="checkbox" aria-label={`Selecionar título ${row.document||row.title}`} checked={selected.has(row.id)} disabled={generating} onChange={()=>toggle(row.id)}/></td><td>{row.document||row.title}</td><td>{row.customer_code||'—'}</td><td>{row.clientLabel}{!row.customer_id&&<small className="seller-report-unlinked">Sem cadastro vinculado</small>}</td><td>{reportDate(row.due)}</td><td><span className={`report-age report-age-${row.level}`}>{daysLabel(row.days)}</span></td><td className="seller-report-value">{reportMoney(row.amount)}</td><td>{row.status}</td><td>{row.sellerLabel}</td></tr>)}</tbody></table>{!visible.length&&<p>Nenhum título vencido para este filtro.</p>}</div>
  </>}
  {error&&<p role="alert" className="error">{error}</p>}
  <div className="seller-report-footer">
    <div aria-live="polite">
      {chosen.length>0?<>
        <strong>{batch?`${pdfCount} PDFs separados`:chosen[0].clientLabel}</strong>
        <small>{chosen.length===1?'1 título selecionado':`${chosen.length} títulos selecionados`} · Total: {reportMoney(chosen.reduce((sum,row)=>sum+row.amount,0))}</small>
      </>:<small>Nenhum título selecionado</small>}
    </div>
    <button type="button" className="primary" disabled={loading||generating||!chosen.length} onClick={()=>void generate()}><FileDown size={17}/>{generating?'Gerando…':batch?'Baixar ZIP':'Gerar PDF'}</button>
  </div>
 </DialogContent></Dialog></>;
}
