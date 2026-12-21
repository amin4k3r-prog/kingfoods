import {overdueBefore} from './business-days.mjs';
import type {Card} from './board';
import type {MetricPoint} from './metric-history';

const localWeekday = new Intl.DateTimeFormat('en-US', {timeZone:'America/Sao_Paulo',weekday:'short'});

// Historical snapshots have totals only. The old open/overdue split can be
// trusted Tuesday through Friday. Balance and paid never depend on that split.
export function chartHistory(history:MetricPoint[],metric:'balance'|'open'|'overdue'|'resolved') {
  if(metric==='balance'||metric==='resolved')return history;
  return history.filter(point=>point.calendar==='weekdays' ||
    !['Sat','Sun','Mon'].includes(localWeekday.format(new Date(point.at))));
}

export function dashboardMetrics(cards: Card[], date: string) {
  const cutoff = overdueBefore(date);
  const result = {open:{amount:0,count:0},resolved:{amount:0,count:0},overdue:{amount:0,count:0}};
  for (const card of cards) {
    if (card.kind !== 'title' || card.archived_at) continue;
    const group = card.paid ? result.resolved : card.due < cutoff ? result.overdue : result.open;
    group.amount += card.amount;
    group.count++;
  }
  return result;
}
