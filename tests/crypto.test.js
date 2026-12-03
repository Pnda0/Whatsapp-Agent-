import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { cifrar, decifrar, hashPin, conferirPin } from '../src/lib/crypto.js';
import { redigir } from '../src/lib/logger.js';

test('cifra e decifra; chave errada falha', () => {
  const chave = crypto.randomBytes(32);
  const c = cifrar('token-123', chave);
  assert.notEqual(c, cifrar('token-123', chave)); // IV aleatório
  assert.equal(decifrar(c, chave), 'token-123');
  assert.throws(() => decifrar(c, crypto.randomBytes(32)));
});

test('hash de PIN confere só o PIN certo', () => {
  const h = hashPin('1234');
  assert.ok(!h.includes('1234'));
  assert.equal(conferirPin('1234', h), true);
  assert.equal(conferirPin('4321', h), false);
});

test('logger esconde tokens', () => {
  const r = redigir({ url: 'https://graph.instagram.com/me?access_token=ABC&fields=id', access_token: 'ABC', h: 'Bearer xyz' });
  assert.equal(JSON.stringify(r).includes('ABC'), false);
  assert.equal(JSON.stringify(r).includes('xyz'), false);
});
