import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PingaError } from "@pinga/sdk";
import { describe, expect, it } from "vitest";
import { table } from "../src/format.js";
import { renderError } from "../src/render-error.js";
import { CliError, UsageError } from "../src/errors.js";
import { serialize, toFile } from "../src/template-file.js";
import { rawEnvelope } from "./fixtures.js";
import { LIVE_KEY, problem, run } from "./helpers.js";

const env = { PINGA_API_KEY: LIVE_KEY };
const HOSTILE = "a\u001b[2Jb\u009bc‮d\re";
const ESCAPED = "a\\u001b[2Jb\\u009bc\\u202ed\\u000de";
const PREFIX = "a\\u001b[2Jb\\u009bc\\u202ed";
const RAW = /[\u001b\u009b‮\r]/;
const isWindows = process.platform === "win32";

function expectEscaped(text: string): void {
  expect(text).not.toMatch(RAW);
  expect(text).toContain(PREFIX);
}

// --- sobreviventes do QA do #9 -------------------------------------------------------------

describe("mutações sobreviventes do #9", () => {
  it("main.ts: opção desconhecida", async () => {
    const result = await run(["deliveries", "list", `--${HOSTILE}`], { env });
    expect(result.code).not.toBe(0);
    expectEscaped(result.stderr);
  });

  it("command.ts parsePair: --var sem '='", async () => {
    const result = await run(["emails", "send", "--to", "a@b.c", "--from", "x@y.z", "--template", "t", "--var", HOSTILE], { env });
    expect(result.code).not.toBe(0);
    expectEscaped(result.stderr);
  });

  it("config.ts assertProfileName: --profile inválido", async () => {
    const result = await run(["login", "--profile", HOSTILE], { stdin: LIVE_KEY });
    expect(result.code).not.toBe(0);
    expectEscaped(result.stderr);
  });

  it.skipIf(isWindows)("auth.ts login: caminho do config na confirmação", async () => {
    const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "pinga-cli-v2-")), HOSTILE);
    const result = await run(["login", "--skip-verify"], { stdin: LIVE_KEY, configDir: dir });
    expect(result.code).toBe(0);
    expectEscaped(result.stdout);
  });

  it("templates.ts push: aviso devolvido pela API", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "pinga-cli-v2-"));
    await writeFile(path.join(root, "template.json"), serialize(toFile(rawEnvelope({ slug: "novo" }))));
    const result = await run(["templates", "push", root], {
      env,
      responses: [problem(404, { title: "Resource not found" }), { status: 201, body: { template: { id: "t9", slug: "novo", version: 1 }, warnings: [HOSTILE] } }],
    });
    expect(result.code).toBe(0);
    expectEscaped(result.stderr);
  });
});

// --- render-error ----------------------------------------------------------------------------

describe("render-error escapa a saída humana e preserva o --json", () => {
  const joined = (error: unknown) => renderError(error).lines.join("\n");

  it("erro da API: title, detail, trace_id, errors (lista), variable_errors", () => {
    const error = new PingaError({
      status: 422,
      type: "validation",
      title: HOSTILE,
      detail: HOSTILE,
      traceId: HOSTILE,
      errors: [{ stage: HOSTILE, message: HOSTILE, line: 1 }],
      variableErrors: [{ name: HOSTILE, message: HOSTILE }],
    } as never);
    const rendered = renderError(error);
    const text = rendered.lines.join("\n");
    expect(text).not.toMatch(RAW);
    expect(text.split(ESCAPED).length - 1).toBe(7);
    expect((rendered.json.error as { title: string }).title).toBe(HOSTILE);
  });

  it("erro da API: errors em objeto (campo e mensagens)", () => {
    const error = new PingaError({ status: 422, type: "validation", title: "t", errors: { [HOSTILE]: [HOSTILE] } } as never);
    const text = joined(error);
    expect(text).not.toMatch(RAW);
    expect(text.split(ESCAPED).length - 1).toBe(2);
  });

  it("UsageError, CliError e erro inesperado", () => {
    for (const error of [new UsageError(HOSTILE), new CliError(HOSTILE), new Error(HOSTILE), HOSTILE]) {
      expectEscaped(joined(error));
    }
    expect((renderError(new Error(HOSTILE)).json.error as { message: string }).message).toBe(HOSTILE);
  });

  it("ponta a ponta: stderr humano escapado, --json com o valor original", async () => {
    const responses = [problem(422, { detail: HOSTILE })];
    const human = await run(["deliveries", "get", "d1"], { env, responses });
    expectEscaped(human.stderr);
    const json = await run(["deliveries", "get", "d1", "--json"], { env, responses: [problem(422, { detail: HOSTILE })] });
    expect(JSON.parse(json.stderr).error.detail).toBe(HOSTILE);
  });
});

// --- emails ------------------------------------------------------------------------------------

describe("emails send", () => {
  it("delivery_id, status e blocked_reason", async () => {
    const body = { delivery_id: HOSTILE, status: HOSTILE, blocked_reason: HOSTILE };
    const result = await run(["emails", "send", "--to", "a@b.c", "--from", "x@y.z", "--subject", "s", "--html", "<p>x</p>"], { env, responses: [{ status: 202, body }] });
    expect(result.code).toBe(0);
    expect(result.stdout).not.toMatch(RAW);
    expect(result.stderr).not.toMatch(RAW);
    expect(result.stdout.split(ESCAPED).length - 1).toBe(3);
    expectEscaped(result.stderr);
  });
});

