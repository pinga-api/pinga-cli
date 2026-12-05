import { describe, expect, it } from "vitest";
import { formula, parseChecksums } from "../scripts/homebrew-formula.js";

const hash = (char: string) => char.repeat(64);
const sums = `${hash("a")}  pinga-v0.2.0-darwin-arm64.tar.gz
${hash("b")}  pinga-v0.2.0-darwin-x64.tar.gz
${hash("c")} *pinga-v0.2.0-linux-arm64.tar.gz
${hash("d")}  pinga-v0.2.0-linux-x64.tar.gz
${hash("e")}  pinga-v0.2.0-windows-x64.zip
`;

describe("fórmula do Homebrew", () => {
  it("aponta cada sistema e arquitetura para o arquivo do release, com o sha256", () => {
    const ruby = formula("0.2.0", parseChecksums(sums));
    expect(ruby).toContain('version "0.2.0"');
    expect(ruby).toContain(
      'url "https://github.com/pinga-api/pinga-cli/releases/download/v0.2.0/pinga-v0.2.0-darwin-arm64.tar.gz"\n      sha256 "' + hash("a") + '"',
    );
    expect(ruby).toContain(`sha256 "${hash("c")}"`);
    expect(ruby).not.toContain("windows");
    expect(ruby).toMatch(/on_macos do\n    on_arm do/);
    expect(ruby).toMatch(/on_linux do\n    on_arm do/);
    expect(ruby).toContain('bin.install "pinga"');
  });

  it("falha se faltar um arquivo no SHA256SUMS", () => {
    expect(() => formula("0.2.0", parseChecksums(sums.replace(/.*linux-x64.*\n/, "")))).toThrow("linux-x64");
  });

  it("recusa versão fora do semver", () => {
    expect(() => formula("v0.2.0", parseChecksums(sums))).toThrow("versão inválida");
  });
});
