import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { migrar } from '../src/db/migrate.js';
import { storesRepo } from '../src/db/repos/stores.js';
import { postsRepo } from '../src/db/repos/posts.js';
import { criarArmazenamentoLocal } from '../src/storage/local.js';
import { criarWorker } from '../src/queue/worker.js';
import { criarAcoes, ErroAcao } from '../src/queue/acoes.js';
import { ErroPublicacao } from '../src/publish/zernio.js';
import { localParaUtc } from '../src/lib/tempo.js';

let ctx;

function publicadorFalso() {
  const p = {
    enviados: [],
    respostas: [], // fila de respostas/erros para enviarStory
    consultas: [], // fila de resumos para consultar
    cancelados: [],
    async enviarStory(args) {
      p.enviados.push(args);
      const r = p.respostas.shift() ?? { status: 'publicado', igMediaId: 'ig1' };
      if (r instanceof Error) throw r;
      return { providerPostId: `z${p.enviados.length}`, urlPublica: 'https://media/x', resumo: r };
    },
    async consultar() {
      return p.consultas.shift() ?? { status: 'processando' };
    },
    async cancelar(id) {
      p.cancelados.push(id);
    },
    async tentarDeNovo() {
      return { status: 'publicado', igMediaId: 'ig2' };
    },
  };
  return p;
}

beforeEach(() => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  migrar(db);
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'fila-'));
  let relogio = Date.parse('2026-12-07T15:00:00.000Z');
  const stores = storesRepo(db, { tokenKey: crypto.randomBytes(32) });
  const posts = postsRepo(db);
  const armazenamento = criarArmazenamentoLocal({ pasta });
  const pub = publicadorFalso();
  const loja = stores.criar({ slug: 'loja', nome: 'Loja', pin: '1234' });
  stores.salvarConexaoInstagram(loja.id, { publicador: 'zernio', zernioAccountId: 'acc1' });
  const renderizados = [];
  const worker = criarWorker({
    posts, stores, armazenamento, publicador: () => pub, raiz: pasta, limiteDiario: 3,
    agora: () => relogio,
    renderizarFoto: async (orig) => (renderizados.push(orig), Buffer.from('jpg-final')),
    renderizarVideo: async () => {
      throw new (await import('../src/render/video.js')).ErroVideo('O vídeo tem 1.0 s.');
    },
  });
  const acoes = criarAcoes({ posts, stores, armazenamento, publicador: () => pub, agora: () => relogio });
  const novo = (extra = {}) => acoes.criar({ storeId: loja.id, origem: Buffer.from('foto'), nomeArquivo: 'a.jpg', dadosCartao: { nome: 'X' }, ...extra });
  ctx = { db, pasta, stores, posts, pub, loja, worker, acoes, novo, renderizados, avancar: (ms) => (relogio += ms), agoraIso: () => new Date(relogio).toISOString() };
});

afterEach(() => fs.rmSync(ctx.pasta, { recursive: true, force: true }));

test('postar agora: renderiza, envia sem horário e marca publicado', async () => {
  const { novo, worker, pub, posts, loja } = ctx;
  const p = novo();
  await worker.ciclo();
  const final = posts.porId(loja.id, p.id);
  assert.equal(final.status, 'publicado');
  assert.equal(final.ig_media_id, 'ig1');
  assert.equal(pub.enviados[0].agendadoPara, null);
  assert.ok(final.arquivo_final);
});

test('agendado vai logo ao publicador com o horário e sincroniza depois', async () => {
  const { novo, worker, pub, posts, loja, avancar, agoraIso } = ctx;
  const horario = new Date(Date.parse(agoraIso()) + 10 * 60_000).toISOString();
  pub.respostas.push({ status: 'agendado' });
  const p = novo({ agendadoPara: horario });
  await worker.ciclo();
  assert.equal(posts.porId(loja.id, p.id).status, 'agendado');
  assert.equal(pub.enviados[0].agendadoPara, horario);

  // Antes do horário não consulta.
  pub.consultas.push({ status: 'publicado', igMediaId: 'ig9' });
  await worker.ciclo();
  assert.equal(posts.porId(loja.id, p.id).status, 'agendado');

  avancar(11 * 60_000);
  await worker.ciclo();
  assert.equal(posts.porId(loja.id, p.id).status, 'publicado');
});

test('erro temporário volta à fila com espera; permanente vira erro sem repetir', async () => {
  const { novo, worker, pub, posts, loja, avancar } = ctx;
  pub.respostas.push(new ErroPublicacao('Instabilidade.', { permanente: false }));
  const p = novo();
  await worker.ciclo();
  let atual = posts.porId(loja.id, p.id);
  assert.equal(atual.status, 'na_fila');
  assert.equal(atual.tentativas, 1);
  assert.match(atual.erro_msg, /Nova tentativa/);

  await worker.ciclo(); // ainda na espera
  assert.equal(pub.enviados.length, 1);

  avancar(61_000);
  pub.respostas.push(new ErroPublicacao('A conta do Instagram foi desconectada.', { permanente: true }));
  await worker.ciclo();
  atual = posts.porId(loja.id, p.id);
  assert.equal(atual.status, 'erro');
  assert.match(atual.erro_msg, /desconectada/);
  assert.equal(pub.enviados.length, 2);
  // Chaves de idempotência diferentes por tentativa.
  assert.notEqual(pub.enviados[0].chave, pub.enviados[1].chave);
});

