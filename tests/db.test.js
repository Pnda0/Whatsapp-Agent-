import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { migrar } from '../src/db/migrate.js';
import { storesRepo } from '../src/db/repos/stores.js';
import { postsRepo } from '../src/db/repos/posts.js';

function setup() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  migrar(db);
  const tokenKey = crypto.randomBytes(32);
  return { db, stores: storesRepo(db, { tokenKey }), posts: postsRepo(db) };
}

test('migrations são idempotentes', () => {
  const { db } = setup();
  assert.deepEqual(migrar(db), []);
});

test('cadastra loja, autentica por PIN e esconde segredos', () => {
  const { stores } = setup();
  const loja = stores.criar({ slug: 'rose-confeccoes', nome: 'Rose Confecções', pin: '1234' });
  assert.equal(loja.cor_destaque_padrao, '#8a6420');
  assert.equal(loja.pin_hash, undefined);
  assert.equal(loja.access_token, undefined);
  assert.equal(stores.autenticar('rose-confeccoes', '1234')?.id, loja.id);
  assert.equal(stores.autenticar('rose-confeccoes', '0000'), null);
  assert.throws(() => stores.criar({ slug: 'rose-confeccoes', nome: 'X', pin: '1234' }), /Já existe/);
  assert.throws(() => stores.criar({ slug: 'Rose Loja', nome: 'X', pin: '1234' }), /Slug inválido/);
});

test('token fica cifrado no banco', () => {
  const { db, stores } = setup();
  const loja = stores.criar({ slug: 'loja', nome: 'Loja', pin: '1234' });
  stores.salvarConexaoInstagram(loja.id, { publicador: 'meta', igUserId: '1', accessToken: 'IGAA-segredo' });
  const cru = db.prepare('SELECT access_token FROM stores WHERE id = ?').pluck().get(loja.id);
  assert.ok(!cru.includes('segredo'));
  assert.equal(stores.getAccessToken(loja.id), 'IGAA-segredo');
});

test('posts são isolados por loja e a fila respeita o agendamento', () => {
  const { stores, posts } = setup();
  const a = stores.criar({ slug: 'a', nome: 'A', pin: '1234' });
  const b = stores.criar({ slug: 'b', nome: 'B', pin: '1234' });
  const cartao = { tipo: 'Novidade', nome: 'Vestido' };
  const agora = posts.criar({ storeId: a.id, tipoMidia: 'image', arquivoOriginal: 'x.jpg', dadosCartao: cartao });
  const depois = posts.criar({ storeId: a.id, tipoMidia: 'image', arquivoOriginal: 'y.jpg', dadosCartao: cartao, agendadoPara: '2099-01-01T00:00:00.000Z' });

  assert.equal(posts.porId(b.id, agora.id), null);
  assert.equal(posts.listarDaLoja(a.id).length, 2);
  assert.deepEqual(posts.porId(a.id, agora.id).dados_cartao, cartao);

  // Agendados também entram logo: vão ao Zernio com o horário marcado. Os sem horário vêm primeiro.
  const prontos = posts.prontosParaProcessar(new Date().toISOString());
  assert.deepEqual(prontos.map((p) => p.id), [agora.id, depois.id]);

  assert.equal(posts.mudarStatus(agora.id, 'na_fila', 'processando'), true);
  assert.equal(posts.mudarStatus(agora.id, 'na_fila', 'processando'), false);
});
