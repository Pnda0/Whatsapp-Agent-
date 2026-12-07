// Fila de posts.
//   na_fila ──render+envio──▶ agendado (Zernio guarda o horário) ──▶ publicado
//                         └─▶ processando (publicando agora) ───────▶ publicado | erro
// Erros temporários voltam para na_fila com espera crescente; erros de conta/permissão viram "erro".
import path from 'node:path';
import { ErroPublicacao } from '../publish/zernio.js';
import { ErroVideo } from '../render/video.js';
import { formatarLocal } from '../lib/tempo.js';

const MAX_TENTATIVAS = 5;
const ESPERAS_MIN = [1, 5, 15, 30]; // minutos entre tentativas
const SYNC_MS = 15_000; // intervalo entre consultas de status ao publicador
const TRAVADO_MS = 10 * 60_000;
const LIMPEZA_MS = 60 * 60_000;

export function criarWorker({
  posts,
  stores,
  armazenamento,
  publicador, // () => Publicador
  renderizarFoto,
  renderizarVideo,
  raiz, // raiz do projeto (para achar assets/stores/<slug>/logo.png)
  limiteDiario = 95,
  timezone = 'America/Maceio',
  agora = () => Date.now(),
  log = { info() {}, warn() {}, error() {} },
  intervaloMs = 5_000,
}) {
  const iso = (ms = agora()) => new Date(ms).toISOString();

  function padroesDaLoja(loja) {
    return {
      nome: loja.nome,
      logoPath: loja.logo_path ? path.resolve(raiz, loja.logo_path) : null,
      acc: loja.cor_destaque_padrao,
      pag: loja.pagamento_padrao,
      cta: loja.cta_padrao,
    };
  }

  async function renderizar(post, loja) {
    if (post.arquivo_final && armazenamento.existe(post.arquivo_final)) {
      return { relativo: post.arquivo_final, buffer: armazenamento.ler(post.arquivo_final) };
    }
    const original = armazenamento.absoluto(post.arquivo_original);
    const padroes = padroesDaLoja(loja);
    if (post.tipo_midia === 'video') {
      const relativo = armazenamento.novoCaminho({ loja: loja.slug, ext: 'mp4' });
      await renderizarVideo(original, armazenamento.absoluto(relativo), post.dados_cartao, padroes);
      return { relativo, buffer: armazenamento.ler(relativo) };
    }
    const buffer = await renderizarFoto(original, post.dados_cartao, padroes);
    const relativo = armazenamento.salvar(buffer, { loja: loja.slug, ext: 'jpg', prefixo: 'final' });
    return { relativo, buffer };
  }

  function falhou(post, de, erro, extra = {}) {
    const temporario = erro instanceof ErroPublicacao ? !erro.permanente : !(erro instanceof ErroVideo) && !erro.midiaInvalida;
    const tentativas = post.tentativas + 1;
    const msg = erro instanceof ErroPublicacao || erro instanceof ErroVideo ? erro.message : `Erro inesperado: ${erro.message}`;
    if (temporario && tentativas < MAX_TENTATIVAS) {
      const espera = ESPERAS_MIN[Math.min(tentativas - 1, ESPERAS_MIN.length - 1)] * 60_000;
      log.warn('post: falha temporária, vai repetir', { post: post.id, tentativas, erro: msg });
      posts.mudarStatus(post.id, de, 'na_fila', {
        ...extra,
        tentativas,
        proximo_retry_em: iso(agora() + espera),
        erro_msg: `${msg} Nova tentativa às ${formatarLocal(iso(agora() + espera), timezone).split(' ')[1]}.`,
      });
      return;
    }
    log.error('post: erro', { post: post.id, tentativas, erro: msg });
    posts.mudarStatus(post.id, de, 'erro', { ...extra, tentativas, proximo_retry_em: null, erro_msg: msg });
  }

  function aplicarResumo(post, de, resumo, extra = {}) {
    if (resumo.status === 'publicado') {
      log.info('post: publicado', { post: post.id, igMediaId: resumo.igMediaId });
      return posts.mudarStatus(post.id, de, 'publicado', {
        ...extra,
        ig_media_id: resumo.igMediaId ?? null,
        publicado_em: resumo.publicadoEm ?? iso(),
        erro_msg: null,
        proximo_retry_em: null,
      });
    }
    if (resumo.status === 'erro') {
      return posts.mudarStatus(post.id, de, 'erro', { ...extra, erro_msg: resumo.erro, proximo_retry_em: null });
    }
    const para = resumo.status === 'agendado' ? 'agendado' : 'processando';
    return posts.mudarStatus(post.id, de, para, { ...extra, erro_msg: null, proximo_retry_em: iso(agora() + SYNC_MS) });
  }

  async function processar(post) {
    if (!posts.mudarStatus(post.id, 'na_fila', 'processando')) return; // outro worker pegou
    const loja = stores.porId(post.store_id);
    try {
      if (!loja?.ativo) throw new ErroPublicacao('A loja está desativada.');
      if (!loja.publicador) throw new ErroPublicacao('Esta loja ainda não tem um Instagram conectado.');

      const agoraMs = agora();
      const futuro = post.agendado_para && Date.parse(post.agendado_para) > agoraMs + 60_000;
      const alvo = futuro ? post.agendado_para : iso(agoraMs);
      const usados = posts.contarNaJanela(post.store_id, alvo, post.id);
      if (usados >= limiteDiario) {
        const espera = iso(agoraMs + 60 * 60_000);
        log.warn('post: limite diário', { post: post.id, usados });
        posts.mudarStatus(post.id, 'processando', 'na_fila', {
          proximo_retry_em: espera,
          erro_msg: `A loja chegou a ${usados} stories em 24 h (limite ${limiteDiario}). Nova tentativa às ${formatarLocal(espera, timezone).split(' ')[1]}.`,
        });
        return;
      }

      let final;
      try {
        final = await renderizar(post, loja);
      } catch (e) {
        if (!(e instanceof ErroVideo)) e.midiaInvalida = true;
        throw e instanceof ErroVideo ? e : new ErroVideo(`Não consegui processar a mídia: ${e.message}`);
      }

      const r = await publicador().enviarStory({
        loja,
        buffer: final.buffer,
        tipoMidia: post.tipo_midia,
        agendadoPara: futuro ? post.agendado_para : null,
        chave: `post-${post.id}-t${post.tentativas}`,
      });
      aplicarResumo(post, 'processando', r.resumo, {
        arquivo_final: final.relativo,
        url_publica: r.urlPublica,
        provider_post_id: r.providerPostId,
      });
    } catch (e) {
      falhou(post, 'processando', e);
    }
  }

  async function sincronizar(post) {
    const loja = stores.porId(post.store_id);
    try {
      const resumo = await publicador().consultar(loja, post.provider_post_id);
      // Agendado cujo horário passou: continua "agendado" até o publicador mudar.
      aplicarResumo(post, post.status, resumo);
    } catch (e) {
      if (e instanceof ErroPublicacao && e.permanente) {
        posts.mudarStatus(post.id, post.status, 'erro', { erro_msg: e.message, proximo_retry_em: null });
      } else {
        log.warn('post: falha ao consultar status', { post: post.id, erro: e.message });
        posts.mudarStatus(post.id, post.status, post.status, { proximo_retry_em: iso(agora() + 60_000) });
      }
    }
  }

  let ultimaLimpeza = 0;
  function limpar() {
    const protegidos = posts.arquivosProtegidos(iso(agora() - 48 * 3600_000));
    const n = armazenamento.limpar({ horas: 48, protegidos, agora: agora() });
    if (n) log.info('limpeza: arquivos apagados', { n });
    return n;
  }

  let rodando = false;
  async function ciclo() {
    if (rodando) return;
    rodando = true;
    try {
      const destravados = posts.destravar(iso(agora() - TRAVADO_MS));
      if (destravados) log.warn('fila: posts destravados', { n: destravados });
      for (const p of posts.prontosParaProcessar(iso())) await processar(p);
      for (const p of posts.paraSincronizar(iso())) await sincronizar(p);
      if (agora() - ultimaLimpeza > LIMPEZA_MS) {
        ultimaLimpeza = agora();
        limpar();
      }
    } catch (e) {
      log.error('fila: erro no ciclo', { erro: e });
    } finally {
      rodando = false;
    }
  }

  let timer;
  return {
    ciclo,
    limpar,
    iniciar() {
      timer ??= setInterval(ciclo, intervaloMs);
      timer.unref?.();
      setImmediate(ciclo);
    },
    parar() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}
