// Robô de respostas do Direct. A cada 30 s consulta a caixa de entrada no Zernio (sem webhook,
// então não precisa de endereço público) e, para cada mensagem nova de cliente que responde
// a um story nosso, decide se responde com os dados do cartão.
//
// Regras (na ordem):
//   1. Só mensagens recebidas na última hora (ligar o robô não responde conversa antiga).
//   2. Cada mensagem é analisada uma vez só (tabela direct_mensagens).
//   3. Precisa ser resposta a um story publicado por este sistema (storyReply.storyId = ig_media_id).
//      Mensagem logo depois de uma resposta a story (até 30 min) usa o mesmo story.
//   4. Se alguém da loja já escreveu na conversa depois do story, o robô fica quieto.
//   5. No máximo 3 respostas do robô por conversa em 24 h.
//   6. Se não entender a pergunta ou o cartão não tiver a informação, não responde.
// Modo da loja: desligado | ensaio (só registra o que responderia) | ligado (envia).
import crypto from 'node:crypto';
import { responder } from './entender.js';

const MIN = 60_000;

const textoDe = (m) => String(m.message ?? m.text ?? '').trim();
const quando = (m) => Date.parse(m.createdAt || m.sentAt || 0) || 0;
const normal = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function criarRoboDirect({
  stores,
  posts,
  direct,
  zernio,
  log = { info() {}, warn() {}, error() {} },
  agora = () => Date.now(),
  intervaloMs = 30_000,
  janelaMs = 60 * MIN,
  contextoMs = 30 * MIN,
  maxPorConversa = 3,
}) {
  const vistoAte = new Map(); // loja → horário da última rodada

  async function processarConversa(loja, conversa, mensagens) {
    const msgs = [...mensagens].sort((a, b) => quando(a) - quando(b));
    const limite = agora() - janelaMs;

    for (const [i, m] of msgs.entries()) {
      if (m.direction !== 'incoming' || quando(m) < limite) continue;
      if (direct.jaAnalisada(loja.id, m.id)) continue;

      const base = {
        storeId: loja.id,
        mensagemId: m.id,
        conversaId: conversa.id,
        cliente: conversa.participantUsername || m.senderName || null,
        texto: textoDe(m),
        recebidaEm: new Date(quando(m)).toISOString(),
      };
      const semResposta = (motivo, extra = {}) => direct.registrar({ ...base, ...extra, decisao: 'sem_resposta', motivo });

      // Qual story? A própria mensagem, ou uma resposta a story logo antes na mesma conversa.
      let origem = m.storyReply?.storyId ? m : null;
      for (let j = i - 1; !origem && j >= 0; j--) {
        const ant = msgs[j];
        if (quando(m) - quando(ant) > contextoMs) break;
        if (ant.direction === 'incoming' && ant.storyReply?.storyId) origem = ant;
      }
      if (!base.texto) {
        semResposta('mensagem sem texto (figurinha, foto ou reação)');
        continue;
      }
      if (!origem) {
        semResposta('não é resposta a um story');
        continue;
      }
      const post = posts.porIgMediaId(loja.id, origem.storyReply.storyId);
      if (!post) {
        semResposta('story não foi publicado por este sistema');
        continue;
      }

      const enviadasPeloRobo = direct.respostasEnviadas(loja.id, conversa.id, new Date(agora() - 24 * 60 * MIN).toISOString()).map(normal);
      const humano = msgs.some((o) => o.direction === 'outgoing' && quando(o) >= quando(origem) && !enviadasPeloRobo.includes(normal(textoDe(o))));
      if (humano) {
        semResposta('a equipe já está respondendo esta conversa', { postId: post.id });
        continue;
      }
      if (enviadasPeloRobo.length >= maxPorConversa) {
        semResposta(`limite de ${maxPorConversa} respostas automáticas nesta conversa`, { postId: post.id });
        continue;
      }

      const { texto: resposta, motivo } = responder(base.texto, post.dados_cartao);
      if (!resposta) {
        semResposta(motivo, { postId: post.id });
        continue;
      }

      if (loja.resposta_auto !== 'ligado') {
        direct.registrar({ ...base, postId: post.id, decisao: 'ensaio', resposta });
        log.info('direct: ensaio', { loja: loja.slug, post: post.id, pergunta: base.texto, resposta });
        continue;
      }

      const id = direct.registrar({ ...base, postId: post.id, decisao: 'enviando', resposta });
      if (!id) continue;
      try {
        await zernio.enviarMensagem({
          conversaId: conversa.id,
          accountId: loja.zernio_account_id,
          texto: resposta,
          idempotencyKey: crypto.createHash('sha256').update(`${loja.id}:${m.id}`).digest('hex'),
        });
        direct.mudarDecisao(id, 'respondida');
        log.info('direct: respondida', { loja: loja.slug, post: post.id, pergunta: base.texto, resposta });
      } catch (e) {
        direct.mudarDecisao(id, 'erro', e.message);
        log.warn('direct: falha ao enviar', { loja: loja.slug, erro: e.message });
      }
    }
  }

  async function processarLoja(loja) {
    const inicio = agora();
    const desde = (vistoAte.get(loja.id) ?? inicio - janelaMs) - 2 * MIN; // folga para relógios diferentes
    const conversas = await zernio.listarConversas(loja.zernio_account_id);
    for (const c of conversas) {
      const atualizada = Math.max(Date.parse(c.updatedTime || 0) || 0, Date.parse(c.updatedAt || 0) || 0);
      if (atualizada < desde) continue;
      try {
        const mensagens = await zernio.listarMensagens(c.id, loja.zernio_account_id);
        await processarConversa(loja, c, mensagens);
      } catch (e) {
        log.warn('direct: falha na conversa', { loja: loja.slug, erro: e.message });
      }
    }
    vistoAte.set(loja.id, inicio);
  }

  async function rodada() {
    const lojas = stores.listar().filter((l) => l.ativo !== 0 && l.resposta_auto && l.resposta_auto !== 'desligado' && l.zernio_account_id);
    for (const loja of lojas) {
      try {
        await processarLoja(loja);
      } catch (e) {
        log.warn('direct: falha ao ler a caixa de entrada', { loja: loja.slug, erro: e.message });
      }
    }
  }

  let timer = null;
  let rodando = false;
  return {
    rodada,
    iniciar() {
      timer = setInterval(async () => {
        if (rodando) return;
        rodando = true;
        try {
          await rodada();
        } finally {
          rodando = false;
        }
      }, intervaloMs);
      timer.unref?.();
    },
    parar() {
      clearInterval(timer);
    },
  };
}
