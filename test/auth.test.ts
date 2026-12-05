import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIVE_KEY, problem, run, tempConfigDir, TEST_KEY } from "./helpers.js";

const emptyPage = { body: { data: [], has_more: false, next_cursor: null } };

async function readConfigFile(configDir: string): Promise<{ profiles: Record<string, { api_key?: string; base_url?: string }> }> {
  return JSON.parse(await readFile(path.join(configDir, "config.json"), "utf8"));
}

describe("pinga login", () => {
  it("lê a chave da entrada padrão, confere na API e grava com permissão 0600", async () => {
    const result = await run(["login"], { stdin: `${LIVE_KEY}\n`, responses: [emptyPage] });

    expect(result.code).toBe(0);
    expect(result.requests).toHaveLength(1);
    const [request] = result.requests;
    expect(request?.url.pathname).toBe("/v1/deliveries");
    expect(request?.url.searchParams.get("limit")).toBe("1");
    expect(request?.headers.get("authorization")).toBe(`Bearer ${LIVE_KEY}`);
    expect(request?.headers.get("user-agent")).toMatch(/^pinga-cli\//);

    const config = await readConfigFile(result.configDir);
    expect(config.profiles["default"]?.api_key).toBe(LIVE_KEY);
    if (process.platform !== "win32") {
      expect((await stat(path.join(result.configDir, "config.json"))).mode & 0o777).toBe(0o600);
      expect((await stat(result.configDir)).mode & 0o777).toBe(0o700);
    }
    expect(result.stdout).toContain('Chave live gravada no perfil "default"');
  });

  it("grava perfis separados e guarda --base-url no perfil", async () => {
    const configDir = await tempConfigDir();
    await run(["login"], { stdin: LIVE_KEY, responses: [emptyPage], configDir });
    const second = await run(["login", "--profile", "staging", "--base-url", "http://localhost:5004"], {
      stdin: TEST_KEY,
      responses: [emptyPage],
      configDir,
    });

    expect(second.code).toBe(0);
    expect(second.requests[0]?.url.origin).toBe("http://localhost:5004");
    const config = await readConfigFile(configDir);
    expect(config.profiles["default"]).toEqual({ api_key: LIVE_KEY });
    expect(config.profiles["staging"]).toEqual({ api_key: TEST_KEY, base_url: "http://localhost:5004" });
  });

  it("aceita o perfil por PINGA_PROFILE", async () => {
    const result = await run(["login"], { stdin: TEST_KEY, responses: [emptyPage], env: { PINGA_PROFILE: "ci" } });
    expect(result.code).toBe(0);
    expect((await readConfigFile(result.configDir)).profiles["ci"]?.api_key).toBe(TEST_KEY);
  });

  it("recusa chave fora do formato sem ecoá-la e sem chamar a API", async () => {
    const typed = "pg_live_curta-demais";
    const result = await run(["login"], { stdin: typed });

    expect(result.code).toBe(1);
    expect(result.requests).toHaveLength(0);
    expect(result.stderr).toContain("formato esperado");
    expect(result.stderr).not.toContain("curta-demais");
  });

  it("não grava a chave que a API recusa e mostra o trace_id", async () => {
    const result = await run(["login"], {
      stdin: LIVE_KEY,
      responses: [problem(401, { type: "https://pinga.api.br/errors/unauthorized", title: "Unauthorized" })],
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("HTTP 401");
    expect(result.stderr).toContain("trace_id: 00-4bf92f");
    await expect(readFile(path.join(result.configDir, "config.json"), "utf8")).rejects.toThrow();
  });

  it("--skip-verify grava sem chamar a API", async () => {
    const result = await run(["login", "--skip-verify", "--json"], { stdin: LIVE_KEY });

    expect(result.code).toBe(0);
    expect(result.requests).toHaveLength(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ profile: "default", mode: "live", verified: false });
  });

  it("avisa quando PINGA_API_KEY vai continuar tendo precedência", async () => {
    const result = await run(["login"], { stdin: LIVE_KEY, responses: [emptyPage], env: { PINGA_API_KEY: TEST_KEY } });
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("PINGA_API_KEY está definida");
  });
});

describe("precedência da chave", () => {
  it("PINGA_API_KEY no ambiente vence o perfil gravado", async () => {
    const configDir = await tempConfigDir();
    await run(["login", "--skip-verify"], { stdin: LIVE_KEY, configDir });

    const result = await run(["deliveries", "list"], { configDir, env: { PINGA_API_KEY: TEST_KEY }, responses: [emptyPage] });
    expect(result.requests[0]?.headers.get("authorization")).toBe(`Bearer ${TEST_KEY}`);
  });

  it("--profile escolhe o perfil e o base_url dele", async () => {
    const configDir = await tempConfigDir();
    await run(["login", "--skip-verify"], { stdin: LIVE_KEY, configDir });
    await run(["login", "--skip-verify", "-p", "local", "--base-url", "http://localhost:5004"], { stdin: TEST_KEY, configDir });

    const result = await run(["--profile", "local", "deliveries", "list"], { configDir, responses: [emptyPage] });
    expect(result.code).toBe(0);
    expect(result.requests[0]?.url.origin).toBe("http://localhost:5004");
    expect(result.requests[0]?.headers.get("authorization")).toBe(`Bearer ${TEST_KEY}`);
  });

  it("sem chave nenhuma, explica como resolver", async () => {
    const result = await run(["deliveries", "list", "--profile", "prod"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("pinga login --profile prod");
    expect(result.requests).toHaveLength(0);
  });
});

describe("pinga logout", () => {
  it("remove só o perfil escolhido", async () => {
    const configDir = await tempConfigDir();
    await run(["login", "--skip-verify"], { stdin: LIVE_KEY, configDir });
    await run(["login", "--skip-verify", "-p", "outro"], { stdin: TEST_KEY, configDir });

    const result = await run(["logout", "-p", "outro", "--json"], { configDir });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ profile: "outro", removed: true });
    expect(Object.keys((await readConfigFile(configDir)).profiles)).toEqual(["default"]);
  });
});