test('um erro não trava a fila', async () => {
  const { novo, worker, pub, posts, loja } = ctx;
  pub.respostas.push(new ErroPublicacao('Conta sem permissão.', { permanente: true }));
  const a = novo();
  const b = novo();
  await worker.ciclo();
  assert.equal(posts.porId(loja.id, a.id).status, 'erro');
  assert.equal(posts.porId(loja.id, b.id).status, 'publicado');
});

test('vídeo inválido vira erro com motivo', async () => {
  const { acoes, worker, posts, loja } = ctx;
  const p = acoes.criar({ storeId: loja.id, origem: Buffer.from('v'), nomeArquivo: 'v.mp4', dadosCartao: {} });
  await worker.ciclo();
  const atual = posts.porId(loja.id, p.id);
  assert.equal(atual.status, 'erro');
  assert.match(atual.erro_msg, /1.0 s/);
});

test('respeita o limite diário', async () => {
  const { novo, worker, posts, loja } = ctx;
  const ids = [novo(), novo(), novo(), novo()].map((p) => p.id);
  await worker.ciclo();
  const st = ids.map((id) => posts.porId(loja.id, id));
  assert.deepEqual(st.map((p) => p.status), ['publicado', 'publicado', 'publicado', 'na_fila']);
  assert.match(st[3].erro_msg, /limite 3/);
});

test('loja sem Instagram vira erro claro', async () => {
  const { stores, posts, worker, acoes } = ctx;
  const outra = stores.criar({ slug: 'outra', nome: 'Outra', pin: '1234' });
  const p = acoes.criar({ storeId: outra.id, origem: Buffer.from('f'), nomeArquivo: 'f.jpg', dadosCartao: {} });
  await worker.ciclo();
  assert.match(posts.porId(outra.id, p.id).erro_msg, /não tem um Instagram conectado/);
});

test('cancelar agendado apaga no publicador; tentar de novo usa o retry dele', async () => {
  const { novo, worker, pub, posts, loja, acoes, agoraIso } = ctx;
  pub.respostas.push({ status: 'agendado' });
  const p = novo({ agendadoPara: new Date(Date.parse(agoraIso()) + 3600_000).toISOString() });
  await worker.ciclo();
  await acoes.cancelar(loja.id, p.id);
  assert.equal(posts.porId(loja.id, p.id).status, 'cancelado');
  assert.deepEqual(pub.cancelados, ['z1']);
  await assert.rejects(acoes.cancelar(loja.id, p.id), ErroAcao);

  pub.respostas.push({ status: 'erro', erro: 'O Instagram recusou a mídia.' });
  const q = novo();
  await worker.ciclo();
  assert.equal(posts.porId(loja.id, q.id).status, 'erro');
  const r = await acoes.tentarDeNovo(loja.id, q.id);
  assert.equal(r.status, 'publicado');
});

test('post travado em processando volta para a fila', async () => {
  const { novo, posts, worker, loja, avancar, pub } = ctx;
  const p = novo();
  posts.mudarStatus(p.id, 'na_fila', 'processando');
  ctx.db.prepare("UPDATE posts SET atualizado_em = '2026-12-07T14:00:00.000Z' WHERE id = ?").run(p.id);
  avancar(1000);
  await worker.ciclo();
  assert.equal(posts.porId(loja.id, p.id).status, 'publicado');
  assert.equal(pub.enviados.length, 1);
});

test('limpeza apaga só arquivos antigos de posts terminados', async () => {
  const { novo, worker, posts, loja, pasta, avancar } = ctx;
  const feito = novo();
  await worker.ciclo();
  const pendente = novo({ agendadoPara: new Date(Date.parse(ctx.agoraIso()) + 72 * 3600_000).toISOString() });
  ctx.pub.respostas.push({ status: 'agendado' });
  await worker.ciclo();
  // envelhece os arquivos
  const velho = (Date.now() - 50 * 3600_000) / 1000;
  for (const f of fs.readdirSync(path.join(pasta, 'loja'))) fs.utimesSync(path.join(pasta, 'loja', f), velho, velho);
  ctx.db.prepare("UPDATE posts SET atualizado_em = '2026-12-01T00:00:00.000Z'").run();
  avancar(49 * 3600_000);
  worker.limpar();
  const a = posts.porId(loja.id, feito.id);
  const b = posts.porId(loja.id, pendente.id);
  assert.equal(fs.existsSync(path.join(pasta, a.arquivo_original)), false);
  assert.equal(fs.existsSync(path.join(pasta, b.arquivo_original)), true);
});

test('horário local de Maceió vira UTC', () => {
  assert.equal(localParaUtc('2026-12-07 15:30', 'America/Maceio'), '2026-12-07T18:30:00.000Z');
  assert.equal(localParaUtc('2026-12-07T15:30:00-03:00'), '2026-12-07T18:30:00.000Z');
  assert.throws(() => localParaUtc('amanhã'));
});
