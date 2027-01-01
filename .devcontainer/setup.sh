#!/usr/bin/env bash
# Runs once when the dev container is created: install, migrate, load sample data, build.
set -euo pipefail

# Authentication stays on: a public Codespaces URL is reachable by anyone who has it.
if [ ! -f .env ]; then
  password="$(node -e "console.log(require('crypto').randomBytes(18).toString('base64url'))")"
  cat > .env <<ENV
NODE_ENV=development
AUTH_METHODS=basic,token,oauth2
ADMIN_USERNAME=admin
ADMIN_PASSWORD=$password
# Behind the Codespaces proxy: https URLs and real client addresses.
TRUST_PROXY=1
ENV
fi

npm ci
npm run db:deploy
npm run db:seed
npm run build

echo
echo "Identra is ready. It runs in the identra container, starts with the Codespace, and logs to logs/identra.log."
echo "Admin sign-in: admin, with the ADMIN_PASSWORD in .env"
