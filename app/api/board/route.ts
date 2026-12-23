import {discardOpenHistory,manualTitle} from '@/lib/payment-ledger';
import {withTitleLabels} from '@/lib/title-label-store';
import {requireUser, audit} from '@/lib/auth';
import { DEFAULT_DAYS } from "@/lib/columns";
import {recordMetricHistory} from '@/lib/metric-history';
import {today,type Card,type Customer} from '@/lib/board';
import { db, failure, sameOrigin, bucket } from "@/lib/server";
type BoardAction =
  | {action:'add_column'; day:number}
  | {action:'save'; card:Pick<Card,'title'|'due'|'issue_date'|'amount'|'kind'|'notes'|'document'|'customer_id'> & {id?:string}}
  | {action:'paid'; id:string; paid:number}
  | {action:'delete'; id:string}
  | {action:'delete_all_titles'; id?:never};

function isCalendarDate(value:unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}

export async function GET(request:Request) {
  try {
    await requireUser(request);
    const d = db();
    const [c, f, u, columns] = await Promise.all([
      d
        .prepare("SELECT * FROM cards ORDER BY position ASC, created DESC")
        .all(),
      d.prepare("SELECT * FROM files").all(),
      d
        .prepare(
          "SELECT id,tax_id,name,payer_name,phone,payer_contact,delivery_address,address_confirmed,risk_class,portfolio_curve,customer_code,seller_name,last_sale_date,address,city,category,credit_limit,credit_term_days,created_at,updated_at,photo_key FROM customers WHERE id IN (SELECT DISTINCT customer_id FROM cards WHERE customer_id IS NOT NULL) ORDER BY name COLLATE NOCASE",
        )
        .all<Omit<Customer,'photo_url'> & {photo_key:string|null}>(),
      d.prepare('SELECT day FROM "columns" ORDER BY day').all<{day:number}>(),
    ]);
    const customers = u.results.map(
      ({ photo_key, ...customer }) => ({
        ...customer,
        photo_url: photo_key
          ? "/api/customer-photo?id=" + encodeURIComponent(photo_key)
          : null,
      }),
    );
    let metricHistory=null;
    try { metricHistory=await recordMetricHistory(d,c.results as Card[],today()); }
    catch(e) { console.error('Histórico de métricas indisponível',e); }
    return Response.json({ cards: await withTitleLabels(d,c.results as Card[]), files: f.results, customers, metricHistory, columns: columns.results.map((row) => row.day) },{headers:{'Cache-Control':'private, no-store'}});
  } catch (e) {
    return failure(e);
  }
}
export async function POST(r: Request) {
  try {
    const authUser=await requireUser(r);
    sameOrigin(r);
    const b = (await r.json()) as BoardAction;
    const d = db();
    if (b.action === "add_column") {
      if (!Number.isInteger(b.day) || b.day < 1 || b.day > 3650)
        throw new Error("Informe um número inteiro entre 1 e 3.650 dias.");
      if (DEFAULT_DAYS.includes(b.day)) throw new Error("Essa coluna já existe.");
      const result = await d.prepare('INSERT INTO "columns" (day) VALUES (?) ON CONFLICT(day) DO NOTHING').bind(b.day).run();
      if (!result.meta.changes) throw new Error("Essa coluna já existe.");
      return Response.json({ ok: true, day: b.day });
    }
    if (b.action === "save") {
      const c = b.card;
      if (
        !c ||
        typeof c.title !== "string" ||
        !c.title.trim() ||
        c.title.length > 200 ||
        typeof c.notes !== "string" ||
        c.notes.length > 20000 ||
        !isCalendarDate(c.due) ||
        !Number.isSafeInteger(c.amount) ||
        c.amount < 0 ||
        !["title", "task"].includes(c.kind) ||
        (c.kind === "title" &&
          (!String(c.document ?? "").trim() ||
            String(c.document).length > 200)) ||
        (c.kind === "title" && !c.customer_id) ||
        (c.kind === "task" &&
          c.document !== undefined &&
          c.document !== null &&
          String(c.document).trim() !== "") ||
        (c.customer_id !== undefined &&
          c.customer_id !== null &&
          typeof c.customer_id !== "string")
      )
        throw new Error("Confira o título, a data e o valor.");
      let issueDate: string | null = null;
      if (c.kind === "title") {
        const { results } = await d
          .prepare("SELECT id,issue_date FROM cards WHERE document=? OR id=?")
          .bind(String(c.document).trim(), c.id ?? "")
          .all<Pick<Card,'id'|'issue_date'>>();
        if (results.some(row => row.id !== c.id))
          throw new Error("Este número de título já está cadastrado.");
        const current = results[0];
        if (current?.issue_date == null && c.issue_date != null && c.issue_date !== "") {
          if (!isCalendarDate(c.issue_date) || c.issue_date > c.due)
            throw new Error("Informe uma data de emissão válida até o vencimento.");
          issueDate = c.issue_date;
        }
      }
      if (c.customer_id) {
        const customer = await d
          .prepare("SELECT id FROM customers WHERE id=?")
          .bind(c.customer_id)
          .first();
        if (!customer)
          throw new Error(
            "O cliente selecionado não existe mais. Atualize a carteira.",
          );
      }
      const wasExisting=Boolean(c.id);
      const at=new Date().toISOString();
      const changes:D1PreparedStatement[]=[];
      if (c.id) {
        changes.push(discardOpenHistory(d,at,c.id,c.kind==='title'?String(c.document).trim():null));
        changes.push(d.prepare(
            `UPDATE cards SET manual_lane=CASE WHEN due<>? THEN NULL ELSE manual_lane END,
              manual_date=CASE WHEN due<>? THEN NULL ELSE manual_date END,title=?,notes=?,due=?,
              issue_date=CASE WHEN ?='title' THEN COALESCE(issue_date,?) END,
              amount=?,kind=?,document=?,customer_id=? WHERE id=?`,
          )
          .bind(
            c.due,
            c.due,
            c.title.trim(),
            c.notes,
            c.due,
            c.kind,
            issueDate,
            c.amount,
            c.kind,
            c.kind === "title" ? String(c.document).trim() : null,
            c.kind === "title" ? (c.customer_id ?? null) : null,
            c.id,
          ));
      } else {
        c.id = crypto.randomUUID();
        changes.push(d.prepare(
            "INSERT INTO cards(id,title,notes,due,issue_date,amount,kind,paid,created,customer_id,document) VALUES (?,?,?,?,?,?,?,0,?,?,?)",
          )
          .bind(
            c.id,
            c.title.trim(),
            c.notes,
            c.due,
            issueDate,
            c.amount,
            c.kind,
            at,
            c.kind === "title" ? (c.customer_id ?? null) : null,
            c.kind === "title" ? String(c.document).trim() : null,
          ));
      }
      if(c.kind==='title')changes.push(manualTitle(d,c.id,at));
      await d.batch(changes);
      await audit(authUser,wasExisting?'edit_card':'create_card','card',c.id,c.title);return Response.json({ id: c.id });
    } else if (b.action === "paid") {
      if (![0, 1].includes(b.paid)) throw new Error("Status inválido");
      const title = (await d
        .prepare("SELECT kind FROM cards WHERE id=?")
        .bind(b.id)
        .first<{kind:string}>());
      if (title?.kind === "title") {
        const at=new Date().toISOString();
        const eventType = b.paid ? "payment_confirmed" : "reopened";
        await d.batch([
          d.prepare("UPDATE cards SET paid=? WHERE id=?").bind(b.paid, b.id),
          manualTitle(d,b.id,at),
          d
            .prepare(
              "INSERT INTO title_events(id,card_id,event_type,stage,note,created_at) VALUES (?,?,?,?,?,?)",
            )
            .bind(
              crypto.randomUUID(),
              b.id,
              eventType,
              "task",
              b.paid
                ? "Pagamento marcado no site; confirmar a baixa no Financeiro."
                : "Título reaberto manualmente.",
              at,
            ),
        ]);
      } else
        await d
          .prepare("UPDATE cards SET paid=? WHERE id=?")
          .bind(b.paid, b.id)
          .run();
    } else if (b.action === "delete") {
      const f = await d
        .prepare("SELECT id FROM files WHERE card_id=?")
        .bind(b.id)
        .all();
      for (const x of f.results) await bucket().delete(String(x.id));
      await d.batch([
        discardOpenHistory(d,new Date().toISOString(),b.id),
        d.prepare("DELETE FROM files WHERE card_id=?").bind(b.id),
        d.prepare("DELETE FROM cards WHERE id=?").bind(b.id),
      ]);
    } else if (b.action === "delete_all_titles") {
      const f = await d
          .prepare(
            "SELECT files.id FROM files JOIN cards ON cards.id=files.card_id WHERE cards.kind='title'",
          )
          .all(),
        fileIds = f.results.map((x) => String(x.id));
      for (let i = 0; i < fileIds.length; i += 1000)
        await bucket().delete(fileIds.slice(i, i + 1000));
      const count = (await d
        .prepare("SELECT COUNT(*) AS total FROM cards WHERE kind='title'")
        .first<{total:number}>());
      await d.batch([
        discardOpenHistory(d,new Date().toISOString(),null),
        d.prepare(
          "DELETE FROM files WHERE card_id IN (SELECT id FROM cards WHERE kind='title')",
        ),
        d.prepare(
          "DELETE FROM title_events WHERE card_id IN (SELECT id FROM cards WHERE kind='title')",
        ),
        d.prepare("DELETE FROM cards WHERE kind='title'"),
      ]);
      await audit(authUser,'delete_all_titles','card',null,`Quantidade: ${count?.total??0}`);return Response.json({ ok: true, deleted: Number(count?.total ?? 0) });
    } else throw new Error("Ação inválida");
    await audit(authUser,String(b.action),'card',String(b.id??''),String(b.action));
    return Response.json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
