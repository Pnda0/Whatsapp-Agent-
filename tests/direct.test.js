// Robô do Direct: entender a pergunta, montar a resposta só com o cartão e as regras da conversa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { migrar } from '../src/db/migrate.js';
import { storesRepo } from '../src/db/repos/stores.js';
import { postsRepo } from '../src/db/repos/posts.js';
import { directRepo } from '../src/db/repos/direct.js';
import { responder } from '../src/direct/entender.js';
import { criarRoboDirect } from '../src/direct/robo.js';

const CARTAO = {
  nome: 'Vestido midi',
  tipo: 'Novidade',
  tams: ['P', 'M', 'G'],
  cores: [{ n: 'Amarelo', c: '#f1dc7e' }, { n: 'Verde água', c: '#a8e0cc' }, { n: 'Rosa bebê', c: '#f2b8cc' }],
  preco: '150',
  antigo: '158',
  pag: 'Pix ou dinheiro',
};
const r = (texto, cartao = CARTAO) => responder(texto, cartao).texto;

test('tamanhos', () => {
  assert.equal(r('Tem G?'), 'Tem sim! Essa peça tem no G 😊');
  assert.equal(r('tem gg amiga?'), 'No GG não tem 😕 Essa peça veio em P, M e G.');
  assert.equal(r('tem no tamanho M e GG?'), 'Tem no M. No GG não tem; essa veio em P, M e G.');
  assert.equal(r('quais tamanhos?'), 'Essa peça tem nos tamanhos P, M e G.');
  assert.equal(r('tem esse vestido no m? 😍'), 'Tem sim! Essa peça tem no M 😊');
  assert.equal(r('tem G1?', { ...CARTAO, tams: ['GG', 'G1', 'G2'] }), 'Tem sim! Essa peça tem no G1 😊');
});

test('cores', () => {
  assert.equal(r('tem vermelho?'), 'Em vermelho não tem 😕 Essa peça veio em Amarelo, Verde água e Rosa bebê.');
  assert.equal(r('tem na cor amarela?'), 'Tem sim, em Amarelo! Essa peça veio em Amarelo, Verde água e Rosa bebê.');
  assert.equal(r('tem rosa?'), 'Tem sim, em Rosa bebê! Essa peça veio em Amarelo, Verde água e Rosa bebê.');
  assert.equal(r('tem azul bebê?'), 'Em azul bebê não tem 😕 Essa peça veio em Amarelo, Verde água e Rosa bebê.');
  assert.equal(r('tem em outras cores?'), 'Essa peça veio em Amarelo, Verde água e Rosa bebê.');
  // cor parecida mas diferente: deixa para a equipe
  assert.equal(r('tem verde militar?'), null);
});

test('preço', () => {
  assert.equal(r('quanto?'), 'De R$ 158 por R$ 150 (Pix ou dinheiro).');
  assert.equal(r('qual o valor amor?', { ...CARTAO, antigo: '' }), 'Está R$ 150 (Pix ou dinheiro).');
  assert.equal(r('valor e tamanhos?'), 'Essa peça tem nos tamanhos P, M e G. De R$ 158 por R$ 150 (Pix ou dinheiro).');
});

test('na dúvida, não responde', () => {
  for (const t of ['oi', 'lindo demais', 'tem G? entrega em Aracaju?', 'tem outra?', 'tem 38?', 'quero o G', '']) {
    assert.equal(r(t), null, `respondeu "${t}"`);
  }
  // o cartão não tem a informação
  assert.equal(r('tem G?', { ...CARTAO, tams: [] }), null);
  assert.equal(r('tem vermelho?', { ...CARTAO, cores: [] }), null);
  assert.equal(r('quanto?', { ...CARTAO, preco: '' }), null);
});

// --- robô ------------------------------------------------------------------------------

const AGORA = Date.parse('2026-12-08T15:00:00Z');
const min = (n) => new Date(AGORA - n * 60_000).toISOString();

