#!/usr/bin/env node
/**
 * Prints bash `export KEY='...'` lines for DATABASE_URL + OLD_DATABASE_URL only.
 * Avoids `source .env` (spaces in values) and avoids fragile `node -e` quoting.
 */
const path = require('path');
require('dotenv').config({
  path: path.join(__dirname, '..', '.env'),
  quiet: true,
});

const sh = (v) => "'" + String(v ?? '').replace(/'/g, "'\\''") + "'";
process.stdout.write('export DATABASE_URL=' + sh(process.env.DATABASE_URL) + '\n');
process.stdout.write(
  'export OLD_DATABASE_URL=' + sh(process.env.OLD_DATABASE_URL) + '\n',
);
