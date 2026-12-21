export type PaymentCustomer = {
  id:string;
  name:string;
  customer_code:string|null;
  tax_id:string|null;
  unlinked:boolean;
};

export type PaymentRow = {
  document:string;
  due:string;
  issue_date:string|null;
  amount:number;
  last_seen_on:string|null;
  closed_on:string|null;
  paid_on:string|null;
  status:'open'|'estimated'|'pending'|'confirmed'|'excluded';
  updated_at:string;
  days:number|null;
};

type Pagination = {page:number;pages:number;total:number};
export type PaymentSearch = Pagination & {customers:PaymentCustomer[]};
export type PaymentPage = Pagination & {
  rows:PaymentRow[];
  today:string;
  summary:{averageDays:number|null;settled:number;late:number;pending:number;open:number;estimated:number};
};
