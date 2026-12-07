// Interface de publicação. O worker só conhece estes métodos; hoje a implementação é o Zernio.
// Para publicar direto pela Graph API da Meta, crie src/publish/meta.js com a mesma forma
// e escolha pelo campo stores.publicador.
import { config } from '../config/index.js';
import { criarClienteZernio, resumirPost, ErroPublicacao } from './zernio.js';

export { ErroPublicacao };

/**
 * @typedef {object} Publicador
 * @property {(p: {loja, buffer, tipoMidia, agendadoPara: string|null, chave: string}) => Promise<{providerPostId, urlPublica, resumo}>} enviarStory
 * @property {(loja, providerPostId) => Promise<{status, erro?, permanente?, igMediaId?, url?, publicadoEm?}>} consultar
 * @property {(providerPostId) => Promise<void>} cancelar
 * @property {(loja, providerPostId) => Promise<object>} tentarDeNovo
 */

/** @returns {Publicador} */
export function criarPublicadorZernio({ apiKey, timezone, cliente = criarClienteZernio({ apiKey }) }) {
  const contaDa = (loja) => {
    if (!loja.zernio_account_id) {
      throw new ErroPublicacao('Esta loja ainda não tem um Instagram conectado.', { permanente: true });
    }
    return loja.zernio_account_id;
  };

  return {
    async enviarStory({ loja, buffer, tipoMidia, agendadoPara, chave }) {
      const accountId = contaDa(loja);
      const video = tipoMidia === 'video';
      const urlPublica = await cliente.enviarMidia(buffer, {
        nomeArquivo: `story-${loja.slug}-${Date.now()}.${video ? 'mp4' : 'jpg'}`,
        contentType: video ? 'video/mp4' : 'image/jpeg',
      });
      const post = await cliente.criarStory({ accountId, mediaUrl: urlPublica, tipoMidia, agendadoPara, timezone, idempotencyKey: chave });
      return { providerPostId: post._id, urlPublica, resumo: resumirPost(post, accountId) };
    },

    async consultar(loja, providerPostId) {
      return resumirPost(await cliente.obterPost(providerPostId), loja.zernio_account_id);
    },

    async cancelar(providerPostId) {
      await cliente.excluirPost(providerPostId);
    },

    async tentarDeNovo(loja, providerPostId) {
      return resumirPost(await cliente.tentarDeNovo(providerPostId), loja.zernio_account_id);
    },
  };
}

let instancia;
export function publicador() {
  const cfg = config();
  if (!cfg.zernioApiKey) throw new ErroPublicacao('ZERNIO_API_KEY não configurada no servidor.', { permanente: true });
  instancia ??= criarPublicadorZernio({ apiKey: cfg.zernioApiKey, timezone: cfg.timezone });
  return instancia;
}
