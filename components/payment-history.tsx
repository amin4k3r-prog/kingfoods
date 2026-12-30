'use client';

import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft, CalendarClock, CheckCheck, ChevronLeft, ChevronRight, CircleAlert,
  Clock3, Search, UserRound,
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { readApiResponse } from '@/lib/api-response';
import { money } from '@/lib/board';
import type { PaymentCustomer, PaymentRow, PaymentSearch, PaymentPage } from '@/lib/payment-history-types';
import './payment-history.css';

const endpoint = '/api/payment-history';
const date = (value: string | null) => value ? value.split('-').reverse().join('/') : '—';
const count = (n: number, single: string, plural: string) => n + ' ' + (n === 1 ? single : plural);
const days = (n: number) => n.toLocaleString('pt-BR', {maximumFractionDigits: 2}) + (n === 1 ? ' dia' : ' dias');
const statusLabels = {
  open: 'Em aberto', estimated: 'Estimado', confirmed: 'Confirmado',
  pending: 'A conferir', excluded: 'Desconsiderado',
};

function useLookup<T>(url: string | null, delay = 0) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{url: string; version: number; data?: T; error?: string}>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const {signal} = controller;
    const timer = setTimeout(async () => {
      try {
        const data = await readApiResponse<T>(await fetch(url, {signal, cache: 'no-store'}));
        if (!signal.aborted) setResult({url, version, data});
      } catch (error) {
        if (!signal.aborted) setResult({url, version, error: (error as Error).message});
      }
    }, delay);
    return () => {clearTimeout(timer); controller.abort();};
  }, [url, delay, version]);
  const current = result?.url === url && result?.version === version ? result : undefined;
  return {data: current?.data, error: current?.error, refresh: () => setVersion(v => v + 1)};
}

function LookupState({error, refresh}: {error?: string; refresh: () => void}) {
  return error ?
    <div className="ph-message ph-error" role="alert">{error}
      <button type="button" className="ph-button" onClick={refresh}>Tentar novamente</button>
    </div> : <div className="ph-message" role="status">Consultando…</div>;
}

function Pagination({page, pages, change}: {page: number; pages: number; change: (n: number) => void}) {
  if (pages <= 1) return null;
  return <div className="ph-pages">
    <button type="button" className="ph-button" aria-label="Página anterior" disabled={page <= 1}
      onClick={() => change(page - 1)}><ChevronLeft size={17}/></button>
    <span>Página {page} de {pages}</span>
    <button type="button" className="ph-button" aria-label="Próxima página" disabled={page >= pages}
      onClick={() => change(page + 1)}><ChevronRight size={17}/></button>
  </div>;
}

function customerDetails(customer: PaymentCustomer) {
  if (customer.unlinked) return 'Título sem vínculo com o cadastro';
  const taxId = customer.tax_id
    ?.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
    .replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return [customer.customer_code && 'Cód. ' + customer.customer_code, taxId].filter(Boolean).join(' · ');
}

