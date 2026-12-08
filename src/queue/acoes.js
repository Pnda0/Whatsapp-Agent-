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

const cartaoPreenchido = (d) => Boolean(d && (String(d.nome ?? '').trim() || String(d.preco ?? '').trim() || d.cores?.length || d.tams?.length));

export function criarAcoes({
  posts,
  stores,
  armazenamento,
  publicador,
  gerarDerivados = null,
  impressaoDigital = null, // (caminho) => hash; usado para posts antigos sem impressão digital
  distanciaFotos = null,
  mesmaFotoAte = 8,
  log = null,
  agora = () => Date.now(),
}) {
  function validarHorario(agendadoPara) {
    if (!agendadoPara) return;
    const t = Date.parse(agendadoPara);
    if (Number.isNaN(t)) throw new ErroAcao('Data do agendamento inválida.');
    if (t < agora() - 60_000) throw new ErroAcao('O horário do agendamento já passou.');
    if (t > agora() + 60 * 24 * 3600_000) throw new ErroAcao('Dá para agendar até 60 dias à frente.');
  }

  const derivados = (rel) => [`${rel}.thumb.jpg`, `${rel}.prev.jpg`];

  return {
    /**
     * Cria um post a partir de um arquivo já recebido (Buffer ou caminho temporário).
     * status 'na_fila' publica (agora ou no horário); 'rascunho' entra na fila de fotos da página.
     */
    criar({ storeId, origem, nomeArquivo, dadosCartao = {}, agendadoPara = null, status = 'na_fila' }) {
      const loja = stores.porId(storeId);
      if (!loja) throw new ErroAcao('Loja não encontrada.', 404);
      const { ext, tipo } = tipoPelaExtensao(nomeArquivo);
      if (!tipo) throw new ErroAcao(`${nomeArquivo}: formato não suportado. Envie foto (JPG, PNG) ou vídeo (MP4, MOV).`);
      if (status !== 'rascunho') validarHorario(agendadoPara);
      const arquivoOriginal = armazenamento.salvar(origem, { loja: loja.slug, ext });
      return posts.criar({ storeId, tipoMidia: tipo, arquivoOriginal, dadosCartao, status, agendadoPara: status === 'rascunho' ? null : agendadoPara });
    },

    /** Recebe uma foto/vídeo do envio em lote: vira rascunho com miniatura e prévia. */
    async receber({ storeId, origem, nomeArquivo }) {
      const post = this.criar({ storeId, origem, nomeArquivo, status: 'rascunho' });
      let hash = null;
      if (gerarDerivados) {
        try {
          hash = (await gerarDerivados(armazenamento.absoluto(post.arquivo_original), post.tipo_midia))?.hash ?? null;
        } catch (e) {
          // Sem miniatura a página usa o original; não impede o envio.
          log?.warn('não gerei a miniatura', { post: post.id, erro: e.message });
        }
      }
      if (hash) {
        posts.salvarFotoHash(post.id, hash);
        const anterior = await this.fotoIgual(storeId, post.id, hash);
        if (anterior) {
          // Mesma foto de um story anterior: o cartão já vem preenchido (a funcionária confere).
          posts.salvarCartao(storeId, post.id, anterior.dados_cartao);
          posts.marcarCopiado(post.id, anterior.id);
          log?.info('foto repetida: cartão copiado', { post: post.id, de: anterior.id });
        }
      }
      return posts.porId(storeId, post.id);
    },

    /** O post mais recente da loja com a mesma foto e cartão preenchido, ou null. */
    async fotoIgual(storeId, excetoId, hash) {
      if (!distanciaFotos) return null;
      if (impressaoDigital) {
        // Posts de antes desta função: calcula a impressão digital uma vez, pela prévia.
        for (const p of posts.semFotoHash(storeId)) {
          if (p.id === excetoId) continue;
          const prev = `${p.arquivo_original}.prev.jpg`;
          const arq = armazenamento.existe(prev) ? prev : p.tipo_midia === 'image' && armazenamento.existe(p.arquivo_original) ? p.arquivo_original : null;
          let h = '';
          try {
            if (arq) h = await impressaoDigital(armazenamento.absoluto(arq));
          } catch {
            /* arquivo ilegível: marca como tentado */
          }
          posts.salvarFotoHash(p.id, h);
        }
      }
      return (
        posts
          .comFotoHash(storeId, excetoId)
          .find((p) => p.foto_hash && cartaoPreenchido(p.dados_cartao) && distanciaFotos(p.foto_hash, hash) <= mesmaFotoAte) ?? null
      );
    },

    salvarCartao(storeId, id, dadosCartao) {
      if (!posts.salvarCartao(storeId, id, dadosCartao)) throw new ErroAcao('Este item já foi enviado ou removido.', 409);
      return posts.porId(storeId, id);
    },

    /** Rascunho → fila de publicação (agora ou agendado). */
    publicar(storeId, id, { dadosCartao, agendadoPara = null }) {
      const post = posts.porId(storeId, id);
      if (!post) throw new ErroAcao('Post não encontrado.', 404);
      if (post.status !== 'rascunho') throw new ErroAcao('Este story já foi enviado.', 409);
      validarHorario(agendadoPara);
      if (!posts.enfileirar(storeId, id, dadosCartao, agendadoPara)) throw new ErroAcao('Este story já foi enviado.', 409);
      return posts.porId(storeId, id);
    },

    /** Tira um rascunho da fila de fotos e apaga os arquivos. */
    descartar(storeId, id) {
      const post = posts.excluirRascunho(storeId, id);
      if (!post) throw new ErroAcao('Item não encontrado.', 404);
      for (const rel of [post.arquivo_original, ...derivados(post.arquivo_original)]) armazenamento.remover(rel);
      return post;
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
