/**
 * Optional process manager (VMs / custom containers — not required on Azure App Service).
 * Usage: `npx pm2-runtime ecosystem.config.cjs` or `pm2 start ecosystem.config.cjs`
 */
module.exports = {
  apps: [
    {
      name: 'portal360-api',
      script: 'dist/main.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 20,
      min_uptime: '10s',
      env: { NODE_ENV: 'production' },
    },
  ],
};
