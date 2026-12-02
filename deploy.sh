#!/bin/sh
# Build the site and publish it to the gh-pages branch, which GitHub Pages serves.
set -e
cd "$(dirname "$0")"
remote=$(git remote get-url origin)
email=$(git config user.email)
(cd web && npm run build)
tmp=$(mktemp -d)
cp -R web/dist/. "$tmp"/
touch "$tmp/.nojekyll"
cd "$tmp"
git init -q -b gh-pages
git config user.email "$email"
git add -A
git commit -q -m "Built site"
git push -q -f "$remote" gh-pages
rm -rf "$tmp"
echo "Published. Live in about a minute."
