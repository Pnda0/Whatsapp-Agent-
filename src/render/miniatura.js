// Arquivos derivados de cada mídia enviada, guardados ao lado do original:
//   <original>.thumb.jpg  270×480 (cover) para a fila da página
//   <original>.prev.jpg   proporção original, até 2160 px, já girada (prévia leve no celular)
import sharp from 'sharp';
import { extrairQuadro } from './video.js';

export const DERIVADOS = { thumb: '.thumb.jpg', prev: '.prev.jpg' };

export const caminhoDerivado = (original, tipo) => `${original}${DERIVADOS[tipo]}`;

export async function gerarDerivados(origemAbs, tipoMidia) {
  const entrada = tipoMidia === 'video' ? await extrairQuadro(origemAbs) : origemAbs;
  const base = sharp(entrada, { failOn: 'none' }).rotate();
  await Promise.all([
    base.clone().resize(270, 480, { fit: 'cover' }).jpeg({ quality: 75 }).toFile(caminhoDerivado(origemAbs, 'thumb')),
    base.clone().resize(2160, 2160, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toFile(caminhoDerivado(origemAbs, 'prev')),
  ]);
}
