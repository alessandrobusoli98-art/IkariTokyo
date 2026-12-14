#!/usr/bin/env node
/*
 * Crea la riga di un account per DASHBOARD_USERS (dashboard ordini).
 *
 *   node _src/dashboard-user.js nome@dominio.it            → genera una password
 *   node _src/dashboard-user.js nome@dominio.it "password"  → usa quella data
 *
 * Stampa la password (da consegnare alla persona) e la riga
 * email:salt:hash da aggiungere a DASHBOARD_USERS su Vercel, separata
 * dalle altre con «;». Su Vercel finisce solo l'hash.
 * Per DASHBOARD_SECRET basta una stringa casuale lunga:
 *   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 */
const crypto = require('crypto');

const email = String(process.argv[2] || '').trim().toLowerCase();
if (!/^[^\s@:;]+@[^\s@:;]+\.[^\s@:;]+$/.test(email)) {
  console.error('Uso: node _src/dashboard-user.js email [password]');
  process.exit(1);
}
const password = process.argv[3] || crypto.randomBytes(12).toString('base64url');
if (password.length < 10) {
  console.error('La password deve avere almeno 10 caratteri.');
  process.exit(1);
}
const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

console.log('Email:    ' + email);
console.log('Password: ' + password);
console.log('Riga:     ' + `${email}:${salt.toString('hex')}:${hash.toString('hex')}`);