function montar(modo = 'ligado') {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  migrar(db);
  const stores = storesRepo(db, { tokenKey: crypto.randomBytes(32) });
  const posts = postsRepo(db);
  const direct = directRepo(db);
  const loja = stores.criar({ slug: 'rose', nome: 'Rose', pin: '1234' });
  stores.salvarConexaoInstagram(loja.id, { publicador: 'zernio', zernioAccountId: 'acc1' });
  stores.mudarRespostaAuto(loja.id, modo);
  const p = posts.criar({ storeId: loja.id, tipoMidia: 'image', arquivoOriginal: 'x.jpg', dadosCartao: CARTAO });
  posts.mudarStatus(p.id, 'na_fila', 'publicado', { ig_media_id: 'story1', publicado_em: min(120) });

  const caixa = { conversas: [], mensagens: {} };
  const enviadas = [];
  const zernio = {
    async listarConversas() {
      return caixa.conversas;
    },
    async listarMensagens(id) {
      return caixa.mensagens[id] ?? [];
    },
    async enviarMensagem(m) {
      enviadas.push(m);
      caixa.mensagens[m.conversaId].push({ id: `r${enviadas.length}`, direction: 'outgoing', message: m.texto, createdAt: new Date(AGORA).toISOString() });
    },
  };
  const robo = criarRoboDirect({ stores, posts, direct, zernio, agora: () => AGORA });
  const conversa = (id, msgs) => {
    caixa.conversas.push({ id, participantUsername: 'cliente', updatedTime: msgs.at(-1).createdAt });
    caixa.mensagens[id] = msgs;
  };
  return { db, stores, loja, direct, robo, conversa, enviadas, caixa };
}

const cliente = (id, texto, minutos, story = null) => ({ id, direction: 'incoming', message: texto, createdAt: min(minutos), ...(story ? { storyReply: { storyId: story } } : {}) });

test('responde quem respondeu o story, uma vez só', async () => {
  const t = montar();
  t.conversa('c1', [cliente('m1', 'Tem G?', 2, 'story1')]);
  await t.robo.rodada();
  await t.robo.rodada();
  assert.equal(t.enviadas.length, 1);
  assert.equal(t.enviadas[0].texto, 'Tem sim! Essa peça tem no G 😊');
  assert.equal(t.enviadas[0].accountId, 'acc1');
  assert.equal(t.direct.ultimas(t.loja.id)[0].decisao, 'respondida');
});

test('ensaio registra a resposta, mas não envia', async () => {
  const t = montar('ensaio');
  t.conversa('c1', [cliente('m1', 'quanto?', 2, 'story1')]);
  await t.robo.rodada();
  assert.equal(t.enviadas.length, 0);
  const [m] = t.direct.ultimas(t.loja.id);
  assert.equal(m.decisao, 'ensaio');
  assert.equal(m.resposta, 'De R$ 158 por R$ 150 (Pix ou dinheiro).');
});

test('pergunta logo depois da resposta ao story usa o mesmo story', async () => {
  const t = montar();
  t.conversa('c1', [cliente('m1', 'Que lindo', 5, 'story1'), cliente('m2', 'tem M?', 4)]);
  await t.robo.rodada();
  assert.deepEqual(t.enviadas.map((e) => e.texto), ['Tem sim! Essa peça tem no M 😊']);
});

test('fica quieto quando a equipe já respondeu, em story de fora ou em mensagem antiga', async () => {
  const t = montar();
  t.conversa('humano', [
    cliente('h1', 'Tem G?', 10, 'story1'),
    { id: 'h2', direction: 'outgoing', message: 'Oi! Tem sim', createdAt: min(9) },
    cliente('h3', 'e M?', 8),
  ]);
  t.conversa('fora', [cliente('f1', 'Tem G?', 2, 'storyDeOutroLugar')]);
  t.conversa('antiga', [cliente('a1', 'Tem G?', 90, 'story1')]);
  await t.robo.rodada();
  assert.equal(t.enviadas.length, 0);
  const motivos = t.direct.ultimas(t.loja.id).map((m) => m.motivo);
  assert.ok(motivos.includes('a equipe já está respondendo esta conversa'));
  assert.ok(motivos.includes('story não foi publicado por este sistema'));
  assert.equal(t.direct.jaAnalisada(t.loja.id, 'a1'), false); // antiga nem é analisada
});

test('no máximo 3 respostas do robô por conversa', async () => {
  const t = montar();
  t.conversa('c1', [cliente('m1', 'tem P?', 6, 'story1'), cliente('m2', 'tem M?', 5), cliente('m3', 'tem G?', 4), cliente('m4', 'quanto?', 3)]);
  await t.robo.rodada();
  assert.equal(t.enviadas.length, 3);
  assert.match(t.direct.ultimas(t.loja.id)[0].motivo, /limite de 3/);
});

test('loja desligada não é consultada', async () => {
  const t = montar('desligado');
  t.conversa('c1', [cliente('m1', 'Tem G?', 2, 'story1')]);
  await t.robo.rodada();
  assert.equal(t.enviadas.length, 0);
  assert.equal(t.direct.ultimas(t.loja.id).length, 0);
});
