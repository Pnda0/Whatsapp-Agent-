// Ajudante para configurar o Zernio pelo terminal (lê ZERNIO_API_KEY do .env).
//   npm run zernio -- status                          confere a chave, lista perfis e contas
//   npm run zernio -- perfil "Rose Confecções"        cria um perfil
//   npm run zernio -- conectar <profileId>            gera o link para conectar o Instagram
//   npm run zernio -- vincular <slug> <accountId>     liga a conta a uma loja do banco
//   npm run zernio -- testar <accountId> [foto.jpg]   PUBLICA um story de teste agora
//   npm run zernio -- inbox <accountId> [n]           só lê: últimas conversas do Direct (JSON em out/)
import 'dotenv/config';
import fs from 'node:fs';
import { criarClienteZernio, resumirPost, validarContaBusiness } from '../src/publish/zernio.js';

const zernio = criarClienteZernio({ apiKey: process.env.ZERNIO_API_KEY });
const lista = (json, chave) => (Array.isArray(json) ? json : json[chave] || json.data || []);

async function status() {
  const perfis = lista((await zernio.chamar('GET', '/profiles')).json, 'profiles');
  console.log(`Chave OK. Perfis: ${perfis.length}`);
  for (const p of perfis) console.log(`  - ${p.name}  profileId=${p._id || p.id}${p.isDefault ? '  (padrão)' : ''}`);

  const contas = lista((await zernio.chamar('GET', '/accounts')).json, 'accounts');
  console.log(`Contas conectadas: ${contas.length}`);
  for (const c of contas) {
    const perfil = typeof c.profileId === 'object' ? c.profileId?._id : c.profileId;
    const v = validarContaBusiness(c);
    console.log(`  - ${c.platform}  @${c.username || '?'}  accountId=${c._id}  profileId=${perfil ?? '?'}  tipo=${v.tipo ?? '?'}${v.ok ? '' : `  ⚠ ${v.erro}`}`);
  }
  if (!perfis.length) console.log('\nPróximo passo: npm run zernio -- perfil "Nome da loja"');
  else if (!contas.some((c) => c.platform === 'instagram')) console.log('\nPróximo passo: npm run zernio -- conectar <profileId>');
}

async function criarPerfil(nome) {
  if (!nome) throw new Error('Informe o nome: npm run zernio -- perfil "Rose Confecções"');
  const { json } = await zernio.chamar('POST', '/profiles', { corpo: { name: nome } });
  const p = json.profile || json;
  console.log(`Perfil criado: ${p.name}  profileId=${p._id || p.id}`);
  console.log(`\nPróximo passo: npm run zernio -- conectar ${p._id || p.id}`);
}

async function conectar(profileId) {
  if (!profileId) throw new Error('Informe o profileId (veja com: npm run zernio -- status)');
  const { json } = await zernio.chamar('GET', `/connect/instagram?${new URLSearchParams({ profileId })}`);
  console.log('Abra este link no navegador logado na conta do Instagram e autorize (vence em ~1 h):\n');
  console.log(json.authUrl || JSON.stringify(json));
  console.log('\nDepois confira com: npm run zernio -- status');
}

async function contaValida(accountId) {
  if (!accountId) throw new Error('Informe o accountId (veja com: npm run zernio -- status)');
  const conta = await zernio.obterConta(accountId);
  const v = validarContaBusiness(conta);
  if (!v.ok) throw new Error(v.erro);
  return conta;
}

async function vincular(slug, accountId) {
  if (!slug) throw new Error('Uso: npm run zernio -- vincular <slug-da-loja> <accountId>');
  const conta = await contaValida(accountId);
  const { config } = await import('../src/config/index.js');
  const { abrirBanco } = await import('../src/db/index.js');
  const { storesRepo } = await import('../src/db/repos/stores.js');
  const db = abrirBanco();
  const stores = storesRepo(db, { tokenKey: config().tokenKey });
  const loja = stores.porSlug(slug);
  if (!loja) throw new Error(`Loja "${slug}" não existe. Cadastre com: npm run store:add`);
  stores.salvarConexaoInstagram(loja.id, {
    publicador: 'zernio',
    igUserId: conta.metadata?.instagramScopedId ?? conta.platformUserId,
    igUsername: conta.username,
    igAccountType: conta.metadata?.profileData?.extraData?.accountType,
    zernioProfileId: typeof conta.profileId === 'object' ? conta.profileId._id : conta.profileId,
    zernioAccountId: conta._id,
  });
  db.close();
  console.log(`Loja ${loja.nome} (${slug}) ligada a @${conta.username} pelo Zernio.`);
}

// Só leitura: baixa as conversas recentes do Direct e as últimas mensagens de cada uma,
// e salva o JSON bruto em out/ (fora do git) para ver o formato, principalmente se a
// resposta a um story diz qual story foi respondido.
async function inbox(accountId, qtd = '5') {
  if (!accountId) throw new Error('Informe o accountId (veja com: npm run zernio -- status)');
  const q = new URLSearchParams({ accountId, platform: 'instagram', limit: '20' });
  const conversas = (await zernio.chamar('GET', `/inbox/conversations?${q}`)).json;
  const listaConversas = lista(conversas, 'conversations');
  console.log(`Conversas: ${listaConversas.length}`);

  const mensagens = {};
  for (const c of listaConversas.slice(0, Number(qtd) || 5)) {
    const id = c._id || c.id;
    const json = (await zernio.chamar('GET', `/inbox/conversations/${encodeURIComponent(id)}/messages?${new URLSearchParams({ accountId, limit: '10' })}`)).json;
    mensagens[id] = json;
    const msgs = lista(json, 'messages');
    console.log(`\n— conversa ${id} (${msgs.length} mensagens)`);
    for (const m of msgs) {
      const anexos = (m.attachments || []).map((a) => a.type + (a.originalType ? `/${a.originalType}` : '')).join(', ');
      const story = m.storyReply?.storyId ? `  [resposta ao story ${m.storyReply.storyId}]` : '';
      console.log(`  ${m.direction === 'outgoing' ? '→' : '←'} ${String(m.message ?? m.text ?? '').slice(0, 80)}${story}${anexos ? `  [anexos: ${anexos}]` : ''}`);
    }
  }

  fs.mkdirSync('out', { recursive: true });
  const arquivo = `out/inbox-${Date.now()}.json`;
  fs.writeFileSync(arquivo, JSON.stringify({ conversas, mensagens }, null, 2));
  console.log(`\nJSON completo salvo em ${arquivo} (tem nomes de clientes: não compartilhe fora daqui).`);
}

