// Ações sobre posts pedidas pela funcionária (cancelar, tentar de novo, criar).
import { ErroPublicacao } from '../publish/zernio.js';

export class ErroAcao extends Error {
  constructor(msg, status = 400) {
    super(msg);
    this.status = status;
    this.publicMessage = msg;
  }
}

const TIPOS = { jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', mp4: 'video', mov: 'video', m4v: 'video', webm: 'video' };

export function tipoPelaExtensao(nome) {
  const ext = String(nome).split('.').pop().toLowerCase();
  return { ext, tipo: TIPOS[ext] ?? null };
}

export function criarAcoes({ posts, stores, armazenamento, publicador, agora = () => Date.now() }) {
  return {
    /** Cria um post na fila a partir de um arquivo já recebido (Buffer ou caminho temporário). */
    criar({ storeId, origem, nomeArquivo, dadosCartao, agendadoPara = null }) {
      const loja = stores.porId(storeId);
      if (!loja) throw new ErroAcao('Loja não encontrada.', 404);
      const { ext, tipo } = tipoPelaExtensao(nomeArquivo);
      if (!tipo) throw new ErroAcao('Formato não suportado. Envie foto (JPG, PNG) ou vídeo (MP4, MOV).');
      if (agendadoPara && Date.parse(agendadoPara) < agora() - 60_000) {
        throw new ErroAcao('O horário do agendamento já passou.');
      }
      if (agendadoPara && Date.parse(agendadoPara) > agora() + 60 * 24 * 3600_000) {
        throw new ErroAcao('Dá para agendar até 60 dias à frente.');
      }
      const arquivoOriginal = armazenamento.salvar(origem, { loja: loja.slug, ext });
      return posts.criar({ storeId, tipoMidia: tipo, arquivoOriginal, dadosCartao, status: 'na_fila', agendadoPara });
    },

    async cancelar(storeId, id) {
      const post = posts.porId(storeId, id);
      if (!post) throw new ErroAcao('Post não encontrado.', 404);
      if (post.status === 'na_fila') {
        if (!posts.mudarStatus(id, 'na_fila', 'cancelado')) throw new ErroAcao('O post começou a ser processado. Tente de novo em instantes.', 409);
        return posts.porId(storeId, id);
      }
      if (post.status === 'agendado') {
        if (Date.parse(post.agendado_para) <= agora() + 60_000) {
          throw new ErroAcao('Falta menos de 1 minuto para o horário; não dá mais para cancelar.', 409);
        }
        await publicador().cancelar(post.provider_post_id);
        posts.mudarStatus(id, 'agendado', 'cancelado', { proximo_retry_em: null });
        return posts.porId(storeId, id);
      }
      throw new ErroAcao('Só dá para cancelar posts na fila ou agendados.', 409);
    },

    async tentarDeNovo(storeId, id) {
      const post = posts.porId(storeId, id);
      if (!post) throw new ErroAcao('Post não encontrado.', 404);
      if (post.status !== 'erro') throw new ErroAcao('Só dá para tentar de novo posts com erro.', 409);
      const loja = stores.porId(storeId);

      if (post.provider_post_id) {
        try {
          const resumo = await publicador().tentarDeNovo(loja, post.provider_post_id);
          const para = resumo.status === 'publicado' ? 'publicado' : resumo.status === 'erro' ? 'erro' : 'processando';
          posts.mudarStatus(id, 'erro', para, {
            erro_msg: resumo.erro ?? null,
            ig_media_id: resumo.igMediaId ?? null,
            publicado_em: para === 'publicado' ? (resumo.publicadoEm ?? new Date(agora()).toISOString()) : null,
            proximo_retry_em: para === 'processando' ? new Date(agora() + 15_000).toISOString() : null,
          });
          return posts.porId(storeId, id);
        } catch (e) {
          // O publicador não aceita retry deste post (ex.: removido): manda de novo do zero.
          if (!(e instanceof ErroPublicacao) || !e.permanente || ![400, 404, 409, 422].includes(e.status)) throw e;
        }
      }
      posts.mudarStatus(id, 'erro', 'na_fila', { tentativas: 0, erro_msg: null, proximo_retry_em: null, provider_post_id: null });
      return posts.porId(storeId, id);
    },
  };
}
