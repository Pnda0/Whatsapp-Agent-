// Cores pela IA: formato do pedido ao Claude, limpeza da resposta e limites. Sem chamar a API de verdade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import Anthropic from '@anthropic-ai/sdk';
import { criarLeitorDeCores, normalizarCores, criarLimiteIA, MODELO_CORES } from '../src/ia/cores.js';

const foto = () => sharp({ create: { width: 3000, height: 4000, channels: 3, background: '#c42b2b' } }).jpeg().toBuffer();

/** Cliente falso: guarda o pedido e devolve a resposta pronta. */
function clienteFalso(resposta) {
  const pedidos = [];
  return {
    pedidos,
    messages: {
      async create(p) {
        pedidos.push(p);
        if (resposta instanceof Error) throw resposta;
        return { stop_reason: 'end_turn', usage: { input_tokens: 1100, output_tokens: 60 }, ...resposta };
      },
    },
  };
}
const texto = (obj) => ({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(obj) }] });

test('pede ao Haiku com a foto reduzida e saída em JSON', async () => {
  const cliente = clienteFalso(texto({ cores: [{ nome: 'Vermelho', hex: '#C42B2B' }] }));
  const { cores, uso } = await criarLeitorDeCores({ cliente }).lerCores(await foto());

  assert.deepEqual(cores, [{ n: 'Vermelho', c: '#c42b2b' }]);
  assert.equal(uso.entrada, 1100);

  const [p] = cliente.pedidos;
  assert.equal(p.model, MODELO_CORES);
  assert.equal(MODELO_CORES, 'claude-haiku-5-5');
  assert.equal(p.output_config.effort, 'low');
  assert.equal(p.output_config.format.type, 'json_schema');
  const img = p.messages[0].content[0];
  assert.equal(img.source.media_type, 'image/jpeg');
  const meta = await sharp(Buffer.from(img.source.data, 'base64')).metadata();
  assert.ok(Math.max(meta.width, meta.height) <= 1024); // ~1.000 tokens, não 12 MP
});

test('limpa a resposta: nomes, tons, repetidas e no máximo 6', () => {
  const r = normalizarCores([
    { nome: '  azul   marinho ', hex: '1f2a44' },
    { nome: 'Azul marinho', hex: '#000080' },
    { nome: 'Rosa', hex: '#f9c' },
    { nome: 'Verde militar escuro demais', hex: 'verde' },
    { nome: '', hex: '#ffffff' },
    { nome: 'A', hex: '#111111' },
    { nome: 'B', hex: '#222222' },
    { nome: 'C', hex: '#333333' },
    { nome: 'D', hex: '#444444' },
  ]);
  assert.deepEqual(r.slice(0, 3), [
    { n: 'Azul marinho', c: '#1f2a44' },
    { n: 'Rosa', c: '#ff99cc' },
    { n: 'Verde militar', c: '#888888' },
  ]);
  assert.equal(r.length, 6);
  assert.deepEqual(normalizarCores(null), []);
});

test('recusa da IA vira lista vazia; resposta cortada vira erro claro', async () => {
  const recusa = clienteFalso({ stop_reason: 'refusal', content: [] });
  assert.deepEqual((await criarLeitorDeCores({ cliente: recusa }).lerCores(await foto())).cores, []);

  const cortada = clienteFalso({ stop_reason: 'max_tokens', content: [] });
  await assert.rejects(criarLeitorDeCores({ cliente: cortada }).lerCores(await foto()), /não terminou/);
});

test('erro de chave vira mensagem em português', async () => {
  const erro = new Anthropic.AuthenticationError(401, { type: 'error' }, 'invalid x-api-key', new Headers());
  await assert.rejects(criarLeitorDeCores({ cliente: clienteFalso(erro) }).lerCores(await foto()), (e) => {
    assert.match(e.publicMessage, /ANTHROPIC_API_KEY/);
    assert.equal(e.status, 503);
    return true;
  });
});

test('limite diário por loja', () => {
  let dia = new Date('2026-12-08T12:00:00Z');
  const limite = criarLimiteIA({ porDia: 2, agora: () => dia });
  assert.equal(limite.usar(1), true);
  assert.equal(limite.usar(1), true);
  assert.equal(limite.usar(1), false);
  assert.equal(limite.usar(2), true); // outra loja tem o próprio limite
  dia = new Date('2026-12-09T12:00:00Z');
  assert.equal(limite.usar(1), true);
});
