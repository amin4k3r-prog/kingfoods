import {requireUser, audit} from '@/lib/auth';
import {db, failure, sameOrigin} from '@/lib/server';
import {normalizeTaxId, validTaxId} from '@/lib/policy';
import type {CustomerImportPlan, CustomerImportRow} from '@/lib/csv-import';

type CustomerKey = Pick<CustomerImportRow, 'customer_code' | 'tax_id'>;

function validKey(value: unknown): value is CustomerKey {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.customer_code === 'string' && row.customer_code.trim().length > 0 &&
    row.customer_code.trim().length <= 80 && typeof row.tax_id === 'string' &&
    row.tax_id.length <= 80 && validTaxId(row.tax_id);
}

function validRow(value: unknown): value is CustomerImportRow {
  if (!validKey(value)) return false;
  const row = value as Record<string, unknown>;
  return typeof row.name === 'string' && row.name.trim().length > 0 && row.name.length <= 200 &&
    ['seller_name','last_sale_date','address','city','category'].every(key =>
      typeof row[key] === 'string' && row[key].length <= 500);
}

// Only return positions in the supplied file, never details from other registrations.
async function planImport(d: D1Database, rows: CustomerKey[]): Promise<CustomerImportPlan> {
  const current = await d.prepare('SELECT customer_code,tax_id FROM customers')
    .all<{customer_code:string|null; tax_id:string}>();
  const codes = new Set(current.results.map(c => c.customer_code?.trim()));
  const documents = new Set(current.results.map(c => normalizeTaxId(c.tax_id)));
  const newCodes = new Set<string>(), newDocuments = new Set<string>();
  const plan: CustomerImportPlan = {indexes:[], existing:0, duplicates:0};

  rows.forEach((row, index) => {
    const code = row.customer_code.trim(), tax = normalizeTaxId(row.tax_id);
    if (codes.has(code) || documents.has(tax)) {
      plan.existing++;
    } else if (newCodes.has(code) || newDocuments.has(tax)) {
      plan.duplicates++;
    } else {
      // A skipped row must not reserve its other identifier.
      newCodes.add(code);
      newDocuments.add(tax);
      plan.indexes.push(index);
    }
  });
  return plan;
}

export async function POST(request: Request) {
  try {
    const authUser = await requireUser(request);
    sameOrigin(request);
    const body = await request.json() as {rows?: unknown; preview?: unknown};
    const d = db();
    const invalid = 'A prévia contém dados inválidos. Selecione o CSV novamente.';
    if (body?.preview !== undefined) {
      const keys = body.preview;
      if (body.rows !== undefined || !Array.isArray(keys) || keys.length > 10000 || !keys.every(validKey))
        throw new Error(invalid);
      return Response.json(await planImport(d,keys), {headers:{'Cache-Control':'private, no-store'}});
    }

    const rows = body?.rows;
    if (!Array.isArray(rows) || rows.length > 10000 || !rows.every(validRow)) throw new Error(invalid);
    const {indexes} = await planImport(d,rows);
    const now = new Date().toISOString();
    const operations: D1PreparedStatement[] = [];
    // Recheck uniqueness at write time as another import can finish after the preview.
    for (let i = 0; i < indexes.length; i += 40) {
      const chunk = indexes.slice(i,i+40).map(index => {
        const row = rows[index];
        return {
          id:crypto.randomUUID(), customer_code:row.customer_code.trim(), tax_id:normalizeTaxId(row.tax_id),
          name:row.name.trim(), seller_name:row.seller_name, last_sale_date:row.last_sale_date,
          address:row.address, city:row.city, category:row.category,
        };
      });
      operations.push(d.prepare(`INSERT INTO customers
        (id,tax_id,name,payer_name,phone,payer_contact,delivery_address,address_confirmed,photo_key,
         risk_class,customer_code,seller_name,last_sale_date,address,city,category,credit_limit,created_at,updated_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.tax_id'),json_extract(value,'$.name'),
          '','','','',0,NULL,NULL,json_extract(value,'$.customer_code'),json_extract(value,'$.seller_name'),
          json_extract(value,'$.last_sale_date'),json_extract(value,'$.address'),json_extract(value,'$.city'),
          json_extract(value,'$.category'),0,?,?
        FROM json_each(?) WHERE 1
        ON CONFLICT(customer_code) DO NOTHING
        ON CONFLICT(tax_id) WHERE tax_id <> '' DO NOTHING`).bind(now,now,JSON.stringify(chunk)));
    }
    const results = operations.length ? await d.batch(operations) : [];
    const created = results.reduce((total,result) => total + result.meta.changes,0);
    const skipped = rows.length - created;
    await audit(authUser,'import_customers','customer',null,`Criados: ${created}; ignorados: ${skipped}`);
    return Response.json({created,skipped,updated:0});
  } catch (e) {
    return failure(e);
  }
}