// --- webhooks ----------------------------------------------------------------------------------

describe("webhooks verify", () => {
  it("type, id, created_at e entrega do evento", async () => {
    const secret = "whsec_novo_0123456789abcdef";
    const payload = JSON.stringify({ id: HOSTILE, type: HOSTILE, created_at: HOSTILE, data: { delivery: { id: HOSTILE, status: HOSTILE } } });
    const t = Math.floor(Date.now() / 1000);
    const signature = `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;
    const result = await run(["webhooks", "verify", "--payload", payload, "--signature", signature, "--secret", secret]);
    expect(result.code).toBe(0);
    expect(result.stdout).not.toMatch(RAW);
    expect(result.stdout.split(ESCAPED).length - 1).toBe(5);
    const json = await run(["webhooks", "verify", "--payload", payload, "--signature", signature, "--secret", secret, "--json"]);
    expect(JSON.parse(json.stdout).event.type).toBe(HOSTILE);
  });
});

// --- deliveries --------------------------------------------------------------------------------

const delivery = (id: string) => ({
  id,
  mode: HOSTILE,
  delivery_mode: "template",
  status: HOSTILE,
  recipient: { email: HOSTILE, name: HOSTILE },
  subject: HOSTILE,
  created_at: HOSTILE,
  channel: "email",
});

describe("deliveries", () => {
  it("list: tabela e cursor", async () => {
    const result = await run(["deliveries", "list"], { env, responses: [{ body: { data: [delivery("d1")], has_more: true, next_cursor: HOSTILE } }] });
    expect(result.code).toBe(0);
    expect(result.stdout).not.toMatch(RAW);
    expect(result.stdout).toContain(PREFIX);
    expectEscaped(result.stderr);
  });

  it("get: campos, destinatário, provedor, falha e eventos", async () => {
    const detail = {
      ...delivery("d1"),
      template: null,
      from: { address: HOSTILE },
      provider: HOSTILE,
      failure_reason: HOSTILE,
      resend_of_delivery_id: HOSTILE,
      rendered_html: "",
      metadata: {},
      events: [{ type: HOSTILE, occurred_at: HOSTILE, payload: {}, channel: "email" }],
      resends: [],
    };
    const result = await run(["deliveries", "get", "d1"], { env, responses: [{ body: detail }] });
    expect(result.code).toBe(0);
    expect(result.stdout).not.toMatch(RAW);
    expect(result.stdout.split(ESCAPED).length - 1).toBeGreaterThanOrEqual(12);
    const json = await run(["deliveries", "get", "d1", "--json"], { env, responses: [{ body: detail }] });
    expect(JSON.parse(json.stdout).subject).toBe(HOSTILE);
  });
});

// --- domains -----------------------------------------------------------------------------------

describe("domains", () => {
  const domain = {
    id: "s1",
    domain: HOSTILE,
    nickname: HOSTILE,
    status: HOSTILE,
    managed: false,
    verified_at: HOSTILE,
    last_checked_at: HOSTILE,
    last_check_error: HOSTILE,
    failed_check_count: 0,
    deliveries_last_24h: 0,
    dkim: { status: HOSTILE, tokens_count: 3 },
    spf: { status: HOSTILE, record: HOSTILE },
    dmarc: null,
    mx: null,
    dns_records: [{ type: HOSTILE, name: HOSTILE, value: HOSTILE, purpose: HOSTILE }],
    identities: { used: 0, limit: 10 },
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };

  it("check: descrição e tabela de DNS", async () => {
    const list = { body: { data: [{ id: "s1", domain: HOSTILE, status: HOSTILE }], has_more: false, next_cursor: null } };
    const result = await run(["domains", "check"], { env, responses: [list, { body: domain }] });
    expect(result.stdout).not.toMatch(RAW);
    expect(result.stdout.split(PREFIX).length - 1).toBe(13);
  });

  it("check: domínio pedido que não existe", async () => {
    const result = await run(["domains", "check", HOSTILE], { env, responses: [{ body: { data: [], has_more: false, next_cursor: null } }] });
    expect(result.code).not.toBe(0);
    expect(result.stderr).not.toMatch(RAW);
    expect(result.stderr).toContain(PREFIX.toLowerCase()); // o CLI normaliza o nome para minúsculas
  });
});

describe("table", () => {
  it("escapa controles, C1 e bidi; \\r vira espaço como \\n", () => {
    const out = table(["A"], [[HOSTILE]]);
    expect(out).not.toMatch(RAW);
    expect(out).toContain("a\\u001b[2Jb\\u009bc\\u202ed e");
  });
});

describe.skipIf(isWindows)("fs", () => {
  it("diretório de config hostil existe de fato", async () => {
    const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "pinga-cli-v2-")), HOSTILE);
    await mkdir(dir);
    expect(dir).toContain("\u001b");
  });
});
