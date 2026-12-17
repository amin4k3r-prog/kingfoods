import test from 'node:test';
import assert from 'node:assert/strict';
import {pendingTitles,summarizeDelays,matchesPeriod,periods,axisScale} from '../lib/receivables.ts';
import {dashboardMetrics} from '../lib/dashboard-metrics.ts';

const title={kind:'title',paid:0,due:'2026-12-16',amount:12500,customer:'Mercado'};
const cards=[title,{...title,paid:1},{...title,archived_at:'2026-12-17'},{...title,kind:'task'},
  {...title,due:'2026-12-17'},{...title,due:'2026-12-18'}];

test('searching open items cannot put paid, archived or task amounts back into receivables',()=>{
  const found=pendingTitles(cards).filter(c=>c.customer.includes('Mercado'));
  assert.equal(found.length,3);
  assert.ok(found.every(c=>!c.paid && !c.archived_at && c.kind==='title'));
  const {open,overdue,resolved}=dashboardMetrics(cards,'2026-12-17');
  assert.equal(open.amount+overdue.amount,found.reduce((sum,c)=>sum+c.amount,0));
  assert.equal(resolved.amount,12500);
  assert.equal(summarizeDelays(cards,c=>17-Number(c.due.slice(-2)))[0].amount,overdue.amount);
});

test('each overdue title belongs to exactly one band including boundary days',()=>{
  const ages=[-2,-1,0,1,4,5,14,15,29,30,9999];
  const list=ages.map(days=>({...title,days}));
  const groups=summarizeDelays(list,c=>c.days);
  assert.deepEqual(groups.map(g=>g.count),[2,2,2,2]);
  assert.equal(groups.reduce((s,g)=>s+g.amount,0),8*title.amount);
  for (const day of ages) {
    assert.equal(periods.filter(p=>matchesPeriod(day,p.key)).length,Number(day>0));
    assert.equal(matchesPeriod(day,'overdue'),day>0);
    assert.equal(matchesPeriod(day,'today'),day===0);
    assert.equal(matchesPeriod(day,'future'),day<0);
    assert.ok(matchesPeriod(day,'all'));
  }
  assert.deepEqual(summarizeDelays([],()=>0).map(g=>g.amount),[0,0,0,0]);
});

test('chart includes the entire series even for zero, flat or nearly equal balances',()=>{
  for (const values of [[0,0],[1,3],[345610,345610],[122534536,122534538],[0,1e9],[210,400,500],[149,449]]) {
    const {base,step,top}=axisScale(values);
    assert.ok(base>=0 && base<=Math.min(...values) && Math.max(...values)<=top && step>=1);
  }
});
