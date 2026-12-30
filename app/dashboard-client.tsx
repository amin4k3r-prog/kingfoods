"use client";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Plus,
  ArrowUpRight,
  Check,
  Paperclip,
  CalendarDays,
  CalendarClock,
  FileText,
  CheckCheck,
  X,
  Upload,
  Trash2,
  Search,
  Archive,
  ClipboardList,
  ClipboardCheck,
  History,
  Ellipsis,
  RefreshCw,
  LayoutDashboard,
  MessagesSquare,
  Users,
  Settings,
  LogOut,
  Tag,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogFooter,
} from "@/components/ui/alert-dialog";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { ThemeToggle } from "./theme";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  Card,
  Attachment,
  Customer,
  TitleEvent,
  today,
  cardAge,
  money,
} from "@/lib/board";
import {
  decodeCsv,
  previewReceivablesCsv,
  type CsvImportPreview,
} from "@/lib/csv-import";
import { TITLE_EVENT_OPTIONS } from "@/lib/policy";
import { columnDays, inDayColumn } from "@/lib/columns";
import { TitleLabelBadge, TitleLabelDialog } from "@/components/title-label";
import { titleDocumentKey, type TitleLabel } from "@/lib/title-labels";
import { ChargeTypeBadge } from "@/components/charge-type";
import { dueForAge, isWeekend } from "@/lib/business-days.mjs";
import { chargeType } from "@/lib/charge-type.mjs";
import { DueBands } from "@/components/due-bands";
import { DashboardMetrics } from "@/components/dashboard-metrics";
import { matchesPeriod, pendingTitles, periods, type DueFilter, type Period } from "@/lib/receivables";
import "./finance.css";
import type {MetricPoint} from '@/lib/metric-history';
import { CustomerWallet } from "@/components/customer-wallet";
import { PaymentHistory } from "@/components/payment-history";
import { MessageTemplates } from "@/components/message-templates";
import { AnalysisWorkspace } from "@/components/analysis-workspace";
import { UserSettings } from "@/components/user-settings";
import { SellerReportDialog } from '@/components/seller-report-dialog';
import { reportIssueDate } from '@/lib/seller-report';
import type { AuthUser } from "@/lib/auth";
import { readApiResponse } from "@/lib/api-response";
const blank = () => ({
  id: "",
  title: "",
  document: "",
  customer_id: null,
  customer: "",
  notes: "",
  due: today(),
  amount: 0,
  kind: "title",
  paid: 0,
  created: "",
});
function parseAmount(raw: string): number | null {
  const value = raw.trim();
  if (!value) return 0;
  if (!/^[\sRr$0-9.,-]+$/.test(value)) return null;
  let s = value.replace(/[^\d,.-]/g, "");
  const comma = s.lastIndexOf(","),
    dot = s.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? comma : dot;
    s = s.slice(0, decimal).replace(/[.,]/g, "") + "." + s.slice(decimal + 1);
  } else if (comma >= 0) {
    const decimals = s.length - comma - 1;
    s =
      decimals <= 2
        ? s.slice(0, comma).replace(/,/g, "") + "." + s.slice(comma + 1)
        : s.replace(/,/g, "");
  } else if (dot >= 0) {
    const decimals = s.length - dot - 1;
    if (s.indexOf(".") !== dot || decimals > 2)
      s =
        decimals === 2
          ? s.slice(0, dot).replace(/\./g, "") + "." + s.slice(dot + 1)
          : s.replace(/\./g, "");
  }
  const n = Number(s);
  if (
    !Number.isFinite(n) ||
    n < 0 ||
    !Number.isSafeInteger(Math.round(n * 100))
  )
    return null;
  return Math.round(n * 100);
}
type BoardData = {
  cards: Card[];
  metricHistory: MetricPoint[] | null;
  columns: number[];
  customers: Customer[];
  files: Attachment[];
};
type BoardTool = {
  registerTool: (tool:{
    name: string;
    description: string;
    inputSchema: { type: "object"; properties: Record<string,never>; additionalProperties: false };
    annotations: { readOnlyHint: boolean; untrustedContentHint: boolean };
    execute: (input: Record<string,never>) => Promise<BoardData>;
  }, options: {signal:AbortSignal}) => unknown;
};
export default function Home({user}:{user:AuthUser}) {
  const router = useRouter();
  const checkSession = useCallback((response:Response) => {
    if (response.status === 401) {
      router.replace("/entrar");
      throw new Error("Sessão encerrada.");
    }
  },[router]);
  async function post<T>(url:string,body:unknown) {
    const response=await fetch(url,{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
    });
    checkSession(response);
    return readApiResponse<T>(response);
  }
  const [metricHistory,setMetricHistory]=useState<MetricPoint[]|null>(null);
  const [customerSearch,setCustomerSearch]=useState('');
  const [customerOptions,setCustomerOptions]=useState<Customer[]>([]);
  const [customerSearchError,setCustomerSearchError]=useState('');
  const [customerPage,setCustomerPage]=useState(1);
  const [customerPages,setCustomerPages]=useState(1);
  const [customerTotal,setCustomerTotal]=useState(0);
  const [customerLoading,setCustomerLoading]=useState(false);
  function searchCustomers(value:string){setCustomerSearch(value);setCustomerPage(1);setCustomerOptions([]);setCustomerLoading(true);}
  const [importLookupBusy,setImportLookupBusy]=useState(false);
  const importLookupVersion=useRef(0);
  const [view, setView] = useState("tasks");
  const [labelTarget,setLabelTarget]=useState<Card|null>(null);
  const [cards, setCards] = useState<Card[]>([]),
    [customers, setCustomers] = useState<Customer[]>([]),
    [analysisOverdue, setAnalysisOverdue] = useState(0),
    [files, setFiles] = useState<Attachment[]>([]),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(""),
    [now, setNow] = useState(today()),
    [edit, setEdit] = useState<Card | null>(null),
    [amountText, setAmountText] = useState(""),
    [searchQuery, setSearchQuery] = useState(""),
    [pending, setPending] = useState<File[]>([]),
    [busy, setBusy] = useState(false),
    [deleting, setDeleting] = useState(false),
    [deleteAllOpen, setDeleteAllOpen] = useState(false),
    [deleteAllBusy, setDeleteAllBusy] = useState(false),
    [importOpen, setImportOpen] = useState(false),
    [importPreview, setImportPreview] = useState<CsvImportPreview | null>(null),
    [importName, setImportName] = useState(""),
    [importError, setImportError] = useState(""),
    [importBusy, setImportBusy] = useState(false),
    [savedColumns, setSavedColumns] = useState<number[]>([]),
    [columnOpen, setColumnOpen] = useState(false),
    [columnDay, setColumnDay] = useState("6"),
    [columnBusy, setColumnBusy] = useState(false),
    [columnError, setColumnError] = useState(""),
    [importLinkPage, setImportLinkPage] = useState(0),
    [importLinkOpen, setImportLinkOpen] = useState<string | null>(null),
    [titleEvents, setTitleEvents] = useState<TitleEvent[]>([]),
    [eventType, setEventType] = useState("message_sent"),
    [eventNote, setEventNote] = useState(""),
    [eventBusy, setEventBusy] = useState(false);
  const [dueFilter,setDueFilter]=useState<DueFilter>('all');
  const [updated,setUpdated]=useState('');
  const [refreshing,setRefreshing]=useState(false);
  const [actionsOpen,setActionsOpen]=useState(false);
  const searchRef=useRef<HTMLInputElement>(null);
  const boardRef=useRef<HTMLDivElement>(null);
  const searchable=view==='tasks'||view==='paid';
  const savedCard = edit?.id ? cards.find(card => card.id === edit.id) : undefined;
  useEffect(()=>{
    function shortcut(event:KeyboardEvent){
      if (!(event.ctrlKey||event.metaKey) || event.key.toLowerCase()!=='k' || !searchRef.current ||
        document.querySelector('[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"]')) return;
      event.preventDefault();
      searchRef.current.focus();
      searchRef.current.select();
    }
    document.addEventListener('keydown',shortcut);
    return ()=>document.removeEventListener('keydown',shortcut);
  },[]);
  function navigate(next:string) {
    setView(next);
    setDueFilter('all');
    setSearchQuery('');
    window.scrollTo(0,0);
  }
  function focusBoard(){
    boardRef.current?.focus({preventScroll:true});
    boardRef.current?.scrollIntoView({block:'start'});
  }
  function showPeriod(key:Period){
    setSearchQuery('');
    setDueFilter(key===dueFilter?'all':key);
    requestAnimationFrame(focusBoard);
  }
  const lookupOpen=edit!==null || importOpen;
  useEffect(()=>{
    if(!lookupOpen)return;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      fetch('/api/customers?'+new URLSearchParams({q:customerSearch,page:String(customerPage)}),{signal:controller.signal,cache:'no-store'})
        .then(readApiResponse<{customers:Customer[];page:number;pages:number;total:number}>)
        .then(data=>{if(!controller.signal.aborted){setCustomerOptions(data.customers);setCustomerPage(data.page);setCustomerPages(data.pages);setCustomerTotal(data.total);setCustomerSearchError('');}})
        .catch(e=>{if(!controller.signal.aborted)setCustomerSearchError(e.message)})
        .finally(()=>{if(!controller.signal.aborted)setCustomerLoading(false);});
    },300);
    return()=>{clearTimeout(timer);controller.abort();};
  },[customerSearch,customerPage,lookupOpen]);
  function customerPagination(){return <div className="flex flex-wrap items-center gap-2" aria-label="Páginas de clientes">
    <button type="button" className="btn secondary" disabled={customerLoading||customerPage<=1} onClick={()=>{setCustomerOptions([]);setCustomerLoading(true);setCustomerPage(p=>p-1);}}>Clientes anteriores</button>
    <span role="status">{customerLoading?'Buscando clientes…':customerSearchError?'Busca indisponível':customerTotal===0?'Nenhum cliente encontrado':`${customerTotal} clientes · Página ${customerPage} de ${customerPages}`}</span>
    <button type="button" className="btn secondary" disabled={customerLoading||!!customerSearchError||customerPage>=customerPages} onClick={()=>{setCustomerOptions([]);setCustomerLoading(true);setCustomerPage(p=>p+1);}}>Próximos clientes</button>
  </div>;}
  const fetchBoard = useCallback(async (signal?:AbortSignal) => {
    const response = await fetch("/api/board", {signal});
    checkSession(response);
    return readApiResponse<BoardData>(response);
  },[checkSession]);
  const applyBoard = useCallback((d:BoardData) => {
      setCards(d.cards);
      setMetricHistory(d.metricHistory??null);
      setSavedColumns(d.columns ?? []);
      setCustomers(d.customers ?? []);
      setFiles(d.files);
      setLoaded(true);
      setUpdated(new Date().toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",timeZone:"America/Sao_Paulo"}));
      setError("");
      setNow(today());
      return d;
  }, []);
  const refresh = useCallback(() => fetchBoard().then(applyBoard).catch((e:Error)=>{
    setError(e.message);
    throw e;
  }),[fetchBoard,applyBoard]);
  useEffect(() => {
    if(view !== 'tasks' && view !== 'paid')return;
    const controller = new AbortController();
    fetchBoard(controller.signal).then(data=>{
      if(!controller.signal.aborted) applyBoard(data);
    }).catch((e:Error)=>{
      if(!controller.signal.aborted) setError(e.message);
    });
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refresh().catch(() => {});
    };
    const t = setInterval(refreshWhenVisible, 120000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      controller.abort();
      clearInterval(t);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [refresh,view,fetchBoard,applyBoard]);
  useEffect(()=>{
    if(view==='analyses')fetch('/api/analyses?summary=1').then(readApiResponse<{overdue:number}>).then(data=>setAnalysisOverdue(Number(data.overdue)||0)).catch(()=>{});
  },[view]);
  useEffect(() => {
    const ctx = (document as Document & {modelContext?: BoardTool}).modelContext;
    if (!ctx?.registerTool) return;
    const ctl = new AbortController();
    Promise.resolve(
      ctx.registerTool(
        {
          name: "read_financial_board",
          description: "Lê tarefas, clientes e títulos do sistema Fluxo.",
          inputSchema: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
          annotations: { readOnlyHint: true, untrustedContentHint: true },
          execute: async (input) => {
            if (!input || Object.keys(input).length)
              throw new Error("Nenhum parâmetro esperado");
            return refresh();
          },
        },
        { signal: ctl.signal },
      ),
    ).catch(() => {});
    return () => ctl.abort();
  }, [refresh]);
  const open = (c?: Card, d?: number) => {
    const b = c ? { ...c } : blank();
    if (d !== undefined) b.due = dueForAge(today(), d);
    setTitleEvents([]);
    searchCustomers('');
    setEdit(b);
    setAmountText(
      c ? String((c.amount / 100).toFixed(2)).replace(".", ",") : "",
    );
    setPending([]);
  };
  function labelSaved(document: string, label: TitleLabel | null) {
    const update = (card: Card): Card => card.kind === 'title' && card.document && titleDocumentKey(card.document) === document
      ? { ...card, label } : card;
    setCards(current => current.map(update));
    setEdit(current => current ? update(current) : null);
    toast.success(label ? 'Marcação salva' : 'Marcação removida');
  }
  function labelButton(card: Card) {
    return card.kind === 'title' && card.document ? <button type="button" className="title-label-edit" aria-label={`${card.label ? "Editar" : "Adicionar"} marcação do título ${card.document}`} onClick={() => setLabelTarget(card)}>
      <Tag size={14} />{card.label ? 'Editar marcação' : 'Adicionar marcação'}
    </button> : null;
  }
  async function mark(c: Card) {
    try {
      await post("/api/board",{ action: "paid", id: c.id, paid: c.paid ? 0 : 1 });
      await refresh();
      toast.success(
        c.paid
          ? "Cartão reaberto"
          : c.kind === "title"
            ? "Título marcado como pago"
            : "Tarefa concluída",
      );
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!edit) return;
    const amount = parseAmount(amountText);
    if (amount === null) {
      toast.error("Digite um valor válido.");
      return;
    }
    if (edit.kind === "title" && !String(edit.document ?? "").trim()) {
      toast.error("Informe o número único do título.");
      return;
    }
    if (edit.kind === "title" && !edit.id && !edit.customer_id) {
      toast.error("Vincule o título a um cliente.");
      return;
    }
    const draft = {
      ...edit,
      amount: edit.kind === "title" ? amount : edit.amount,
    };
    setBusy(true);
    try {
      const r = await post<{id:string}>("/api/board",{
        action: "save",
        card: { ...draft, issue_date: edit.kind === "title" && !savedCard?.issue_date ? edit.issue_date : undefined },
      });
      setEdit({ ...draft, id: r.id });
      for (const file of pending) {
        const form = new FormData();
        form.append("file", file);
        form.append("card", r.id);
        const res = await fetch("/api/files", { method: "POST", body: form });
        if (!res.ok) await readApiResponse(res);
        setPending((p) => p.filter((x) => x !== file));
      }
      await refresh();
      setEdit(null);
      toast.success("Cartão salvo");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function readImportFile(file?: File) {
    const lookupVersion=++importLookupVersion.current;
    setImportPreview(null);
    setImportLinkPage(0);
    setImportLinkOpen(null);
    setImportError("");
    if (!file) return;
    setImportLookupBusy(true);
    setImportName(file.name);
    try {
      const text = decodeCsv(await file.arrayBuffer());
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const initial=previewReceivablesCsv(text,cards,[]);
      if(!initial.rows.length && initial.invalid.length && initial.absent.length)
        throw new Error('O arquivo contém linhas inválidas e nenhum título válido. Confira o CSV completo antes de dar baixa.');
      const candidates=new Map<string,{id:string;name:string;customer_code?:string|null;tax_id?:string}>();
      const uniqueRows=[...new Map(initial.rows.map(row=>[JSON.stringify([row.customer_code,row.customer_names]),row])).values()];
      if(uniqueRows.length>5000)throw new Error('O relatório precisa conter até 5.000 títulos válidos.');
      let cursor:string|null=null;
      do {
        if(lookupVersion!==importLookupVersion.current)return;
        const response:Response=await fetch('/api/customers/lookup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scan:true,...(cursor?{cursor}:{}),rows:uniqueRows.map(row=>({customer_code:row.customer_code,customer_names:row.customer_names}))})});
        const result:{customers:{id:string;name:string;customer_code?:string|null;tax_id?:string}[];nextCursor:string|null}=await readApiResponse(response);
        if(result.nextCursor===undefined)throw new Error('A atualização da importação ainda está sendo publicada. Atualize a página em instantes.');
        for(const customer of result.customers)candidates.set(customer.id,customer);
        cursor=result.nextCursor;
      }while(cursor);
      if(lookupVersion===importLookupVersion.current)setImportPreview(previewReceivablesCsv(text,cards,[...candidates.values()]));
    } catch (e) {
      if(lookupVersion===importLookupVersion.current)setImportError((e as Error).message || "Não foi possível ler este CSV.");
    } finally {
      if(lookupVersion===importLookupVersion.current)setImportLookupBusy(false);
    }
  }
  async function importTitles() {
    if (
      !importPreview ||
      (!importPreview.rows.length && !importPreview.absent.length)
    )
      return;
    setImportBusy(true);
    setImportError("");
    try {
      const result = await post<{created:number;updated:number;removed:number;pending:number}>("/api/import",{
        rows: importPreview.rows,
        presentDocuments: importPreview.presentDocuments,
        expectedAbsent: importPreview.absent,
      });
      await refresh();
      setImportOpen(false);
      setImportPreview(null);
      toast.success(
        `${result.created} novo(s), ${result.updated} atualizado(s) e ${result.removed} removido(s) da carteira.`,
        result.pending ? {description: `${result.pending} baixa(s) sem data de pagamento. Confira em Atrasos por cliente.`, duration: 8000} : undefined,
      );
    } catch (e) {
      setImportError((e as Error).message);
    } finally {
      setImportBusy(false);
    }
  }
  async function deleteAllTitles() {
    setDeleteAllBusy(true);
    try {
      const result = await post<{deleted:number}>("/api/board",{ action: "delete_all_titles" });
      setDeleteAllOpen(false);
      await refresh();
      toast.success(`${result.deleted} título(s) excluído(s).`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeleteAllBusy(false);
    }
  }
  useEffect(() => {
    if (!edit?.id || edit.kind !== "title") return;
    const controller=new AbortController();
    fetch("/api/title-history?card=" + encodeURIComponent(edit.id),{signal:controller.signal})
      .then(readApiResponse<{events:TitleEvent[]}>)
      .then(d=>{if(!controller.signal.aborted)setTitleEvents(d.events);})
      .catch(()=>{if(!controller.signal.aborted)setTitleEvents([]);});
    return ()=>controller.abort();
  }, [edit?.id, edit?.kind]);
  async function recordTitleEvent() {
    if (!edit?.id) return;
    setEventBusy(true);
    try {
      const d = await post<TitleEvent>("/api/title-history", {
        card: edit.id, event_type: eventType, note: eventNote,
      });
      setTitleEvents((list) => [d, ...list]);
      setEventNote("");
      toast.success("Registro adicionado ao histórico deste título.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEventBusy(false);
    }
  }
  const unlinkedImportRows = importPreview?.rows.filter((row) => !row.customer_id) ?? [];
  const importLinkPages = Math.max(1, Math.ceil(unlinkedImportRows.length / 10));
  const currentImportLinkPage = Math.min(importLinkPage, importLinkPages - 1);
  const activeCards = cards.filter((c) => !c.archived_at),
    unpaid = activeCards.filter((c) => !c.paid),
    paid = activeCards.filter((c) => c.paid),
    archived = cards.filter((c) => !!c.archived_at),
    customerById = new Map(customers.map((c) => [c.id, c]));
  const normalizedQuery = searchQuery
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
  const openTitles = pendingTitles(cards),
    taskCards = unpaid.filter((c) => c.kind === "task");
  const weekend = isWeekend(now);
  const ages = useMemo(() => new Map(cards.map(card => [card.id,cardAge(card,now)])), [cards,now]);
  const age = (card: Card) => ages.get(card.id) ?? cardAge(card,now);
  const matchesTitle = (c: Card) => {
    if (!normalizedQuery) return true;
    const customer = c.customer_id ? customerById.get(c.customer_id) : null;
    const due = c.due.split("-").reverse().join("/");
    const issue = c.kind === "title" && c.issue_date ? reportIssueDate(c.issue_date) + " " + c.issue_date : "";
    const status = c.archived_at
      ? "arquivado"
      : c.paid
        ? "pago"
        : age(c) > 0
          ? "vencido"
          : "aberto";
    const payment = c.kind === "title" ? chargeType(c.charge_type).label : "";
    return `${c.document ?? c.title} ${payment} ${c.label?.text ?? ""} ${customer?.customer_code ?? ""} ${customer?.name ?? c.customer ?? ""} ${customer?.tax_id ?? ""} ${customer?.tax_id?.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5") ?? ""} ${status} ${due} ${c.due} ${issue}`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("pt-BR")
      .includes(normalizedQuery);
  };
  const period=periods.find(p=>p.key===dueFilter);
  const visibleTitles = openTitles.filter(c=>matchesTitle(c) && matchesPeriod(age(c),dueFilter));
  const visiblePaid = paid.filter(matchesTitle),
    visibleArchived = archived.filter(matchesTitle);
  const visibleTaskCards = period ? [] : taskCards.filter(c=>matchesPeriod(age(c),dueFilter)).filter(
    (c) =>
      !normalizedQuery ||
      `${c.title} ${c.notes}`
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("pt-BR")
        .includes(normalizedQuery),
  );
  const kanbanCards = [...visibleTitles, ...visibleTaskCards];
  const days = columnDays(savedColumns);
  const kanbanColumns = [
    {
      label: "A Vencer",
      caption: "Próximos vencimentos",
      tone: "gold",
      day: -1,
      cards: kanbanCards.filter((c) => age(c) < 0 && age(c) !== -2),
    },
    {
      label: "D-2",
      caption: "Lembrete de vencimento",
      tone: "reminder",
      day: -2,
      cards: kanbanCards.filter((c) => age(c) === -2),
    },
    {
      label: weekend ? "D+0" : "Hoje",
      caption: weekend ? "Títulos de sexta e tarefas de hoje" : "Vence hoje",
      tone: "today",
      day: 0,
      cards: kanbanCards.filter((c) => age(c) === 0),
    },
    ...days.map((day, i) => {
      return {
        label: `D+${day}`,
        caption: ({1:"Primeira cobrança",5:"Negociação",10:"Cartório · classes C, D e E",15:"Cartório · classes A e B",45:"Negativação · classes A e B",60:"Jurídico · classes C, D e E",90:"Jurídico · classes A e B"} as Record<number,string>)[day] ?? (days[i + 1] === undefined ? `${day} dias ou mais em atraso` : days[i + 1] > day + 1 ? `${day} a ${days[i + 1] - 1} dias em atraso` : `${day} dias em atraso`),
        tone: "late",
        day,
        cards: kanbanCards.filter((c) =>
          inDayColumn(age(c), day, days[i + 1]),
        ),
      };
    }),
  ];
  // A custom D+ column may straddle an aging boundary. Filter individual
  // cards before dropping empty bands, not just the start day of the band.
  const filteredColumns=kanbanColumns.filter(column=>
    normalizedQuery || period ? column.cards.length>0 : matchesPeriod(column.day,dueFilter)
  );
  const initialNames=user.name.trim().split(/\s+/);
  const initials=((initialNames[0][0]??'')+(initialNames.length>1?initialNames[initialNames.length-1][0]:'')).toLocaleUpperCase('pt-BR');
  const sections=[
    {key:'tasks',label:'Dashboard',short:'Início',icon:LayoutDashboard},
    {key:'customers',label:'Carteira de clientes',short:'Clientes',icon:Users},
    {key:'analyses',label:'Análises',short:'Análises',icon:ClipboardCheck},
    {key:'payment-history',label:'Atrasos por cliente',short:'Atrasos',icon:CalendarClock},
    {key:'paid',label:'Pagos e concluídos',short:'Pagos',icon:CheckCheck},
    {key:'message-templates',label:'Textos prontos',short:'Textos',icon:MessagesSquare},
    {key:'settings',label:'Configurações',short:'Ajustes',icon:Settings},
  ];
  const updateLabel=error?'Atualização pendente':updated?'Atualizado às '+updated:'Carregando dados…';
  const matchedTotal=visibleTitles.reduce((sum,c)=>sum+c.amount,0);
  function renderCard(c: Card) {
    const customer = c.customer_id ? customerById.get(c.customer_id) : null;
    return (
      <article className="card" key={c.id}>
        <div className="card-top card-top-outside">
          <span className={`tag ${c.kind === "task" ? "task" : ""}`}>
            {c.kind === "title" ? "Título" : "Tarefa"}
          </span>
        </div>
        <button className="card-body" onClick={() => open(c)}>
          <h4>{c.kind === "title" ? `Título #${c.document}` : c.title}</h4>
          {c.kind === "title" && <ChargeTypeBadge value={c.charge_type} />}
          {c.kind === "title" && (
            <div className="imported-details">
              <span>
                <b>Cliente:</b>{" "}
                {customer
                  ? `#${customer.customer_code} · ${customer.name}`
                  : c.customer || "Sem vínculo"}
              </span>
              <span>
                <b>Emissão</b> {reportIssueDate(c.issue_date)}
              </span>
            </div>
          )}
          <TitleLabelBadge label={c.label}/>{c.notes && <p>{c.notes}</p>}
          {c.kind === "title" && (
            <strong className="amount">
              {money(c.amount)}
            </strong>
          )}
          <div className="card-meta">
            <span>
              <CalendarDays size={14} />
              {c.kind === "title" ? "Vencimento " + c.due.split("-").reverse().join("/") : c.due.split("-").reverse().slice(0, 2).join("/")}
            </span>
            <span>
              <Paperclip size={14} />
              {files.filter((f) => f.card_id === c.id).length}
            </span>
          </div>
        </button>
        {labelButton(c)}
        <button
          className={`pay ${c.paid ? "done" : ""} ${!c.paid && c.kind === "title" ? "payment-action" : ""}`}
          onClick={() => mark(c)}
        >
          <Check size={15} />
          {c.paid
            ? c.kind === "title"
              ? "Reabrir título"
              : "Reabrir tarefa"
            : c.kind === "title"
              ? "Marcar como pago"
              : "Concluir tarefa"}
        </button>
      </article>
    );
  }
  return (
    <div className="app kf-shell">
      <Toaster position="bottom-right" />
      <header className="kf-top">
        {searchable?<label className="global-search">
          <Search size={17} aria-hidden="true" />
          <input type="search" ref={searchRef} value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter'&&view==='tasks'){e.preventDefault();focusBoard();}}}
            placeholder="Título, cliente, CPF/CNPJ ou tipo de cobrança"
            aria-keyshortcuts="Control+k Meta+k" aria-label="Buscar título, cliente, CPF/CNPJ ou tipo de cobrança" />
          <span className="kf-mobile-search" aria-hidden="true">Buscar</span>
          <kbd>Ctrl K</kbd>
        </label>:<span className="kf-context">King Foods</span>}
        <div className="topbar-actions">
          <ThemeToggle />
          {searchable&&<button className="icon-button" title={updateLabel+' · Atualizar quadro'} aria-label="Atualizar quadro"
            disabled={refreshing || (!loaded&&!error)} onClick={async()=>{
              setRefreshing(true);
              try {await refresh();} catch {return;} finally {setRefreshing(false);}
            }}><RefreshCw size={16} className={refreshing?'kf-spin':''}/></button>}
          <span className="private" title={user.name}>
            <span className="private-icon">{initials}</span>
            <span className="profile-copy">
              <b>{user.name}</b>
              <small>{user.role==='admin'?'Administrador':'Usuário'}</small>
            </span>
          </span>
          <button className="icon-button" title="Sair" aria-label="Sair" onClick={async()=>{await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'logout'})});router.replace('/entrar')}}><LogOut size={17}/></button>
        </div>
      </header>
      <main>
        {view === "tasks" && <>
        <section className="kf-heading">
          <div>
            <h1>Contas a receber</h1>
            <time dateTime={now}>{new Date(now+'T12:00:00Z').toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo',weekday:'long',day:'numeric',month:'long',year:'numeric'})}</time>
          </div>
          <div className="kf-actions">
            <button
              className="secondary-button import-button"
              onClick={() => {
                searchCustomers('');
                setImportOpen(true);
                setImportPreview(null);
                setImportError("");
                setImportName("");
              }}
            >
              <Upload size={17} /> Importar CSV
            </button>
            <SellerReportDialog/>
            <button className="primary" onClick={() => open()}>
              <Plus size={18} /> Novo cartão
            </button>
            <button className="icon-button" title="Mais ações" aria-label="Mais ações" aria-haspopup="dialog" onClick={()=>setActionsOpen(true)}>
              <Ellipsis size={19}/>
            </button>
          </div>
        </section>
        <DashboardMetrics cards={cards} date={now} loaded={loaded} history={metricHistory} filter={dueFilter} onPeriod={showPeriod}/>
        </>}
        <Tabs value={view} onValueChange={navigate}>
          <div className="workspace-shell">
            <aside className="app-sidebar kf-nav" aria-label="Navegação principal">
              <Link className="brand" href="/" onClick={()=>navigate("tasks")} aria-label="King Foods — início">
                <Image className="brand-logo-image" src="/king-foods-logo-transparent.png" width={1466} height={1073} alt="King Foods" />
              </Link>
              <span className="sidebar-label">GESTÃO</span>
              {sections.map(({key,label,short,icon:Icon})=><button type="button" key={key}
                aria-label={label} aria-current={view===key?'page':undefined} title={label}
                className={view===key?'active':''} onClick={()=>navigate(key)}>
                <Icon size={18} aria-hidden="true"/>
                <span className="kf-full">{label}</span><span className="kf-short">{short}</span>
                {key==='analyses'&&analysisOverdue>0&&<span className="sidebar-alert-count" aria-label={analysisOverdue+' revisões vencidas'}>{analysisOverdue}</span>}
              </button>)}
              <div className="kf-sync">
                <span data-state={error?'error':updated?'ready':'pending'}/>{updateLabel}
              </div>
            </aside>
            <div className="workspace-content">
              {view === "tasks" && <div className="kf-board" tabIndex={-1} ref={boardRef}>
                <div className="kf-toolbar">
                  <div className="kf-title"><ClipboardList size={18} aria-hidden="true"/><h2>Quadro de vencimentos</h2><span>{loaded?kanbanCards.length:'—'}</span></div>
                  <div className="kf-filters" role="group" aria-label="Filtrar por vencimento">
                    {([['all','Todos'],['future','A vencer'],['today',weekend?'D+0':'Hoje'],['overdue','Vencidos']] as const).map(([key,label])=>
                      <button key={key} type="button" aria-pressed={key===dueFilter||(key==='overdue'&&!!period)} onClick={()=>setDueFilter(key)}>{label}</button>)}
                  </div>
                  <button type="button" className="secondary-button" onClick={() => {
                    setColumnDay(String(days[days.length - 1] + 1)); setColumnError(""); setColumnOpen(true);
                  }}><Plus size={15} /> Nova coluna D+</button>
                </div>
                {(dueFilter!=='all'||normalizedQuery)&&<div className="kf-results" role="status">
                  {period&&<strong>{period.label} de atraso</strong>}
                  <span>{visibleTitles.length} {visibleTitles.length===1?'título':'títulos'} · {money(matchedTotal)}{visibleTaskCards.length>0?' + '+visibleTaskCards.length+' tarefa(s)':''}</span>
                  <button type="button" onClick={()=>{setSearchQuery('');setDueFilter('all');}}><X size={14}/>Limpar filtros</button>
                </div>}
              </div>}
              {error && (
                <div className="error" role="alert">
                  Não foi possível atualizar o quadro. {error}{" "}
                  <button onClick={() => refresh().catch(() => {})}>
                    Tentar novamente
                  </button>
                </div>
              )}
              <TabsContent value="tasks">
                {!loaded&&!error?<p className="kf-empty" role="status">Carregando vencimentos…</p>:
                  loaded&&filteredColumns.length===0?<p className="kf-empty">Nenhum resultado para os filtros selecionados.</p>:
                  loaded&&<DueBands columns={filteredColumns} customers={customers} files={files} day={now} onOpen={open} onMark={mark} onLabel={setLabelTarget} onAdd={day=>open(undefined,period?Math.max(day,period.from):day)}/>}
              </TabsContent>
              <TabsContent value="customers">
                {view === "customers" && <CustomerWallet
                  cards={cards.filter((c) => c.kind === "title")}
                  onSaved={() => refresh().then(() => undefined)}
                  onOpenTitle={(card) => open(card)}
                />}
              </TabsContent>
              <TabsContent value="analyses">
                {view === "analyses" && <AnalysisWorkspace onChanged={() => refresh().then(() => undefined)} />}
              </TabsContent>
              <TabsContent value="settings">{view === "settings" && <UserSettings me={{...user,active:1}}/>}</TabsContent>
              <TabsContent value="message-templates">
                {view === "message-templates" && <MessageTemplates />}
              </TabsContent>
              <TabsContent value="payment-history">
                {view === "payment-history" && <PaymentHistory />}
              </TabsContent>
              <TabsContent value="paid">
                <div className="resolved-heading">
                  <h2>Pagos e concluídos</h2>
                  <p>
                    Consulte os cartões resolvidos ou reabra quando precisar.
                  </p>
                </div>
                <div className="resolved-grid">
                  {visiblePaid.map(renderCard)}
                </div>
                {!visiblePaid.length && (
                  <div className="empty-column">
                    <CheckCheck size={28} />
                    <p>Os cartões pagos e concluídos aparecerão aqui.</p>
                  </div>
                )}
                {visibleArchived.length > 0 && (
                  <>
                    <div className="resolved-heading archive-heading">
                      <h2>
                        <Archive size={19} /> Histórico de títulos ausentes
                      </h2>
                      <p>
                        Arquivados quando não aparecem no relatório mais
                        recente. Os registros permanecem consultáveis.
                      </p>
                    </div>
                    <div className="resolved-grid">
                      {visibleArchived.map((c) => (
                        <article className="card archived-card" key={c.id}>
                          <span className="tag">Histórico</span>
                          <h4>Título #{c.document || c.title}</h4>
                          {c.kind === "title" && <ChargeTypeBadge value={c.charge_type} />}
                          <TitleLabelBadge label={c.label}/>{labelButton(c)}
                          <div className="imported-details">
                            <span>
                              <b>Cliente:</b>{" "}
                              {c.customer_id
                                ? `#${customerById.get(c.customer_id)?.customer_code ?? ""} · ${customerById.get(c.customer_id)?.name ?? c.customer ?? ""}`
                                : c.customer || "Sem vínculo"}
                            </span>
                            <span><b>Emissão</b> {reportIssueDate(c.issue_date)}</span>
                            <span>
                              <b>Vencimento</b>{" "}
                              {c.due.split("-").reverse().join("/")}
                            </span>
                            <span>
                              <b>Saldo:</b>{" "}
                              {money(c.amount)}
                            </span>
                          </div>
                          <button
                            className="card-body archive-history"
                            onClick={() => open(c)}
                          >
                            Ver título e histórico
                          </button>
                        </article>
                      ))}
                    </div>
                  </>
                )}
              </TabsContent>
              <footer>
                <span>{searchable?updateLabel:'King Foods'}</span>
                <span>{view === 'payment-history' ? 'Atrasos em dias corridos' : 'Atrasos de segunda a sexta'} · Horário de Brasília</span>
              </footer>
            </div>
          </div>
        </Tabs>
      </main>
      <Dialog open={columnOpen} onOpenChange={value => { if (!columnBusy) setColumnOpen(value); }}>
        <DialogContent className="editor">
          <DialogTitle>Nova coluna D+</DialogTitle>
          <DialogDescription>Defina a partir de quantos dias úteis de atraso os títulos entram nesta coluna. Eles permanecem nela até a próxima coluna.</DialogDescription>
          <form onSubmit={async e => {
            e.preventDefault();
            const day = Number(columnDay);
            if (!Number.isInteger(day) || day < 1 || day > 3650) { setColumnError("Informe um número inteiro entre 1 e 3.650."); return; }
            if (days.includes(day)) { setColumnError("Essa coluna já existe."); return; }
            setColumnBusy(true); setColumnError("");
            try {
              await post("/api/board",{ action: "add_column", day });
              setSavedColumns(current => [...new Set([...current, day])]);
              setColumnOpen(false); toast.success(`Coluna D+${day} criada`);
            } catch (error) { setColumnError((error as Error).message); }
            finally { setColumnBusy(false); }
          }}>
            <label className="new-column-field" htmlFor="column-day">Dias úteis de atraso (D+)
              <input id="column-day" type="number" min="1" max="3650" step="1" required value={columnDay} disabled={columnBusy} onChange={e => setColumnDay(e.target.value)} />
            </label>
            {columnError && <p className="error" role="alert">{columnError}</p>}
            <button type="submit" className="primary" disabled={columnBusy}>{columnBusy ? "Criando…" : "Criar coluna"}</button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={importOpen}
        onOpenChange={(v) => {
          if (!importBusy) setImportOpen(v);
        }}
      >
        <DialogContent className="editor import-dialog">
          <DialogTitle>Importar títulos em aberto</DialogTitle>
          <input aria-label="Buscar cliente para vincular na importação" placeholder="Buscar em todos os clientes por nome, código ou CPF/CNPJ" value={customerSearch} onChange={e=>searchCustomers(e.target.value)}/>
          {customerSearchError&&<p role="alert">{customerSearchError}</p>}
          <DialogDescription>
            Use a lista completa de títulos em aberto. O sistema considera que os títulos ausentes saíram da cobrança.
          </DialogDescription>
          <label className="csv-upload">
            <Upload size={18} />
            <span>{importName || "Escolher arquivo CSV"}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                void readImportFile(file);
              }}
            />
          </label>
          {importLookupBusy&&<p role="status">Consultando cadastros e vinculando os títulos…</p>}
          {importError && (
            <div className="error" role="alert">
              {importError}
            </div>
          )}
          {importPreview && (
            <>
              <div className="import-summary">
                <div>
                  <strong>{importPreview.valid.length}</strong>
                  <span>Válidos novos</span>
                </div>
                <div>
                  <strong>{importPreview.duplicates}</strong>
                  <span>Já existentes</span>
                </div>
                <div>
                  <strong>{importPreview.invalid.length}</strong>
                  <span>Dados inválidos</span>
                </div>
                <div>
                  <strong>{importPreview.unlinked}</strong>
                  <span>Sem cliente vinculado</span>
                </div>
                <div>
                  <strong>{importPreview.absent.length}</strong>
                  <span>Serão removidos</span>
                </div>
              </div>
              <p className="import-excluded">
                {importPreview.absent.length > 0 && <>
                  {importPreview.absent.length} título(s) sairão da cobrança. O sistema usa hoje como data estimada de pagamento.
                  De sexta a segunda, a importação é consecutiva. Se faltar um dia útil, a baixa ficará <b>A conferir</b> e fora da média.{" "}
                </>}
                {importPreview.unlinked > 0 &&
                  `${importPreview.unlinked} título(s) serão importados sem vínculo automático. Você pode selecionar o cliente agora ou vincular depois.`}
              </p>
              {importPreview.excluded > 0 && (
                <p className="import-excluded">
                  {importPreview.excluded} título(s) com saldo zerado ou
                  negativo serão ignorados.
                </p>
              )}
              {importPreview.unlinked > 0 && (
                <div className="unlinked-import-list">
                  <b>Vínculos opcionais para revisar antes de importar</b>
                  {unlinkedImportRows
                    .slice(currentImportLinkPage * 10, (currentImportLinkPage + 1) * 10)
                    .map((row) => (
                      <div key={row.document}>
                        Título #{row.document} · Emissão {reportIssueDate(row.issue_date)}
                        <ChargeTypeBadge value={row.charge_type} />
                        <input aria-label={`Buscar cliente do título ${row.document}`} placeholder="Buscar em todos os clientes por nome, código ou CPF/CNPJ" value={customerSearch} onChange={e=>searchCustomers(e.target.value)}/>
                        {customerPagination()}
                        <Select
                          disabled={customerLoading||!!customerSearchError}
                          value="__none"
                          open={importLinkOpen === row.document}
                          onOpenChange={(open) => setImportLinkOpen(open ? row.document : null)}
                          onValueChange={(value) => {
                            setImportPreview((current) => {
                              if (!current) return current;
                              const rows = current.rows.map((item) =>
                                item.document === row.document
                                  ? {
                                      ...item,
                                      customer_id:
                                        value === "__none" ? null : value,
                                    }
                                  : item,
                              );
                              const byDocument = new Map(
                                rows.map((item) => [item.document, item]),
                              );
                              return {
                                ...current,
                                rows,
                                valid: current.valid.map(
                                  (item) =>
                                    byDocument.get(item.document) ?? item,
                                ),
                                unlinked: rows.filter(
                                  (item) => !item.customer_id,
                                ).length,
                              };
                            });
                          }}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Selecionar cliente" />
                          </SelectTrigger>
                          {importLinkOpen === row.document && <SelectContent>
                            <SelectItem value="__none">
                              Selecionar cliente
                            </SelectItem>
                            {Array.from(new Map([...customers.filter(c=>c.id===edit?.customer_id),...customerOptions].map(c=>[c.id,c])).values()).map((customer) => (
                              <SelectItem key={customer.id} value={customer.id}>
                                #{customer.customer_code} · {customer.name} ·{" "}
                                {customer.tax_id}
                              </SelectItem>
                            ))}
                          </SelectContent>}
                        </Select>
                      </div>
                    ))}
                  {importLinkPages > 1 && (
                    <div className="flex items-center justify-between gap-3">
                      <button type="button" className="btn secondary" disabled={currentImportLinkPage === 0 || importBusy}
                        onClick={() => { setImportLinkOpen(null); setImportLinkPage(currentImportLinkPage - 1); }}>Anterior</button>
                      <span>Página {currentImportLinkPage + 1} de {importLinkPages}</span>
                      <button type="button" className="btn secondary" disabled={currentImportLinkPage + 1 >= importLinkPages || importBusy}
                        onClick={() => { setImportLinkOpen(null); setImportLinkPage(currentImportLinkPage + 1); }}>Próxima</button>
                    </div>
                  )}
                  <small>Todos os {importPreview.rows.length} títulos da prévia serão processados ao importar.</small>
                </div>
              )}
              {importPreview.rows.length > 0 && (
                <div className="import-preview-wrap">
                  <table className="import-preview-table">
                    <thead>
                      <tr>
                        <th>Cliente</th>
                        <th>Documento</th>
                        <th>Emissão</th>
                        <th>Vencimento</th>
                        <th>Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importPreview.rows.slice(0, 8).map((row) => (
                        <tr key={row.document}>
                          <td>
                            {row.customer_id
                              ? `#${customers.find((customer) => customer.id === row.customer_id)?.customer_code ?? ""} · ${customers.find((customer) => customer.id === row.customer_id)?.name ?? row.customer}`
                              : row.customer}
                          </td>
                          <td>{row.document}<ChargeTypeBadge value={row.charge_type} /></td>
                          <td>{reportIssueDate(row.issue_date)}</td>
                          <td>{row.due.split("-").reverse().join("/")}</td>
                          <td>{money(row.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {importPreview.rows.length > 8 && (
                    <small>
                      + {importPreview.rows.length - 8} título(s) válido(s) na
                      importação
                    </small>
                  )}
                </div>
              )}
              {importPreview.invalid.length > 0 && (
                <div className="import-invalid-list">
                  <b>Exemplos de dados inválidos</b>
                  {importPreview.invalid.slice(0, 4).map((item) => (
                    <span key={`${item.line}-${item.reason}`}>
                      Linha {item.line}: {item.reason}
                    </span>
                  ))}
                  {importPreview.invalid.length > 4 && (
                    <span>
                      e mais {importPreview.invalid.length - 4} linha(s)
                    </span>
                  )}
                </div>
              )}
              <div className="form-footer">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={importBusy}
                  onClick={() => setImportOpen(false)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={
                    importBusy ||
                    (!importPreview.rows.length && !importPreview.absent.length)
                  }
                  onClick={() => void importTitles()}
                >
                  {importBusy ? "Importando…" : "Sincronizar relatório"}
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!edit}
        onOpenChange={(v) => {
          if (!v && !busy) setEdit(null);
        }}
      >
        <DialogContent className="editor">
          <DialogTitle>
            {edit?.kind === "title"
              ? edit?.id
                ? `Título #${edit.document}`
                : "Novo título"
              : edit?.id
                ? "Detalhes da tarefa"
                : "Nova tarefa"}
          </DialogTitle>
          <DialogDescription>
            Notas, vencimento e arquivos. Tudo no mesmo lugar.
          </DialogDescription>
          {edit?.kind === 'title' && savedCard && (
            <div className="title-label-detail">
              <ChargeTypeBadge value={savedCard.charge_type} />
              <TitleLabelBadge label={savedCard.label}/>
              {labelButton(savedCard)}
            </div>
          )}
          {edit && (
            <form onSubmit={save}>
              <label>
                Título
                <input
                  required
                  maxLength={200}
                  value={edit.title}
                  onChange={(e) => setEdit({ ...edit, title: e.target.value })}
                  placeholder="Ex.: Título vencido 10"
                />
              </label>
              <div className="form-row">
                <label>
                  Tipo
                  <Select
                    value={edit.kind}
                    onValueChange={(kind) =>
                      setEdit(
                        kind === "task"
                          ? { ...edit, kind, document: null, customer_id: null }
                          : { ...edit, kind, document: edit.document || "" },
                      )
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="title">Título financeiro</SelectItem>
                      <SelectItem value="task">Tarefa</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
                {edit.kind === "title" && <>
                  <label>
                    Número único do título
                    <input
                      required
                      maxLength={200}
                      value={edit.document ?? ""}
                      onChange={(e) => setEdit({ ...edit, document: e.target.value })}
                      placeholder="Número ou Documento do CSV"
                    />
                  </label>
                  <label>
                    Data de emissão
                    <input
                      type="date"
                      readOnly={!!savedCard?.issue_date}
                      max={savedCard?.issue_date ? undefined : edit.due}
                      value={savedCard?.issue_date || edit.issue_date || ""}
                      onChange={(e) => setEdit({ ...edit, issue_date: e.target.value || null })}
                    />
                  </label>
                </>}
                <label>
                  Vencimento
                  <input
                    type="date"
                    required
                    value={edit.due}
                    onChange={(e) => setEdit({ ...edit, due: e.target.value })}
                  />
                </label>
              </div>
              {edit.kind === "title" && (
                <label>
                  Cliente vinculado
                  <input aria-label="Buscar cliente para vincular" placeholder="Buscar em todos os clientes por nome, código ou CPF/CNPJ" value={customerSearch} onChange={e=>searchCustomers(e.target.value)}/>
                  {customerPagination()}
                  {customerSearchError&&<span role="alert">{customerSearchError}</span>}
                  <Select
                    disabled={customerLoading||!!customerSearchError}
                    value={edit.customer_id || "__none"}
                    onValueChange={(value) =>
                      setEdit({
                        ...edit,
                        customer_id: value === "__none" ? null : value,
                      })
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none">
                        Sem cliente vinculado
                      </SelectItem>
                      {Array.from(new Map([...customers.filter(c=>c.id===edit?.customer_id),...customerOptions].map(c=>[c.id,c])).values()).map((customer) => (
                        <SelectItem key={customer.id} value={customer.id}>
                          #{customer.customer_code} · {customer.name} ·{" "}
                          {customer.tax_id}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
              )}
              {edit.kind === "title" && (
                <label>
                  Valor (R$)
                  <input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={amountText}
                    onChange={(e) => setAmountText(e.target.value)}
                    placeholder="Digite ou cole o valor"
                  />
                </label>
              )}
              {edit.kind === "title" && edit.customer_id && (
                <div className="linked-customer-label">
                  Cliente vinculado: #
                  {customerById.get(edit.customer_id)?.customer_code} —{" "}
                  {customerById.get(edit.customer_id)?.name}
                </div>
              )}
              <label>
                Anotações
                <textarea
                  rows={3}
                  maxLength={20000}
                  placeholder="Descreva os detalhes, contatos ou próximos passos…"
                  value={edit.notes}
                  onChange={(e) => setEdit({ ...edit, notes: e.target.value })}
                />
              </label>
              <div className="attachment-title">
                <Paperclip size={16} /> Arquivos anexados
              </div>
              {files
                .filter((f) => f.card_id === edit.id)
                .map((f) => (
                  <a className="file" key={f.id} href={"/api/files?id=" + f.id}>
                    <FileText size={16} />
                    <span>{f.name}</span>
                    <ArrowUpRight size={15} />
                  </a>
                ))}
              {pending.map((f, i) => (
                <div className="file" key={i}>
                  <FileText size={16} />
                  <span>{f.name}</span>
                  <button
                    type="button"
                    aria-label={"Remover " + f.name}
                    onClick={() =>
                      setPending((p) => p.filter((_, j) => j !== i))
                    }
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
              <label className="upload">
                <Upload size={18} /> Anexar arquivos{" "}
                <small>Até 20 MB por arquivo</small>
                <input
                  type="file"
                  multiple
                  onChange={(e) => {
                    const f = Array.from(e.target.files ?? []);
                    if (f.some((x) => x.size > 20 * 1024 * 1024)) {
                      toast.error("O limite é 20 MB por arquivo.");
                      return;
                    }
                    setPending((p) => [...p, ...f]);
                    e.target.value = "";
                  }}
                />
              </label>
              {edit.kind === "title" && edit.id && (
                <section className="title-history">
                  <h3>
                    <History size={17} /> Histórico individual do título
                  </h3>
                  <p>
                    Registros de contato, acordos e pagamentos vinculados a este
                    título.
                  </p>
                  <div className="event-form">
                    <Select value={eventType} onValueChange={setEventType}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TITLE_EVENT_OPTIONS.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <textarea
                      rows={2}
                      maxLength={2000}
                      placeholder="Observação, contato, acordo ou aprovação…"
                      value={eventNote}
                      onChange={(e) => setEventNote(e.target.value)}
                    />
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={eventBusy}
                      onClick={() => void recordTitleEvent()}
                    >
                      {eventBusy ? "Salvando…" : "Registrar no histórico"}
                    </button>
                  </div>
                  <div className="event-list">
                    {titleEvents.map((event) => (
                      <div key={event.id}>
                        <b>
                          {TITLE_EVENT_OPTIONS.find(
                            (x) => x.id === event.event_type,
                          )?.label || event.event_type}
                        </b>
                        <span>
                          {new Date(event.created_at).toLocaleString("pt-BR")}
                        </span>
                        {event.note && <p>{event.note}</p>}
                      </div>
                    ))}
                    {!titleEvents.length && (
                      <span>Nenhum registro individual ainda.</span>
                    )}
                  </div>
                </section>
              )}
              <div className="form-footer">
                {edit.id && (
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() => setDeleting(true)}
                    aria-label="Excluir cartão"
                  >
                    <Trash2 size={18} />
                  </button>
                )}
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => setEdit(null)}
                >
                  Cancelar
                </button>
                <button className="primary" disabled={busy}>
                  {busy ? "Salvando…" : "Salvar cartão"}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={actionsOpen} onOpenChange={setActionsOpen}>
        <DialogContent className="kf-management">
          <DialogTitle>Mais ações</DialogTitle>
          <DialogDescription>A exclusão inclui todos os títulos da carteira, mesmo os pagos e os que estão fora dos filtros atuais.</DialogDescription>
          <button type="button" className="kf-remove" onClick={()=>{setActionsOpen(false);setDeleteAllOpen(true);}}><Trash2 size={16}/> Excluir todos os títulos</button>
        </DialogContent>
      </Dialog>
      <AlertDialog open={deleteAllOpen} onOpenChange={setDeleteAllOpen}>
        <AlertDialogContent>
          <AlertDialogTitle>Excluir todos os títulos?</AlertDialogTitle>
          <AlertDialogDescription>
            Os cartões, eventos e anexos serão excluídos. Os registros de Atrasos por cliente serão preservados e os títulos em aberto ficarão fora da média.
            As marcações, tarefas e clientes serão preservados. Esta ação não pode ser desfeita.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteAllBusy}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteAllBusy}
              onClick={() => void deleteAllTitles()}
            >
              {deleteAllBusy ? "Excluindo…" : "Excluir todos os títulos"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogTitle>Excluir este cartão?</AlertDialogTitle>
          <AlertDialogDescription>
            O cartão e todos os seus arquivos serão removidos. A marcação do título será preservada para futuras importações. Esta ação não
            pode ser desfeita.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                try {
                  await post("/api/board",{ action: "delete", id: edit?.id });
                  setEdit(null);
                  await refresh();
                  toast.success("Cartão excluído");
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              Excluir cartão
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {labelTarget && <TitleLabelDialog key={labelTarget.id} card={labelTarget} onClose={() => setLabelTarget(null)} onSaved={labelSaved}/>}
    </div>
  );
}
