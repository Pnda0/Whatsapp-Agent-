// Servidor HTTP. Nesta etapa: saúde, página placeholder e tratamento de erros.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config } from './config/index.js';
import { db, fecharBanco } from './db/index.js';
import { log } from './lib/logger.js';

export function criarApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // atrás de túnel/proxy HTTPS
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => {
    const ok = db().prepare('SELECT 1 AS ok').get().ok === 1;
    res.json({ ok, lojas: db().prepare('SELECT COUNT(*) FROM stores').pluck().get() });
  });

  app.use(express.static(path.join(import.meta.dirname, 'web')));

  app.use('/api', (_req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    log.error('erro na requisição', { erro: err });
    res.status(err.status || 500).json({ erro: err.publicMessage || 'Erro interno. Tente de novo.' });
  });

  return app;
}

function iniciar() {
  const cfg = config();
  db(); // abre e migra
  const server = criarApp().listen(cfg.port, () => {
    log.info(`servidor no ar em http://localhost:${cfg.port}`, { publicBaseUrl: cfg.publicBaseUrl });
  });

  const desligar = (sinal) => {
    log.info(`recebi ${sinal}, encerrando`);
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
