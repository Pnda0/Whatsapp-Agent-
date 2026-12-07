// Cartão → PNG transparente 1080×1920 (servidor).
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { W, H, normalizarCartao, desenharCartao } from './layout.js';

const PASTA_FONTES = path.resolve(import.meta.dirname, '..', '..', 'assets', 'fonts');

// O @napi-rs/canvas não escolhe o peso certo quando vários arquivos têm a mesma família:
// com os quatro registrados como "Inter", todo texto saía em ExtraBold (diferente da prévia).
// Cada peso ganha um nome próprio, e o `ctx.font` do layout ("700 28px Inter") é traduzido
// em contextoComFontes, só no servidor. O navegador continua usando "Inter" com @font-face.
const INTER = { 400: 'Inter400', 600: 'Inter600', 700: 'Inter700', 800: 'Inter800' };

const FONTES = [
  ['DMSerifDisplay-Regular.ttf', 'DM Serif Display'],
  ['Inter-Regular.ttf', INTER[400]],
  ['Inter-SemiBold.ttf', INTER[600]],
  ['Inter-Bold.ttf', INTER[700]],
  ['Inter-ExtraBold.ttf', INTER[800]],
];

/** "700 28px Inter" → '28px "Inter700"'. Outras fontes passam direto. */
export function fonteDoServidor(font) {
  const m = /^(?:(normal|bold|\d{3})\s+)?(\d+(?:\.\d+)?px)\s+"?Inter"?$/.exec(String(font).trim());
  if (!m) return font;
  const pedido = m[1] === 'bold' ? 700 : Number(m[1]) || 400;
  const peso = Object.keys(INTER).map(Number).reduce((a, b) => (Math.abs(b - pedido) < Math.abs(a - pedido) ? b : a));
  return `${m[2]} "${INTER[peso]}"`;
}

/** Contexto 2D que traduz `font` com fonteDoServidor; o resto vai direto para o contexto real. */
export function contextoComFontes(ctx) {
  return new Proxy(ctx, {
    get(alvo, prop) {
      const v = Reflect.get(alvo, prop, alvo);
      return typeof v === 'function' ? v.bind(alvo) : v;
    },
    set(alvo, prop, valor) {
      return Reflect.set(alvo, prop, prop === 'font' ? fonteDoServidor(valor) : valor, alvo);
    },
  });
}

let fontesProntas = false;
export function registrarFontes() {
  if (fontesProntas) return;
  for (const [arquivo, familia] of FONTES) {
    const caminho = path.join(PASTA_FONTES, arquivo);
    if (!fs.existsSync(caminho)) throw new Error(`Fonte não encontrada: ${caminho}`);
    GlobalFonts.registerFromPath(caminho, familia);
  }
  fontesProntas = true;
}

const cacheLogos = new Map();
async function carregarLogo(caminho) {
  if (!caminho) return null;
  if (!cacheLogos.has(caminho)) {
    cacheLogos.set(caminho, fs.existsSync(caminho) ? await loadImage(caminho) : null);
  }
  return cacheLogos.get(caminho);
}

export function iniciais(nome = '') {
  const palavras = nome.split(/\s+/).filter((p) => p.length > 2 || /^[A-ZÀ-Ú]/.test(p));
  return palavras.slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '•';
}

/**
 * Gera o PNG do cartão.
 * @param {object} dados  JSON do cartão (ver CLAUDE.md)
 * @param {object} loja   { nome, logoPath (absoluto), acc, pag, cta } — padrões da loja
 * @returns {Promise<{png: Buffer, cartao: object, dados: object}>}
 */
export async function renderizarCartao(dados, loja = {}) {
  registrarFontes();
  const d = normalizarCartao(dados, { acc: loja.acc, pag: loja.pag, cta: loja.cta });
  const canvas = createCanvas(W, H);
  const ctx = contextoComFontes(canvas.getContext('2d'));
  const logo = await carregarLogo(loja.logoPath);
  const { cartao, chamada } = desenharCartao(ctx, d, { logo, iniciais: iniciais(loja.nome) });
  return { png: await canvas.encode('png'), cartao, chamada, dados: d };
}
