// Aplica os arquivos de src/db/migrations em ordem e registra em schema_migrations.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PASTA = path.join(import.meta.dirname, 'migrations');

export function migrar(db, { log = () => {} } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    nome TEXT PRIMARY KEY,
    aplicada_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`);
  const aplicadas = new Set(db.prepare('SELECT nome FROM schema_migrations').pluck().all());
  const arquivos = fs.readdirSync(PASTA).filter((f) => f.endsWith('.sql')).sort();

  const novas = [];
  for (const arquivo of arquivos) {
    if (aplicadas.has(arquivo)) continue;
    const sql = fs.readFileSync(path.join(PASTA, arquivo), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (nome) VALUES (?)').run(arquivo);
    })();
    log(`migration aplicada: ${arquivo}`);
    novas.push(arquivo);
  }
  return novas;
}

// Uso direto: npm run migrate
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { abrirBanco } = await import('./index.js');
  const db = abrirBanco();
  console.log(`Banco em dia (${db.name}).`);
  db.close();
}
