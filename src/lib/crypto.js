// AES-256-GCM para tokens e scrypt para o PIN das lojas. Só módulos nativos do Node.
import crypto from 'node:crypto';

const VERSAO = 'v1';

/** Cifra um texto. Saída: "v1:<iv>:<tag>:<dados>" em base64url. */
export function cifrar(texto, chave) {
  if (texto == null) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const dados = Buffer.concat([cipher.update(String(texto), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSAO, iv.toString('base64url'), tag.toString('base64url'), dados.toString('base64url')].join(':');
}

export function decifrar(payload, chave) {
  if (payload == null) return null;
  const [versao, iv, tag, dados] = String(payload).split(':');
  if (versao !== VERSAO || !iv || !tag || dados === undefined) throw new Error('Formato de dado cifrado inválido.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dados, 'base64url')), decipher.final()]).toString('utf8');
}

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

/** Hash do PIN. Saída: "scrypt$N$r$p$<sal>$<hash>". */
export function hashPin(pin) {
  const sal = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pin), sal, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, sal.toString('base64url'), hash.toString('base64url')].join('$');
}

export function conferirPin(pin, armazenado) {
  if (!armazenado) return false;
  const [alg, N, r, p, sal, hash] = armazenado.split('$');
  if (alg !== 'scrypt') return false;
  const esperado = Buffer.from(hash, 'base64url');
  const calculado = crypto.scryptSync(String(pin), Buffer.from(sal, 'base64url'), esperado.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  return crypto.timingSafeEqual(esperado, calculado);
}

export function nomeAleatorio(bytes = 16) {
  return crypto.randomBytes(bytes).toString('base64url');
}
