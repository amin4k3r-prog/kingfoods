'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronDown, Copy, LockKeyhole, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
  AlertDialogFooter, AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { readApiResponse } from '@/lib/api-response';
import { BODY_LIMIT, type MessageTemplate } from '@/lib/message-templates';
import './message-templates.css';

const endpoint = '/api/message-templates';
const searchable = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
const excerpt = (body: string) => body.trim().replace(/\s+/g,' ').slice(0,70);

type EditorProps = {
  item?: MessageTemplate;
  first?: boolean;
  close: () => void;
  saved: (item: MessageTemplate) => void;
  deleted: (id: string) => void;
  reload: () => void;
};

function TemplateEditor({item,first,close,saved,deleted,reload}: EditorProps) {
  const [body,setBody] = useState(item?.body ?? '');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [stale,setStale] = useState(false);
  const [confirm,setConfirm] = useState<'delete'|'discard'|null>(null);
  const dirty = body !== (item?.body ?? '');
  const removing = confirm === 'delete';
  const lengthError = body.length > BODY_LIMIT ? 'Reduza a mensagem para até 10.000 caracteres.' : '';
  const canSave = !busy && !stale && !lengthError && !!body.trim();

  function cancel() {
    if (busy) return;
    if (dirty) setConfirm('discard');
    else if (stale) reload();
    else close();
  }

  function discard() {
    if (stale) reload();
    else if (first) {
      setBody('');
      setError('');
      setConfirm(null);
    } else close();
  }

  async function submit(action: 'save'|'delete') {
    if (busy || stale) return;
    setBusy(true);
    setError('');
    try {
      const key = item ? {id:item.id,version:item.version} : {};
      const response = await fetch(endpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(action === 'save' ? {...key,action,body} : {...key,action}),
      });
      // Keep the draft in the card until the user closes it, even after a conflict.
      if (response.status === 409) setStale(true);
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

  return <form className="mt-editor" aria-label={item ? 'Editar texto' : 'Novo texto'} onSubmit={save}>
    <textarea rows={7} aria-label="Mensagem" required value={body} disabled={busy}
      autoFocus={!first} placeholder="Cole ou escreva sua mensagem aqui."
      onChange={e=>setBody(e.target.value)}
      onKeyDown={event=>{
        if (event.key === 'Escape' && !confirm) cancel();
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') save(event);
      }}/>
    {(lengthError || error) && <p className="mt-error" role="alert">{lengthError || error}</p>}
    <div className="mt-actions">
      {item && <button type="button" className="mt-btn mt-remove" disabled={busy || stale} onClick={()=>setConfirm('delete')}>
        <Trash2 size={16}/>Excluir
      </button>}
      {(!first || dirty) && <button type="button" className="mt-btn" onClick={cancel} disabled={busy}>Cancelar</button>}
      <button type="submit" className="mt-btn mt-primary" disabled={!canSave}>
        {busy && !removing ? 'Salvando…' : 'Salvar texto'}
      </button>
    </div>
    <AlertDialog open={!!confirm} onOpenChange={open=>{if(!open && !busy)setConfirm(null);}}>
      <AlertDialogContent className="mt-confirm">
        <AlertDialogTitle>{removing ? 'Excluir texto?' : 'Descartar alterações?'}</AlertDialogTitle>
        <AlertDialogDescription>
          {removing ? 'Esta mensagem será excluída dos seus textos prontos.' : 'As alterações que você fez serão perdidas.'}
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{removing ? 'Cancelar' : 'Continuar editando'}</AlertDialogCancel>
          <button type="button" className="mt-btn mt-primary" disabled={busy}
            onClick={()=>removing ? void submit('delete') : discard()}>
            {removing ? busy ? 'Excluindo…' : 'Excluir texto' : 'Descartar'}
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </form>;
}

function MessageCard({item,edit,copied,copy}: {
  item: MessageTemplate; edit?: () => void; copied: boolean; copy: () => void;
}) {
  const [expanded,setExpanded] = useState(false);
  const [overflow,setOverflow] = useState(false);
  const text = useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const node = text.current;
    if (!node || expanded) return;
    const observer = new ResizeObserver(()=>setOverflow(node.scrollHeight > node.clientHeight + 1));
    observer.observe(node);
    return ()=>observer.disconnect();
  },[item.body,expanded]);

  return <article className="mt-entry">
    <button type="button" className="kf-panel mt-card" data-copied={copied}
      aria-label={(copied ? 'Copiado ' : 'Copiar ')+excerpt(item.body)} onClick={copy}>
      <span className={expanded ? 'mt-body' : 'mt-body mt-preview'} ref={text}>{item.body}</span>
      <span className="mt-copy" aria-live="polite">
        {copied ? <Check size={16}/> : <Copy size={16}/>}{copied ? 'Copiado' : 'Clique para copiar'}
      </span>
    </button>
    {(overflow || expanded) && <button type="button" className="mt-link" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded ? 'Ver menos' : 'Ver mais'}<ChevronDown size={14}/>
    </button>}
    <button type="button" className="mt-btn mt-edit" disabled={!edit} onClick={edit} aria-label={'Editar '+excerpt(item.body)}>
      <Pencil size={14}/>Editar
    </button>
  </article>;
}

