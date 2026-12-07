// Sessão simples: cookie httpOnly assinado com HMAC (SESSION_SECRET). Sem estado no servidor.
import crypto from 'node:crypto';

const NOME = 'sessao';
const DURACAO_MS = 30 * 24 * 3600_000;

function assinar(valor, segredo) {
  return crypto.createHmac('sha256', segredo).update(valor).digest('base64url');
}

export function lerCookies(req) {
  const out = {};
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) out[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return out;
}

export function criarSessoes({ segredo, agora = () => Date.now() }) {
  return {
    /** Grava o cookie de sessão da loja. */
    entrar(req, res, storeId) {
      const payload = Buffer.from(JSON.stringify({ s: storeId, e: agora() + DURACAO_MS })).toString('base64url');
      const valor = `${payload}.${assinar(payload, segredo)}`;
      const seguro = req.secure ? '; Secure' : '';
      res.setHeader('Set-Cookie', `${NOME}=${valor}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${DURACAO_MS / 1000}${seguro}`);
    },

    sair(res) {
      res.setHeader('Set-Cookie', `${NOME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    },

    /** Devolve o storeId da sessão válida ou null. */
    ler(req) {
      const valor = lerCookies(req)[NOME];
      if (!valor) return null;
      const [payload, assinatura] = valor.split('.');
      if (!payload || !assinatura) return null;
      const esperado = Buffer.from(assinar(payload, segredo));
      const recebido = Buffer.from(assinatura);
      if (esperado.length !== recebido.length || !crypto.timingSafeEqual(esperado, recebido)) return null;
      try {
        const { s, e } = JSON.parse(Buffer.from(payload, 'base64url').toString());
        return e > agora() ? s : null;
      } catch {
        return null;
      }
    },
  };
}

/** Limita tentativas de PIN por IP: `max` erros bloqueiam por `bloqueioMs`. */
export function criarLimiteLogin({ max = 5, bloqueioMs = 15 * 60_000, agora = () => Date.now() } = {}) {
  const falhas = new Map();
  return {
    bloqueado(ip) {
      const f = falhas.get(ip);
      if (!f) return 0;
      if (f.ate && f.ate > agora()) return Math.ceil((f.ate - agora()) / 60_000);
      if (f.ate) falhas.delete(ip);
      return 0;
    },
    falhou(ip) {
      const f = falhas.get(ip) ?? { n: 0, ate: 0 };
      f.n++;
      if (f.n >= max) f.ate = agora() + bloqueioMs;
      falhas.set(ip, f);
    },
    acertou(ip) {
      falhas.delete(ip);
    },
  };
}
