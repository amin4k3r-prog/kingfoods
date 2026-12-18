'use client';

import {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowDown, CheckCheck, ChevronDown, CircleAlert, Download, FileChartColumn,
  FileDown, Files, FileText, Inbox, LoaderCircle, Search, UserRound, X,
} from 'lucide-react';
import {Dialog, DialogContent, DialogDescription, DialogTitle} from '@/components/ui/dialog';
import {readApiResponse} from '@/lib/api-response';
import {
  daysLabel, filterSellerTitles, groupCustomerTitles, groupSellerTitles, prepareSellerTitles,
  reportDate, reportDay, reportIssueDate, reportMoney, selectedSellerTitles, verifyChargeTypes, verifyCustomerSelection,
  type ReportFormat, type ReportScope, type ReportTitle, type SellerTitle,
} from '@/lib/seller-report';
import {ChargeTypeBadge} from './charge-type';
import './seller-report.css';

async function fetchOpenTitles(signal?: AbortSignal) {
  const response = await fetch('/api/seller-report?scope=open', {cache:'no-store', signal});
  const {rows} = await readApiResponse<{rows: SellerTitle[]}>(response);
  const issued = new Date();
  return {issued, titles:prepareSellerTitles(rows, reportDay(issued), 'open')};
}

function titleCount(count: number) {
  return count === 1 ? '1 título' : `${count} títulos`;
}

const total = (titles: ReportTitle[]) => reportMoney(titles.reduce((sum, row) => sum + row.amount, 0));

function TitleList({rows, selected, toggle, busy}: {
  rows: ReportTitle[];
  selected: ReadonlySet<string>;
  toggle: (id:string) => void;
  busy: boolean;
}) {
  const [limit, setLimit] = useState(100);
  const more = useRef<HTMLButtonElement>(null);
  // Load the next rows while scrolling. Bulk selection uses the full filtered list.
  useEffect(() => {
    const button = more.current;
    if (!button || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setLimit(limit+100);
    }, {root:button.parentElement, rootMargin:'360px 0px'});
    observer.observe(button);
    return () => observer.disconnect();
  }, [limit,rows.length]);
  return <div className="sr-list" tabIndex={0} role="region" aria-label="Títulos disponíveis">
    <table>
      <thead><tr>
        <th scope="col"><span className="sr-only">Marcar</span></th>
        <th scope="col">Cliente</th>
        <th scope="col">Título</th>
        <th scope="col">Emissão</th>
        <th scope="col" aria-sort="descending">Vencimento <ArrowDown size={13}/></th>
        <th scope="col">Situação</th>
        <th scope="col">Valor</th>
      </tr></thead>
      <tbody>{rows.slice(0,limit).map(row => {
        const checked = selected.has(row.id);
        const doc = row.document || row.title;
        const tone = row.days ? `late-${row.level}` : row.status === 'Vence hoje' ? 'today' : 'future';
        return <tr key={row.id} data-checked={checked} onClick={event => {
          if (!busy && !(event.target instanceof HTMLInputElement) && !window.getSelection()?.toString()) toggle(row.id);
        }}>
          <td className="sr-tick"><input type="checkbox" aria-label={`Selecionar título ${doc}`}
            checked={checked} disabled={busy} onChange={() => toggle(row.id)}/></td>
          <td className="sr-client"><strong>{row.clientLabel}</strong>
            <small>{[!row.customer_id ? 'Sem cadastro vinculado' : row.customer_code && `Cód. ${row.customer_code}`, row.sellerLabel].filter(Boolean).join(' · ')}</small>
          </td>
          <td className="sr-document"><span className="sr-mobile">Título </span>{doc}
            <ChargeTypeBadge value={row.charge_type} />
          </td>
          <td className="sr-issue"><span className="sr-mobile">Emissão </span>{reportIssueDate(row.issue_date)}</td>
          <td className="sr-date"><span className="sr-mobile">Venc. </span>{reportDate(row.due)}</td>
          <td className="sr-state"><span data-tone={tone}>{row.days ? `${daysLabel(row.days)} em atraso` : row.status}</span></td>
          <td className="sr-amount">{reportMoney(row.amount)}</td>
        </tr>;
      })}</tbody>
    </table>
    {rows.length > limit && <button ref={more} type="button" className="sr-more" onClick={() => setLimit(limit+100)}>
      Mostrar mais {titleCount(Math.min(100,rows.length-limit))}
    </button>}
  </div>;
}

