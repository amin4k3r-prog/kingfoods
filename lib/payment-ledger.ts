import {previousWeekday} from './business-days.mjs';

// Preserve the actual observation date even when an extra CSV arrives on a weekend.
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const observationDay = (timestamp: string) => calendar.format(new Date(timestamp));

const snapshot = `INSERT INTO payment_history
  (document,customer_id,customer,due,issue_date,amount,last_seen_on,closed_on,paid_on,status,updated_at)
  SELECT c.document,c.customer_id,COALESCE(c.customer,u.name),c.due,c.issue_date,c.amount,`;
const sources = `FROM cards c LEFT JOIN customers u ON u.id=c.customer_id
  LEFT JOIN payment_history h ON h.document=c.document`;
const sync = `ON CONFLICT(document) DO UPDATE SET
  customer_id=excluded.customer_id,customer=excluded.customer,due=excluded.due,
  issue_date=excluded.issue_date,amount=excluded.amount,last_seen_on=excluded.last_seen_on,
  closed_on=excluded.closed_on,paid_on=excluded.paid_on,status=excluded.status,updated_at=excluded.updated_at`;

// Always pair these statements with their card changes in the same D1 batch.
export function observedTitles(d:D1Database,documents:string[],at:string) {
  return d.prepare(`${snapshot} ?,NULL,NULL,'open',? ${sources}
    WHERE c.document IN (SELECT value FROM json_each(?)) AND c.kind='title' AND c.paid=0
    ${sync}`).bind(observationDay(at),at,JSON.stringify(documents));
}

export function closedTitles(d:D1Database,ids:string[],at:string) {
  const day=observationDay(at);
  // Friday to Monday is consecutive. A Thursday observation followed by
  // a Saturday import still missed Friday and needs review.
  const consecutive="h.status='open' AND h.last_seen_on BETWEEN obs.previous AND obs.day";
  return d.prepare(`${snapshot} h.last_seen_on,obs.day,
    CASE WHEN ${consecutive} THEN obs.day END,
    CASE WHEN ${consecutive} THEN 'estimated' ELSE 'pending' END,?
    ${sources} CROSS JOIN (SELECT ? AS day, ? AS previous) obs
    WHERE c.id IN (SELECT value FROM json_each(?)) AND c.kind='title' AND c.paid=0 AND c.archived_at IS NULL
    ${sync} RETURNING status`).bind(at,day,previousWeekday(day),JSON.stringify(ids));
}

// Editing a card isn't a CSV observation. Preserve a previously reviewed payment
// on an edit and clear the closure on a genuine reopening.
export function manualTitle(d:D1Database,id:string,at:string) {
  return d.prepare(`${snapshot}
    CASE WHEN h.status='open' OR c.paid=1 THEN h.last_seen_on END,
    CASE WHEN c.paid=1 THEN COALESCE(h.closed_on,obs.day) END,
    CASE WHEN c.paid=1 THEN CASE WHEN h.closed_on IS NULL THEN obs.day ELSE h.paid_on END END,
    CASE WHEN c.paid=0 THEN 'open' WHEN h.closed_on IS NULL THEN 'confirmed' ELSE h.status END,?
    ${sources} CROSS JOIN (SELECT ? AS day) obs
    WHERE c.id=? AND c.kind='title' AND c.document IS NOT NULL AND c.archived_at IS NULL
    ${sync}`).bind(at,observationDay(at),id);
}

// Deleting a card, clearing the board or renaming a document isn't proof of payment.
export function discardOpenHistory(d:D1Database,at:string,id:string|null,replacement:string|null=null) {
  return d.prepare(`UPDATE payment_history SET closed_on=?,status='excluded',updated_at=?
    WHERE status='open' AND document IN (
      SELECT document FROM cards WHERE kind='title' AND (? IS NULL OR id=?) AND (? IS NULL OR document<>?)
    )`).bind(observationDay(at),at,id,id,replacement,replacement);
}
