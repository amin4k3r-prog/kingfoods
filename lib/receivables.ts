import type {Card} from './board';

export const periods = [
  {key:'early', label:'1 a 4 dias', from:1, to:4},
  {key:'middle', label:'5 a 14 dias', from:5, to:14},
  {key:'late', label:'15 a 29 dias', from:15, to:29},
  {key:'critical', label:'30 dias ou mais', from:30, to:Infinity},
] as const;
export type Period = typeof periods[number]['key'];
export type DueFilter = 'all' | 'today' | 'future' | 'overdue' | Period;

export function matchesPeriod(days:number, filter:DueFilter) {
  if (filter==='all') return true;
  if (filter==='today') return days===0;
  if (filter==='future') return days<0;
  if (filter==='overdue') return days>0;
  return periods.some(p=>p.key===filter && days>=p.from && days<=p.to);
}

export function pendingTitles(cards:Card[]) {
  return cards.filter(card=>card.kind==='title' && !card.archived_at && !card.paid);
}

export function summarizeDelays(cards:Card[], age:(card:Card)=>number) {
  const totals=periods.map(period=>({...period,amount:0,count:0}));
  for (const card of pendingTitles(cards)) {
    const days=age(card);
    const group=totals.find(p=>days>=p.from && days<=p.to);
    if (group) {
      group.amount+=card.amount;
      group.count++;
    }
  }
  return totals;
}

export function axisScale(values:number[]) {
  const min=Math.min(...values);
  const max=Math.max(...values);
  const range=Math.max(max-min, max*0.05, 4);
  const unit=10**Math.floor(Math.log10(range/3));
  const step=Math.max(1,Math.ceil(range/3/unit)*unit);
  const base=Math.max(0,Math.floor(min/step)*step - (max-min<step ? step : 0));
  return {base,step,top:base+4*step};
}
