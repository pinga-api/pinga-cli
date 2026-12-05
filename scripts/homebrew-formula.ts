// Gera a fórmula do Homebrew (`Formula/pinga.rb` do tap pinga-api/homebrew-tap) a partir do
// SHA256SUMS de um release.
//
//   bun scripts/homebrew-formula.ts <versão> <SHA256SUMS>  > pinga.rb
import { readFileSync } from "node:fs";

const REPO = "https://github.com/pinga-api/pinga-cli";
const TARGETS = [
  { os: "macos", arch: "arm", target: "darwin-arm64" },
  { os: "macos", arch: "intel", target: "darwin-x64" },
  { os: "linux", arch: "arm", target: "linux-arm64" },
  { os: "linux", arch: "intel", target: "linux-x64" },
] as const;

/** Lê o formato do `sha256sum`: `<hash>  <arquivo>`. */
export function parseChecksums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(line.trim());
    if (match) sums.set(match[2] as string, match[1] as string);
  }
  return sums;
}

export function formula(version: string, sums: Map<string, string>): string {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`versão inválida: ${version}`);

  const block = (os: "macos" | "linux") =>
    TARGETS.filter((item) => item.os === os)
      .map((item) => {
        const file = `pinga-v${version}-${item.target}.tar.gz`;
        const sha = sums.get(file);
        if (!sha) throw new Error(`SHA256SUMS sem ${file}`);
        return [
          `    on_${item.arch} do`,
          `      url "${REPO}/releases/download/v${version}/${file}"`,
          `      sha256 "${sha}"`,
          "    end",
        ].join("\n");
      })
      .join("\n");

  return `# Gerado por scripts/homebrew-formula.ts no release v${version} de pinga-api/pinga-cli.
# Não edite à mão: o próximo release sobrescreve.
class Pinga < Formula
  desc "Envio de email transacional pela API da Pinga, no terminal"
  homepage "https://docs.pinga.api.br/cli"
  version "${version}"
  license "MIT"

  on_macos do
${block("macos")}
  end

  on_linux do
${block("linux")}
  end

  def install
    bin.install "pinga"
  end

  test do
    assert_match "pinga #{version}", shell_output("#{bin}/pinga --version")
  end
end
`;
}

if (import.meta.main) {
  const [version, sumsFile] = process.argv.slice(2);
  if (!version || !sumsFile) {
    console.error("uso: bun scripts/homebrew-formula.ts <versão> <SHA256SUMS>");
    process.exit(2);
  }
  process.stdout.write(formula(version, parseChecksums(readFileSync(sumsFile, "utf8"))));
}
