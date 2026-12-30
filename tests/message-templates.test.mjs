import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

// Exercise real sessions and request handlers, replacing only the Workers binding.
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
function moduleUrl(name) {
  const source = read(name).replace("import {env} from 'cloudflare:workers';", 'const env = globalThis.__templateEnv;');
  const js = ts.transpileModule(source, {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext},
  }).outputText.replace(/from ['"]@\/([^'"]+)['"]/g, (_, file) => 'from ' + JSON.stringify(moduleUrl(file + '.ts')));
  return 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
}
const env = globalThis.__templateEnv = {};
const api = await import(moduleUrl('app/api/message-templates/route.ts'));
const {createSession} = await import(moduleUrl('lib/auth.ts'));
const origin = 'https://test';
const endpoint = origin + '/api/message-templates';
const migration = read('drizzle/0011_message_templates.sql');
const draft = {action:'save', title:'  Lembrete de cobrança  ', category:'Cobrança', body:'  Olá! 👋\r\n\r\n*Mensagem*\n_Última linha._  '};

async function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => { sql.close(); delete env.DB; });
  sql.exec('PRAGMA foreign_keys=ON');
  for (const file of readdirSync(new URL('../drizzle/', import.meta.url)).filter(n => n.endsWith('.sql')).sort())
    sql.exec(read('drizzle/' + file));
  env.DB = {
    prepare(query) {
      const statement = sql.prepare(query);
      return { bind: (...args) => ({
        all: () => ({results:statement.all(...args)}),
        first: () => statement.get(...args) ?? null,
        run: () => ({meta:statement.run(...args)}),
      }) };
    },
  };
  async function user(id, role) {
    sql.prepare(`INSERT INTO users(id,name,login,role,password_hash,created_at,updated_at)
      VALUES(?,?,?,?,'unused','2026-12-30','2026-12-30')`).run(id,id,id,role);
    return (await createSession(id)).split(';')[0];
  }
  return {sql, admin:await user('manager','admin'), member:await user('member','user')};
}

const get = cookie => api.GET(new Request(endpoint, {headers:{cookie}}));
const post = (cookie, input, site = origin) => api.POST(new Request(endpoint, {
  method:'POST', headers:{cookie, origin:site, 'Content-Type':'application/json'}, body:JSON.stringify(input),
}));
async function result(promise, expected = 200) {
  const response = await promise;
  const value = await response.json();
  assert.equal(response.status, expected, JSON.stringify(value));
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  if (expected !== 200) assert.ok(value.error);
  return value;
}

test('private templates round-trip exact message formatting and sort by last edit', async t => {
  const {sql,member} = await fixture(t);
  assert.deepEqual(await result(get(member)), {templates:[]});
  const {template} = await result(post(member,draft));
  assert.equal(template.title, draft.title.trim());
  assert.equal(template.category, draft.category);
  assert.equal(template.body, draft.body);
  assert.equal(template.version,1);
  assert.ok(Number.isFinite(Date.parse(template.updated_at)));
  assert.ok(template.id && !('user_id' in template));
  sql.exec(migration);
  const secondSession = (await createSession('member')).split(';')[0];
  assert.deepEqual((await result(get(secondSession))).templates,[template]);
  sql.exec("UPDATE message_templates SET updated_at='2026-01-01'");
  const {template:second} = await result(post(member,{...draft,category:'Outros'}));
  assert.deepEqual((await result(get(member))).templates.map(v=>v.id),[second.id,template.id]);
  sql.exec("UPDATE message_templates SET updated_at='2026-01-01'");
  const edit = {...template,action:'save',category:'Regularização',title:'Retorno',body:'Oi,\n\nobrigado!'};
  const {template:edited} = await result(post(secondSession,edit));
  assert.equal(edited.version,2);
  assert.equal(edited.id,template.id);
  assert.equal(edited.body,edit.body);
  assert.equal(edited.category,edit.category);
  assert.equal(edited.title,edit.title);
  const list = (await result(get(member))).templates;
  assert.equal(list[1].id,second.id);
  assert.deepEqual(list[0],edited);
  assert.deepEqual(await result(post(member,{action:'delete',id:edited.id,version:2})),{ok:true});
  assert.equal((await result(get(member))).templates.length,1);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM audit_events').get().n,0);
});

