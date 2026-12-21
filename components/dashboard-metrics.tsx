'use client';

import {useId, useMemo, useState, type PointerEvent} from 'react';
import {Wallet, CalendarDays, Clock3, CircleCheck, ChevronRight, ChartNoAxesCombined} from 'lucide-react';
import {money, daysLate, type Card} from '@/lib/board';
import {chartHistory, dashboardMetrics} from '@/lib/dashboard-metrics';
import {axisScale, summarizeDelays, type DueFilter, type Period} from '@/lib/receivables';
import type {MetricPoint} from '@/lib/metric-history';

const metrics={balance:'Total a receber',open:'Em dia',overdue:'Vencidos',resolved:'Pagos'};
type Metric=keyof typeof metrics;
const percent=(value:number,total:number)=>total ? (value/total).toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:1}) : '—';
const titles=(value:number)=>value.toLocaleString('pt-BR')+(value===1?' título':' títulos');
const stamp=(at:number,withTime=false)=>new Date(at).toLocaleString('pt-BR',{
  timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',
  ...(withTime?{hour:'2-digit',minute:'2-digit'}:{})
});
function axisLabel(value:number) {
  return (value/100).toLocaleString('pt-BR',{notation:'compact',maximumSignificantDigits:4});
}

function BalanceChart({history,metric}:{history:MetricPoint[];metric:Metric}) {
  const gradient=useId().replace(/:/g,'');
  const [cursor,setCursor]=useState<number|null>(null);
  const times=history.map(p=>Date.parse(p.at));
  const values=history.map(p=>metric==='balance'?p.open+p.overdue:p[metric]);
  const {base,step,top}=axisScale(values);
  const duration=Math.max(1,times[times.length-1]-times[0]);
  const points=times.map((at,i)=>({
    x:100*(at-times[0])/duration,y:100*(top-values[i])/(top-base),
    at,value:values[i],
  }));
  // Hold the last observed split until the next reading. A diagonal between
  // Friday and Monday would show titles becoming overdue over the weekend.
  const stepped=metric==='overdue'||metric==='open';
  const line=points.map((p,i)=>i&&stepped?'H'+p.x+' V'+p.y:(i?'L':'M')+p.x+' '+p.y).join(' ');
  const active=points[Math.min(cursor??points.length-1,points.length-1)];
  const selected=cursor!==null;
  const label=stamp(active.at,true), amount=money(active.value);
  function inspect(event:PointerEvent<HTMLDivElement>){
    const rect=event.currentTarget.getBoundingClientRect();
    const x=(event.clientX-rect.left)*100/rect.width;
    setCursor(points.reduce((best,p,i)=>Math.abs(p.x-x)<Math.abs(points[best].x-x)?i:best,0));
  }
  const ticks=[0,1,2,3,4];
  return <div className={'kf-chart kf-'+metric}>
    <div className="kf-axis" aria-hidden="true">{ticks.map(i=><span key={i}>{axisLabel(top-step*i)}</span>)}</div>
    <div className="kf-plot" onPointerLeave={event=>{if(event.pointerType==='mouse')setCursor(null);}}
      onPointerDown={inspect} onPointerMove={inspect}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".24"/>
          <stop offset="1" stopColor="currentColor" stopOpacity=".015"/>
        </linearGradient></defs>
        {ticks.map(i=><path key={i} d={'M0 '+i*25+' H100'} stroke="var(--kf-line)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/>)}
        <path d={line+' L100 100 L0 100 Z'} fill={'url(#'+gradient+')'}/>
        <path d={line} fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
      </svg>
      <input type="range" min={0} max={points.length-1} value={Math.min(cursor??points.length-1,points.length-1)}
        aria-label={'Histórico de '+metrics[metric]+'. Use as setas para consultar os saldos.'}
        aria-valuetext={label+' · '+amount}
        onFocus={()=>setCursor(points.length-1)} onBlur={()=>setCursor(null)}
        onChange={e=>setCursor(Number(e.target.value))}/>
      <span className="kf-marker" style={{left:active.x+'%',top:active.y+'%'}}/>
      {selected&&<div className="kf-tooltip" style={{left:'clamp(72px, '+active.x+'%, 100% - 72px)'}}>
        {label}<b>{amount}</b>
      </div>}
      <div className="kf-ticks" aria-hidden="true">{(duration>=86400000&&duration<4*86400000?[0,4]:ticks).map(i=>{
        const at=times[0]+duration*i/4;
        return <span key={i}>{duration<86400000?stamp(at,true).slice(-5):stamp(at,duration<4*86400000)}</span>;
      })}</div>
    </div>
  </div>;
}

function Trend({history,loaded}:{history:MetricPoint[]|null;loaded:boolean}) {
  const [metric,setMetric]=useState<Metric>('balance');
  const series=useMemo(()=>history&&chartHistory(history,metric),[history,metric]);
  return <section className="kf-panel kf-trend">
    <div className="kf-panel-head">
      <div><h2>Evolução da carteira</h2><p>Últimos 7 dias · {series?.length!==history?.length?'Só registros compatíveis com dias úteis':'Saldos em R$'}</p></div>
      <select value={metric} aria-label="Indicador do histórico" onChange={e=>setMetric(e.target.value as Metric)}>
        {Object.entries(metrics).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
    </div>
    {loaded&&series&&series.length>=2?<BalanceChart key={metric} history={series} metric={metric}/>:
      <div className="kf-no-history"><ChartNoAxesCombined size={26} aria-hidden="true"/>
        {!loaded?'Carregando histórico…':history?'O gráfico aparecerá após o próximo registro horário.':'Histórico indisponível no momento.'}
      </div>}
  </section>;
}

type Props={
  cards:Card[]; date:string; loaded:boolean; history:MetricPoint[]|null;
  filter:DueFilter; onPeriod:(key:Period)=>void;
};
export function DashboardMetrics({cards,date,loaded,history,filter,onPeriod}:Props) {
  const {open,overdue,resolved}=useMemo(()=>dashboardMetrics(cards,date),[cards,date]);
  const groups=useMemo(()=>summarizeDelays(cards,c=>daysLate(c.due,date)),[cards,date]);
  const balance={amount:open.amount+overdue.amount,count:open.count+overdue.count};
  const items=[
    {key:'balance',icon:Wallet,data:balance,note:'em aberto'},
    {key:'open',icon:CalendarDays,data:open,note:'inclui hoje'},
    {key:'overdue',icon:Clock3,data:overdue,note:balance.amount?percent(overdue.amount,balance.amount)+' do saldo':''},
    {key:'resolved',icon:CircleCheck,data:resolved,note:'quitados'},
  ] as const;
  const arcs=groups.map((g,i)=>{
    const start=groups.slice(0,i).reduce((sum,x)=>sum+x.amount,0);
    return {...g,start:100*start/(overdue.amount||1),size:100*g.amount/(overdue.amount||1)};
  });
  return <div aria-busy={!loaded} className="kf-overview">
    <section className="kf-totals" aria-label="Resumo financeiro da carteira completa">
      {items.map(({key,icon:Icon,data,note})=><article className={'kf-panel kf-stat kf-'+key} key={key}>
        {key==='balance'&&<svg className="kf-engraving" aria-hidden="true" viewBox="0 0 160 130" fill="none">
          {Array.from({length:15},(_,i)=><path key={i} d={'M'+(i*6)+' 136 C 110 '+(112+i*4)+' 70 '+(34+i*6)+' 168 '+(9+i*6)}/>)}
        </svg>}
        <h2><span><Icon size={17} aria-hidden="true"/></span>{metrics[key]}</h2>
        <strong className={data.amount>=1000000000?'kf-large-sum':''}>{loaded?money(data.amount):'—'}</strong>
        <p>{loaded?<>{titles(data.count)}{note&&<span>{key==='resolved'&&data.count===1?'quitado':note}</span>}</>:'Carregando…'}</p>
      </article>)}
    </section>
    <div className="kf-insights">
      <Trend history={history} loaded={loaded}/>
      <section className="kf-panel kf-aging">
        <div className="kf-panel-head"><div><h2>Faixas de atraso</h2><p>Dias úteis · Selecione para filtrar o quadro</p></div></div>
        <div className="kf-breakdown">
          <div className="kf-ring">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="51" fill="none" stroke="var(--kf-line)" strokeWidth="13"/>
              {arcs.map(g=>g.size>0&&<circle key={g.key} className={'kf-'+g.key} cx="60" cy="60" r="51" pathLength="100"
                fill="none" stroke="currentColor" strokeWidth="13" transform="rotate(-90 60 60)"
                strokeDasharray={g.size-(g.size===100?0:Math.min(g.size*.08,.55))+' 100'} strokeDashoffset={-g.start}/>)}
            </svg>
            <div><strong>{loaded?overdue.count.toLocaleString('pt-BR'):'—'}</strong><span>{overdue.count===1?'vencido':'vencidos'}</span></div>
          </div>
          <div className="kf-ages">{groups.map(g=><button key={g.key} type="button" disabled={!loaded||!g.count}
            aria-pressed={filter===g.key} aria-label={g.label+', '+titles(g.count)+', '+money(g.amount)} onClick={()=>onPeriod(g.key)}>
            <i className={'kf-'+g.key}/><span>{g.label}</span><b>{loaded?money(g.amount):'—'}</b><ChevronRight size={14} aria-hidden="true"/>
          </button>)}</div>
        </div>
      </section>
    </div>
  </div>;
}
