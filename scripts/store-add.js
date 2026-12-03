// Cadastra uma loja.
// Interativo:   npm run store:add
// Com flags:    npm run store:add -- --slug rose-confeccoes --nome "Rose Confecções" --pin 1234 --logo C:\caminho\logo.png
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import readline from 'node:readline/promises';
import { config } from '../src/config/index.js';
import { abrirBanco } from '../src/db/index.js';
import { storesRepo } from '../src/db/repos/stores.js';

const CORES = { dourado: '#8a6420', preto: '#1c1a17', vinho: '#7d2638', verde: '#1d6b45' };

const { values: args } = parseArgs({
  options: {
    slug: { type: 'string' },
    nome: { type: 'string' },
    pin: { type: 'string' },
    logo: { type: 'string' },
    cor: { type: 'string' },
    pagamento: { type: 'string' },
    cta: { type: 'string' },
  },
});

function slugify(texto) {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

async function perguntar() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const nome = args.nome ?? (await rl.question('Nome da loja: '));
    const sugestao = slugify(nome);
    const slug = args.slug ?? ((await rl.question(`Slug [${sugestao}]: `)) || sugestao);
    const pin = args.pin ?? (await rl.question('PIN de acesso (4 a 8 dígitos): '));
    const logo = args.logo ?? (await rl.question('Caminho do logo PNG (Enter para pular): '));
    const cor = args.cor ?? ((await rl.question('Cor de destaque (dourado, preto, vinho, verde ou #hex) [dourado]: ')) || 'dourado');
    const pagamento = args.pagamento ?? ((await rl.question('Pagamento padrão [Pix ou dinheiro]: ')) || undefined);
    const cta = args.cta ?? ((await rl.question('Botão padrão [Manda cor + tamanho]: ')) || undefined);
    return { nome, slug, pin, logo: logo.trim().replace(/^"|"$/g, ''), cor, pagamento, cta };
  } finally {
    rl.close();
  }
}

function copiarLogo(slug, origem) {
  if (!origem) return null;
  if (!fs.existsSync(origem)) throw new Error(`Logo não encontrado: ${origem}`);
  if (path.extname(origem).toLowerCase() !== '.png') throw new Error('O logo precisa ser um arquivo .png.');
  const relativo = path.posix.join('assets', 'stores', slug, 'logo.png');
  const destino = path.join(config().root, relativo);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.copyFileSync(origem, destino);
  return relativo;
}

try {
  const cfg = config();
  const r = await perguntar();
  const cor = CORES[r.cor?.toLowerCase()] ?? r.cor;
  if (!/^#[0-9a-fA-F]{6}$/.test(cor)) throw new Error(`Cor inválida: ${r.cor}`);

  const db = abrirBanco();
  const stores = storesRepo(db, { tokenKey: cfg.tokenKey });
  // Valida tudo antes de copiar o logo.
  if (stores.porSlug(r.slug)) throw new Error(`Já existe uma loja com o slug "${r.slug}".`);
  const loja = db.transaction(() => {
    const criada = stores.criar({ ...r, logoPath: null, corDestaque: cor });
    const logoPath = copiarLogo(r.slug, r.logo);
    if (logoPath) db.prepare('UPDATE stores SET logo_path = ? WHERE id = ?').run(logoPath, criada.id);
    return stores.porId(criada.id);
  })();
  db.close();

  console.log(`\nLoja cadastrada: #${loja.id} ${loja.nome} (${loja.slug})`);
  console.log(`  logo: ${loja.logo_path ?? '(nenhum, adicione depois em assets/stores/' + loja.slug + '/logo.png)'}`);
  console.log(`  destaque: ${loja.cor_destaque_padrao} | pagamento: ${loja.pagamento_padrao} | botão: ${loja.cta_padrao}`);
  console.log('  Instagram: ainda não conectado (etapa 5).');
} catch (e) {
  console.error(`\nErro: ${e.message}`);
  process.exit(1);
}