export function MessageTemplates() {
  const [items,setItems] = useState<MessageTemplate[] | null>(null);
  const [error,setError] = useState('');
  const [revision,setRevision] = useState(0);
  const [query,setQuery] = useState('');
  const [editing,setEditing] = useState<string | null>(null);
  const [copied,setCopied] = useState('');
  const [manual,setManual] = useState<MessageTemplate | null>(null);
  const selection = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(()=>()=>clearTimeout(timer.current),[]);

  async function copy(item: MessageTemplate) {
    try {
      await navigator.clipboard.writeText(item.body);
      setCopied(item.id);
      clearTimeout(timer.current);
      timer.current = setTimeout(()=>setCopied(''),2000);
    } catch {
      setCopied('');
      setManual(item);
    }
  }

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
    setEditing(null);
    setItems(null);
    setError('');
    setRevision(v=>v+1);
  }

  const editorProps: EditorProps = {
    close:()=>setEditing(null),
    reload,
    saved:item=>{
      setItems(current=>[item,...(current??[]).filter(other=>other.id!==item.id)]);
      setCopied('');
      setQuery('');
    },
    deleted:id=>{
      setItems(current=>current?.filter(item=>item.id!==id)??null);
      setQuery('');
    },
  };
  const search = searchable(query.trim());
  const visible = items?.filter(item=>!search || searchable(item.body).includes(search));

  return <section className="mt-root" aria-label="Textos prontos">
    <div className="kf-heading">
      <div><h1>Textos prontos</h1><p><LockKeyhole size={13}/>Visíveis apenas no seu login</p></div>
      {!!items?.length && <button className="mt-btn mt-primary" disabled={!!editing} onClick={()=>setEditing('new')}>
        <Plus size={17}/>Novo texto
      </button>}
    </div>
    {error ? <div className="kf-panel mt-empty" role="alert">
      <p>{error}</p><button className="mt-btn" onClick={reload}>Tentar novamente</button>
    </div> : !items ? <p role="status">Carregando textos…</p> :
    !items.length ? <TemplateEditor first {...editorProps}/> : <>
      <label className="mt-search"><Search size={17}/>
        <input type="search" placeholder="Buscar mensagem" aria-label="Buscar mensagem" disabled={!!editing}
          value={query} onChange={e=>setQuery(e.target.value)}/>
      </label>
      {visible?.length || editing === 'new' ? <div className="mt-list">
        {editing === 'new' && <TemplateEditor {...editorProps}/>}
        {visible?.map(item=>editing === item.id
          ? <TemplateEditor key={item.id} item={item} {...editorProps}/>
          : <MessageCard key={item.id+':'+item.version} item={item} copied={copied===item.id}
              edit={editing ? undefined : ()=>setEditing(item.id)} copy={()=>copy(item)}/>)}
      </div> : <div className="kf-panel mt-empty" role="status">
        <h2>Nenhum texto encontrado</h2>
        <button className="mt-btn" onClick={()=>setQuery('')}>Limpar busca</button>
      </div>}
    </>}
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
