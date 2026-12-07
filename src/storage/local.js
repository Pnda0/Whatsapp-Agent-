// Armazenamento local: originais enviados pela funcionária e stories finais.
// Com o Zernio, a URL pública é dele (upload por presign); aqui fica só a cópia
// de trabalho, apagada 48 h depois que o post termina.
import fs from 'node:fs';
import path from 'node:path';
import { nomeAleatorio } from '../lib/crypto.js';

export function criarArmazenamentoLocal({ pasta }) {
  fs.mkdirSync(pasta, { recursive: true });

  // Caminhos guardados no banco são relativos à pasta (portáveis entre máquinas).
  const absoluto = (relativo) => {
    const p = path.resolve(pasta, relativo);
    if (!p.startsWith(path.resolve(pasta) + path.sep)) throw new Error('Caminho fora do armazenamento.');
    return p;
  };

  return {
    pasta,
    absoluto,

    /** Guarda um arquivo novo (Buffer ou caminho temporário) e devolve o caminho relativo. */
    salvar(origem, { loja, ext, prefixo = 'orig' }) {
      const relativo = path.posix.join(loja, `${prefixo}-${Date.now()}-${nomeAleatorio(9)}.${ext.replace(/^\./, '')}`);
      const destino = absoluto(relativo);
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      if (Buffer.isBuffer(origem)) fs.writeFileSync(destino, origem);
      else {
        try {
          fs.renameSync(origem, destino);
        } catch {
          fs.copyFileSync(origem, destino); // outra unidade de disco
          fs.rmSync(origem, { force: true });
        }
      }
      return relativo;
    },

    /** Caminho relativo novo para um arquivo que será gerado (ex.: story final). */
    novoCaminho({ loja, ext, prefixo = 'final' }) {
      const relativo = path.posix.join(loja, `${prefixo}-${Date.now()}-${nomeAleatorio(9)}.${ext}`);
      fs.mkdirSync(path.dirname(absoluto(relativo)), { recursive: true });
      return relativo;
    },

    ler(relativo) {
      return fs.readFileSync(absoluto(relativo));
    },

    existe(relativo) {
      return Boolean(relativo) && fs.existsSync(absoluto(relativo));
    },

    remover(relativo) {
      if (relativo) fs.rmSync(absoluto(relativo), { force: true });
    },

    /**
     * Apaga arquivos com mais de `horas` que não estão em `protegidos` (caminhos relativos).
     * @returns {number} quantos arquivos foram apagados
     */
    limpar({ horas = 48, protegidos = new Set(), agora = Date.now() } = {}) {
      let apagados = 0;
      const limite = agora - horas * 3600_000;
      const varrer = (dir) => {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, item.name);
          if (item.isDirectory()) {
            varrer(p);
            continue;
          }
          const rel = path.relative(pasta, p).split(path.sep).join('/');
          if (protegidos.has(rel)) continue;
          if (fs.statSync(p).mtimeMs < limite) {
            fs.rmSync(p, { force: true });
            apagados++;
          }
        }
      };
      varrer(pasta);
      return apagados;
    },
  };
}
