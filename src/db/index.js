// Conexão SQLite (better-sqlite3). Uma conexão por processo.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config/index.js';
import { log } from '../lib/logger.js';
import { migrar } from './migrate.js';

export function abrirBanco(arquivo = config().databasePath) {
  if (arquivo !== ':memory:') fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const db = new Database(arquivo);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrar(db, { log: (m) => log.info(m) });
  return db;
}

let instancia;
export function db() {
  instancia ??= abrirBanco();
  return instancia;
}

export function fecharBanco() {
  instancia?.close();
  instancia = undefined;
}
