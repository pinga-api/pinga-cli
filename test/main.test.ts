import { describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";
import { run } from "./helpers.js";

describe("despachante", () => {
  it("--version", async () => {
    const result = await run(["--version"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`pinga ${VERSION}\n`);
  });

  it("--help lista os comandos e sai com 0; sem argumento, sai com 2", async () => {
    const help = await run(["--help"]);
    expect(help.code).toBe(0);
    for (const command of ["login", "logout", "emails send", "emails validate", "deliveries list", "deliveries get"]) {
      expect(help.stdout).toContain(command);
    }
    expect((await run([])).code).toBe(2);
  });

  it("ajuda de comando e de grupo", async () => {
    const command = await run(["emails", "send", "--help"]);
    expect(command.code).toBe(0);
    expect(command.stdout).toContain("--template <slug>");
    expect(command.stdout).toContain("--profile");

    const group = await run(["deliveries"]);
    expect(group.code).toBe(2);
    expect(group.stdout).toContain("deliveries list");

    expect((await run(["help", "deliveries", "get"])).stdout).toContain("<delivery_id>");
  });

  it("comando desconhecido sai com 2", async () => {
    const result = await run(["foo", "bar"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Comando desconhecido: foo bar");
  });

  it("recusa nome de perfil inválido", async () => {
    const result = await run(["logout", "--profile", "../etc"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Nome de perfil inválido");
  });
});
