import { describe, expect, it } from "vitest";
import { redact } from "../src/errors.js";
import { LIVE_KEY, problem, run, tempConfigDir, TEST_KEY } from "./helpers.js";

// Critério de aceitação: a API key nunca aparece em log, em --json nem em mensagem de erro.
// Cada cenário roda o CLI de verdade e procura a chave (inteira ou o corpo dela) nas duas saídas.
const body = (key: string) => key.slice("pg_live_".length);

function expectNoKey(output: string, key: string) {
  expect(output).not.toContain(key);
  expect(output).not.toContain(body(key));
}

describe("a API key nunca sai do CLI", () => {
  const scenarios: Array<[string, string[], Parameters<typeof run>[1]]> = [
    ["login", ["login"], { stdin: LIVE_KEY, responses: [{ body: { data: [], has_more: false } }] }],
    ["login --json", ["login", "--json"], { stdin: LIVE_KEY, responses: [{ body: { data: [], has_more: false } }] }],
    ["login recusado", ["login", "--json"], { stdin: LIVE_KEY, responses: [problem(401)] }],
    ["login com formato errado", ["login"], { stdin: `${LIVE_KEY}x` }],
    ["envio com erro", ["emails", "send", "--template", "x", "--to", "a@b.com"], { env: { PINGA_API_KEY: LIVE_KEY }, responses: [problem(422)] }],
    ["envio com erro --json", ["emails", "send", "--template", "x", "--to", "a@b.com", "--json"], { env: { PINGA_API_KEY: LIVE_KEY }, responses: [problem(422)] }],
    ["erro de uso", ["emails", "send", "--json"], { env: { PINGA_API_KEY: LIVE_KEY } }],
    ["listagem --json", ["deliveries", "list", "--json"], { env: { PINGA_API_KEY: LIVE_KEY }, responses: [{ body: { data: [], has_more: false } }] }],
    ["falha de rede", ["deliveries", "list"], { env: { PINGA_API_KEY: LIVE_KEY, PINGA_BASE_URL: "http://127.0.0.1:1" } }],
  ];

  it.each(scenarios)("%s", async (_name, argv, options) => {
    const result = await run(argv, options);
    expectNoKey(result.stdout, LIVE_KEY);
    expectNoKey(result.stderr, LIVE_KEY);
  });

  it("nem quando a API ecoa a chave na resposta de erro", async () => {
    const configDir = await tempConfigDir();
    await run(["login", "--skip-verify"], { stdin: TEST_KEY, configDir });
    const result = await run(["deliveries", "get", "x"], {
      configDir,
      responses: [problem(400, { detail: `chave recebida: ${TEST_KEY}` })],
    });
    expect(result.code).toBe(1);
    expectNoKey(result.stderr, TEST_KEY);
    expect(result.stderr).toContain("pg_test_[redacted]");
  });
});

describe("redact", () => {
  it("troca qualquer coisa com formato de chave e os segredos conhecidos", () => {
    expect(redact(`a ${LIVE_KEY} b`)).toBe("a pg_live_[redacted] b");
    expect(redact("token=segredo-qualquer", ["segredo-qualquer"])).toBe("token=[redacted]");
  });
});
