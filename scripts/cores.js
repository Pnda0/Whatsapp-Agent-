// Testa a leitura de cores pela IA em fotos reais, sem passar pela página.
//   npm run cores -- foto1.jpg foto2.jpg ...      (ou uma pasta: npm run cores -- "C:\fotos")
// Usa ANTHROPIC_API_KEY do .env (ou o login do `ant auth login`). Cada foto custa ~US$ 0,0003.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { criarLeitorDeCores, MODELO_CORES } from '../src/ia/cores.js';

// Preço do Claude Haiku 5.5 por milhão de tokens (confira em platform.claude.com/docs/en/about-claude/pricing).
const PRECO = { entrada: 0.1, saida: 0.5 };
const FOTO = /\.(jpe?g|png|webp)$/i;

const args = process.argv.slice(2);
if (!args.length) {
  console.error('Uso: npm run cores -- foto1.jpg foto2.jpg ...   (ou uma pasta com fotos)');
  process.exit(1);
}
const fotos = args.flatMap((a) =>
  fs.existsSync(a) && fs.statSync(a).isDirectory()
    ? fs.readdirSync(a).filter((f) => FOTO.test(f)).sort().map((f) => path.join(a, f))
    : [a],
);

const leitor = criarLeitorDeCores();
let entrada = 0;
let saida = 0;
console.log(`Modelo: ${MODELO_CORES}. ${fotos.length} foto(s).\n`);
for (const foto of fotos) {
  if (!fs.existsSync(foto)) {
    console.log(`✗ ${foto}: arquivo não encontrado`);
    continue;
  }
  try {
    const { cores, uso } = await leitor.lerCores(foto);
    entrada += uso.entrada ?? 0;
    saida += uso.saida ?? 0;
    const lista = cores.length ? cores.map((c) => `${c.n} (${c.c})`).join(', ') : '(nenhuma cor identificada)';
    console.log(`• ${path.basename(foto)}: ${lista}   [${(uso.ms / 1000).toFixed(1)} s]`);
  } catch (e) {
    console.log(`✗ ${path.basename(foto)}: ${e.message}`);
  }
}
const custo = (entrada * PRECO.entrada + saida * PRECO.saida) / 1e6;
console.log(`\nTokens: ${entrada} de entrada, ${saida} de saída. Custo aproximado: US$ ${custo.toFixed(4)}.`);