async function testar(accountId, foto) {
  const conta = await contaValida(accountId);
  const { renderizarFoto } = await import('../src/render/image.js');
  const { createCanvas } = await import('@napi-rs/canvas');

  const hora = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Maceio', hour: '2-digit', minute: '2-digit' });
  const dadosTeste = {
    tipo: 'Teste',
    nome: 'Story de teste automático',
    cores: [{ n: 'Dourado', c: '#8a6420' }],
    tams: ['P', 'M', 'G'],
    preco: '99,90',
    chamada: `Teste das ${hora}`,
  };
  const lojaTeste = { nome: conta.displayName || conta.username, pag: 'Pix ou dinheiro', cta: 'Manda cor + tamanho' };

  let entrada;
  if (foto) {
    if (!fs.existsSync(foto) || !fs.statSync(foto).isFile()) {
      throw new Error(`Arquivo não encontrado: ${foto}\nSe o caminho tiver espaços, use aspas e inclua a extensão (ex.: "C:\\pasta\\minha foto.jpg").`);
    }
    if (/\.(mp4|mov|m4v|webm)$/i.test(foto)) return testarVideo(conta, foto, dadosTeste, lojaTeste);
    entrada = fs.readFileSync(foto);
  } else {
    const c = createCanvas(1080, 1920);
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 1080, 1920);
    g.addColorStop(0, '#d9c7a7');
    g.addColorStop(1, '#6f5a43');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1080, 1920);
    entrada = await c.encode('jpeg', 90);
  }

  const jpg = await renderizarFoto(entrada, dadosTeste, lojaTeste);
  fs.mkdirSync('out', { recursive: true });
  fs.writeFileSync('out/teste-zernio.jpg', jpg);
  console.log(`Story renderizado (${(jpg.length / 1024).toFixed(0)} KB, cópia em out/teste-zernio.jpg). Enviando...`);
  await publicarEAcompanhar(conta, jpg, 'image');
}

async function testarVideo(conta, arquivo, dados, loja) {
  const { renderizarVideo } = await import('../src/render/video.js');
  console.log('Processando o vídeo (ffmpeg)...');
  const info = await renderizarVideo(arquivo, 'out/teste-zernio.mp4', dados, loja);
  console.log(
    `Story renderizado (${(info.bytes / 1048576).toFixed(1)} MB, ${info.duracao.toFixed(1)} s${info.cortado ? ', cortado em 60 s' : ''}, cópia em out/teste-zernio.mp4). Enviando...`,
  );
  await publicarEAcompanhar(conta, fs.readFileSync('out/teste-zernio.mp4'), 'video');
}

async function publicarEAcompanhar(conta, buffer, tipoMidia) {
  const accountId = conta._id;
  const ext = tipoMidia === 'video' ? 'mp4' : 'jpg';
  const url = await zernio.enviarMidia(buffer, { nomeArquivo: `story-${Date.now()}.${ext}`, contentType: tipoMidia === 'video' ? 'video/mp4' : 'image/jpeg' });
  console.log(`Mídia enviada. Publicando story em @${conta.username}...`);
  let post = await zernio.criarStory({ accountId, mediaUrl: url, tipoMidia });
  console.log(`Post Zernio ${post._id}: ${post.status}`);

  // Acompanha até terminar (máx. ~5 min; vídeo demora mais no Instagram).
  for (let i = 0; i < 60; i++) {
    const r = resumirPost(post, accountId);
    if (r.status === 'publicado') {
      console.log(`\n✅ Publicado! id no Instagram: ${r.igMediaId ?? '?'}${r.url ? `  ${r.url}` : ''}`);
      return;
    }
    if (r.status === 'erro') throw new Error(`${r.erro} (post ${post._id})`);
    await new Promise((res) => setTimeout(res, 5000));
    post = await zernio.obterPost(post._id);
    process.stdout.write('.');
  }
  console.log(`\nAinda processando. Confira depois: post ${post._id}`);
}

try {
  if (!process.env.ZERNIO_API_KEY) throw new Error('ZERNIO_API_KEY não está no .env.');
  const [cmd = 'status', a, b] = process.argv.slice(2);
  const comandos = { status, perfil: () => criarPerfil(a), conectar: () => conectar(a), vincular: () => vincular(a, b), testar: () => testar(a, b), inbox: () => inbox(a, b) };
  if (!comandos[cmd]) throw new Error(`Comando desconhecido: ${cmd}. Use: ${Object.keys(comandos).join(', ')}.`);
  await comandos[cmd]();
} catch (e) {
  console.error(`\nErro: ${e.message}`);
  process.exit(1);
}
