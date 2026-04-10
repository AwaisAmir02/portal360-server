#!/usr/bin/env sh
# Azure App Service Linux — startup must NOT run npm install, tar extraction, or npm start overhead.
# Configure the portal "Startup Command" to this script OR to: node dist/main.js
# Working directory should be /home/site/wwwroot (repo root after deploy).
set -e
cd "$(dirname "$0")/.." || exit 1
exec node dist/main.js
