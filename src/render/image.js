// Foto + cartão → JPG 1080×1920 sRGB.
import sharp from 'sharp';
import { W, H, enquadrar, normalizarCartao } from './layout.js';
import { renderizarCartao } from './card.js';

// Limite do Zernio/Instagram para imagem de story: 8 MB.
export const TAMANHO_MAX_IMAGEM = 8 * 1024 * 1024;

/** Largura/altura já considerando a rotação EXIF (fotos de celular). */
async function dimensoesOrientadas(entrada) {
  const meta = await sharp(entrada).metadata();
  if (!meta.width || !meta.height) throw new Error('Não consegui ler a imagem.');
  const deitada = meta.orientation >= 5 && meta.orientation <= 8;
  return deitada ? { w: meta.height, h: meta.width } : { w: meta.width, h: meta.height };
}

/** Recorta a foto em cover (com zoom e deslocamento) para 1080×1920. Devolve um pipeline sharp. */
export async function enquadrarFoto(entrada, { zoom, px, py }) {
  const { w, h } = await dimensoesOrientadas(entrada);
  const q = enquadrar(w, h, { zoom, px, py });
  // Arredonda para cima para garantir que cobre o canvas inteiro.
  const rw = Math.max(W, Math.ceil(q.w));
  const rh = Math.max(H, Math.ceil(q.h));
  const left = Math.min(rw - W, Math.max(0, Math.round(-q.x)));
  const top = Math.min(rh - H, Math.max(0, Math.round(-q.y)));
  return sharp(entrada, { failOn: 'none' })
    .rotate() // aplica a orientação EXIF
    .resize(rw, rh, { fit: 'fill' })
    .extract({ left, top, width: W, height: H });
}

/**
 * @param {string|Buffer} entrada  foto original
 * @param {object} dados           JSON do cartão
 * @param {object} loja            padrões da loja (ver renderizarCartao)
 * @returns {Promise<Buffer>} JPG
 */
export async function renderizarFoto(entrada, dados, loja = {}) {
  const d = normalizarCartao(dados, loja);
  const [{ png }, foto] = await Promise.all([renderizarCartao(dados, loja), enquadrarFoto(entrada, d)]);
  // Achata a foto antes de compor (extract + composite no mesmo pipeline nem sempre respeitam a ordem).
  const { data, info } = await foto.flatten({ background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true });
  const jpg = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
    .composite([{ input: png, left: 0, top: 0 }])
    .toColourspace('srgb')
    .withIccProfile('srgb')
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toBuffer();
  if (jpg.length > TAMANHO_MAX_IMAGEM) throw new Error('A imagem final passou de 8 MB.');
  return jpg;
}
