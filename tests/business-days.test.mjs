import test from 'node:test';
import assert from 'node:assert/strict';
import { dueForAge, effectiveDue, overdueBefore, previousWeekday, titleAge } from '../lib/business-days.mjs';
import { cardAge, daysLate, lane } from '../lib/board.ts';
import { chartHistory, dashboardMetrics } from '../lib/dashboard-metrics.ts';
import { summarizeDelays, matchesPeriod } from '../lib/receivables.ts';

const day = n => '2026-12-' + n;
const dates = [18,19,20,21,22].map(day);
const title = (due,amount=100) => ({kind:'title', due, amount, paid:0});

test('the same titles, balances and bands remain overdue through the weekend', () => {
  const cards = [title(day(14),10),title(day(17),20),title(day(18),30),title(day(19),40),
    title(day(20),50),title(day(21),60), title(day(22),70),
    {...title(day(14)),paid:1}, {...title(day(14)),archived_at:day(15)}, {kind:'task',due:day(14)}];
  const expected = [
    [2,30,30,0], [2,30,30,0], [2,30,30,0], [3,60,50,10], [6,210,200,10],
  ];
  for (const [i,now] of dates.entries()) {
    const {open,resolved,overdue} = dashboardMetrics(cards,now);
    const bands = summarizeDelays(cards, c => daysLate(c.due,now));
    assert.deepEqual([overdue.count,overdue.amount,bands[0].amount,bands[1].amount],expected[i]);
    assert.equal(open.amount + overdue.amount,280);
    assert.equal(resolved.amount,100);
    assert.equal(bands.reduce((sum,b)=>sum+b.amount,0),overdue.amount);
  }
  assert.deepEqual(dates.map(now=>titleAge(day(18),now)), [0,0,0,1,2]);
  for (const due of [day(19),day(20)]) {
    assert.equal(effectiveDue(due),day(21));
    assert.deepEqual(dates.map(now=>titleAge(due,now)),[-1,-1,-1,0,1]);
    assert.ok(matchesPeriod(titleAge(due,day(21)),'today'));
  }
  assert.deepEqual(dates.map(previousWeekday),[17,18,18,18,21].map(day));
});

test('D+ and D- default dates round-trip, while tasks keep their calendar deadline', () => {
  for (const now of dates) {
    for (const n of [-2,-1,0,1,4,5,10,15,30,45,60,90,3650]) {
      const due = dueForAge(now,n);
      assert.equal(effectiveDue(due),due);
      assert.equal(titleAge(due,now),n);
    }
  }
  assert.equal(dueForAge(day(21),1), day(18));
  const task = {kind:'task',due:day(18)};
  assert.equal(cardAge(task,day(20)),2);
  assert.equal(lane(task,[1,2,3],day(20)),'2');
  assert.equal(lane(title(day(18)),[1,2,3],day(20)),'0');
});

test('indexed SQL cutoff matches a day-by-day weekday count around leap years and year boundaries',()=>{
  const shift = (iso,days) => new Date(Date.parse(iso)+days*86400000).toISOString().slice(0,10);
  const workday = iso => ![0,6].includes(new Date(iso).getUTCDay());
  for (const start of ['1969-12-24','2024-02-23','2026-12-23']) {
    for (let i=0;i<14;i++) {
      const due=shift(start,i);
      let maturity=due;
      while(!workday(maturity)) maturity=shift(maturity,1);
      let elapsed=0;
      for (let j=-2;j<=95;j++) {
        const now=shift(due,j);
        if(now>maturity && workday(now)) elapsed++;
        assert.equal(Math.max(0,titleAge(due,now)),elapsed);
        assert.equal(due<overdueBefore(now),elapsed>0);
      }
    }
  }
});

test('only the split charts omit incompatible legacy observations, using São Paulo dates',()=>{
  const points=[
    {at:'2026-12-19T02:58:00Z'}, // Friday night
    {at:'2026-12-19T03:00:00Z'}, // Saturday
    {at:'2026-12-20T18:00:00Z'},
    {at:'2026-12-21T16:00:00Z'},
    {at:'2026-12-21T17:00:00Z',calendar:'weekdays'},
    {at:'2026-12-22T15:00:00Z'},
    {at:'2026-12-26T20:00:00Z',calendar:'weekdays'},
  ];
  for (const name of ['balance','resolved']) assert.deepEqual(chartHistory(points,name),points);
  for (const name of ['open','overdue']) {
    assert.deepEqual(chartHistory(points,name),[points[0],points[4],points[5],points[6]]);
  }
});
