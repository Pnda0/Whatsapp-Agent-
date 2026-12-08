// Arquivos derivados de cada mídia enviada, guardados ao lado do original:
//   <original>.thumb.jpg  270×480 (cover) para a fila da página
//   <original>.prev.jpg   proporção original, até 2160 px, já girada (prévia leve no celular)
import sharp from 'sharp';
import { extrairQuadro } from './video.js';

export const DERIVADOS = { thumb: '.thumb.jpg', prev: '.prev.jpg' };

export const caminhoDerivado = (original, tipo) => `${original}${DERIVADOS[tipo]}`;

/** Gera thumb e prev e devolve a impressão digital da imagem (para achar foto repetida). */
export async function gerarDerivados(origemAbs, tipoMidia) {
  const entrada = tipoMidia === 'video' ? await extrairQuadro(origemAbs) : origemAbs;
  const base = sharp(entrada, { failOn: 'none' }).rotate();
  const [, , hash] = await Promise.all([
    base.clone().resize(270, 480, { fit: 'cover' }).jpeg({ quality: 75 }).toFile(caminhoDerivado(origemAbs, 'thumb')),
    base.clone().resize(2160, 2160, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toFile(caminhoDerivado(origemAbs, 'prev')),
    impressaoDigital(base.clone()),
  ]);
  return { hash };
}

// --- Foto repetida ------------------------------------------------------------------
// dHash: a imagem vira 9×8 em tons de cinza e cada bit diz se um pixel é mais claro que o
// vizinho. Recompressão (WhatsApp), tamanho e leve corte quase não mudam os 64 bits.
// Nas fotos reais da Rose: mesma foto = 0 a 6 bits diferentes; fotos diferentes = 18 ou mais.
export const MESMA_FOTO_ATE = 8;

/** @param {string|Buffer|import('sharp').Sharp} entrada */
export async function impressaoDigital(entrada) {
  const img = typeof entrada?.clone === 'function' ? entrada : sharp(entrada, { failOn: 'none' }).rotate();
  const px = await img.greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer();
  let bits = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
  return bits.toString(16).padStart(16, '0');
}

const bitsLigados = (v) => {
  let n = 0;
  for (; v; v >>= 1n) n += Number(v & 1n);
  return n;
};

/**
 * Quantos dos 64 bits são diferentes. Imagem lisa (fundo de uma cor só) quase não tem bits
 * ligados e "casaria" com qualquer outra lisa: nesse caso devolve 64 (nunca é a mesma foto).
 */
export function distanciaFotos(a, b) {
  const x = BigInt(`0x${a}`);
  const y = BigInt(`0x${b}`);
  const lisa = (v) => bitsLigados(v) < 6 || bitsLigados(v) > 58;
  if (lisa(x) || lisa(y)) return 64;
  return bitsLigados(x ^ y);
}
