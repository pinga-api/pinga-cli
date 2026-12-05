#!/usr/bin/env bash
# Compila o CLI com `bun build --compile` e empacota cada alvo para o release.
#
#   scripts/package-binaries.sh <versão> <diretório de saída> <alvo>...
#   scripts/package-binaries.sh 0.2.0 out linux-x64 linux-arm64 windows-x64
#
# Alvos: linux-x64, linux-arm64, darwin-x64, darwin-arm64, windows-x64.
# Saída: pinga-v<versão>-<alvo>.tar.gz (pinga) ou .zip no Windows (pinga.exe).
#
# Os binários de macOS precisam de assinatura ad hoc para rodar em Apple Silicon: o script
# assina com `codesign` quando roda num macOS e recusa empacotar darwin fora dele.
set -euo pipefail

version="${1:?versão}"
out="${2:?diretório de saída}"
shift 2
[ "$#" -gt 0 ] || { echo "informe ao menos um alvo" >&2; exit 2; }

root="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

for target in "$@"; do
  case "$target" in
    linux-x64|linux-arm64|darwin-x64|darwin-arm64|windows-x64) ;;
    *) echo "alvo desconhecido: $target" >&2; exit 2 ;;
  esac

  name="pinga-v${version}-${target}"
  stage="$work/$name"
  mkdir -p "$stage"
  exe="pinga"
  [ "$target" = "windows-x64" ] && exe="pinga.exe"

  bun build "$root/src/cli.ts" --compile --minify --target="bun-${target}" --outfile "$stage/$exe"

  if [[ "$target" == darwin-* ]]; then
    if [ "$(uname -s)" != "Darwin" ]; then
      echo "binário de macOS precisa ser assinado num macOS: $target" >&2
      exit 1
    fi
    codesign --force --sign - "$stage/$exe"
  fi

  cp "$root/LICENSE" "$root/README.md" "$stage/"
  if [ "$target" = "windows-x64" ]; then
    (cd "$stage" && zip -q -9 "$out/$name.zip" "$exe" LICENSE README.md)
  else
    tar -C "$stage" -czf "$out/$name.tar.gz" "$exe" LICENSE README.md
  fi
  echo "$out/$name"
done
