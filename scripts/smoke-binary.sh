#!/usr/bin/env bash
# Roda um binário empacotado no sistema nativo e confere o básico: versão, ajuda, login sem rede
# (arquivo de configuração gravado) e logout.
#
#   scripts/smoke-binary.sh out/pinga-v0.2.0-linux-x64 0.2.0
set -euo pipefail

base="${1:?caminho sem extensão, ex.: out/pinga-v0.2.0-linux-x64}"
version="${2:?versão}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ -f "$base.zip" ]; then
  if command -v unzip > /dev/null; then
    unzip -q "$base.zip" -d "$work"
  else
    # A imagem windows-latest deixou de trazer unzip no Git Bash; o bsdtar do Windows lê zip.
    /c/Windows/System32/tar.exe -xf "$base.zip" -C "$work"
  fi
  bin="$work/pinga.exe"
else
  tar -xzf "$base.tar.gz" -C "$work"
  bin="$work/pinga"
fi

"$bin" --version | grep -Fx "pinga $version"
"$bin" --help | grep -q "templates push"

export PINGA_CONFIG_DIR="$work/config"
printf '%s\n' "pg_test_ZyXwVuTsRqPoNmLkJiHgFeDcBa987654" | "$bin" login --skip-verify --profile smoke --json > "$work/login.json"
grep -q '"mode": "test"' "$work/login.json"
if grep -q "ZyXwVuTs" "$work/login.json"; then echo "a chave apareceu na saída" >&2; exit 1; fi
test -f "$PINGA_CONFIG_DIR/config.json"
"$bin" logout --profile smoke | grep -q "removido"

# Erro de uso sai com 2.
set +e
"$bin" deliveries get > /dev/null 2>&1
code=$?
set -e
[ "$code" = "2" ] || { echo "esperava código 2, veio $code" >&2; exit 1; }

echo "ok: $("$bin" --version)"
