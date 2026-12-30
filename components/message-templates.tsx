'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronDown, Copy, LockKeyhole, MessageSquareText, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
  AlertDialogFooter, AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { readApiResponse } from '@/lib/api-response';
import {
  BODY_LIMIT, MESSAGE_CATEGORIES, TITLE_LIMIT, type MessageCategory, type MessageTemplate,
} from '@/lib/message-templates';
import './message-templates.css';

const endpoint = '/api/message-templates';
const searchable = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');

type EditorProps = {
  item?: MessageTemplate;
  initialCategory: MessageCategory;
  close: () => void;
  saved: (item: MessageTemplate) => void;
  deleted: (id: string) => void;
  reload: () => void;
};

function TemplateEditor({item,initialCategory,close,saved,deleted,reload}: EditorProps) {
  const [title,setTitle] = useState(item?.title ?? '');
  const [body,setBody] = useState(item?.body ?? '');
  const [category,setCategory] = useState(item?.category ?? initialCategory);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [stale,setStale] = useState(false);
  const [confirm,setConfirm] = useState<'delete'|'discard'|null>(null);
  const dirty = title !== (item?.title ?? '') || body !== (item?.body ?? '') ||
    category !== (item?.category ?? initialCategory);
  const removing = confirm === 'delete';
  const lengthError = title.length > TITLE_LIMIT ? 'Use até 100 caracteres no título.' :
    body.length > BODY_LIMIT ? 'Reduza a mensagem para até 10.000 caracteres.' : '';
  const canSave = !busy && !stale && !lengthError && !!title.trim() && !!body.trim();

  function requestClose() {
    if (busy) return;
    if (dirty) setConfirm('discard');
    else close();
  }

  async function submit(action: 'save'|'delete') {
    if (busy || stale) return;
    setBusy(true);
    setError('');
    try {
      const key = item ? {id:item.id,version:item.version} : {};
      const response = await fetch(endpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(action === 'save' ? {...key,action,title,body,category} : {...key,action}),
      });
      if (response.status === 409) {
        setStale(true);
        reload();
      }
      if (action === 'delete' && item) {
        await readApiResponse<{ok:true}>(response);
        deleted(item.id);
        toast.success('Texto excluído.');
      } else {
        const result = await readApiResponse<{template:MessageTemplate}>(response);
        saved(result.template);
        toast.success('Texto salvo.');
      }
      close();
    } catch (e) {
      setError((e as Error).message || 'Não foi possível salvar as alterações.');
      setConfirm(null);
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (canSave) void submit('save');
  }

  return <>
    <Dialog open onOpenChange={open=>{if (!open) requestClose();}}>
      <DialogContent className="mt-dialog" showCloseButton={!busy}>
        <div>
          <DialogTitle>{item ? 'Editar texto' : 'Novo texto'}</DialogTitle>
          <DialogDescription>O título e a categoria ajudam a localizar o texto. Só a mensagem será copiada.</DialogDescription>
        </div>
        <form onSubmit={save}>
          <div className="mt-fields">
            <label>Título
              <input autoComplete="off" required disabled={busy}
                placeholder="Ex. Lembrete de vencimento" value={title} onChange={e=>setTitle(e.target.value)}/>
            </label>
            <label>Categoria
              <select value={category} disabled={busy} onChange={e=>setCategory(e.target.value as MessageCategory)}>
                {MESSAGE_CATEGORIES.map(value=><option key={value}>{value}</option>)}
              </select>
            </label>
          </div>
          <label>Mensagem
            <textarea rows={8} required value={body} disabled={busy}
              placeholder="Cole ou escreva sua mensagem aqui." onChange={e=>setBody(e.target.value)}/>
          </label>
          {(lengthError || error) && <p className="mt-error" role="alert">{lengthError || error}</p>}
          <div className="mt-actions">
            {item && <button type="button" className="mt-btn mt-remove" disabled={busy || stale} onClick={()=>setConfirm('delete')}>
              <Trash2 size={16}/>Excluir
            </button>}
            <button type="button" className="mt-btn" onClick={requestClose} disabled={busy}>Cancelar</button>
            <button type="submit" className="mt-btn mt-primary" disabled={!canSave}>
              {busy && !removing ? 'Salvando…' : 'Salvar texto'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    <AlertDialog open={!!confirm} onOpenChange={open=>{if(!open && !busy)setConfirm(null);}}>
      <AlertDialogContent className="mt-confirm">
        <AlertDialogTitle>{removing ? 'Excluir texto?' : 'Descartar alterações?'}</AlertDialogTitle>
        <AlertDialogDescription>
          {removing ? 'O texto “'+item?.title+'” será excluído dos seus textos prontos.' : 'As alterações que você fez serão perdidas.'}
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{removing ? 'Cancelar' : 'Continuar editando'}</AlertDialogCancel>
          <button type="button" className="mt-btn mt-primary" disabled={busy}
            onClick={()=>removing ? void submit('delete') : close()}>
            {removing ? busy ? 'Excluindo…' : 'Excluir texto' : 'Descartar'}
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}

function MessageCard({item,edit,manual}: {
  item: MessageTemplate; edit: () => void; manual: () => void;
}) {
  const [expanded,setExpanded] = useState(false);
  const [overflow,setOverflow] = useState(false);
  const [copied,setCopied] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  useEffect(()=>{
    const node = text.current;
    if (!node || expanded) return;
    const observer = new ResizeObserver(()=>setOverflow(node.scrollHeight > node.clientHeight + 1));
    observer.observe(node);
    return ()=>observer.disconnect();
  },[item.body,expanded]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(item.body);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(()=>setCopied(false),2000);
    } catch {
      setCopied(false);
      manual();
    }
  }

  return <article className="kf-panel mt-card">
    <header>
      <span className="mt-category" data-category={item.category}>{item.category}</span>
      <button className="mt-link" onClick={edit} aria-label={'Editar '+item.title}><Pencil size={14}/>Editar</button>
    </header>
    <h2>{item.title}</h2>
    <p className={expanded ? 'mt-body' : 'mt-body mt-preview'} ref={text}>{item.body}</p>
    <footer>
      {(overflow || expanded) && <button className="mt-link" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
        {expanded ? 'Ver menos' : 'Ver mais'}<ChevronDown size={14}/>
      </button>}
      <button className="mt-btn mt-copy" data-copied={copied} aria-label={(copied ? 'Copiado ' : 'Copiar ')+item.title}
        onClick={copy}>
        {copied ? <Check size={16}/> : <Copy size={16}/>}<span aria-live="polite">{copied ? 'Copiado' : 'Copiar'}</span>
      </button>
    </footer>
  </article>;
}

