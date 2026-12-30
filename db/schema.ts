import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
export const customers = sqliteTable('customers',{id:text('id').primaryKey(),taxId:text('tax_id').notNull(),name:text('name').notNull(),payerName:text('payer_name').notNull(),phone:text('phone').notNull(),payerContact:text('payer_contact').notNull(),deliveryAddress:text('delivery_address').notNull(),addressConfirmed:integer('address_confirmed').notNull().default(0),photoKey:text('photo_key'),riskClass:text('risk_class'),portfolioCurve:text('portfolio_curve'),customerCode:text('customer_code'),sellerName:text('seller_name'),lastSaleDate:text('last_sale_date'),address:text('address'),city:text('city'),category:text('category'),creditLimit:integer('credit_limit').notNull().default(0),creditTermDays:integer('credit_term_days').notNull().default(0),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull()},t=>[uniqueIndex('idx_customers_tax_id_present').on(t.taxId).where(sql`${t.taxId} <> ''`),uniqueIndex('idx_customers_code_unique').on(t.customerCode)]);
export const cards = sqliteTable('cards', {id:text('id').primaryKey(),title:text('title').notNull(),notes:text('notes').notNull().default(''),due:text('due').notNull(),issueDate:text('issue_date'),amount:integer('amount').notNull().default(0),kind:text('kind').notNull().default('title'),paid:integer('paid').notNull().default(0),created:text('created').notNull(),position:integer('position').notNull().default(0),manualLane:text('manual_lane'),manualDate:text('manual_date'),document:text('document'),customer:text('customer'),chargeType:text('charge_type'),seller:text('seller'),balanceDisplay:text('balance_display'),customerId:text('customer_id').references(()=>customers.id,{onDelete:'set null'}),archivedAt:text('archived_at'),policyStage:text('policy_stage')},t=>[uniqueIndex('idx_cards_document_unique').on(t.document),index('idx_cards_customer_active').on(t.customerId,t.archivedAt)]);
export const columns = sqliteTable('columns', {day:integer('day').primaryKey()});
export const files = sqliteTable('files', {id:text('id').primaryKey(),cardId:text('card_id').notNull().references(()=>cards.id,{onDelete:'cascade'}),name:text('name').notNull(),size:integer('size').notNull()},t=>[index('idx_files_card').on(t.cardId)]);
export const titleEvents = sqliteTable('title_events',{id:text('id').primaryKey(),cardId:text('card_id').notNull().references(()=>cards.id,{onDelete:'cascade'}),eventType:text('event_type').notNull(),stage:text('stage').notNull(),note:text('note').notNull().default(''),createdAt:text('created_at').notNull()},t=>[index('idx_title_events_card_created').on(t.cardId,t.createdAt)]);
export const creditAnalyses = sqliteTable('credit_analyses',{id:text('id').primaryKey(),customerId:text('customer_id').notNull().references(()=>customers.id,{onDelete:'cascade'}),batchId:text('batch_id'),status:text('status').notNull(),mode:text('mode').notNull(),startedAt:text('started_at').notNull(),startedBy:text('started_by').notNull(),submittedAt:text('submitted_at'),submittedBy:text('submitted_by'),approvedAt:text('approved_at'),approvedBy:text('approved_by'),notes:text('notes').notNull().default(''),outcome:text('outcome'),proposedLimit:integer('proposed_limit'),proposedTermDays:integer('proposed_term_days')},t=>[index('idx_credit_analyses_customer_started').on(t.customerId,t.startedAt)]);
export const analysisEvents = sqliteTable('analysis_events',{id:text('id').primaryKey(),customerId:text('customer_id').notNull().references(()=>customers.id,{onDelete:'cascade'}),analysisId:text('analysis_id'),eventType:text('event_type').notNull(),fromState:text('from_state'),toState:text('to_state').notNull(),responsible:text('responsible').notNull(),note:text('note').notNull().default(''),occurredAt:text('occurred_at').notNull()},t=>[index('idx_analysis_events_customer_occurred').on(t.customerId,t.occurredAt)]);
export const users = sqliteTable('users',{id:text('id').primaryKey(),name:text('name').notNull(),login:text('login').notNull(),passwordHash:text('password_hash').notNull(),role:text('role').notNull().default('admin'),active:integer('active').notNull().default(1),bootstrapSlot:integer('bootstrap_slot'),failedLogins:integer('failed_logins').notNull().default(0),lockedUntil:text('locked_until'),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull()},t=>[uniqueIndex('idx_users_login').on(t.login),uniqueIndex('idx_users_bootstrap').on(t.bootstrapSlot)]);
export const userSessions = sqliteTable('user_sessions',{tokenHash:text('token_hash').primaryKey(),userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),expiresAt:text('expires_at').notNull(),createdAt:text('created_at').notNull()},t=>[index('idx_user_sessions_user').on(t.userId)]);
export const auditEvents = sqliteTable('audit_events',{id:text('id').primaryKey(),userId:text('user_id').references(()=>users.id,{onDelete:'set null'}),userName:text('user_name').notNull(),action:text('action').notNull(),entityType:text('entity_type').notNull(),entityId:text('entity_id'),details:text('details').notNull().default(''),occurredAt:text('occurred_at').notNull()},t=>[index('idx_audit_events_occurred').on(t.occurredAt),index('idx_audit_events_entity').on(t.entityType,t.entityId)]);

// Independent of cards so labels survive deletion and CSV reimport.
export const titleLabels = sqliteTable('title_labels', {document:text('document').primaryKey().notNull(),text:text('text').notNull(),color:text('color').notNull(),updatedAt:text('updated_at').notNull()});

// No foreign key to cards. CSV synchronization removes closed installments.
export const paymentHistory = sqliteTable('payment_history', {
  document: text('document').primaryKey().notNull(),
  customerId: text('customer_id'),
  customer: text('customer'),
  due: text('due').notNull(),
  issueDate: text('issue_date'),
  amount: integer('amount').notNull(),
  lastSeenOn: text('last_seen_on'),
  closedOn: text('closed_on'),
  paidOn: text('paid_on'),
  status: text('status', {enum:['open','estimated','pending','confirmed','excluded']}).notNull(),
  updatedAt: text('updated_at').notNull(),
}, t=>[index('idx_payment_history_customer').on(t.customerId,t.status,t.closedOn,t.due),
       index('idx_payment_history_document').on(sql`${t.document} COLLATE NOCASE`),
       index('idx_payment_history_pending').on(t.customerId).where(sql`${t.status}='pending'`)]);

export const messageTemplates = sqliteTable('message_templates', {
  id: text('id').primaryKey().notNull(),
  userId: text('user_id').notNull().references(() => users.id, {onDelete:'cascade'}),
  title: text('title').notNull(),
  category: text('category', {enum:['Cobrança','Crédito','Regularização','Outros']}).notNull(),
  body: text('body').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: text('updated_at').notNull(),
}, t => [index('idx_message_templates_user_updated').on(t.userId, sql`${t.updatedAt} DESC`, t.id)]);
