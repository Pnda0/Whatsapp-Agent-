// Cartão → PNG transparente 1080×1920 (servidor).
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { W, H, normalizarCartao, desenharCartao } from './layout.js';

const PASTA_FONTES = path.resolve(import.meta.dirname, '..', '..', 'assets', 'fonts');

const FONTES = [
  ['DMSerifDisplay-Regular.ttf', 'DM Serif Display'],
  ['Inter-Regular.ttf', 'Inter'],
  ['Inter-SemiBold.ttf', 'Inter'],
  ['Inter-Bold.ttf', 'Inter'],
  ['Inter-ExtraBold.ttf', 'Inter'],
];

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
  const ctx = canvas.getContext('2d');
  const logo = await carregarLogo(loja.logoPath);
  const { cartao, chamada } = desenharCartao(ctx, d, { logo, iniciais: iniciais(loja.nome) });
  return { png: await canvas.encode('png'), cartao, chamada, dados: d };
}
