// Cliente da API do Zernio (https://docs.zernio.com).
// - loga cada chamada sem a chave
// - retry com backoff para 429/5xx/rede; erros de conta/permissão não repetem
// - mensagens de erro em português para a página da funcionária
import crypto from 'node:crypto';
import { log } from '../lib/logger.js';

const BASE = 'https://zernio.com/api/v1';
const TENTATIVAS = 4;

export class ErroPublicacao extends Error {
  /**
   * @param {string} mensagem   texto em português para a funcionária
   * @param {object} opts       { permanente, status, codigo, detalhe }
   */
  constructor(mensagem, { permanente = true, status, codigo, detalhe } = {}) {
    super(mensagem);
    this.name = 'ErroPublicacao';
    this.permanente = permanente;
    this.status = status;
    this.codigo = codigo;
    this.detalhe = detalhe;
  }
}

/** Traduz erro do Zernio (HTTP ou por plataforma) para português. */
export function traduzirErro({ status, codigo, categoria, mensagem }) {
  const c = String(codigo || '').toLowerCase();
  const cat = String(categoria || '').toLowerCase();
  const det = mensagem ? ` Detalhe: ${mensagem}` : '';

  if (status === 401) return { texto: 'Chave do Zernio inválida. Confira ZERNIO_API_KEY no .env.', permanente: true };
  if (status === 402) return { texto: 'Sem saldo no Zernio para publicar.', permanente: true };
  if (c === 'account_disconnected' || cat === 'auth_expired') {
    return { texto: 'A conta do Instagram foi desconectada ou a autorização venceu. Reconecte a conta da loja.', permanente: true };
  }
  if (c === 'account_not_found') return { texto: 'A conta do Instagram desta loja não foi encontrada no Zernio.', permanente: true };
  if (c === 'account_not_enabled_for_posting' || c === 'profile_over_limit') {
    return { texto: 'Esta conta não está liberada para publicar no Zernio (limite do plano?).', permanente: true };
  }
  if (c === 'account_restricted' || cat === 'account_issue' || cat === 'user_abuse') {
    return { texto: `O Instagram restringiu esta conta.${det}`, permanente: true };
  }
  if (c === 'duplicate_content') return { texto: 'Este mesmo story já foi enviado nas últimas 24 horas.', permanente: true };
  if (cat === 'user_content' || cat === 'platform_rejected') {
    return { texto: `O Instagram recusou a mídia.${det}`, permanente: true };
  }
  if (cat === 'quota_exhausted' || cat === 'platform_rate_limit') {
    return { texto: 'A conta atingiu o limite de publicações do Instagram. Tente mais tarde.', permanente: false };
  }
  if (status === 429) return { texto: 'Muitas publicações em pouco tempo. Vou tentar de novo.', permanente: false };
  if (status >= 500 || cat === 'platform_error' || cat === 'system_error') {
    return { texto: `Instabilidade no Instagram/Zernio. Vou tentar de novo.${det}`, permanente: false };
  }
  if (status === 400 || status === 403 || status === 404 || status === 422) {
    return { texto: `Pedido recusado pelo Zernio.${det}`, permanente: true };
  }
  return { texto: `Erro ao publicar.${det}`, permanente: false };
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

export function criarClienteZernio({ apiKey, fetchImpl = fetch, base = BASE } = {}) {
  if (!apiKey) throw new Error('ZERNIO_API_KEY não definida.');

  async function chamar(metodo, caminho, { corpo, idempotencyKey } = {}) {
    for (let tentativa = 1; ; tentativa++) {
      const inicio = Date.now();
      let res;
      try {
        res = await fetchImpl(base + caminho, {
          method: metodo,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            ...(corpo ? { 'Content-Type': 'application/json' } : {}),
            ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
          },
          body: corpo ? JSON.stringify(corpo) : undefined,
          signal: AbortSignal.timeout(60_000),
        });
      } catch (e) {
        log.warn('zernio: falha de rede', { metodo, caminho, tentativa, erro: e.message });
        if (tentativa >= TENTATIVAS) throw new ErroPublicacao('Sem conexão com o Zernio. Vou tentar de novo.', { permanente: false });
        await esperar(backoff(tentativa));
        continue;
      }

      const texto = await res.text();
      let json = {};
      try {
        json = texto ? JSON.parse(texto) : {};
      } catch {
        json = { error: texto.slice(0, 300) };
      }
      log.info('zernio', { metodo, caminho, status: res.status, ms: Date.now() - inicio, tentativa });

      if (res.ok) return { status: res.status, json };

      const { texto: msg, permanente } = traduzirErro({ status: res.status, codigo: json.code, mensagem: json.error });
      const repetivel = res.status === 429 || res.status >= 500 || json.code === 'idempotency_conflict';
      if (repetivel && tentativa < TENTATIVAS) {
        const retryAfter = Number(res.headers.get('retry-after')) || json.details?.retryAfterSeconds;
        const ms = retryAfter ? retryAfter * 1000 : backoff(tentativa);
        log.warn('zernio: vou repetir', { caminho, status: res.status, esperaMs: ms });
        await esperar(ms);
        continue;
      }
      throw new ErroPublicacao(msg, { permanente, status: res.status, codigo: json.code, detalhe: json.error });
    }
  }

  return {
    chamar,

    /** Envia um arquivo (presign + PUT) e devolve a URL pública do Zernio. */
    async enviarMidia(buffer, { nomeArquivo, contentType }) {
      const { json } = await chamar('POST', '/media/presign', {
        corpo: { filename: nomeArquivo, contentType, size: buffer.length },
      });
      const inicio = Date.now();
      const put = await fetchImpl(json.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: buffer,
        signal: AbortSignal.timeout(300_000),
      });
      log.info('zernio: upload', { status: put.status, bytes: buffer.length, ms: Date.now() - inicio });
      if (!put.ok) throw new ErroPublicacao(`Falha ao enviar a mídia (HTTP ${put.status}).`, { permanente: false, status: put.status });
      return json.publicUrl;
    },

    /**
     * Cria um story. Sem `agendadoPara`, publica na hora.
     * @returns {Promise<object>} o post do Zernio (com _id, status, platforms[])
     */
    async criarStory({ accountId, mediaUrl, tipoMidia, agendadoPara = null, timezone = 'America/Maceio', idempotencyKey = crypto.randomUUID() }) {
      const corpo = {
        mediaItems: [{ url: mediaUrl, type: tipoMidia }],
        platforms: [{ platform: 'instagram', accountId, platformSpecificData: { contentType: 'story' } }],
        timezone,
        ...(agendadoPara ? { scheduledFor: agendadoPara } : { publishNow: true }),
      };
      const { json } = await chamar('POST', '/posts', { corpo, idempotencyKey });
      // 207 = criado, mas a publicação imediata falhou: o resumo abaixo mostra o erro.
      return json.post;
    },

    async obterPost(postId) {
      const { json } = await chamar('GET', `/posts/${encodeURIComponent(postId)}`);
      return json.post;
    },

    async excluirPost(postId) {
      await chamar('DELETE', `/posts/${encodeURIComponent(postId)}`);
    },

    async tentarDeNovo(postId) {
      const { json } = await chamar('POST', `/posts/${encodeURIComponent(postId)}/retry`);
      return json.post;
    },

    // --- Direct (caixa de entrada) ---------------------------------------------------

    /** Conversas mais recentes do Direct da conta. */
    async listarConversas(accountId, { limite = 20 } = {}) {
      const q = new URLSearchParams({ accountId, platform: 'instagram', limit: String(limite) });
      const { json } = await chamar('GET', `/inbox/conversations?${q}`);
      return json.data || json.conversations || [];
    },

    /** Últimas mensagens de uma conversa (campos: id, message, direction, createdAt, storyReply.storyId...). */
    async listarMensagens(conversaId, accountId, { limite = 20 } = {}) {
      const q = new URLSearchParams({ accountId, limit: String(limite) });
      const { json } = await chamar('GET', `/inbox/conversations/${encodeURIComponent(conversaId)}/messages?${q}`);
      return json.messages || json.data || [];
    },

    /** Envia uma mensagem na conversa. A mesma idempotencyKey nunca envia duas vezes. */
    async enviarMensagem({ conversaId, accountId, texto, idempotencyKey }) {
      const { json } = await chamar('POST', `/inbox/conversations/${encodeURIComponent(conversaId)}/messages`, {
        corpo: { accountId, message: texto },
        idempotencyKey,
      });
      return json;
    },

    async obterConta(accountId) {
      const { json } = await chamar('GET', '/accounts');
      const contas = json.accounts || json;
      return contas.find((c) => c._id === accountId) ?? null;
    },
  };
}

