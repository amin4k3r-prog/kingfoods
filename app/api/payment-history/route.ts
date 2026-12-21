import { requireUser } from '@/lib/auth';
import { today } from '@/lib/board';
import { db, failure, sameOrigin } from '@/lib/server';
import type { PaymentPage, PaymentRow, PaymentSearch } from '@/lib/payment-history-types';

const cache = { 'Cache-Control': 'private, no-store' };

function pagination(total: number, requested: number, limit: number) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return { total, pages, page: Math.min(requested, pages) };
}

// Unlinked titles have no reliable customer identity. Give each one its own
// scope instead of combining unrelated people who share a display name.
function scope(customer: unknown) {
  if (typeof customer !== 'string' || customer.length > 202 || !customer.slice(2).trim())
    throw new Error('Selecione um cliente ou título.');
  const id = customer.slice(2);
  if (customer.startsWith('c:')) return { where: 'customer_id = ?', id };
  if (customer.startsWith('d:')) return { where: 'customer_id IS NULL AND document = ?', id };
  throw new Error('Selecione um cliente ou título.');
}

async function search(d: D1Database, q: string, requested: number, pendingOnly: boolean): Promise<PaymentSearch> {
  const limit = 10;
  if (!q && !pendingOnly) return { customers: [], ...pagination(0, 1, limit) };
  const prefix = (value: string) => value.replace(/[\\%_]/g, '\\$&') + '%';
  const pattern = '%' + prefix(q);
  const digits = /^[\d./\s-]+$/.test(q) ? q.replace(/\D/g, '') : '';
  // Prefix ranges use the document index, also covering the two installment
  // formats produced by the ERP. No global history aggregation on keystrokes.
  const compact = q.replace(/\s*-\s*/g, '-');
  const prefixes = [...new Set([q, compact, compact.replaceAll('-', ' - ')])];
  const byDocument = prefixes.map(() => "document LIKE ? ESCAPE '\\'").join(' OR ');
  const bounds = prefixes.map(prefix);
  const pendingClients = pendingOnly
    ? "c.id IN (SELECT customer_id FROM payment_history WHERE status='pending')" : "1";
  const customerFilter = q ? `AND (c.name LIKE ? ESCAPE '\\' OR c.customer_code LIKE ? ESCAPE '\\'
      OR c.tax_id LIKE ? ESCAPE '\\'
      OR c.id IN (SELECT customer_id FROM payment_history WHERE ${byDocument}))` : '';
  const unlinkedFilter = q ? `AND (customer LIKE ? ESCAPE '\\' OR ${byDocument})` : '';
  const matches = `WITH matches AS (
    SELECT 'c:' || c.id AS id, c.name, c.customer_code, c.tax_id, 0 AS unlinked
    FROM customers c
    WHERE ${pendingClients} ${customerFilter}
    UNION ALL
    SELECT 'd:' || document, coalesce(nullif(customer, ''), 'Sem vínculo') || ' · Título ' || document, NULL, NULL, 1
    FROM payment_history WHERE customer_id IS NULL ${pendingOnly ? "AND status='pending'" : ''} ${unlinkedFilter}
  )`;
  const args = q ? [pattern, pattern, digits ? '%' + digits + '%' : pattern, ...bounds, pattern, ...bounds] : [];
  const count = await d.prepare(matches + ' SELECT count(*) AS total FROM matches')
    .bind(...args).first<{ total: number }>();
  const paging = pagination(count?.total ?? 0, requested, limit);
  const hits = await d.prepare(matches + ` SELECT * FROM matches
    ORDER BY CASE WHEN customer_code = ? THEN 0 ELSE 1 END, name COLLATE NOCASE, id LIMIT ? OFFSET ?`)
    .bind(...args, q, limit, (paging.page - 1) * limit)
    .all<{id:string; name:string; customer_code:string|null; tax_id:string|null; unlinked:number}>();
  return { customers: hits.results.map(row => ({ ...row, unlinked: Boolean(row.unlinked) })), ...paging };
}

// Julian days start at noon. For ISO dates this offset makes Monday 0 and
// Sunday 6. A weekend payment stops the clock on Friday (4), while a
// weekend due date moves to the following Monday (5 on a five-day scale).
function businessDayIndex(column: 'due' | 'paid_on') {
  const day = `CAST(julianday(${column}) + 0.5 AS INTEGER)`;
  return `(5 * (${day} / 7) + MIN(${day} % 7, ${column === 'due' ? 5 : 4}))`;
}

// A pending date is NULL, never zero. Early and on-time payments are zero.
const days = `CASE WHEN status IN ('confirmed','estimated') THEN
  MAX(0, ${businessDayIndex('paid_on')} - ${businessDayIndex('due')}) END`;

