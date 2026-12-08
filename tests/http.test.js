// Rotas da página: login por PIN, envio em lote (rascunhos), salvar, postar, baixar e descartar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import Database from 'better-sqlite3';
import { migrar } from '../src/db/migrate.js';
import { storesRepo } from '../src/db/repos/stores.js';
import { postsRepo } from '../src/db/repos/posts.js';
import { criarArmazenamentoLocal } from '../src/storage/local.js';
import { criarAcoes } from '../src/queue/acoes.js';
import { criarRotasApi, nomeDoArquivo } from '../src/http/rotas.js';
import { criarSessoes, criarLimiteLogin } from '../src/http/sessao.js';
import { gerarDerivados, impressaoDigital, distanciaFotos } from '../src/render/miniatura.js';
import { criarLimiteIA } from '../src/ia/cores.js';

let ctx;
const lidas = [];

before(async () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  migrar(db);
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'http-'));
  const stores = storesRepo(db, { tokenKey: crypto.randomBytes(32) });
  const posts = postsRepo(db);
  const armazenamento = criarArmazenamentoLocal({ pasta: path.join(pasta, 'media') });
  const loja = stores.criar({ slug: 'rose', nome: 'Rose Confecções', pin: '1234' });
  stores.salvarConexaoInstagram(loja.id, { publicador: 'zernio', zernioAccountId: 'acc1', igUsername: 'rose' });
  const outra = stores.criar({ slug: 'outra', nome: 'Outra Loja', pin: '9999' });
  const acoes = criarAcoes({ posts, stores, armazenamento, publicador: () => ({}), gerarDerivados, impressaoDigital, distanciaFotos });

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(
    '/api',
    criarRotasApi({
      stores, posts, acoes, armazenamento,
      sessoes: criarSessoes({ segredo: 'x'.repeat(32) }),
      limiteLogin: criarLimiteLogin({ max: 3 }),
      renderizarFoto: async () => sharp({ create: { width: 1080, height: 1920, channels: 3, background: '#fff' } }).jpeg().toBuffer(),
      renderizarVideo: async () => {
        throw new Error('sem vídeo no teste');
      },
      leitorDeCores: {
        async lerCores(caminho) {
          lidas.push(caminho);
          return { cores: [{ n: 'Vermelho', c: '#c42b2b' }], uso: {} };
        },
      },
      limiteIA: criarLimiteIA({ porDia: 2 }),
      raiz: pasta,
      pastaTemp: path.join(pasta, 'tmp'),
    }),
  );
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ erro: err.publicMessage || err.message }));
  const server = await new Promise((ok) => {
    const s = app.listen(0, () => ok(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const foto = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#a08060' } }).jpeg().toBuffer();
  ctx = { db, pasta, posts, stores, armazenamento, loja, outra, server, base, foto, cookie: '' };
});

after(() => {
  ctx.server.close();
  fs.rmSync(ctx.pasta, { recursive: true, force: true });
});

async function chamar(metodo, url, { corpo, form, cookie = ctx.cookie, ip } = {}) {
  const headers = { cookie };
  if (corpo) headers['content-type'] = 'application/json';
  if (ip) headers['x-forwarded-for'] = ip;
  const r = await fetch(ctx.base + url, { method: metodo, headers, body: form ?? (corpo ? JSON.stringify(corpo) : undefined) });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, headers: r.headers, json: tipo.includes('json') ? await r.json() : null, bytes: tipo.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
}

const enviarFotos = (n, nome = 'foto.jpg') => {
  const fd = new FormData();
  for (let i = 0; i < n; i++) fd.append('arquivos', new Blob([ctx.foto], { type: 'image/jpeg' }), nome);
  return chamar('POST', '/api/midias', { form: fd });
};

test('sem sessão: 401', async () => {
  const r = await chamar('GET', '/api/me');
  assert.equal(r.status, 401);
});

test('login: PIN errado, depois certo grava cookie de sessão', async () => {
  const errado = await chamar('POST', '/api/login', { corpo: { slug: 'rose', pin: '0000' } });
  assert.equal(errado.status, 401);
  assert.equal(errado.json.erro, 'PIN incorreto.');

  const certo = await chamar('POST', '/api/login', { corpo: { slug: 'rose', pin: '1234' } });
  assert.equal(certo.status, 200);
  const cookie = certo.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  ctx.cookie = cookie.split(';')[0];

  const me = await chamar('GET', '/api/me');
  assert.equal(me.json.loja.nome, 'Rose Confecções');
  assert.equal(me.json.loja.conectado, true);
  assert.equal(JSON.stringify(me.json).includes('pin'), false);
});

test('cookie adulterado não entra', async () => {
  const [nome, valor] = ctx.cookie.split('=');
  const [payload, assinatura] = valor.split('.');
  const falso = Buffer.from(JSON.stringify({ s: ctx.outra.id, e: Date.now() + 1e9 })).toString('base64url');
  assert.equal((await chamar('GET', '/api/me', { cookie: `${nome}=${falso}.${assinatura}` })).status, 401);
  assert.ok(payload);
});

test('várias tentativas erradas bloqueiam o IP', async () => {
  for (let i = 0; i < 3; i++) await chamar('POST', '/api/login', { corpo: { slug: 'rose', pin: '0000' }, ip: '10.0.0.9' });
  const r = await chamar('POST', '/api/login', { corpo: { slug: 'rose', pin: '1234' }, ip: '10.0.0.9' });
  assert.equal(r.status, 429);
});

test('envio em lote vira rascunho com miniatura e prévia', async () => {
  const r = await enviarFotos(3);
  assert.equal(r.status, 201);
  assert.equal(r.json.criados.length, 3);
  const { json } = await chamar('GET', '/api/rascunhos');
  assert.equal(json.rascunhos.length, 3);
  assert.ok(json.rascunhos.every((p) => p.status === 'rascunho' && p.tipo === 'image'));

  const thumb = await chamar('GET', `/api/posts/${json.rascunhos[0].id}/midia/thumb`);
  assert.equal(thumb.status, 200);
  const meta = await sharp(thumb.bytes).metadata();
  assert.equal(meta.width, 270);
  assert.equal(meta.height, 480);
  const prev = await sharp((await chamar('GET', `/api/posts/${json.rascunhos[0].id}/midia/prev`)).bytes).metadata();
  assert.equal(prev.width / prev.height, 900 / 1200); // mesma proporção do original

  // Rascunhos não aparecem na lista de posts
  assert.equal((await chamar('GET', '/api/posts')).json.posts.length, 0);
});

test('cores pela IA: lê da prévia, respeita o limite e a loja da sessão', async () => {
  assert.equal((await chamar('GET', '/api/me')).json.ia.cores, true);
  const [p] = (await chamar('GET', '/api/rascunhos')).json.rascunhos;
  const r = await chamar('POST', `/api/posts/${p.id}/cores`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.cores, [{ n: 'Vermelho', c: '#c42b2b' }]);
  assert.match(lidas.at(-1), /\.prev\.jpg$/);

  assert.equal((await chamar('POST', `/api/posts/${p.id}/cores`)).status, 200);
  const limite = await chamar('POST', `/api/posts/${p.id}/cores`);
  assert.equal(limite.status, 429);
  assert.match(limite.json.erro, /limite/);
});

test('formato não suportado é recusado com mensagem clara', async () => {
  const fd = new FormData();
  fd.append('arquivos', new Blob(['x']), 'planilha.xlsx');
  const r = await chamar('POST', '/api/midias', { form: fd });
  assert.equal(r.status, 400);
  assert.match(r.json.erro, /planilha\.xlsx: formato não suportado/);
});

test('salvar cartão, baixar story e postar agendado', async () => {
  const [p] = (await chamar('GET', '/api/rascunhos')).json.rascunhos;

  const salvo = await chamar('PATCH', `/api/posts/${p.id}`, { corpo: { dados: { nome: 'Vestido midi', preco: '120', zoom: 9 } } });
  assert.equal(salvo.json.post.dados.nome, 'Vestido midi');
  assert.equal(salvo.json.post.dados.zoom, 2.5); // normalizado no servidor

  const b = await chamar('POST', `/api/posts/${p.id}/baixar`, { corpo: { dados: { nome: 'Vestido midi', preco: '120' } } });
  assert.equal(b.status, 200);
  assert.equal(b.headers.get('content-type'), 'image/jpeg');
  assert.match(b.headers.get('content-disposition'), /story-vestido-midi\.jpg/);
  assert.ok((await chamar('GET', '/api/rascunhos')).json.rascunhos.find((x) => x.id === p.id).baixado_em);

  const pub = await chamar('POST', `/api/posts/${p.id}/publicar`, { corpo: { dados: { nome: 'Vestido midi' }, agendado_para: '2099-01-02T10:00' } });
  assert.equal(pub.status, 400); // mais de 60 dias

  const amanha = new Date(Date.now() + 24 * 3600_000);
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Maceio', dateStyle: 'short', timeStyle: 'short' }).format(amanha).replace(' ', 'T');
  const ok = await chamar('POST', `/api/posts/${p.id}/publicar`, { corpo: { dados: { nome: 'Vestido midi' }, agendado_para: local } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.post.status, 'na_fila');
  assert.equal(Math.abs(Date.parse(ok.json.post.agendado_para) - amanha.getTime()) < 60_000, true); // Maceió → UTC

  const de_novo = await chamar('POST', `/api/posts/${p.id}/publicar`, { corpo: { dados: {} } });
  assert.equal(de_novo.status, 409);
  assert.equal((await chamar('GET', '/api/rascunhos')).json.rascunhos.length, 2);
  assert.equal((await chamar('GET', '/api/posts')).json.posts.length, 1);
});

test('tirar da fila apaga o rascunho e os arquivos', async () => {
  const [p] = (await chamar('GET', '/api/rascunhos')).json.rascunhos;
  const orig = ctx.posts.porId(ctx.loja.id, p.id).arquivo_original;
  assert.ok(ctx.armazenamento.existe(`${orig}.thumb.jpg`));
  const r = await chamar('DELETE', `/api/posts/${p.id}`);
  assert.equal(r.json.removido, true);
  assert.equal(ctx.armazenamento.existe(orig), false);
  assert.equal(ctx.armazenamento.existe(`${orig}.thumb.jpg`), false);
  assert.equal(ctx.posts.porId(ctx.loja.id, p.id), null);
});

test('uma loja não vê os posts da outra', async () => {
  const [p] = (await chamar('GET', '/api/rascunhos')).json.rascunhos;
  const login = await chamar('POST', '/api/login', { corpo: { slug: 'outra', pin: '9999' }, cookie: '' });
  const cookieOutra = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await chamar('GET', `/api/posts/${p.id}/midia/thumb`, { cookie: cookieOutra })).status, 404);
  assert.equal((await chamar('DELETE', `/api/posts/${p.id}`, { cookie: cookieOutra })).status, 404);
  assert.equal((await chamar('GET', '/api/rascunhos', { cookie: cookieOutra })).json.rascunhos.length, 0);
});

test('loja sem Instagram conectado não posta, mas pode baixar', async () => {
  const login = await chamar('POST', '/api/login', { corpo: { slug: 'outra', pin: '9999' }, cookie: '' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const fd = new FormData();
  fd.append('arquivos', new Blob([ctx.foto], { type: 'image/jpeg' }), 'a.jpg');
  const { json } = await chamar('POST', '/api/midias', { form: fd, cookie });
  const id = json.criados[0].id;
  const r = await chamar('POST', `/api/posts/${id}/publicar`, { corpo: { dados: {} }, cookie });
  assert.equal(r.status, 409);
  assert.match(r.json.erro, /Instagram conectado/);
  assert.equal((await chamar('POST', `/api/posts/${id}/baixar`, { corpo: { dados: {} }, cookie })).status, 200);
});

test('nome do arquivo baixado', () => {
  assert.equal(nomeDoArquivo('Vestido Midi com Bojo!', 'jpg'), 'story-vestido-midi-com-bojo.jpg');
  assert.equal(nomeDoArquivo('', 'mp4'), 'story-peca.mp4');
});

// Foto com desenho (gradiente + listras), para a impressão digital ter o que comparar.
async function fotoDesenhada(variante) {
  const w = 600, h = 800;
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [mx, my] = variante === 'a' ? [37, 91] : [113, 29];
      const v = (Math.floor(x / 67) * mx + Math.floor(y / 100) * my) % 256;
      px.fill(v, (y * w + x) * 3, (y * w + x) * 3 + 3);
    }
  return sharp(px, { raw: { width: w, height: h, channels: 3 } }).jpeg().toBuffer();
}
const enviarFoto = (buf, nome) => {
  const fd = new FormData();
  fd.append('arquivos', new Blob([buf], { type: 'image/jpeg' }), nome);
  return chamar('POST', '/api/midias', { form: fd });
};

test('foto repetida: o cartão vem preenchido igual ao story anterior', async () => {
  const a = await fotoDesenhada('a');
  const primeira = (await enviarFoto(a, 'a.jpg')).json.criados[0];
  assert.equal(primeira.copiado_de, null);
  await chamar('PATCH', `/api/posts/${primeira.id}`, { corpo: { dados: { nome: 'Vestido azul', tams: ['M', 'G'], preco: '150', zoom: 1.4 } } });

  // A mesma foto depois de passar pelo WhatsApp (menor e recomprimida)
  const wpp = await sharp(a).resize(300).jpeg({ quality: 50 }).toBuffer();
  const segunda = (await enviarFoto(wpp, 'wpp.jpg')).json.criados[0];
  assert.equal(segunda.copiado_de, primeira.id);
  assert.equal(segunda.dados.nome, 'Vestido azul');
  assert.deepEqual(segunda.dados.tams, ['M', 'G']);
  assert.equal(segunda.dados.zoom, 1.4);

  // Foto diferente não copia nada
  const outra = (await enviarFoto(await fotoDesenhada('b'), 'b.jpg')).json.criados[0];
  assert.equal(outra.copiado_de, null);
  assert.equal(outra.dados.nome ?? '', '');
});
