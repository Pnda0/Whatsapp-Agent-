import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { formatarPreco, lerPreco, normalizarCartao, enquadrar, ehPromocao, W, H } from '../src/render/layout.js';
import { createCanvas } from '@napi-rs/canvas';
import { renderizarCartao, registrarFontes, contextoComFontes, fonteDoServidor } from '../src/render/card.js';
import { renderizarFoto } from '../src/render/image.js';

test('formata preço como no gerador', () => {
  assert.equal(formatarPreco('120'), 'R$ 120');
  assert.equal(formatarPreco('89,90'), 'R$ 89,90');
  assert.equal(formatarPreco('89.90'), 'R$ 89,90');
  assert.equal(formatarPreco('79.9'), 'R$ 79,90');
  assert.equal(formatarPreco('1.200'), 'R$ 1200'); // o gerador não usa ponto de milhar
  assert.equal(formatarPreco('1.299,50'), 'R$ 1299,50');
  assert.equal(formatarPreco('R$ 99'), 'R$ 99');
  assert.equal(formatarPreco(''), '');
  assert.equal(lerPreco('abc'), null);
});

test('normaliza cartão com padrões da loja', () => {
  const d = normalizarCartao({ nome: 'X', zoom: 9, px: -3, acc: 'vinho', esc: 5 }, { cta: 'Chama no direct', pag: 'Pix' });
  assert.equal(d.zoom, 2.5);
  assert.equal(d.px, -1);
  assert.equal(d.esc, 1.6);
  assert.equal(d.acc, '#7d2638');
  assert.equal(d.cta, 'Chama no direct');
  assert.equal(normalizarCartao({}).esc, 1.2);
  assert.equal(normalizarCartao({}).cta, ''); // o gerador não mostra botão por padrão
  assert.equal(normalizarCartao({ pos: { x: 10, y: 'a' } }).pos, null);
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
  assert.ok(Math.abs(completo.cartao.topo + completo.cartao.altura - (H - 260)) < 0.01);
  assert.ok(Math.abs(minimo.cartao.topo + minimo.cartao.altura - (H - 260)) < 0.01);
});

test('formato vertical ocupa menos largura que o horizontal', async () => {
  const dados = { nome: 'Vestido midi com bojo', cores: [{ n: 'Azul', c: '#2a5ca8' }], tams: ['P', 'M', 'G'], preco: '89,90', antigo: '120' };
  const alto = await renderizarCartao(dados);
  const largo = await renderizarCartao({ ...dados, formato: 'largo' });
  assert.equal(normalizarCartao({}).formato, 'alto');
  assert.ok(Math.abs(alto.cartao.w / largo.cartao.w - 420 / 600) < 1e-9);
  assert.equal(normalizarCartao({ forma: 'horiz' }).formato, 'largo'); // nome usado no gerador
  assert.ok(Math.abs(alto.cartao.topo + alto.cartao.altura - (H - 260)) < 0.01);
});

test('cartão arrastado respeita a posição e fica dentro da tela', async () => {
  const { cartao } = await renderizarCartao({ nome: 'Vestido', pos: { x: 100, y: 400 } });
  assert.equal(cartao.x, 100);
  assert.equal(cartao.topo, 400);
  const fora = await renderizarCartao({ nome: 'Vestido', pos: { x: 5000, y: 9000 } });
  assert.ok(fora.cartao.x + fora.cartao.w <= W + 0.01);
  assert.ok(fora.cartao.topo + fora.cartao.altura <= H + 0.01);
});

test('deslocamento igual ao gerador: px positivo mostra mais da direita', () => {
  const q = enquadrar(2000, 1920, { px: 1 });
  assert.ok(Math.abs(q.x + q.w - W) < 0.01); // borda direita da foto encostada na direita da tela
});

test('foto vira JPG 1080×1920', async () => {
  const foto = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#a08060' } }).jpeg().toBuffer();
  const jpg = await renderizarFoto(foto, { nome: 'Teste', preco: '50', lado: 'esq' });
  const meta = await sharp(jpg).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, W);
  assert.equal(meta.height, H);
});

test('servidor usa o peso certo da Inter (igual à prévia do navegador)', () => {
  assert.equal(fonteDoServidor('700 28px Inter'), '28px "Inter700"');
  assert.equal(fonteDoServidor('28px Inter'), '28px "Inter400"');
  assert.equal(fonteDoServidor('bold 20px Inter'), '20px "Inter700"');
  assert.equal(fonteDoServidor('500 20px Inter'), '20px "Inter400"');
  assert.equal(fonteDoServidor('62px "DM Serif Display"'), '62px "DM Serif Display"');

  registrarFontes();
  const tinta = (font) => {
    const ctx = contextoComFontes(createCanvas(500, 50).getContext('2d'));
    ctx.font = font;
    ctx.fillText('Amarelo Verde TAMANHOS', 5, 35);
    const px = ctx.getImageData(0, 0, 500, 50).data;
    let soma = 0;
    for (let i = 3; i < px.length; i += 4) soma += px[i];
    return soma;
  };
  const pesos = ['28px Inter', '600 28px Inter', '700 28px Inter', '800 28px Inter'].map(tinta);
  for (let i = 1; i < pesos.length; i++) assert.ok(pesos[i] > pesos[i - 1], 'cada peso tem que ser mais grosso que o anterior');
});
