/**
 * Merges portal360-backend/.env into azure-app-service-env.production.json shape,
 * then appends any extra keys from .env that are not in the template (Azure-only extras).
 *
 * Skips seed-only vars (not used at runtime in production App Service).
 *
 * Usage:
 *   cd portal360-backend
 *   npm run azure:env-to-json
 *   node scripts/generate-azure-app-settings-from-env.cjs path/to/.env [output.json]
 *
 * Default output: azure-app-service-env.generated.json (gitignored — contains secrets).
 */
const fs = require('fs');
const path = require('path');

/** Do not push these to Azure App Settings (local seed / dev-only). */
const SKIP_EXTRA_KEYS = new Set([
  'SEED_ADMIN_EMAIL',
  'SEED_ADMIN_PASSWORD',
]);

function parseEnv(content) {
  const out = {};
  for (const line of content.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const key = t.slice(0, eq).trim();
    let val = t.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1).replace(/\\n/g, '\n');
    }
    out[key] = val;
  }
  return out;
}

const root = path.join(__dirname, '..');
const envPath = path.resolve(process.argv[2] || path.join(root, '.env'));
const templatePath = path.join(root, 'azure-app-service-env.production.json');
const outPath = path.resolve(
  process.argv[3] || path.join(root, 'azure-app-service-env.generated.json'),
);

if (!fs.existsSync(envPath)) {
  console.error('Env file not found:', envPath);
  process.exit(1);
}
if (!fs.existsSync(templatePath)) {
  console.error('Template not found:', templatePath);
  process.exit(1);
}

const env = parseEnv(fs.readFileSync(envPath, 'utf8'));
const template = JSON.parse(fs.readFileSync(templatePath, 'utf8'));

const templateNames = new Set(template.map((r) => r.name));

const merged = template.map((row) => {
  const fromEnv = env[row.name];
  const useEnv =
    fromEnv !== undefined &&
    fromEnv !== null &&
    String(fromEnv).length > 0;
  return {
    name: row.name,
    value: useEnv ? String(fromEnv) : row.value,
    slotSetting: false,
  };
});

const extras = Object.keys(env)
  .filter((k) => !templateNames.has(k))
  .filter((k) => !SKIP_EXTRA_KEYS.has(k))
  .sort()
  .filter((k) => String(env[k] ?? '').length > 0)
  .map((name) => ({
    name,
    value: String(env[name]),
    slotSetting: false,
  }));

const full = [...merged, ...extras];

fs.writeFileSync(outPath, `${JSON.stringify(full, null, 2)}\n`, 'utf8');
console.log(`Wrote ${outPath} (${full.length} settings: ${merged.length} from template + ${extras.length} extra from .env).`);
console.log('Do not commit this file; import settings into Azure Portal or az CLI only.');
