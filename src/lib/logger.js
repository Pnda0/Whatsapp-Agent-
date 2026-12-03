// Logger simples em uma linha por evento. Esconde tokens e segredos antes de escrever.
const NIVEIS = { debug: 10, info: 20, warn: 30, error: 40 };
const minimo = NIVEIS[process.env.LOG_LEVEL] ?? NIVEIS.info;

const CHAVES_SECRETAS = /token|secret|senha|password|pin|authorization|api_?key/i;

export function redigir(valor) {
  if (typeof valor === 'string') {
    return valor
      .replace(/(access_token|client_secret|api_key|token)=[^&\s"]+/gi, '$1=***')
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer ***');
  }
  if (Array.isArray(valor)) return valor.map(redigir);
  if (valor && typeof valor === 'object') {
    if (valor instanceof Error) return { erro: valor.message, stack: valor.stack && redigir(valor.stack) };
    return Object.fromEntries(
      Object.entries(valor).map(([k, v]) => [k, CHAVES_SECRETAS.test(k) ? '***' : redigir(v)]),
    );
  }
  return valor;
}

function escrever(nivel, msg, extra) {
  if (NIVEIS[nivel] < minimo) return;
  const linha = { t: new Date().toISOString(), nivel, msg: redigir(msg), ...(extra ? redigir(extra) : {}) };
  const saida = nivel === 'error' || nivel === 'warn' ? process.stderr : process.stdout;
  saida.write(JSON.stringify(linha) + '\n');
}

export const log = {
  debug: (msg, extra) => escrever('debug', msg, extra),
  info: (msg, extra) => escrever('info', msg, extra),
  warn: (msg, extra) => escrever('warn', msg, extra),
  error: (msg, extra) => escrever('error', msg, extra),
};
