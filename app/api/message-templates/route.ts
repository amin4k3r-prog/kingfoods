import { requireUser } from '@/lib/auth';
import { db, sameOrigin } from '@/lib/server';
import {
  BODY_LIMIT, MESSAGE_CATEGORIES, TITLE_LIMIT, type MessageTemplate,
} from '@/lib/message-templates';

const fields = 'id,title,category,body,version,updated_at';
const headers = { 'Cache-Control': 'private, no-store' };
const errorResponse = (error: string, status = 400) => Response.json({error}, {status, headers});
const conflict = () => errorResponse('O texto foi alterado ou excluído. Copie suas alterações antes de fechar o editor e consulte a lista atualizada.', 409);

// Keep private messages out of the audit trail, logs and database error responses.
function failure(error: unknown) {
  if (error instanceof Error && error.name === 'Unauthenticated')
    return errorResponse('Sessão encerrada. Entre novamente.', 401);
  if (error instanceof Error && error.message === 'Origem inválida')
    return errorResponse('Origem inválida.');
  return errorResponse('Não foi possível acessar os textos. Tente novamente.', 500);
}

export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    sameOrigin(request);
    const {results} = await db().prepare(`SELECT ${fields} FROM message_templates
      WHERE user_id=? ORDER BY updated_at DESC,id`).bind(user.id).all<MessageTemplate>();
    return Response.json({templates:results}, {headers});
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    sameOrigin(request);
    const data: unknown = await request.json().catch(() => null);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return errorResponse('Dados inválidos.');
    const {action, id, version, title, category, body} = data as Record<string, unknown>;
    if (action !== 'save' && action !== 'delete') return errorResponse('Ação inválida.');

    // Both edits and deletions compare ownership and version in the write itself.
    const create = action === 'save' && id === undefined && version === undefined;
    if (!create && (typeof id !== 'string' || !id.trim() || id.length > 100 ||
        typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1))
      return errorResponse('Selecione o texto e a versão a alterar.');

    const d = db();
    if (action === 'delete') {
      const result = await d.prepare('DELETE FROM message_templates WHERE user_id=? AND id=? AND version=?')
        .bind(user.id, id, version).run();
      return result.meta.changes ? Response.json({ok:true}, {headers}) : conflict();
    }

    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.trim().length > TITLE_LIMIT || title.includes('\0')))
      return errorResponse(`Informe um título de até ${TITLE_LIMIT} caracteres.`);
    if (category !== undefined && !MESSAGE_CATEGORIES.some(item => item === category))
      return errorResponse('Escolha uma categoria válida.');
    if (typeof body !== 'string' || !body.trim() || body.length > BODY_LIMIT || body.includes('\0'))
      return errorResponse('Informe uma mensagem de até 10.000 caracteres.');

    // Body-only cards keep the existing schema and any metadata saved by older editors.
    const now = new Date().toISOString();
    const statement = create
      ? d.prepare(`INSERT INTO message_templates (id,user_id,title,category,body,updated_at)
          VALUES (?,?,?,?,?,?) RETURNING ${fields}`)
        .bind(crypto.randomUUID(), user.id, title?.trim() ?? 'Texto', category ?? 'Outros', body, now)
      : d.prepare(`UPDATE message_templates SET title=COALESCE(?,title),category=COALESCE(?,category),
          body=?,updated_at=?,version=version+1
          WHERE user_id=? AND id=? AND version=? RETURNING ${fields}`)
        .bind(title?.trim() ?? null, category ?? null, body, now, user.id, id, version);
    const template = await statement.first<MessageTemplate>();
    return template ? Response.json({template}, {headers}) : conflict();
  } catch (error) { return failure(error); }
}
