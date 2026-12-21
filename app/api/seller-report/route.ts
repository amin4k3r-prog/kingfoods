import {requireUser} from '@/lib/auth';
import {db,failure} from '@/lib/server';
import {reportDay} from '@/lib/seller-report';
import {overdueBefore} from '@/lib/business-days.mjs';

export async function GET(request:Request){
 try{
  await requireUser(request);
  const allOpen=new URL(request.url).searchParams.get('scope')==='open';
  const result=await db().prepare(`SELECT t.id,t.document,t.title,t.customer_id,t.customer,t.issue_date,t.charge_type,t.due,t.amount,t.seller,
   c.customer_code,c.name AS customer_name,c.seller_name AS customer_seller
   FROM cards t LEFT JOIN customers c ON c.id=t.customer_id
   WHERE t.kind='title' AND t.paid=0 AND t.archived_at IS NULL
     AND (? = 1 OR t.due < ?)
   ORDER BY t.due,t.id`).bind(allOpen ? 1 : 0,overdueBefore(reportDay())).all();
  return Response.json({rows:result.results},{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return failure(error);}
}
