import { describe, expect, it } from "vitest";
import { LIVE_KEY, problem, run } from "./helpers.js";

const env = { PINGA_API_KEY: LIVE_KEY };

const item = (id: string, status = "delivered") => ({
  id,
  mode: "transactional",
  delivery_mode: "template",
  status,
  recipient: { email: "ana@exemplo.com.br", name: "Ana" },
  subject: "Seu brinde\nchegou",
  created_at: "2026-12-05T14:32:00Z",
  channel: "email",
});

const detail = {
  ...item("d1"),
  template: { id: "t1", slug: "resgate_de_brinde", version: 3 },
  from: { address: "no-reply@loja.com.br" },
  rendered_html: "<p>Oi Ana</p>",
  metadata: {},
  events: [
    { type: "delivered", occurred_at: "2026-12-05T14:32:05Z", payload: {}, channel: "email" },
    { type: "sent", occurred_at: "2026-12-05T14:32:01Z", payload: {}, channel: "email" },
  ],
  resends: [],
};

describe("pinga deliveries list", () => {
  it("traduz os filtros para a query e imprime uma tabela", async () => {
    const result = await run(
      ["deliveries", "list", "--status", "bounced", "--recipient", "ana@exemplo.com.br", "--since", "2026-12-01T00:00:00Z", "--limit", "5"],
      { env, responses: [{ body: { data: [item("d1", "bounced")], has_more: true, next_cursor: "abc" } }] },
    );

    expect(result.code).toBe(0);
    const query = result.requests[0]?.url.searchParams;
    expect(query?.get("status")).toBe("bounced");
    expect(query?.get("recipient_email")).toBe("ana@exemplo.com.br");
    expect(query?.get("created_after")).toBe("2026-12-01T00:00:00Z");
    expect(query?.get("limit")).toBe("5");

    const lines = result.stdout.trimEnd().split("\n");
    expect(lines[0]).toMatch(/^ID\s+STATUS\s+DESTINATÁRIO\s+ASSUNTO\s+CRIADA EM$/);
    expect(lines[1]).toContain("Seu brinde chegou");
    expect(result.stderr).toContain("--cursor abc");
  });

  it("--json devolve data, has_more e next_cursor", async () => {
    const result = await run(["deliveries", "list", "--json"], {
      env,
      responses: [{ body: { data: [item("d1")], has_more: true, next_cursor: "abc" } }],
    });
    expect(JSON.parse(result.stdout)).toEqual({ data: [item("d1")], has_more: true, next_cursor: "abc" });
  });

  it("--all segue o cursor até a última página", async () => {
    const result = await run(["deliveries", "list", "--all", "--json"], {
      env,
      responses: [
        { body: { data: [item("d1")], has_more: true, next_cursor: "c2" } },
        { body: { data: [item("d2")], has_more: false, next_cursor: null } },
      ],
    });

    expect(result.requests.map((request) => request.url.searchParams.get("cursor"))).toEqual([null, "c2"]);
    const output = JSON.parse(result.stdout) as { data: Array<{ id: string }>; has_more: boolean };
    expect(output.data.map((delivery) => delivery.id)).toEqual(["d1", "d2"]);
    expect(output.has_more).toBe(false);
  });

  it("recusa --limit fora da faixa", async () => {
    const result = await run(["deliveries", "list", "--limit", "500"], { env });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--limit precisa ser um inteiro entre 1 e 100");
  });
});

describe("pinga deliveries get", () => {
  it("mostra a entrega e os eventos em ordem cronológica", async () => {
    const result = await run(["deliveries", "get", "d1"], { env, responses: [{ body: detail }] });

    expect(result.code).toBe(0);
    expect(result.requests[0]?.url.pathname).toBe("/v1/deliveries/d1");
    expect(result.stdout).toContain("Destinatário:        Ana <ana@exemplo.com.br>");
    expect(result.stdout).toContain("Template:            resgate_de_brinde (v3)");
    const sent = result.stdout.indexOf("sent");
    const delivered = result.stdout.lastIndexOf("delivered");
    expect(sent).toBeGreaterThan(0);
    expect(sent).toBeLessThan(delivered);
  });

  it("escapa ESC, C1 e bidi do slug vindo da API", async () => {
    const body = { ...detail, template: { id: "t1", slug: "x\u001b[31m\u009b\u202ey", version: 3 } };
    const result = await run(["deliveries", "get", "d1"], { env, responses: [{ body }] });

    expect(result.stdout).not.toMatch(/[\u001b\u009b\u202e]/);
    expect(result.stdout).toContain("Template:            x\\u001b[31m\\u009b\\u202ey (v3)");
  });

  it("--html imprime só o HTML renderizado", async () => {
    const result = await run(["deliveries", "get", "d1", "--html"], { env, responses: [{ body: detail }] });
    expect(result.stdout).toBe("<p>Oi Ana</p>");
  });

  it("--json devolve o recurso inteiro", async () => {
    const result = await run(["deliveries", "get", "d1", "--json"], { env, responses: [{ body: detail }] });
    expect(JSON.parse(result.stdout)).toEqual(detail);
  });

  it("exige o id", async () => {
    const result = await run(["deliveries", "get"], { env });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("<delivery_id>");
  });

  it("404 sai com código 1 e trace_id", async () => {
    const result = await run(["deliveries", "get", "nao-existe"], {
      env,
      responses: [problem(404, { type: "https://pinga.api.br/errors/not-found", title: "Not Found", detail: "Delivery not found." })],
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Erro: Not Found (HTTP 404)");
    expect(result.stderr).toContain("Delivery not found.");
    expect(result.stderr).toContain("trace_id:");
  });
});
