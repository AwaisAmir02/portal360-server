/**
 * Deduplicate Azure App Settings JSON (Advanced edit) by name (last wins),
 * then apply canonical Redis flags.
 *
 *   node scripts/dedupe-azure-app-settings.cjs input.json [output.json]
 */
const fs = require('fs');
const path = require('path');

const redisKeys = new Set([
  'ENABLE_REDIS',
  'ENABLE_QUEUES',
  'DISABLE_REDIS',
  'DISABLE_QUEUES',
  'REDIS_URL',
]);

const redisFinal = {
  ENABLE_REDIS: 'true',
  ENABLE_QUEUES: 'true',
  DISABLE_REDIS: '',
  DISABLE_QUEUES: '',
  REDIS_URL:
    process.env.REDIS_URL ||
    'redis://default:Gdqk0CBM9IpjGFN2WcB8yd432MGMOvOZ@redis-14830.c16.us-east-1-3.ec2.cloud.redislabs.com:14830',
};

const inPath = path.resolve(process.argv[2] || 'azure-app-service-env.user-dup.json');
const outPath = path.resolve(
  process.argv[3] || 'azure-app-service-env.clean.json',
);

const items = JSON.parse(fs.readFileSync(inPath, 'utf8'));
if (!Array.isArray(items)) {
  console.error('Expected a JSON array');
  process.exit(1);
}

const lastByName = new Map();
for (const row of items) {
  if (!row?.name) continue;
  lastByName.set(row.name, row);
}

const order = [];
const seen = new Set();
for (const row of items) {
  if (!row?.name || seen.has(row.name)) continue;
  seen.add(row.name);
  order.push(row.name);
}

const clean = order.map((name) => {
  const base = lastByName.get(name);
  if (redisKeys.has(name)) {
    return {
      name,
      value: redisFinal[name] ?? base.value,
      slotSetting: base.slotSetting ?? false,
    };
  }
  return {
    name: base.name,
    value: base.value,
    slotSetting: base.slotSetting ?? false,
  };
});

const dupCount = items.length - order.length;
fs.writeFileSync(outPath, JSON.stringify(clean, null, 2) + '\n');
console.log(
  `Wrote ${outPath}: ${clean.length} unique settings (removed ${dupCount} duplicate row(s)).`,
);