export function MessageTemplates() {
  const [items,setItems] = useState<MessageTemplate[] | null>(null);
  const [error,setError] = useState('');
  const [revision,setRevision] = useState(0);
  const [query,setQuery] = useState('');
  const [category,setCategory] = useState<MessageCategory | 'Todos'>('Todos');
  const [editor,setEditor] = useState<{item?:MessageTemplate} | null>(null);
  const [manual,setManual] = useState<MessageTemplate | null>(null);
  const selection = useRef<HTMLTextAreaElement>(null);

  function selectMessage() {
    selection.current?.focus();
    selection.current?.select();
  }

  useEffect(()=>{
    const controller = new AbortController();
    fetch(endpoint,{cache:'no-store',signal:controller.signal})
      .then(readApiResponse<{templates:MessageTemplate[]}>)
      .then(data=>{if (!controller.signal.aborted) setItems(data.templates);})
      .catch((e:Error)=>{if (!controller.signal.aborted) setError(e.message);});
    return ()=>controller.abort();
  },[revision]);

  function reload() {
    setItems(null);
    setError('');
    setRevision(v=>v+1);
  }
  function clearFilters() {
    setQuery('');
    setCategory('Todos');
  }
  const search = searchable(query.trim());
  const visible = items?.filter(item=>(category === 'Todos' || category === item.category) &&
    (!search || searchable(item.title+' '+item.body).includes(search)));
  const newButton = <button className="mt-btn mt-primary" onClick={()=>setEditor({})}><Plus size={17}/>Novo texto</button>;

  return <section className="mt-root" aria-label="Textos prontos">
    <div className="kf-heading">
      <div><h1>Textos prontos</h1><p><LockKeyhole size={13}/>Visíveis apenas no seu login</p></div>
      {!!items?.length && newButton}
    </div>
    {error ? <div className="kf-panel mt-empty" role="alert">
      <p>{error}</p><button className="mt-btn" onClick={reload}>Tentar novamente</button>
    </div> : !items ? <p role="status">Carregando textos…</p> :
    !items.length ? <div className="kf-panel mt-empty">
      <span className="mt-symbol"><MessageSquareText size={30} strokeWidth={1.7}/></span>
      <h2>Salve sua primeira mensagem</h2>
      <p>Cole aqui os textos que você usa com seus clientes. Depois, é só copiar e enviar pelo canal que preferir.</p>
      {newButton}
    </div> : <>
      <div className="mt-toolbar">
        <label className="mt-search"><Search size={17}/>
          <input type="search" placeholder="Buscar por título ou mensagem" aria-label="Buscar por título ou mensagem"
            value={query} onChange={e=>setQuery(e.target.value)}/>
        </label>
        <div className="mt-categories" role="group" aria-label="Filtrar por categoria">
          {(['Todos',...MESSAGE_CATEGORIES] as const).map(value=>
            <button key={value} aria-pressed={category===value} onClick={()=>setCategory(value)}>{value}</button>)}
        </div>
      </div>
      {visible?.length ? <div className="mt-list">
        {visible.map(item=><MessageCard key={item.id+':'+item.version} item={item}
          edit={()=>setEditor({item})} manual={()=>setManual(item)}/>)}
      </div> : <div className="kf-panel mt-empty" role="status">
        <h2>Nenhum texto encontrado</h2>
        <button className="mt-btn" onClick={clearFilters}>Limpar filtros</button>
      </div>}
    </>}
    {editor && <TemplateEditor item={editor.item} initialCategory={category==='Todos'?'Cobrança':category}
      close={()=>setEditor(null)} reload={reload}
      saved={item=>{
        setItems(current=>[item,...(current??[]).filter(other=>other.id!==item.id)]);
        clearFilters();
      }}
      deleted={id=>{setItems(current=>current?.filter(item=>item.id!==id)??null);}}/>}
    {manual && <Dialog open onOpenChange={open=>{if(!open)setManual(null);}}>
      <DialogContent className="mt-dialog" onOpenAutoFocus={e=>{e.preventDefault();selectMessage();}}>
        <DialogTitle>Copiar mensagem</DialogTitle>
        <DialogDescription>O navegador bloqueou a cópia automática. Use a opção Copiar do seu dispositivo ou pressione Ctrl+C.</DialogDescription>
        <textarea ref={selection} rows={8} readOnly aria-label="Mensagem para copiar" value={manual.body}
          onFocus={e=>e.currentTarget.select()}/>
        <div className="mt-actions">
          <button className="mt-btn" onClick={selectMessage}>Selecionar tudo</button>
          <button className="mt-btn mt-primary" onClick={()=>setManual(null)}>Fechar</button>
        </div>
      </DialogContent>
    </Dialog>}
  </section>;
}