test('cards need only a message and keep its formatting, ownership and version checks', async t => {
  const {member,admin} = await fixture(t);
  const {template} = await result(post(member,{action:'save',body:draft.body}));
  assert.equal(template.title,'Texto');
  assert.equal(template.category,'Outros');
  assert.equal(template.body,draft.body);
  const edit = {action:'save',id:template.id,version:template.version,body:' Nova mensagem.\n\nObrigado! 👋 '};
  await result(post(admin,edit),409);
  const {template:edited} = await result(post(member,edit));
  assert.equal(edited.body,edit.body);
  assert.equal(edited.version,2);
  await result(post(member,{...edit,body:'Versão antiga'}),409);
  assert.deepEqual((await result(get(member))).templates,[edited]);
});

test('body-only edits preserve title and category of existing messages', async t => {
  const {member} = await fixture(t);
  const {template} = await result(post(member,draft));
  const edit = {action:'save',id:template.id,version:template.version,body:'Texto atualizado.'};
  await result(post(member,{...edit,title:null}),400);
  await result(post(member,{...edit,category:null}),400);
  const {template:edited} = await result(post(member,edit));
  assert.equal(edited.body,edit.body);
  assert.equal(edited.title,template.title);
  assert.equal(edited.category,template.category);
  assert.deepEqual((await result(get(member))).templates,[edited]);
});

test('membership, even for administrators, never grants access to another user’s texts', async t => {
  const {sql,member,admin} = await fixture(t);
  const {template} = await result(post(member,{...draft,user_id:'manager'}));
  assert.deepEqual((await result(get(member))).templates,[template]);
  assert.deepEqual((await result(get(admin))).templates,[]);
  const {template:other} = await result(post(admin,{...draft,category:'Crédito',user_id:'member'}));
  for (const [cookie,target] of [[admin,template],[member,other]]) {
    for (const action of ['save','delete']) {
      const denied = await result(post(cookie,{...target,action,title:'Alterado'}),409);
      const missing = await result(post(cookie,{...target,action,id:crypto.randomUUID()}),409);
      assert.deepEqual(denied,missing);
    }
  }
  assert.deepEqual((await result(get(member))).templates,[template]);
  assert.deepEqual((await result(get(admin))).templates,[other]);
  sql.exec("DELETE FROM users WHERE id='member'");
  assert.equal(sql.prepare('SELECT count(*) AS n FROM message_templates').get().n,1);
  assert.deepEqual((await result(get(admin))).templates,[other]);
});

test('stale writes and deletes conflict without replacing or resurrecting the last saved text', async t => {
  const {member} = await fixture(t);
  const {template} = await result(post(member,draft));
  const updates = await Promise.all(['A','B'].map(body => post(member,{...template,body,action:'save'})));
  assert.deepEqual(updates.map(r=>r.status).sort(),[200,409]);
  const {template:saved} = await result(updates.find(r=>r.ok));
  await result(post(member,{...template,action:'delete'}),409);
  assert.deepEqual((await result(get(member))).templates,[saved]);
  await result(post(member,{action:'delete',id:saved.id,version:saved.version}));
  await result(post(member,{...saved,action:'save'}),409);
  assert.deepEqual((await result(get(member))).templates,[]);
});

test('templates reject invalid inputs, missing sessions, foreign origins and disabled accounts', async t => {
  const {member,sql} = await fixture(t);
  await result(get(''),401);
  await result(post('',draft),401);
  await result(post(member,draft,'https://other.test'),400);
  for (const fields of [
    {title:' '},{title:'A'.repeat(101)},{title:null},{body:'\r\n '},{body:'x'.repeat(10001)},
    {body:42},{body:'x\0y'},{category:'Inexistente'},{action:'send'},{action:'delete'},{version:1},
    {id:'missing'},{id:42,version:1},{id:null,version:1},{id:'123',version:0},{id:'123',version:'1'},
  ]) await result(post(member,{...draft,...fields}),400);
  await result(post(member,null),400);
  assert.deepEqual((await result(get(member))).templates,[]);
  await result(post(member,{...draft,title:'A'.repeat(100),body:'a'.repeat(10000)}));
  sql.exec("UPDATE users SET active=0 WHERE id='member'");
  await result(get(member),401);
  await result(post(member,draft),401);
});

test('storage failures do not leak text into error responses or logs', async t => {
  const {member,sql} = await fixture(t);
  const log = t.mock.method(console,'error',()=>{});
  sql.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON message_templates BEGIN SELECT RAISE(ABORT,'confidential'); END;");
  const failure = await result(post(member,{...draft,body:'confidential'}),500);
  assert.doesNotMatch(failure.error,/confidential/);
  assert.equal(log.mock.calls.length,0);
});
