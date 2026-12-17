'use client';
import {useRouter} from 'next/navigation';
import {readApiResponse} from '@/lib/api-response';
import {useCallback,useEffect,useState} from 'react';
type User={id:string;name:string;login:string;role:string;active:number};
type Event={id:string;user_name:string;action:string;entity_type:string;entity_id:string|null;details:string;occurred_at:string};
async function send(url:string,body:unknown){const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});await readApiResponse(response);}
async function fetchSettings(signal?:AbortSignal){
 const [users,audit]=await Promise.all([fetch('/api/users',{signal}),fetch('/api/audit',{signal})]);
 if(users.status===401||audit.status===401)return null;
 const [list,history]=await Promise.all([
   readApiResponse<{users:User[]}>(users),
   readApiResponse<{events:Event[]}>(audit),
 ]);
 return {users:list.users,events:history.events};
}
export function UserSettings({me}:{me:User}){const [users,setUsers]=useState<User[]>([]),[events,setEvents]=useState<Event[]>([]),[name,setName]=useState(''),[login,setLogin]=useState(''),[password,setPassword]=useState(''),[confirmation,setConfirmation]=useState(''),[current,setCurrent]=useState(''),[newPassword,setNewPassword]=useState(''),[resetId,setResetId]=useState<string|null>(null),[resetPassword,setResetPassword]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const router=useRouter();
 const applySettings=useCallback((data:Awaited<ReturnType<typeof fetchSettings>>)=>{
   if(!data){router.replace('/entrar');return;}
   setUsers(data.users);
   setEvents(data.events);
 },[router]);
 useEffect(()=>{
   const controller=new AbortController();
   fetchSettings(controller.signal)
     .then(data=>{if(!controller.signal.aborted)applySettings(data);})
     .catch(e=>{if(!controller.signal.aborted)setMessage(e.message);});
   return ()=>controller.abort();
 },[applySettings]);
 async function perform(url:string,body:unknown){setBusy(true);setMessage('');try{await send(url,body);if(url!=='/api/auth')applySettings(await fetchSettings());setMessage('Alteração salva.');return true}catch(e){setMessage((e as Error).message);return false}finally{setBusy(false)}}
 return <div className="settings-area"><h2>Configurações · Usuários</h2><p>Todos os administradores compartilham a mesma carteira e têm acesso total.</p><div className="settings-grid"><section className="settings-panel"><h3>Adicionar administrador</h3><form onSubmit={async e=>{e.preventDefault();if(await perform('/api/users',{action:'create',name,login,password})){setName('');setLogin('');setPassword('')}}}><label>Nome<input required value={name} onChange={e=>setName(e.target.value)}/></label><label>Usuário/login<input required value={login} onChange={e=>setLogin(e.target.value)}/></label><label>Senha inicial<input required type="password" minLength={12} value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="primary" disabled={busy}>Criar usuário</button></form></section><section className="settings-panel"><h3>Alterar minha senha</h3><form onSubmit={async e=>{e.preventDefault();if(newPassword!==confirmation){setMessage('As senhas não conferem.');return}if(await perform('/api/auth',{action:'change_password',current_password:current,password:newPassword,confirmation}))router.replace('/entrar')}}><label>Senha atual<input type="password" required value={current} onChange={e=>setCurrent(e.target.value)}/></label><label>Nova senha<input type="password" required minLength={12} value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></label><label>Confirme a nova senha<input type="password" required value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label><button className="secondary-button" disabled={busy}>Alterar minha senha</button></form></section></div>{message&&<p role="status" className="settings-message">{message}</p>}<section className="settings-panel"><h3>Administradores</h3><div className="settings-users">{users.map(user=><article key={user.id}><strong>{user.name}</strong><span>@{user.login} · {user.active?'Ativo':'Desativado'}</span><div><button disabled={busy} onClick={()=>{const name=window.prompt('Nome',user.name);if(name===null)return;const login=window.prompt('Login',user.login);if(login!==null)perform('/api/users',{action:'edit',id:user.id,name,login})}}>Editar</button><button disabled={busy} onClick={()=>{setResetId(user.id);setResetPassword('')}}>Redefinir senha</button><button disabled={busy||user.id===me.id} onClick={()=>perform('/api/users',{action:'set_active',id:user.id,active:!user.active})}>{user.active?'Desativar':'Reativar'}</button></div>{resetId===user.id&&<form onSubmit={async e=>{e.preventDefault();if(await perform('/api/users',{action:'reset_password',id:user.id,password:resetPassword})){setResetId(null);setResetPassword('')}}}><label>Nova senha para {user.name}<input type="password" required minLength={12} autoComplete="new-password" value={resetPassword} onChange={e=>setResetPassword(e.target.value)}/></label><button className="secondary-button" disabled={busy}>Salvar nova senha</button><button type="button" onClick={()=>setResetId(null)}>Cancelar</button></form>}</article>)}</div></section><section className="settings-panel"><h3>Histórico de ações</h3><div className="settings-history">{events.map(event=><article key={event.id}><strong>{event.user_name}</strong> · {event.action} · {event.entity_type}{event.entity_id?` #${event.entity_id}`:''}<small>{new Date(event.occurred_at).toLocaleString('pt-BR')}</small>{event.details&&<p>{event.details}</p>}</article>)}</div></section></div>;
}