export function SellerReportDialog() {
  const [open,setOpen] = useState(false);
  const [titles,setTitles] = useState<ReportTitle[]>([]);
  const [seller,setSeller] = useState('');
  const [search,setSearch] = useState('');
  const [scope,setScope] = useState<ReportScope>('open');
  const [format,setFormat] = useState<ReportFormat>('customer');
  const [selected,setSelected] = useState<Set<string>>(new Set());
  const [loading,setLoading] = useState(false);
  const [generating,setGenerating] = useState(false);
  const [error,setError] = useState('');

  function clearFilters() {
    setSeller('');
    setSearch('');
  }

  function openReport() {
    setLoading(true);
    setTitles([]);
    clearFilters();
    setScope('open');
    setFormat('customer');
    setError('');
    setSelected(new Set());
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetchOpenTitles(controller.signal)
      .then(data => {if (!controller.signal.aborted) setTitles(data.titles);})
      .catch(e => {if (!controller.signal.aborted) setError(e.message);})
      .finally(() => {if (!controller.signal.aborted) setLoading(false);});
    return () => controller.abort();
  }, [open]);

  const overdue = useMemo(() => titles.filter(row => row.days > 0),[titles]);
  const scoped = scope === 'open' ? titles : overdue;
  const sellers = useMemo(() => groupSellerTitles(scoped),[scoped]);
  const visible = useMemo(() => filterSellerTitles(scoped,seller,search),[scoped,seller,search]);
  const chosen = useMemo(() => selectedSellerTitles(scoped,selected),[scoped,selected]);
  const groupCount = groupCustomerTitles(chosen).size;
  const marked = visible.filter(row => selected.has(row.id)).length;
  const hidden = chosen.length - marked;
  const consolidated = format === 'consolidated';
  const isZip = !consolidated && groupCount > 1;
  const busy = loading || generating;
  const filtered = !!(seller || search.trim());

  function changeScope(next: ReportScope) {
    if (scope === next) return;
    setScope(next);
    if (next === 'overdue') {
      setSelected(new Set(overdue.filter(row => selected.has(row.id)).map(row => row.id)));
      if (!overdue.some(row => row.sellerLabel === seller)) setSeller('');
    }
  }

  function mark(ids: string[], add: boolean) {
    setSelected(current => {
      const next = new Set(current);
      for (const id of ids) {
        if (add) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function generate() {
    if (busy || !chosen.length) return;
    setGenerating(true);
    setError('');
    try {
      const {issued,titles:fresh} = await fetchOpenTitles();
      const eligible = scope === 'open' ? fresh : fresh.filter(row => row.days > 0);
      const available = selectedSellerTitles(eligible,selected);
      setTitles(fresh);
      if (seller && !eligible.some(row => row.sellerLabel === seller)) setSeller('');
      const current = new Map(available.map(row => [row.id,row]));
      try {
        verifyCustomerSelection(chosen.filter(row => current.has(row.id)),available);
      } catch (e) {
        setSelected(new Set());
        throw e;
      }
      if (available.length !== chosen.length) {
        setSelected(new Set(current.keys()));
        throw new Error('Alguns títulos saíram da seleção. Confira os totais antes de exportar.');
      }
      if (chosen.some(row => row.amount !== current.get(row.id)?.amount || row.due !== current.get(row.id)?.due)) {
        throw new Error('Há valores ou vencimentos atualizados. Confira a seleção antes de exportar.');
      }
      if (chosen.some(row => row.issue_date !== current.get(row.id)?.issue_date)) {
        throw new Error('A data de emissão de um título mudou. Confira a seleção antes de exportar.');
      }
      verifyChargeTypes(chosen,current);
      const {buildSellerDownload,loadSellerLogo} = await import('@/lib/seller-report');
      const file = await buildSellerDownload(available,issued,await loadSellerLogo(),format,scope);
      const url = URL.createObjectURL(new Blob([file.bytes as BlobPart],{type:file.type}));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url),60000);
    } catch (e) {
      setError((e as Error).message || 'Não foi possível gerar o relatório.');
    } finally {
      setGenerating(false);
    }
  }

  return <>
    <button type="button" className="secondary-button" onClick={openReport}>
      <FileDown size={17}/> Emitir relatório de cobrança
    </button>
    <Dialog open={open} onOpenChange={value => {if (!generating) setOpen(value);}}>
      <DialogContent className="seller-report-dialog">
        <div className="sr-head">
          <span className="sr-emblem"><FileChartColumn size={23} aria-hidden="true"/></span>
          <div>
            <DialogTitle>Emitir relatório de cobrança</DialogTitle>
            <DialogDescription>Marque os títulos e escolha como baixar o relatório.</DialogDescription>
          </div>
        </div>

        <div className="sr-body">
          <div className="sr-filters">
            <div className="sr-scope" role="group" aria-label="Situação dos títulos">
              <button type="button" disabled={busy} aria-pressed={scope==='open'} onClick={() => changeScope('open')}>
                Todos em aberto <span>{titles.length}</span>
              </button>
              <button type="button" disabled={busy} aria-pressed={scope==='overdue'} onClick={() => changeScope('overdue')}>
                Vencidos <span>{overdue.length}</span>
              </button>
            </div>
            <label className="sr-field sr-search">
              <Search size={16}/>
              <input type="search" aria-label="Buscar cliente, código, título ou tipo de cobrança" placeholder="Cliente, código, título ou cobrança"
                value={search} disabled={busy} onChange={e => setSearch(e.target.value)}/>
              <span aria-hidden="true">Buscar</span>
            </label>
            <label className="sr-field sr-filter">
              <UserRound size={16}/>
              <select aria-label="Vendedor" value={seller} disabled={busy} onChange={e => setSeller(e.target.value)}>
                <option value="">Todos os vendedores</option>
                {sellers.map(([name,list]) => <option key={name} value={name}>{name} · {list.length}</option>)}
              </select>
              <ChevronDown size={15}/>
            </label>
          </div>

          <div className="sr-actions">
            <div className="sr-results">
              <strong>{titleCount(visible.length)}</strong>
              <span>{total(visible)}</span>
              {filtered && <button type="button" onClick={clearFilters} disabled={busy}><X size={13}/> Limpar filtros</button>}
            </div>
            <div className="sr-bulk">
              <button type="button" disabled={busy || marked===visible.length} onClick={() => mark(visible.map(row => row.id),true)}>
                <CheckCheck size={16}/>{filtered ? 'Selecionar filtrados' : 'Selecionar todos'}
              </button>
              <button type="button" disabled={busy || !marked} onClick={() => mark(visible.map(row => row.id),false)}>
                {filtered ? 'Desmarcar filtrados' : 'Limpar seleção'}
              </button>
            </div>
          </div>

          {loading ? <div className="sr-empty" role="status"><LoaderCircle className="sr-spin"/>Carregando títulos…</div>
            : visible.length ? <TitleList key={JSON.stringify([scope,seller,search])} rows={visible} selected={selected}
                busy={busy} toggle={id => mark([id],!selected.has(id))}/>
            : <div className="sr-empty" role="status"><Inbox size={30}/>
                {filtered ? 'Nenhum título encontrado para estes filtros.' : scope==='overdue' ? 'Nenhum título vencido.' : 'Nenhum título em aberto.'}
                {filtered && <button type="button" disabled={busy} onClick={clearFilters}>Limpar filtros</button>}
                {!filtered && scope==='overdue' && titles.length>0 &&
                  <button type="button" disabled={busy} onClick={() => changeScope('open')}>Ver todos em aberto</button>}
              </div>}
        </div>

        {error && <div role="alert" className="sr-warning"><CircleAlert size={16}/>{error}
          <button type="button" aria-label="Dispensar aviso" onClick={() => setError('')}><X size={16}/></button>
        </div>}
        <div className="seller-report-footer">
          <div className="sr-format">
            <div role="group" aria-label="Formato do relatório">
              <button type="button" disabled={busy} aria-pressed={!consolidated} onClick={() => setFormat('customer')}>
                <Files size={16}/>Por cliente
              </button>
              <button type="button" disabled={busy} aria-pressed={consolidated} onClick={() => setFormat('consolidated')}>
                <FileText size={16}/>PDF único
              </button>
            </div>
            <small>{consolidated ? 'Uso interno · reúne os títulos marcados.' :
              isZip ? `${groupCount} PDFs separados em um arquivo ZIP.` : 'Um PDF por cliente. Vários PDFs em ZIP.'}</small>
          </div>
          <div className="sr-total" aria-live="polite">
            <span>{chosen.length ? `${titleCount(chosen.length)} ${chosen.length===1?'selecionado':'selecionados'}` : 'Nenhum título selecionado'}</span>
            <strong>{total(chosen)}</strong>
            {hidden>0 && <button type="button" disabled={busy} onClick={clearFilters}>{hidden} fora do filtro · Ver todos</button>}
          </div>
          <button type="button" className="sr-download" disabled={busy || !chosen.length} onClick={() => void generate()}>
            {generating ? <><LoaderCircle size={18} className="sr-spin"/>Gerando…</> :
              <><Download size={18}/>{consolidated ? 'Baixar PDF único' : isZip ? 'Baixar ZIP' : 'Gerar PDF'}</>}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
