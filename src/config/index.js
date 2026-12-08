// Carrega o .env e valida as variáveis. Falha cedo, com mensagem em português.
import 'dotenv/config';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function lerChave32(nome, valor) {
  if (!valor) return null;
  // Aceita 64 caracteres hex ou base64 de 32 bytes.
  const buf = /^[0-9a-fA-F]{64}$/.test(valor) ? Buffer.from(valor, 'hex') : Buffer.from(valor, 'base64');
  if (buf.length !== 32) {
    throw new Error(`${nome} precisa ter 32 bytes (64 caracteres hex ou base64). Gere com: npm run genkeys`);
  }
  return buf;
}

export function carregarConfig(env = process.env) {
  const erros = [];
  const producao = env.NODE_ENV === 'production';

  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port <= 0) erros.push('PORT inválida.');

  const publicBaseUrl = (env.PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  if (producao && !publicBaseUrl.startsWith('https://')) {
    erros.push('PUBLIC_BASE_URL precisa começar com https:// em produção.');
  }

  let tokenKey = null;
  try {
    tokenKey = lerChave32('TOKEN_ENCRYPTION_KEY', env.TOKEN_ENCRYPTION_KEY);
    if (!tokenKey) erros.push('TOKEN_ENCRYPTION_KEY não definida. Gere com: npm run genkeys');
  } catch (e) {
    erros.push(e.message);
  }

  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    erros.push('SESSION_SECRET não definida ou curta demais (mínimo 32 caracteres). Gere com: npm run genkeys');
  }

  if (erros.length) {
    const msg = ['Configuração inválida:', ...erros.map((e) => `  - ${e}`), 'Confira o arquivo .env (modelo em .env.example).'];
    throw new Error(msg.join('\n'));
  }

  return Object.freeze({
    root: ROOT,
    producao,
    port,
    // HOST=127.0.0.1 no PC de casa: só o próprio PC (e o Tailscale Funnel) chega no servidor.
    host: env.HOST || undefined,
    publicBaseUrl,
    timezone: env.TZ_LOJAS || 'America/Maceio',
    // Instagram aceita 100 posts por conta em 24 h; deixamos folga.
    limiteDiario: Number(env.LIMITE_DIARIO_STORIES || 95),
    tokenKey,
    sessionSecret: env.SESSION_SECRET,
    databasePath: path.resolve(ROOT, env.DATABASE_PATH || './data/app.db'),
    // Publicação (usadas a partir da etapa 5; opcionais por enquanto)
    zernioApiKey: env.ZERNIO_API_KEY || null,
    // Cores pela IA (Claude Haiku). Liga sozinho quando há ANTHROPIC_API_KEY; IA_CORES=0 desliga,
    // IA_CORES=1 liga usando o login do `ant auth login`.
    iaCores: env.IA_CORES ? env.IA_CORES !== '0' : Boolean(env.ANTHROPIC_API_KEY),
    iaLimiteDiario: Number(env.IA_LIMITE_DIARIO || 300),
    metaAppId: env.META_APP_ID || null,
    metaAppSecret: env.META_APP_SECRET || null,
  });
}

let cache;
export function config() {
  cache ??= carregarConfig();
  return cache;
}
