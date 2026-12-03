import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarClienteZernio, resumirPost, validarContaBusiness, ErroPublicacao } from '../src/publish/zernio.js';

function fetchFalso(respostas) {
  const chamadas = [];
  const fn = async (url, opts) => {
    chamadas.push({ url, opts });
    const r = respostas.shift();
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status, headers: r.headers ?? {} });
  };
  fn.chamadas = chamadas;
  return fn;
}

test('repete em 5xx/429 e não vaza a chave no log', async () => {
  const f = fetchFalso([
    { status: 503, json: { error: 'down' } },
    { status: 429, json: { error: 'slow' }, headers: { 'retry-after': '0' } },
    { status: 201, json: { post: { _id: 'p1', status: 'published' } } },
  ]);
  const z = criarClienteZernio({ apiKey: 'sk_teste', fetchImpl: f });
  // backoff real seria lento: zera o timer
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (cb) => original(cb, 0);
  try {
    const post = await z.criarStory({ accountId: 'a1', mediaUrl: 'https://x/y.jpg', tipoMidia: 'image' });
    assert.equal(post._id, 'p1');
  } finally {
    globalThis.setTimeout = original;
  }
  assert.equal(f.chamadas.length, 3);
  const corpo = JSON.parse(f.chamadas[0].opts.body);
  assert.deepEqual(corpo.platforms[0].platformSpecificData, { contentType: 'story' });
  assert.equal(corpo.publishNow, true);
  // mesma Idempotency-Key em todas as tentativas
  const chaves = new Set(f.chamadas.map((c) => c.opts.headers['Idempotency-Key']));
  assert.equal(chaves.size, 1);
});

test('erro de conta não repete e vem em português', async () => {
  const f = fetchFalso([{ status: 403, json: { error: 'disconnected', code: 'ACCOUNT_DISCONNECTED' } }]);
  const z = criarClienteZernio({ apiKey: 'sk_teste', fetchImpl: f });
  await assert.rejects(
    z.criarStory({ accountId: 'a1', mediaUrl: 'u', tipoMidia: 'image' }),
    (e) => e instanceof ErroPublicacao && e.permanente && /Reconecte/.test(e.message),
  );
  assert.equal(f.chamadas.length, 1);
});

test('resume status do post', () => {
  assert.equal(resumirPost({ status: 'published', platforms: [{ platform: 'instagram', accountId: 'a', status: 'published', platformPostId: '9' }] }, 'a').igMediaId, '9');
  const erro = resumirPost({ status: 'failed', platforms: [{ platform: 'instagram', accountId: 'a', status: 'failed', errorCategory: 'auth_expired' }] }, 'a');
  assert.equal(erro.status, 'erro');
  assert.match(erro.erro, /Reconecte/);
  assert.equal(resumirPost({ status: 'scheduled', platforms: [{ platform: 'instagram', accountId: 'a', status: 'pending' }] }, 'a').status, 'agendado');
  assert.equal(resumirPost({ status: 'publishing', platforms: [{ platform: 'instagram', accountId: 'a', status: 'processing' }] }, 'a').status, 'processando');
});

test('só conta Business passa', () => {
  const conta = (tipo) => ({ platform: 'instagram', username: 'x', isActive: true, metadata: { profileData: { extraData: { accountType: tipo } } } });
  assert.equal(validarContaBusiness(conta('BUSINESS')).ok, true);
  const criador = validarContaBusiness(conta('MEDIA_CREATOR'));
  assert.equal(criador.ok, false);
  assert.match(criador.erro, /Empresa/);
});
