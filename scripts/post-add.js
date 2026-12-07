// Põe um story na fila pelo terminal (enquanto a página não fica pronta).
// O servidor (npm run dev) precisa estar rodando para o worker processar.
//   npm run post:add -- --loja loja-teste --arquivo C:\fotos\peca.jpg
//   npm run post:add -- --loja loja-teste --arquivo peca.mp4 --dados cartao.json --agendar "2026-12-07 18:30"
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { config } from '../src/config/index.js';
import { abrirBanco } from '../src/db/index.js';
import { storesRepo } from '../src/db/repos/stores.js';
import { postsRepo } from '../src/db/repos/posts.js';
import { criarAcoes } from '../src/queue/acoes.js';
import { armazenamento } from '../src/storage/index.js';
import { localParaUtc, formatarLocal } from '../src/lib/tempo.js';

const { values: args } = parseArgs({
  options: {
    loja: { type: 'string' },
    arquivo: { type: 'string' },
    dados: { type: 'string' },
    agendar: { type: 'string' },
  },
});

try {
  const cfg = config();
  if (!args.loja || !args.arquivo) throw new Error('Uso: npm run post:add -- --loja <slug> --arquivo <foto ou vídeo> [--dados cartao.json] [--agendar "AAAA-MM-DD HH:MM"]');
  if (!fs.existsSync(args.arquivo)) throw new Error(`Arquivo não encontrado: ${args.arquivo} (use aspas se tiver espaço)`);

  const db = abrirBanco();
  const stores = storesRepo(db, { tokenKey: cfg.tokenKey });
  const loja = stores.porSlug(args.loja);
  if (!loja) throw new Error(`Loja "${args.loja}" não existe.`);
  if (!loja.zernio_account_id) console.warn(`Aviso: a loja não tem Instagram ligado. Rode: npm run zernio -- vincular ${loja.slug} <accountId>`);

  const dados = args.dados
    ? JSON.parse(fs.readFileSync(args.dados, 'utf8'))
    : { tipo: 'Novidade', nome: 'Peça de teste pela fila', tams: ['P', 'M', 'G'], preco: '99,90', cores: [{ n: 'Preto', c: '#1c1a17' }] };
  const agendadoPara = args.agendar ? localParaUtc(args.agendar, cfg.timezone) : null;

  const acoes = criarAcoes({ posts: postsRepo(db), stores, armazenamento: armazenamento(), publicador: () => null });
  const post = acoes.criar({
    storeId: loja.id,
    origem: fs.readFileSync(args.arquivo),
    nomeArquivo: path.basename(args.arquivo),
    dadosCartao: dados,
    agendadoPara,
  });
  db.close();
  console.log(`Post #${post.id} na fila (${post.tipo_midia})${agendadoPara ? `, agendado para ${formatarLocal(agendadoPara, cfg.timezone)}` : ', publicar agora'}.`);
  console.log(`Com o servidor rodando (npm run dev), acompanhe com: npm run post:list -- --loja ${loja.slug}`);
} catch (e) {
  console.error(`Erro: ${e.message}`);
  process.exit(1);
}
