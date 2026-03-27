#!/usr/bin/env node
/**
 * Regenerates JWT_ACCESS_SECRET and JWT_REFRESH_SECRET in .env (96-char hex each).
 * Usage: npm run env:rotate-jwt
 */
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const envPath = path.join(__dirname, '..', '.env');
let e = fs.readFileSync(envPath, 'utf8');
const access = crypto.randomBytes(48).toString('hex');
const refresh = crypto.randomBytes(48).toString('hex');
e = e.replace(/^JWT_ACCESS_SECRET=.*$/m, `JWT_ACCESS_SECRET=${access}`);
e = e.replace(/^JWT_REFRESH_SECRET=.*$/m, `JWT_REFRESH_SECRET=${refresh}`);
fs.writeFileSync(envPath, e);
console.log('Updated JWT_ACCESS_SECRET and JWT_REFRESH_SECRET in .env');