async function history(d: D1Database, customer: string, requested: number, pendingOnly: boolean): Promise<PaymentPage> {
  const { where, id } = scope(customer);
  const limit = 20;
  const totals = await d.prepare(`SELECT COUNT(*) AS total, COUNT(days) AS settled,
      COUNT(CASE WHEN days > 0 THEN 1 END) AS late,
      COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending,
      COUNT(CASE WHEN status = 'open' THEN 1 END) AS open,
      COUNT(CASE WHEN status = 'estimated' THEN 1 END) AS estimated,
      ROUND(AVG(days), 2) AS averageDays
    FROM (SELECT status, ${days} AS days FROM payment_history WHERE ${where})`)
    .bind(id).first<PaymentPage['summary'] & {total: number}>();
  if (!totals) throw new Error('Não foi possível consultar o histórico.');
  const { total, ...summary } = totals;
  const paging = pagination(pendingOnly ? summary.pending : total, requested, limit);
  const list = await d.prepare(`SELECT document,due,issue_date,amount,last_seen_on,closed_on,
      paid_on,status,updated_at,${days} AS days
    FROM payment_history WHERE ${where} ${pendingOnly ? "AND status='pending'" : ''}
    ORDER BY (status='pending') DESC, due DESC, document LIMIT ? OFFSET ?`)
    .bind(id, limit, (paging.page - 1) * limit).all<PaymentRow>();
  return { summary, rows: list.results, ...paging, today: today() };
}

export async function GET(request: Request) {
  try {
    await requireUser(request);
    const params = new URL(request.url).searchParams;
    const page = Number(params.get('page') ?? 1);
    if (!Number.isSafeInteger(page) || page < 1) throw new Error('Página inválida.');
    const customer = params.get('customer');
    const response = customer === null
      ? await search(db(), (params.get('q') ?? '').trim().slice(0, 200), page, params.get('pending') === '1')
      : await history(db(), customer, page, params.get('pending') === '1');
    return Response.json(response, { headers: cache });
  } catch (error) { return failure(error); }
}

function validPayment(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today()) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}

export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    sameOrigin(request);
    const body = await request.json() as Record<string, unknown>;
    const { where, id } = scope(body?.customer);
    const { action, document, updated_at, paid_on } = body;
    if (typeof document !== 'string' || !document.trim() || document.length > 200 ||
        typeof updated_at !== 'string' || !updated_at || updated_at.length > 80)
      throw new Error('Selecione a baixa a conferir.');
    if (action !== 'confirm' && action !== 'exclude') throw new Error('Ação inválida.');
    if (action === 'confirm' ? !validPayment(paid_on) : paid_on !== null)
      throw new Error('Informe uma data de pagamento válida até hoje.');
    const status = action === 'confirm' ? 'confirmed' : 'excluded';
    const d = db();
    const condition = `document=? AND ${where} AND updated_at=? AND closed_on IS NOT NULL
      AND status IN ('pending','estimated','confirmed','excluded')`;
    const key = [document, id, updated_at];
    const current = await d.prepare(`SELECT issue_date,status,paid_on FROM payment_history WHERE ${condition}`)
      .bind(...key).first<Pick<PaymentRow,'issue_date'|'status'|'paid_on'>>();
    const conflict = () => Response.json({ error: 'A baixa mudou ou não está disponível. Consulte o cliente novamente.' }, {status:409});
    if (!current) return conflict();
    if (typeof paid_on === 'string' && current.issue_date && paid_on < current.issue_date)
      throw new Error('O pagamento não pode ser anterior à emissão do título.');
    const now = new Date(Math.max(Date.now(), (Date.parse(updated_at) || 0) + 1)).toISOString();
    const details = JSON.stringify({ customer: body.customer, before: current, status, paid_on });
    // Apply the same optimistic guard to both statements. A simultaneous
    // import/reopen rolls neither a stale date nor a false audit record forward.
    const [, updated] = await d.batch([
      d.prepare(`INSERT INTO audit_events(id,user_id,user_name,action,entity_type,entity_id,details,occurred_at)
        SELECT ?,?,?,?,'payment_history',document,?,? FROM payment_history WHERE ${condition}`)
        .bind(crypto.randomUUID(), user.id, user.name, 'payment_' + action, details, now, ...key),
      d.prepare(`UPDATE payment_history SET status=?,paid_on=?,updated_at=? WHERE ${condition}`)
        .bind(status, paid_on, now, ...key),
    ]);
    if (!updated.meta.changes) return conflict();
    return Response.json({ok:true});
  } catch (error) { return failure(error); }
}
