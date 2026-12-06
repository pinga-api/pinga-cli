import { describe, expect, it, vi } from "vitest";

// Sem o escape central do render-error, cada ponto de chamada precisa escapar por conta própria.
vi.mock("../src/render-error.js", () => ({
  renderError: (error: unknown) => ({
    exitCode: 1,
    lines: [`Erro: ${error instanceof Error ? error.message : String(error)}`],
    json: { error: {} },
  }),
}));

const { LIVE_KEY, run } = await import("./helpers.js");
const env = { PINGA_API_KEY: LIVE_KEY };
const HOSTILE = "a\u001b[2Jb\u009bc‮d\re";
const RAW = /[\u001b\u009b‮\r]/;
const PREFIX = "a\\u001b[2Jb\\u009bc\\u202ed";

function expectEscaped(text: string): void {
  expect(text).not.toMatch(RAW);
  expect(text.toLowerCase()).toContain(PREFIX.toLowerCase());
}

describe("escape no ponto de chamada (independe do render-error)", () => {
  it("main: opção desconhecida", async () => {
    expectEscaped((await run(["deliveries", "list", `--${HOSTILE}`], { env })).stderr);
  });
  it("command: parsePair (--var sem '=')", async () => {
    expectEscaped((await run(["emails", "send", "--to", "a@b.c", "--from", "x@y.z", "--template", "t", "--var", HOSTILE], { env })).stderr);
  });
  it("config: nome de perfil inválido", async () => {
    expectEscaped((await run(["login", "--profile", HOSTILE], { stdin: LIVE_KEY })).stderr);
  });
  it("domains: domínio pedido inexistente", async () => {
    const empty = { body: { data: [], has_more: false, next_cursor: null } };
    expectEscaped((await run(["domains", "check", HOSTILE], { env, responses: [empty] })).stderr);
  });
});
