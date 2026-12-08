// Servidor HTTP + worker da fila.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config } from './config/index.js';
import { db, fecharBanco } from './db/index.js';
import { postsRepo } from './db/repos/posts.js';
import { storesRepo } from './db/repos/stores.js';
import { log } from './lib/logger.js';
import { publicador } from './publish/index.js';
import { criarWorker } from './queue/worker.js';
import { renderizarFoto } from './render/image.js';
import { renderizarVideo } from './render/video.js';
import { armazenamento } from './storage/index.js';
import { criarAcoes } from './queue/acoes.js';
import { gerarDerivados, impressaoDigital, distanciaFotos, MESMA_FOTO_ATE } from './render/miniatura.js';
import { criarRotasApi } from './http/rotas.js';
import { criarSessoes, criarLimiteLogin } from './http/sessao.js';
import { criarLeitorDeCores, criarLimiteIA } from './ia/cores.js';
import { criarRoboDirect } from './direct/robo.js';
import { directRepo } from './db/repos/direct.js';
import { criarClienteZernio } from './publish/zernio.js';

export function criarApp(cfg = config()) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // atrás de túnel/proxy HTTPS
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => {
    const ok = db().prepare('SELECT 1 AS ok').get().ok === 1;
    res.json({ ok, lojas: db().prepare('SELECT COUNT(*) FROM stores').pluck().get() });
  });

  const posts = postsRepo(db());
  const stores = storesRepo(db(), { tokenKey: cfg.tokenKey });
  const arm = armazenamento();
  app.use(
    '/api',
    criarRotasApi({
      stores,
      posts,
      acoes: criarAcoes({ posts, stores, armazenamento: arm, publicador, gerarDerivados, impressaoDigital, distanciaFotos, mesmaFotoAte: MESMA_FOTO_ATE, log }),
      armazenamento: arm,
      sessoes: criarSessoes({ segredo: cfg.sessionSecret }),
      limiteLogin: criarLimiteLogin(),
      renderizarFoto,
      renderizarVideo,
      leitorDeCores: cfg.iaCores ? criarLeitorDeCores({ log }) : null,
      limiteIA: criarLimiteIA({ porDia: cfg.iaLimiteDiario }),
      raiz: cfg.root,
      timezone: cfg.timezone,
      pastaTemp: path.join(path.dirname(cfg.databasePath), 'tmp'),
      log,
    }),
  );
  app.use('/api', (_req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));

  // Página da funcionária + o mesmo código de desenho do servidor + fontes.
  app.get('/js/layout.js', (_req, res) => res.sendFile(path.join(import.meta.dirname, 'render', 'layout.js')));
  app.use('/fonts', express.static(path.join(cfg.root, 'assets', 'fonts'), { maxAge: '7d' }));
  app.use(express.static(path.join(import.meta.dirname, 'web')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) log.error('erro na requisição', { erro: err });
    res.status(status).json({ erro: err.publicMessage || (status === 400 ? 'Requisição inválida.' : 'Erro interno. Tente de novo.') });
  });

  return app;
}

function criarWorkerPadrao(cfg) {
  return criarWorker({
    posts: postsRepo(db()),
    stores: storesRepo(db(), { tokenKey: cfg.tokenKey }),
    armazenamento: armazenamento(),
    publicador,
    renderizarFoto,
    renderizarVideo,
    raiz: cfg.root,
    timezone: cfg.timezone,
    limiteDiario: cfg.limiteDiario,
    log,
  });
}

function iniciar() {
  const cfg = config();
  db(); // abre e migra
  const server = criarApp(cfg).listen(cfg.port, cfg.host, () => {
    log.info(`servidor no ar em http://${cfg.host ?? 'localhost'}:${cfg.port}`, { publicBaseUrl: cfg.publicBaseUrl });
  });

  const worker = criarWorkerPadrao(cfg);
  // Robô do Direct: só age nas lojas com resposta_auto = ensaio ou ligado (npm run direct).
  const robo = cfg.zernioApiKey
    ? criarRoboDirect({
        stores: storesRepo(db(), { tokenKey: cfg.tokenKey }),
        posts: postsRepo(db()),
        direct: directRepo(db()),
        zernio: criarClienteZernio({ apiKey: cfg.zernioApiKey }),
        log,
      })
    : null;
  if (cfg.zernioApiKey) {
    worker.iniciar();
    robo.iniciar();
    log.info('fila: worker iniciado; robô do Direct vigiando as lojas com resposta automática');
  } else {
    log.warn('fila: ZERNIO_API_KEY ausente, worker parado (nada será publicado)');
  }

  const desligar = (sinal) => {
    log.info(`recebi ${sinal}, encerrando`);
    worker.parar();
    robo?.parar();
    server.close(() => {
      fecharBanco();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', desligar);
  process.on('SIGTERM', desligar);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    iniciar();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
