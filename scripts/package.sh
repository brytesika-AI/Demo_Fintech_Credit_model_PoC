#!/usr/bin/env bash
# Builds the Cloudflare Pages direct-upload bundle (advanced mode: _worker.js + _routes.json).
set -euo pipefail
cd "$(dirname "$0")/.."
VER="${1:?usage: scripts/package.sh <version>}"
sed -i -E "s/workbench-v[0-9]+/workbench-${VER}/" web/public/sw.js
cp MODEL_CARD.md web/public/MODEL_CARD.md
(cd web && npx vite build >/dev/null)
rm -rf pages-upload && cp -r web/dist pages-upload
npx esbuild worker/pages_worker.js --bundle --format=esm --minify --target=es2022 --outfile=pages-upload/_worker.js --log-level=warning
echo '{"version":1,"include":["/api/*"],"exclude":[]}' > pages-upload/_routes.json
cat > pages-upload/_headers <<'H'
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
/sw.js
  Cache-Control: no-cache
/data/*
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache
H
echo "packaged $(find pages-upload -type f | wc -l) files for ${VER}"