function backoff(tentativa) {
  return Math.min(30_000, 2_000 * 2 ** (tentativa - 1)) + Math.floor(Math.random() * 500);
}

/**
 * Resume um post do Zernio para o nosso status.
 * @returns {{ status: 'agendado'|'processando'|'publicado'|'erro', erro?: string, permanente?: boolean, igMediaId?: string, url?: string }}
 */
export function resumirPost(post, accountId) {
  const alvo = post?.platforms?.find((p) => p.platform === 'instagram' && (!accountId || idConta(p.accountId) === accountId)) ?? post?.platforms?.[0];
  const st = alvo?.status || post?.status;
  if (st === 'published') {
    return { status: 'publicado', igMediaId: alvo?.platformPostId, url: alvo?.platformPostUrl, publicadoEm: alvo?.publishedAt };
  }
  if (st === 'failed' || post?.status === 'failed' || st === 'cancelled') {
    const { texto, permanente } = traduzirErro({ categoria: alvo?.errorCategory, mensagem: alvo?.errorMessage || post?.error });
    return { status: 'erro', erro: texto, permanente };
  }
  if (post?.status === 'scheduled' && st === 'pending') return { status: 'agendado' };
  return { status: 'processando' };
}

const idConta = (v) => (v && typeof v === 'object' ? v._id : v);

/** Confere se a conta conectada é comercial (Business). */
export function validarContaBusiness(conta) {
  if (!conta) return { ok: false, erro: 'Conta do Instagram não encontrada no Zernio.' };
  if (conta.platform !== 'instagram') return { ok: false, erro: 'A conta conectada não é do Instagram.' };
  if (conta.isActive === false || (conta.platformStatus && conta.platformStatus !== 'active')) {
    return { ok: false, erro: 'A conta do Instagram está desconectada. Reconecte a conta da loja.' };
  }
  const tipo = conta.metadata?.profileData?.extraData?.accountType;
  if (tipo && tipo !== 'BUSINESS') {
    return { ok: false, erro: `A conta @${conta.username} é do tipo ${tipo}. Só contas Comerciais (Empresa) publicam stories pela API: no Instagram, vá em Configurações → Tipo de conta e mude para Empresa.`, tipo };
  }
  return { ok: true, tipo };
}
