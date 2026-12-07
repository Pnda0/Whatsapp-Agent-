// Lista os últimos posts de uma loja com o status.
//   npm run post:list -- --loja loja-teste
import { parseArgs } from 'node:util';
import { config } from '../src/config/index.js';
import { abrirBanco } from '../src/db/index.js';
import { storesRepo } from '../src/db/repos/stores.js';
import { postsRepo } from '../src/db/repos/posts.js';
import { formatarLocal } from '../src/lib/tempo.js';

const { values: args } = parseArgs({ options: { loja: { type: 'string' }, n: { type: 'string', default: '10' } } });

try {
  const cfg = config();
  const db = abrirBanco();
  const lojas = storesRepo(db, { tokenKey: cfg.tokenKey });
  const loja = args.loja ? lojas.porSlug(args.loja) : lojas.listar()[0];
  if (!loja) throw new Error('Loja não encontrada. Use --loja <slug>.');
  console.log(`${loja.nome} (${loja.slug})${loja.ig_username ? ` → @${loja.ig_username}` : ' (sem Instagram ligado)'}`);
  for (const p of postsRepo(db).listarDaLoja(loja.id, { limite: Number(args.n) })) {
    const quando = p.agendado_para ? `agendado ${formatarLocal(p.agendado_para, cfg.timezone)}` : `criado ${formatarLocal(p.criado_em, cfg.timezone)}`;
    console.log(`  #${p.id}  ${p.tipo_midia.padEnd(5)}  ${p.status.padEnd(11)}  ${quando}  ${p.dados_cartao.nome ?? ''}`);
    if (p.erro_msg) console.log(`         ↳ ${p.erro_msg}`);
  }
  db.close();
} catch (e) {
  console.error(`Erro: ${e.message}`);
  process.exit(1);
}
