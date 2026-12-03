import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { formatarPreco, lerPreco, normalizarCartao, enquadrar, ehPromocao, W, H } from '../src/render/layout.js';
import { renderizarCartao } from '../src/render/card.js';
import { renderizarFoto } from '../src/render/image.js';

test('formata preço como no gerador', () => {
  assert.equal(formatarPreco('120'), 'R$ 120');
  assert.equal(formatarPreco('89,90'), 'R$ 89,90');
  assert.equal(formatarPreco('89.90'), 'R$ 89,90');
  assert.equal(formatarPreco('79.9'), 'R$ 79,90');
  assert.equal(formatarPreco('1.200'), 'R$ 1.200');
  assert.equal(formatarPreco('1.299,50'), 'R$ 1.299,50');
  assert.equal(formatarPreco('R$ 99'), 'R$ 99');
  assert.equal(formatarPreco(''), '');
  assert.equal(lerPreco('abc'), null);
});

test('normaliza cartão com padrões da loja', () => {
  const d = normalizarCartao({ nome: 'X', zoom: 9, px: -3, acc: 'vinho' }, { cta: 'Chama no direct', pag: 'Pix' });
  assert.equal(d.zoom, 2.5);
  assert.equal(d.px, -1);
  assert.equal(d.acc, '#7d2638');
  assert.equal(d.cta, 'Chama no direct');
  assert.equal(normalizarCartao({ cta: '' }, { cta: 'padrão' }).cta, '');
  assert.equal(ehPromocao(normalizarCartao({ tipo: 'Promoção' })), true);
  assert.equal(ehPromocao(normalizarCartao({ tipo: 'Novidade', antigo: '150' })), true);
});

test('enquadramento cobre a tela', () => {
  for (const [w, h] of [[3000, 4000], [1920, 1080], [1080, 1920]]) {
    for (const op of [{}, { zoom: 2, px: 1, py: -1 }, { zoom: 1.3, px: -1, py: 1 }]) {
      const q = enquadrar(w, h, op);
      assert.ok(q.x <= 0.001 && q.y <= 0.001, 'começa dentro');
      assert.ok(q.x + q.w >= W - 0.001 && q.y + q.h >= H - 0.001, 'cobre até o fim');
    }
  }
});

test('cartão encolhe quando os blocos somem', async () => {
  const completo = await renderizarCartao({ nome: 'Vestido', cores: [{ n: 'Azul', c: '#00f' }], tams: ['M'], preco: '10' });
  const minimo = await renderizarCartao({ nome: 'Vestido', cta: '' });
  assert.ok(minimo.cartao.altura < completo.cartao.altura);
  assert.equal(completo.cartao.y + completo.cartao.altura, H - 260);
  assert.equal(minimo.cartao.y + minimo.cartao.altura, H - 260);
});

test('foto vira JPG 1080×1920', async () => {
  const foto = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#a08060' } }).jpeg().toBuffer();
  const jpg = await renderizarFoto(foto, { nome: 'Teste', preco: '50', lado: 'esq' });
  const meta = await sharp(jpg).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, W);
  assert.equal(meta.height, H);
});