function ReviewPayment({customer, row, today, close, saved}: {
  customer: PaymentCustomer; row: PaymentRow; today: string; close: (reload: boolean) => void; saved: () => void;
}) {
  const [exclude, setExclude] = useState(false);
  const [paidOn, setPaidOn] = useState(row.paid_on || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function apply(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await readApiResponse(await fetch(endpoint, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          customer: customer.id, document: row.document, updated_at: row.updated_at,
          paid_on: exclude ? null : paidOn, action: exclude ? 'exclude' : 'confirm',
        }),
      }));
      saved();
    } catch (cause) {
      setError((cause as Error).message);
      setSaving(false);
    }
  }
  return <Dialog open onOpenChange={open => {if (!open && !saving) close(!!error);}}>
    <DialogContent className="ph-dialog" showCloseButton={!saving}>
      <DialogTitle>Conferir pagamento</DialogTitle>
      <DialogDescription>{customer.name} · Título {row.document} · {money(row.amount)}</DialogDescription>
      <dl className="ph-dates">
        <div><dt>Emissão</dt><dd>{date(row.issue_date)}</dd></div>
        <div><dt>Vencimento</dt><dd>{date(row.due)}</dd></div>
        <div><dt>Última vez em aberto</dt><dd>{date(row.last_seen_on)}</dd></div>
        <div><dt>Baixa observada</dt><dd>{date(row.closed_on)}</dd></div>
      </dl>
      <form onSubmit={apply}>
        <label>Tratamento da baixa
          <select value={exclude ? 'exclude' : 'confirm'} disabled={saving}
            onChange={event => {setExclude(event.target.value === 'exclude'); setError('');}}>
            <option value="confirm">Confirmar pagamento</option>
            <option value="exclude">Desconsiderar baixa</option>
          </select>
        </label>
        {exclude ? <p>Use esta opção para cancelamentos ou outras saídas sem pagamento. O título ficará fora da média e continuará no histórico.</p> : <>
          <label>Data real do pagamento
            <input type="date" value={paidOn} min={row.issue_date || undefined} max={today}
              onChange={event => setPaidOn(event.target.value)} disabled={saving} required/>
          </label>
          <p>{row.status === 'pending' && 'A data ficou pendente por falta de uma importação de referência. '}
            {row.status === 'estimated' && 'A data sugerida é o dia em que o título saiu da lista de abertos. '}
            Confira o dia do pagamento no financeiro ou no comprovante.</p>
        </>}
        {error && <p role="alert" className="ph-error">{error}</p>}
        <div className="ph-actions">
          <button type="button" className="ph-button" disabled={saving} onClick={() => close(!!error)}>Cancelar</button>
          <button type="submit" className="ph-button ph-primary" disabled={saving || (!exclude && !paidOn)}>
            {saving ? 'Salvando…' : exclude ? 'Desconsiderar baixa' : 'Confirmar pagamento'}
          </button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function PaymentTable({rows, review}: {rows: PaymentRow[]; review: (row: PaymentRow) => void}) {
  return <table className="ph-table" aria-label="Histórico de títulos do cliente">
    <thead><tr>
      <th scope="col">Título</th><th scope="col">Emissão</th>
      <th scope="col">Vencimento</th><th scope="col">Baixa observada</th>
      <th scope="col">Pagamento</th><th scope="col">Atraso em dias corridos</th><th scope="col">Situação</th>
      <th scope="col"><span className="sr-only">Ações</span></th>
    </tr></thead>
    <tbody>{rows.map(row => {
      const action = row.status === 'pending' ? 'Conferir' : 'Revisar';
      return <tr key={row.document}>
        <td><strong>{row.document}</strong><small>{money(row.amount)}</small></td>
        <td data-label="Emissão">{date(row.issue_date)}</td>
        <td data-label="Vencimento">{date(row.due)}</td>
        <td data-label="Baixa">{date(row.closed_on)}</td>
        <td data-label="Pagamento">{date(row.paid_on)}</td>
        <td data-label="Atraso em dias corridos" className={row.days === null ? '' : row.days > 0 ? 'ph-late' : 'ph-on-time'}>
          {row.days === null ? '—' : days(row.days)}
        </td>
        <td><span className="ph-status" data-status={row.status}>{statusLabels[row.status]}</span></td>
        <td>{row.status !== 'open' && <button type="button" className="ph-button"
          aria-label={action + ' título ' + row.document} onClick={() => review(row)}>{action}</button>}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function History({customer}: {customer: PaymentCustomer}) {
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState<PaymentRow | null>(null);
  const [notice, setNotice] = useState('');
  const {data, error, refresh} = useLookup<PaymentPage>(endpoint + '?customer='
    + encodeURIComponent(customer.id) + '&page=' + page + (pending ? '&pending=1' : ''));
  if (!data) return <LookupState error={error} refresh={refresh}/>;
  const s = data.summary;
  return <>
    <div className="kf-totals">
      <article className="kf-panel kf-stat kf-balance">
        <h2><span><Clock3 size={17}/></span>Atraso médio</h2>
        <strong>{s.averageDays === null ? '—' : days(s.averageDays)}</strong>
        <p>{count(s.settled, 'pagamento', 'pagamentos')} · {s.estimated} por estimativa</p>
      </article>
      <article className="kf-panel kf-stat kf-overdue">
        <h2><span><CalendarClock size={17}/></span>Pagos em atraso</h2>
        <strong>{s.late}</strong><p>Após o vencimento</p>
      </article>
      <article className="kf-panel kf-stat kf-resolved">
        <h2><span><CheckCheck size={17}/></span>Pagos em dia</h2>
        <strong>{s.settled - s.late}</strong><p>Até o vencimento</p>
      </article>
      <article className="kf-panel kf-stat kf-open">
        <h2><span><CircleAlert size={17}/></span>A conferir</h2>
        <strong>{s.pending}</strong><p>Fora da média</p>
      </article>
    </div>
    <section className="kf-panel ph-list">
      <header>
        <div><h2>Histórico de títulos</h2>
          <p>{count(data.total, 'título', 'títulos')}{pending ? ' a conferir' : ' · ' + s.open + ' em aberto'}</p>
        </div>
        {(pending || s.pending > 0) && <button className="ph-button" type="button" aria-pressed={pending}
          onClick={() => {setPage(1); setPending(!pending); setNotice('');}}>{pending ? 'Mostrar todos' : 'Só a conferir'}</button>}
      </header>
      {notice && <p role="status" className="ph-notice">{notice}</p>}
      {data.rows.length ? <PaymentTable rows={data.rows} review={setEditing}/> :
        <div className="ph-message">{pending ? 'Nenhuma baixa pendente de conferência.' : 'Ainda não há títulos para este cliente.'}</div>}
      <Pagination page={data.page} pages={data.pages} change={n => {setPage(n); setNotice('');}}/>
    </section>
    <p className="ph-help">O atraso conta do dia seguinte ao vencimento até o pagamento, incluindo sábados, domingos e feriados. A média usa dias corridos e inclui pagamentos confirmados e estimados. Pagamentos em dia ou antecipados contam como zero. Baixas pendentes de conferência ficam fora da média.</p>
    {editing && <ReviewPayment customer={customer} row={editing} today={data.today}
      close={reload => {setEditing(null); if (reload) refresh();}}
      saved={() => {setEditing(null); setNotice('Histórico atualizado.'); refresh();}}/>}
  </>;
}

export function PaymentHistory() {
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [page, setPage] = useState(1);
  const [customer, setCustomer] = useState<PaymentCustomer | null>(null);
  const term = query.trim();
  const {data, error, refresh} = useLookup<PaymentSearch>(
    customer || (!term && !pending) ? null :
      endpoint + '?q=' + encodeURIComponent(term) + '&page=' + page + (pending ? '&pending=1' : ''), 300);
  return <section className="ph-root" aria-label="Atrasos por cliente">
    <div className="kf-heading"><h1>Atrasos por cliente</h1></div>
    {customer ? <>
      <div className="kf-panel ph-client">
        <div><h2>{customer.name}</h2><p>{customerDetails(customer)}</p></div>
        <button type="button" className="ph-button" onClick={() => {refresh(); setCustomer(null);}}><ArrowLeft size={15}/>Trocar cliente</button>
      </div>
      <History key={customer.id} customer={customer}/>
    </> : <div className="kf-panel ph-search">
      <h2>Pesquisar cliente</h2>
      <p id="ph-search-tip">Busque pelo nome, código, CPF/CNPJ ou número do título.</p>
      <label className="ph-field">
        <Search size={19} aria-hidden="true"/>
        <input type="search" aria-label="Pesquisar cliente" aria-describedby="ph-search-tip"
          placeholder="Digite para pesquisar" maxLength={200} value={query}
          onChange={e => {setQuery(e.target.value); setPage(1);}}/>
      </label>
      <button className="ph-button ph-pending" type="button" aria-pressed={pending}
        onClick={() => {setPage(1); setPending(!pending);}}>
        {pending ? <CheckCheck size={16}/> : <CircleAlert size={16}/>} Clientes a conferir
      </button>
      {!term && !pending ? <div className="ph-message">Selecione um cliente para ver os prazos de pagamento e conferir as baixas.</div>
        : !data ? <LookupState error={error} refresh={refresh}/>
        : <>
          <p role="status">{data.total ? count(data.total, 'resultado', 'resultados') :
            pending && !term ? 'Nenhuma baixa pendente de conferência.' : 'Nenhum resultado. Confira o nome ou o número informado.'}</p>
          <ul>{data.customers.map(c => <li key={c.id}>
            <button type="button" onClick={() => setCustomer(c)}>
              <UserRound size={17} aria-hidden="true"/>
              <span><strong>{c.name}</strong><small>{customerDetails(c)}</small></span>
              <ChevronRight size={17} aria-hidden="true"/>
            </button>
          </li>)}</ul>
          <Pagination page={data.page} pages={data.pages} change={setPage}/>
        </>}
    </div>}
  </section>;
}
