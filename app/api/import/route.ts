import {requireUser, audit as recordAudit} from '@/lib/auth';
import { db, failure, sameOrigin, bucket } from "@/lib/server";

import { closedTitles, observedTitles } from '@/lib/payment-ledger';
import type { ReceivableImportRow } from '@/lib/csv-import';
type ExistingTitle = {
  id: string; document: string; due: string; amount: number;
  paid: number; archived_at: string | null;
};

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(value + "T00:00:00Z");
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export async function POST(request: Request) {
  try {
    const authUser=await requireUser(request);
    sameOrigin(request);
    const body = (await request.json()) as {rows?:unknown[]; presentDocuments?:unknown[]; expectedAbsent?:unknown[]};
    const sourceRows = body.rows,
      presentRaw = body.presentDocuments;
    if (
      !Array.isArray(sourceRows) ||
      sourceRows.length > 5000 ||
      !Array.isArray(presentRaw) ||
      presentRaw.length > 20000
    )
      throw new Error("O relatório precisa conter até 5.000 títulos válidos.");
    const documents = new Set<string>();
    for (const document of presentRaw) {
      if (
        typeof document !== "string" ||
        !document.trim() ||
        document.length > 200
      )
        continue;
      documents.add(document.trim());
    }
    const rows: ReceivableImportRow[] = [],
      seen = new Set<string>();
    for (const value of sourceRows) {
      const row = value as Record<string,unknown> | null;
      if (
        !row ||
        typeof row.document !== "string" ||
        !row.document.trim() ||
        row.document.length > 200 ||
        typeof row.customer !== "string" ||
        !row.customer.trim() ||
        row.customer.length > 200 ||
        !validDate(row.due) ||
        (row.issue_date != null && !validDate(row.issue_date)) ||
        typeof row.amount !== "number" ||
        !Number.isSafeInteger(row.amount) ||
        row.amount <= 0 ||
        typeof row.balance_display !== "string" ||
        row.balance_display.length > 80 ||
        typeof row.charge_type !== "string" ||
        row.charge_type.length > 200 ||
        typeof row.seller !== "string" ||
        row.seller.length > 200 ||
        (row.customer_id !== null &&
          row.customer_id !== undefined &&
          typeof row.customer_id !== "string")
      )
        throw new Error(
          "A prévia contém títulos inválidos. Selecione novamente o CSV e confira os dados.",
        );
      const document = row.document.trim();
      if (seen.has(document)) continue;
      seen.add(document);
      documents.add(document);
      rows.push({
        document, customer_id: row.customer_id || null,
        customer: row.customer, amount: row.amount, due: row.due, issue_date: row.issue_date ?? null,
        charge_type: row.charge_type, seller: row.seller, balance_display: row.balance_display,
      });
    }
    const d = db();
    const [allCustomers, existing] = await Promise.all([
      d.prepare("SELECT id FROM customers").all(),
      d
        .prepare(
          `SELECT id,document,due,amount,paid,archived_at
           FROM cards WHERE kind='title' AND document IS NOT NULL`,
        )
        .all<ExistingTitle>(),
    ]);
    const customerIds = new Set(
      allCustomers.results.map((c) => String(c.id)),
    );
    for (const row of rows)
      if (row.customer_id && !customerIds.has(row.customer_id))
        throw new Error(
          "Um cliente selecionado não existe mais. Atualize a prévia e tente novamente.",
        );
    const oldByDocument = new Map<string, ExistingTitle>(
      existing.results.map((c) => [String(c.document), c]),
    );
    const now = new Date().toISOString();
    const removed = existing.results.filter(c => !c.archived_at && !c.paid && c.document && !documents.has(c.document));
    if (body.expectedAbsent !== undefined) {
      const expected = new Set(Array.isArray(body.expectedAbsent) ? body.expectedAbsent : []);
      if (!Array.isArray(body.expectedAbsent) || expected.size !== removed.length ||
          removed.some(c => !expected.has(c.document))) {
        throw new Error('A carteira mudou desde a prévia. Selecione o arquivo novamente para conferir as baixas.');
      }
    }

    // Each JSON parameter carries a bounded chunk. The entire import, including
    // the snapshots taken before deletion, is a single transactional D1 batch.
    const changes: D1PreparedStatement[] = [];
    for (let i = 0; i < rows.length; i += 40) {
      const chunk = rows.slice(i, i + 40);
      changes.push(d.prepare(`INSERT INTO cards
        (id,title,notes,due,issue_date,amount,kind,paid,created,document,customer,charge_type,seller,balance_display,customer_id,archived_at,policy_stage)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.document'),'',json_extract(value,'$.due'),
          json_extract(value,'$.issue_date'),json_extract(value,'$.amount'),'title',0,?,
          json_extract(value,'$.document'),json_extract(value,'$.customer'),json_extract(value,'$.charge_type'),
          json_extract(value,'$.seller'),json_extract(value,'$.balance_display'),json_extract(value,'$.customer_id'),NULL,NULL
        FROM json_each(?) WHERE 1
        ON CONFLICT(document) DO UPDATE SET title=excluded.title,due=excluded.due,
          issue_date=COALESCE(excluded.issue_date,cards.issue_date),
          amount=excluded.amount,kind='title',paid=0,customer=excluded.customer,charge_type=excluded.charge_type,
          seller=excluded.seller,balance_display=excluded.balance_display,
          customer_id=COALESCE(cards.customer_id,excluded.customer_id),archived_at=NULL`)
        .bind(now, JSON.stringify(chunk.map(row => ({...row,id:crypto.randomUUID()})))));
      changes.push(observedTitles(d, chunk.map(row=>row.document), now));

      const events = [];
      for (const row of chunk) {
        const previous = oldByDocument.get(row.document);
        if (!previous) continue;
        if (previous.archived_at) {
          events.push({id:crypto.randomUUID(),document:row.document,type:'report_restored',
            note:`Título ${row.document} retornou à carteira ativa pelo relatório.`});
        } else if (previous.due !== row.due || Number(previous.amount) !== row.amount) {
          events.push({id:crypto.randomUUID(),document:row.document,type:'report_updated',
            note:`Dados atualizados pelo relatório: vencimento ${row.due} e saldo ${row.balance_display}.`});
        }
      }
      if (events.length) changes.push(d.prepare(`INSERT INTO title_events(id,card_id,event_type,stage,note,created_at)
        SELECT json_extract(e.value,'$.id'),c.id,json_extract(e.value,'$.type'),'import',json_extract(e.value,'$.note'),?
        FROM json_each(?) e JOIN cards c ON c.document=json_extract(e.value,'$.document')`).bind(now,JSON.stringify(events)));
    }
    // Check eligibility again inside the transaction. A manual payment made
    // since the preview must keep its date, attachments and events.
    const closures: number[] = [], fileDeletes: number[] = [];
    const current = `SELECT id FROM cards WHERE kind='title' AND paid=0 AND archived_at IS NULL
      AND id IN (SELECT value FROM json_each(?))`;
    for (let i = 0; i < removed.length; i += 80) {
      const ids = removed.slice(i, i+80).map(c => c.id);
      const group = JSON.stringify(ids);
      closures.push(changes.length);
      changes.push(closedTitles(d,ids,now));
      fileDeletes.push(changes.length);
      changes.push(
        d.prepare(`DELETE FROM files WHERE card_id IN (${current}) RETURNING id`).bind(group),
        d.prepare(`DELETE FROM title_events WHERE card_id IN (${current})`).bind(group),
        d.prepare(`DELETE FROM cards WHERE id IN (${current})`).bind(group),
      );
    }
    const results = changes.length ? await d.batch<{status?: string; id?: string}>(changes) : [];
    const closed = closures.flatMap(i => results[i].results ?? []);
    const pending = closed.filter(row => row.status === 'pending').length;
    const fileIds = fileDeletes.flatMap(i => (results[i].results ?? []).map(file => String(file.id)));
    // Never remove objects if saving the financial snapshot failed.
    for (let i=0; i<fileIds.length; i+=1000) await bucket().delete(fileIds.slice(i,i+1000));
    const created = rows.filter(row => !oldByDocument.has(row.document)).length;
    await recordAudit(authUser,'import_titles','card',null,`Criados: ${created}; atualizados: ${rows.length-created}; baixas: ${closed.length}; a conferir: ${pending}`);
    return Response.json({created,updated:rows.length-created,removed:closed.length,pending});
  } catch (e) {
    return failure(e);
  }
}
