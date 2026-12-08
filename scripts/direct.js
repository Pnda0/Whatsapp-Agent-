// Respostas automáticas no Direct.
//   npm run direct -- modo <slug> <desligado|ensaio|ligado>   liga/desliga (ensaio = só registra, não envia)
//   npm run direct -- rodar <slug>                            roda uma vez agora e mostra as decisões
//   npm run direct -- historico <slug> [n]                    últimas mensagens analisadas
//   npm run direct -- testar <postId> "tem G?"                o que o robô responderia (não usa o Instagram)
import { config } from '../src/config/index.js';
import { abrirBanco } from '../src/db/index.js';
import { storesRepo } from '../src/db/repos/stores.js';
import { postsRepo } from '../src/db/repos/posts.js';
import { directRepo } from '../src/db/repos/direct.js';
import { criarClienteZernio } from '../src/publish/zernio.js';
import { criarRoboDirect } from '../src/direct/robo.js';
import { entenderPergunta, montarResposta } from '../src/direct/entender.js';
import { formatarLocal } from '../src/lib/tempo.js';

const cfg = config();
const db = abrirBanco();
const stores = storesRepo(db, { tokenKey: cfg.tokenKey });
const posts = postsRepo(db);
const direct = directRepo(db);

function loja(slug) {
  const l = stores.porSlug(slug || '');
  if (!l) throw new Error(`Loja "${slug}" não existe. Lojas: ${stores.listar().map((x) => x.slug).join(', ')}`);
  return l;
}

const DECISAO = { respondida: '✅ respondida', ensaio: '🧪 ensaio', sem_resposta: '⏭  sem resposta', enviando: '… enviando', erro: '❌ erro' };

function mostrar(linhas) {
  if (!linhas.length) return console.log('Nenhuma mensagem analisada.');
  for (const m of [...linhas].reverse()) {
    console.log(`\n${formatarLocal(m.recebida_em, cfg.timezone)}  @${m.cliente ?? '?'}${m.post_id ? `  (post ${m.post_id})` : ''}`);
    console.log(`  cliente: ${m.texto || '(sem texto)'}`);
    console.log(`  ${DECISAO[m.decisao] ?? m.decisao}${m.motivo ? `: ${m.motivo}` : ''}`);
    if (m.resposta) console.log(`  robô:    ${m.resposta}`);
  }
}

const comandos = {
  modo(slug, modo) {
    const l = loja(slug);
    stores.mudarRespostaAuto(l.id, modo);
    const txt = { desligado: 'desligadas', ensaio: 'em ENSAIO (registra o que responderia, não envia nada)', ligado: 'LIGADAS (envia de verdade)' };
    console.log(`Respostas automáticas de ${l.nome}: ${txt[modo]}.`);
    if (modo !== 'desligado') console.log('O servidor (npm run dev) verifica a cada 30 s. Para rodar uma vez agora: npm run direct -- rodar ' + slug);
  },

  async rodar(slug) {
    const l = loja(slug);
    if (!cfg.zernioApiKey) throw new Error('ZERNIO_API_KEY não está no .env.');
    if (l.resposta_auto === 'desligado') throw new Error(`As respostas de ${l.nome} estão desligadas. Use: npm run direct -- modo ${slug} ensaio`);
    const antes = direct.ultimas(l.id, 1)[0]?.id ?? 0;
    const robo = criarRoboDirect({ stores: { listar: () => [l] }, posts, direct, zernio: criarClienteZernio({ apiKey: cfg.zernioApiKey }) });
    await robo.rodada();
    const novas = direct.ultimas(l.id, 50).filter((m) => m.id > antes);
    console.log(`Modo: ${l.resposta_auto}. ${novas.length} mensagem(ns) nova(s) analisada(s).`);
    mostrar(novas);
  },

  historico(slug, n = '20') {
    mostrar(direct.ultimas(loja(slug).id, Number(n) || 20));
  },

  testar(postId, ...pergunta) {
    const p = posts.porIdInterno(Number(postId));
    if (!p) throw new Error(`Post ${postId} não existe.`);
    const texto = pergunta.join(' ');
    const d = p.dados_cartao;
    console.log(`Post ${p.id}: ${d.nome || '(sem nome)'} · tamanhos: ${(d.tams || []).join(', ') || '—'} · cores: ${(d.cores || []).map((c) => c.n).join(', ') || '—'} · preço: ${d.preco || '—'}`);
    const r = montarResposta(entenderPergunta(texto, d), d);
    console.log(`\ncliente: ${texto}\nrobô:    ${r.texto ?? `(não responde: ${r.motivo})`}`);
  },
};

try {
  const [cmd, ...args] = process.argv.slice(2);
  if (!comandos[cmd]) throw new Error(`Use: ${Object.keys(comandos).join(', ')} (veja o topo de scripts/direct.js).`);
  await comandos[cmd](...args);
} catch (e) {
  console.error(`\nErro: ${e.message}`);
  process.exitCode = 1;
} finally {
  db.close();
}
