// Gera valores aleatórios para colar no .env.
import crypto from 'node:crypto';

console.log(`TOKEN_ENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}`);
console.log(`SESSION_SECRET=${crypto.randomBytes(48).toString('base64url')}`);
