// Rotas /api da página da funcionária. Tudo passa pela loja da sessão (cookie).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { ErroAcao, tipoPelaExtensao } from '../queue/acoes.js';
import { normalizarCartao } from '../render/layout.js';
import { padroesDaLoja } from '../lib/loja.js';
import { localParaUtc } from '../lib/tempo.js';
import { nomeAleatorio } from '../lib/crypto.js';
import { caminhoDerivado } from '../render/miniatura.js';

const MB = 1024 * 1024;
export const LIMITES_ENVIO = { bytesPorArquivo: 300 * MB, arquivosPorEnvio: 10 };

/** Multer 2 entrega o nome em latin1; acentos voltam ao normal aqui. */
const nomeOriginal = (f) => Buffer.from(f.originalname, 'latin1').toString('utf8');

/** "Vestido midi" → "story-vestido-midi.jpg" */
export function nomeDoArquivo(nome, ext) {
  const base = String(nome || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `story-${base || 'peca'}.${ext}`;
}

/** Só o que a página precisa ver de um post. */
export function postPublico(p) {
  return {
    id: p.id,
    tipo: p.tipo_midia,
    status: p.status,
    dados: p.dados_cartao,
    agendado_para: p.agendado_para,
    publicado_em: p.publicado_em,
    baixado_em: p.baixado_em ?? null,
    copiado_de: p.copiado_de ?? null,
    erro: p.erro_msg,
    criado_em: p.criado_em,
  };
}

export function criarRotasApi({
  stores,
  posts,
  acoes,
  armazenamento,
  sessoes,
  limiteLogin,
  renderizarFoto,
  renderizarVideo,
  leitorDeCores = null,
  limiteIA = null,
  raiz,
  timezone = 'America/Maceio',
  pastaTemp = path.join(os.tmpdir(), 'stories-envios'),
  log = { info() {}, warn() {}, error() {} },
}) {
  fs.mkdirSync(pastaTemp, { recursive: true });
  const r = express.Router();

  const envio = multer({
    dest: pastaTemp,
    limits: { fileSize: LIMITES_ENVIO.bytesPorArquivo, files: LIMITES_ENVIO.arquivosPorEnvio, fields: 10 },
    fileFilter: (_req, f, cb) => {
      const nome = nomeOriginal(f);
      if (tipoPelaExtensao(nome).tipo) cb(null, true);
      else cb(new ErroAcao(`${nome}: formato não suportado. Envie foto (JPG, PNG) ou vídeo (MP4, MOV).`));
    },
  });

  // --- sessão ---------------------------------------------------------------

  r.post('/login', (req, res) => {
    const espera = limiteLogin.bloqueado(req.ip);
    if (espera) throw new ErroAcao(`Muitas tentativas. Tente de novo em ${espera} min.`, 429);

    let slug = String(req.body?.slug || '').trim();
    if (!slug) {
      const ativas = stores.listar().filter((l) => l.ativo);
      if (ativas.length !== 1) throw new ErroAcao('Abra o link da sua loja para entrar.');
      slug = ativas[0].slug;
    }
    const loja = stores.autenticar(slug, String(req.body?.pin || ''));
    if (!loja) {
      limiteLogin.falhou(req.ip);
      log.warn('login: PIN errado', { slug, ip: req.ip });
      throw new ErroAcao('PIN incorreto.', 401);
    }
    limiteLogin.acertou(req.ip);
    sessoes.entrar(req, res, loja.id);
    log.info('login', { loja: loja.slug });
    res.json({ ok: true });
  });

  r.post('/logout', (_req, res) => {
    sessoes.sair(res);
    res.json({ ok: true });
  });

  // Daqui para baixo, só com sessão.
  r.use((req, _res, next) => {
    const id = sessoes.ler(req);
    const loja = id ? stores.porId(id) : null;
    if (!loja || !loja.ativo) throw new ErroAcao('Entre com o PIN da loja.', 401);
    req.loja = loja;
    next();
  });

  const acharPost = (req) => {
    const id = Number(req.params.id);
    const post = Number.isInteger(id) ? posts.porId(req.loja.id, id) : null;
    if (!post) throw new ErroAcao('Post não encontrado.', 404);
    return post;
  };
  const lerCartao = (req) => normalizarCartao(req.body?.dados ?? {}, padroesDaLoja(req.loja, raiz));
  const lerHorario = (valor) => {
    if (!valor) return null;
    try {
      return localParaUtc(valor, timezone);
    } catch {
      throw new ErroAcao('Data do agendamento inválida.');
    }
  };

  r.get('/me', (req, res) => {
    const l = req.loja;
    res.json({
      loja: {
        slug: l.slug,
        nome: l.nome,
        acc: l.cor_destaque_padrao,
        pag: l.pagamento_padrao,
        cta: l.cta_padrao,
        temLogo: Boolean(l.logo_path),
        instagram: l.ig_username,
        conectado: Boolean(l.publicador),
      },
      timezone,
      limites: LIMITES_ENVIO,
      ia: { cores: Boolean(leitorDeCores) },
    });
  });

  r.get('/loja/logo', (req, res) => {
    if (!req.loja.logo_path) throw new ErroAcao('Loja sem logo.', 404);
    res.sendFile(path.resolve(raiz, req.loja.logo_path), { maxAge: '1h' });
  });

  // --- envio em lote → rascunhos ----------------------------------------------

  r.post('/midias', envio.array('arquivos', LIMITES_ENVIO.arquivosPorEnvio), async (req, res) => {
    const criados = [];
    const erros = [];
    for (const f of req.files ?? []) {
      const nome = nomeOriginal(f);
      try {
        const post = await acoes.receber({ storeId: req.loja.id, origem: f.path, nomeArquivo: nome });
        criados.push(postPublico(post));
      } catch (e) {
        erros.push({ arquivo: nome, erro: e.publicMessage || 'Não consegui guardar o arquivo.' });
        log.error('envio: falhou', { arquivo: nome, erro: e });
      } finally {
        fs.rmSync(f.path, { force: true });
      }
    }
    if (!criados.length && !erros.length) throw new ErroAcao('Nenhum arquivo recebido.');
    res.status(criados.length ? 201 : 400).json({ criados, erros });
  });

  r.get('/rascunhos', (req, res) => {
    res.json({ rascunhos: posts.rascunhos(req.loja.id).map(postPublico) });
  });

  r.patch('/posts/:id', (req, res) => {
    const post = acharPost(req);
    res.json({ post: postPublico(acoes.salvarCartao(req.loja.id, post.id, lerCartao(req))) });
  });

  /** thumb (fila), prev (prévia leve) ou original (vídeo na prévia). */
  r.get('/posts/:id/midia/:tipo', (req, res) => {
    const post = acharPost(req);
    const tipo = req.params.tipo;
    if (!['thumb', 'prev', 'original'].includes(tipo)) throw new ErroAcao('Tipo inválido.', 404);
    let rel = tipo === 'original' ? post.arquivo_original : caminhoDerivado(post.arquivo_original, tipo);
    if (!armazenamento.existe(rel) && tipo === 'prev' && post.tipo_midia === 'image') rel = post.arquivo_original;
    if (!armazenamento.existe(rel)) throw new ErroAcao('Arquivo não está mais disponível.', 404);
    res.sendFile(armazenamento.absoluto(rel), { maxAge: '1d', headers: { 'Cache-Control': 'private, max-age=86400' } });
  });

  // --- Cores pela IA (só sugestão; a funcionária confere) ----------------------

  r.post('/posts/:id/cores', async (req, res) => {
    const post = acharPost(req);
    if (!leitorDeCores) throw new ErroAcao('A leitura de cores não está ligada neste servidor.', 409);
    if (limiteIA && !limiteIA.usar(req.loja.id)) throw new ErroAcao('A loja chegou ao limite de leituras de cor de hoje.', 429);
    // A prévia já vem girada e menor; vídeo usa o quadro extraído dela.
    let rel = caminhoDerivado(post.arquivo_original, 'prev');
    if (!armazenamento.existe(rel) && post.tipo_midia === 'image') rel = post.arquivo_original;
    if (!armazenamento.existe(rel)) throw new ErroAcao('Arquivo não está mais disponível.', 404);
    const { cores } = await leitorDeCores.lerCores(armazenamento.absoluto(rel));
    res.json({ cores });
  });

  // --- Baixar story -------------------------------------------------------------

  let renderizando = 0;
  r.post('/posts/:id/baixar', async (req, res) => {
    const post = acharPost(req);
    const dados = lerCartao(req);
    if (post.status === 'rascunho') posts.salvarCartao(req.loja.id, post.id, dados);
    if (renderizando >= 2) throw new ErroAcao('Já tem stories sendo gerados. Espere um pouco e tente de novo.', 429);

    renderizando++;
    const original = armazenamento.absoluto(post.arquivo_original);
    const padroes = padroesDaLoja(req.loja, raiz);
    try {
      if (post.tipo_midia === 'video') {
        const tmp = path.join(pastaTemp, `baixar-${nomeAleatorio(8)}.mp4`);
        try {
          await renderizarVideo(original, tmp, dados, padroes);
          posts.marcarBaixado(req.loja.id, post.id);
          await new Promise((ok, falha) => res.download(tmp, nomeDoArquivo(dados.nome, 'mp4'), (e) => (e ? falha(e) : ok())));
        } finally {
          fs.rmSync(tmp, { force: true });
        }
      } else {
        const jpg = await renderizarFoto(original, dados, padroes);
        posts.marcarBaixado(req.loja.id, post.id);
        res.attachment(nomeDoArquivo(dados.nome, 'jpg')).type('jpg').send(jpg);
      }
    } finally {
      renderizando--;
    }
  });

  // --- Postar --------------------------------------------------------------------

  const exigirInstagram = (loja) => {
    if (!loja.publicador) throw new ErroAcao('Esta loja ainda não tem um Instagram conectado. Use "Baixar story" por enquanto.', 409);
  };

  r.post('/posts/:id/publicar', (req, res) => {
    exigirInstagram(req.loja);
    const post = acharPost(req);
    const agendadoPara = lerHorario(req.body?.agendado_para);
    res.json({ post: postPublico(acoes.publicar(req.loja.id, post.id, { dadosCartao: lerCartao(req), agendadoPara })) });
  });

  /** Envio direto (um arquivo + cartão), como no plano original. */
  r.post('/posts', envio.single('arquivo'), (req, res) => {
    exigirInstagram(req.loja);
    if (!req.file) throw new ErroAcao('Envie a foto ou o vídeo no campo "arquivo".');
    try {
      let dados;
      try {
        dados = JSON.parse(req.body?.dados || '{}');
      } catch {
        throw new ErroAcao('O campo "dados" precisa ser JSON.');
      }
      const publicarAgora = ['1', 'true', 'sim'].includes(String(req.body?.publicar_agora));
      const post = acoes.criar({
        storeId: req.loja.id,
        origem: req.file.path,
        nomeArquivo: nomeOriginal(req.file),
        dadosCartao: normalizarCartao(dados, padroesDaLoja(req.loja, raiz)),
        agendadoPara: publicarAgora ? null : lerHorario(req.body?.agendado_para),
      });
      res.status(201).json({ post: postPublico(post) });
    } finally {
      fs.rmSync(req.file.path, { force: true });
    }
  });

  r.get('/posts', (req, res) => {
    res.json({ posts: posts.listarDaLoja(req.loja.id, { limite: 30 }).map(postPublico) });
  });

  r.post('/posts/:id/retry', async (req, res) => {
    const post = acharPost(req);
    res.json({ post: postPublico(await acoes.tentarDeNovo(req.loja.id, post.id)) });
  });

  /** Rascunho: tira da fila de fotos. Na fila/agendado: cancela. */
  r.delete('/posts/:id', async (req, res) => {
    const post = acharPost(req);
    if (post.status === 'rascunho') {
      acoes.descartar(req.loja.id, post.id);
      return res.json({ ok: true, removido: true });
    }
    res.json({ post: postPublico(await acoes.cancelar(req.loja.id, post.id)) });
  });

  // Erros de upload em português.
  // eslint-disable-next-line no-unused-vars
  r.use((err, _req, _res, next) => {
    if (err instanceof multer.MulterError) {
      const msgs = {
        LIMIT_FILE_SIZE: `Arquivo grande demais (máximo ${LIMITES_ENVIO.bytesPorArquivo / MB} MB).`,
        LIMIT_FILE_COUNT: `Envie no máximo ${LIMITES_ENVIO.arquivosPorEnvio} arquivos por vez.`,
        LIMIT_UNEXPECTED_FILE: 'Campo de arquivo inesperado.',
      };
      return next(new ErroAcao(msgs[err.code] || 'Não consegui receber o arquivo.', err.code === 'LIMIT_FILE_SIZE' ? 413 : 400));
    }
    next(err);
  });

  return r;
}
