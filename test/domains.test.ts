import { describe, expect, it } from "vitest";
import { LIVE_KEY, problem, run } from "./helpers.js";

const env = { PINGA_API_KEY: LIVE_KEY };

const detail = (id: string, domain: string, status: string, extra: Record<string, unknown> = {}) => ({
  id,
  domain,
  nickname: null,
  status,
  managed: false,
  verified_at: status === "verified" ? "2026-12-01T00:00:00Z" : null,
  failed_check_count: 0,
  deliveries_last_24h: 0,
  dkim: { status: status === "verified" ? "verified" : "pending", tokens_count: 3 },
  spf: null,
  dmarc: null,
  mx: null,
  dns_records: [
    { type: "CNAME", name: `tok1._domainkey.${domain}`, value: "tok1.dkim.amazonses.com" },
    { type: "TXT", name: domain, value: "v=spf1 include:amazonses.com ~all", purpose: "spf_recommended" },
  ],
  identities: { used: 0, limit: 10 },
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  ...extra,
});

const list = (...items: Array<{ id: string; domain: string; status: string }>) => ({ body: { data: items, has_more: false, next_cursor: null } });

describe("pinga domains check", () => {
  it("id \"..\" vindo da API é recusado sem sair de /v1/sender-domains/", async () => {
    const result = await run(["domains", "check", "--refresh"], {
      env,
      responses: [list({ id: "..", domain: "loja.com.br", status: "verified" })],
    });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('id inválido: ".."');
    expect(result.requests.map((request) => request.url.pathname)).toEqual(["/v1/sender-domains"]);
  });

  it("id com barra vai codificado num único segmento", async () => {
    const result = await run(["domains", "check"], {
      env,
      responses: [list({ id: "a/b", domain: "loja.com.br", status: "verified" }), { body: detail("a/b", "loja.com.br", "verified") }],
    });
    expect(result.requests[1]?.url.pathname).toBe("/v1/sender-domains/a%2Fb");
  });

  it("domínio verificado: código 0, DKIM e checagens", async () => {
    const result = await run(["domains", "check"], {
      env,
      responses: [
        list({ id: "s1", domain: "loja.com.br", status: "verified" }),
        { body: detail("s1", "loja.com.br", "verified", { spf: { status: "ok", record: "v=spf1 include:amazonses.com ~all" } }) },
      ],
    });

    expect(result.code).toBe(0);
    expect(result.requests.map((request) => request.url.pathname)).toEqual(["/v1/sender-domains", "/v1/sender-domains/s1"]);
    expect(result.requests[0]?.headers.get("authorization")).toBe(`Bearer ${LIVE_KEY}`);
    expect(result.stdout).toContain("loja.com.br  verified");
    expect(result.stdout).toContain("DKIM   verified (3 chave(s))");
    expect(result.stdout).toContain("SPF    ok  v=spf1");
    expect(result.stdout).not.toContain("Registros DNS");
  });

  it("domínio pendente: lista os registros a configurar e sai com 1", async () => {
    const result = await run(["domains", "check", "nova.com.br"], {
      env,
      responses: [
        list({ id: "s1", domain: "loja.com.br", status: "verified" }, { id: "s2", domain: "nova.com.br", status: "pending" }),
        { body: detail("s2", "nova.com.br", "pending") },
      ],
    });

    expect(result.code).toBe(1);
    expect(result.requests.map((request) => request.url.pathname)).toEqual(["/v1/sender-domains", "/v1/sender-domains/s2"]);
    expect(result.stdout).toContain("Registros DNS a configurar:");
    expect(result.stdout).toContain("tok1._domainkey.nova.com.br");
    expect(result.stderr).toBe("");
  });

  it("verificado com SPF ausente: mostra só o registro recomendado", async () => {
    const result = await run(["domains", "check"], {
      env,
      responses: [list({ id: "s1", domain: "loja.com.br", status: "verified" }), { body: detail("s1", "loja.com.br", "verified", { spf: { status: "missing" } }) }],
    });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Registros DNS recomendados:");
    expect(result.stdout).toContain("spf_recommended");
    expect(result.stdout).not.toContain("_domainkey");
  });

  it("--refresh reconsulta DKIM e DNS com Idempotency-Key", async () => {
    const result = await run(["domains", "check", "--refresh", "--json"], {
      env,
      responses: [list({ id: "s1", domain: "loja.com.br", status: "pending" }), { body: detail("s1", "loja.com.br", "verified") }, { body: detail("s1", "loja.com.br", "verified") }],
    });

    expect(result.code).toBe(0);
    expect(result.requests.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
      "GET /v1/sender-domains",
      "POST /v1/sender-domains/s1/verify",
      "POST /v1/sender-domains/s1/check-dns",
    ]);
    expect(result.requests[1]?.headers.get("idempotency-key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(result.stdout)).toMatchObject({ all_verified: true, domains: [{ id: "s1" }] });
  });

  it("segue a paginação da listagem", async () => {
    const result = await run(["domains", "check", "b.com"], {
      env,
      responses: [
        { body: { data: [{ id: "s1", domain: "a.com", status: "verified" }], has_more: true, next_cursor: "c2" } },
        { body: { data: [{ id: "s2", domain: "b.com", status: "verified" }], has_more: false } },
        { body: detail("s2", "b.com", "verified") },
      ],
    });
    expect(result.code).toBe(0);
    expect(result.requests[1]?.url.searchParams.get("cursor")).toBe("c2");
  });

  it("domínio que não existe na organização", async () => {
    const result = await run(["domains", "check", "outra.com"], { env, responses: [list({ id: "s1", domain: "loja.com.br", status: "verified" })] });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Domínio não encontrado nesta organização: outra.com");
  });

  it("403 de escopo no --refresh mostra o Problem Details", async () => {
    const result = await run(["domains", "check", "--refresh"], {
      env,
      responses: [
        list({ id: "s1", domain: "loja.com.br", status: "verified" }),
        problem(403, { type: "https://pinga.api.br/errors/forbidden", title: "Forbidden", detail: "API key scope 'read' cannot call this operation." }),
      ],
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Erro: Forbidden (HTTP 403)");
    expect(result.stderr).toContain("scope 'read'");
    expect(result.stderr).toContain("trace_id:");
  });
});
