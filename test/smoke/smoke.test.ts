// Smoke de integração: o binário construído (`dist/cli.js`) contra uma API de verdade.
//
// Parametrizado por base URL. Sem PINGA_SMOKE_BASE_URL, a suíte é pulada. Rode `bun run build` antes.
//
// Contra a stack de E2E local do monorepo (`e2e/`, API em http://localhost:8080):
//
//   bun run build && PINGA_SMOKE_BASE_URL=http://localhost:8080 PINGA_SMOKE_PROVISION=1 bun run smoke
//
// `PINGA_SMOKE_PROVISION=1` cria um tenant isolado pela fixture `/internal/test/organizations`, que
// só existe na stack de E2E — e o smoke recusa provisionar fora de loopback. Contra outro ambiente,
// passe a chave, o remetente e um destinatário que você controla:
//
//   PINGA_SMOKE_BASE_URL=... PINGA_SMOKE_API_KEY=pg_test_... PINGA_SMOKE_FROM=no-reply@seu-dominio \
//   PINGA_SMOKE_TO=sink@seu-dominio bun run smoke
//
// `PINGA_SMOKE_BIN=./bin/pinga` roda a mesma suíte contra um binário compilado (`bun run build:bin`)
// em vez do `dist/cli.js` com o Node.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const baseUrl = process.env.PINGA_SMOKE_BASE_URL?.replace(/\/+$/, "");
const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
const binary = process.env.PINGA_SMOKE_BIN ? path.resolve(process.env.PINGA_SMOKE_BIN) : undefined;

interface Tenant {
  apiKey: string;
  from: string;
  to: string;
}

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function provision(url: string): Promise<Tenant> {
  const host = new URL(url).hostname;
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error(`PINGA_SMOKE_PROVISION só roda contra loopback, não contra ${host}`);
  }
  const response = await fetch(`${url}/internal/test/organizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: `CLI smoke ${runId}`, slug: `cli-smoke-${runId}`, plan: "growth" }),
  });
  if (response.status !== 201) throw new Error(`Provisionamento falhou: ${response.status}`);
  const body = (await response.json()) as { org: { default_sender_email: string }; api_key: { plaintext: string } };
  return { apiKey: body.api_key.plaintext, from: body.org.default_sender_email, to: `cli-smoke-${runId}@example.com` };
}

describe.skipIf(!baseUrl)("smoke do binário contra a API", () => {
  let tenant: Tenant;
  let configDir: string;
  const outputs: string[] = [];

  const pinga = (args: string[], stdin?: string, extraEnv: Record<string, string> = {}): Promise<CliResult> =>
    new Promise((resolve) => {
      const child = execFile(
        binary ?? process.execPath,
        binary ? args : [cli, ...args],
        // Sem PINGA_API_KEY no ambiente: a chave vem do perfil gravado pelo login.
        { env: { PATH: process.env.PATH, PINGA_CONFIG_DIR: configDir, ...extraEnv }, timeout: 60_000 },
        (error, stdout, stderr) => {
          outputs.push(stdout, stderr);
          resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
        },
      );
      child.stdin?.end(stdin ?? "");
    });

  beforeAll(async () => {
    configDir = path.join(await mkdtemp(path.join(os.tmpdir(), "pinga-cli-smoke-")), "pinga");
    if (process.env.PINGA_SMOKE_PROVISION === "1") {
      tenant = await provision(baseUrl as string);
    } else {
      const { PINGA_SMOKE_API_KEY: apiKey, PINGA_SMOKE_FROM: from, PINGA_SMOKE_TO: to } = process.env;
      if (!apiKey || !from || !to) {
        throw new Error("Defina PINGA_SMOKE_PROVISION=1 ou PINGA_SMOKE_API_KEY, PINGA_SMOKE_FROM e PINGA_SMOKE_TO.");
      }
      tenant = { apiKey, from, to };
    }
  });

  afterAll(async () => {
    // Critério de aceitação: a chave não aparece em nenhuma saída do binário, em nenhum passo.
    for (const output of outputs) expect(output).not.toContain(tenant.apiKey);
    await rm(path.dirname(configDir), { recursive: true, force: true });
  });

  it("login confere a chave e grava o perfil com permissão 0600", async () => {
    const result = await pinga(["login", "--profile", "smoke", "--base-url", baseUrl as string, "--json"], `${tenant.apiKey}\n`);
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ profile: "smoke", verified: true });

    const file = path.join(configDir, "config.json");
    expect(JSON.parse(await readFile(file, "utf8")).profiles.smoke.api_key).toBe(tenant.apiKey);
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  let deliveryId: string;

  it("emails send com HTML direto", async () => {
    const result = await pinga([
      "-p", "smoke", "emails", "send",
      "--from", tenant.from, "--to", tenant.to,
      "--subject", `CLI smoke ${runId}`, "--html", `<p>smoke ${runId}</p>`,
      "--category", "transactional", "--idempotency-key", `cli-smoke-${runId}`,
      "--json",
    ]);
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    deliveryId = (JSON.parse(result.stdout) as { delivery_id: string }).delivery_id;
    expect(deliveryId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("emails validate recusa sintaxe inválida com código 1 e devolve o objeto da API", async () => {
    // Sintaxe não depende do DNS da stack, então o resultado é determinístico em qualquer ambiente.
    const json = await pinga(["-p", "smoke", "emails", "validate", "sem-arroba.exemplo", "--json"]);
    expect(json.code).toBe(1);
    expect(JSON.parse(json.stdout)).toMatchObject({ result: "undeliverable", reason: "invalid_syntax" });

    const human = await pinga(["-p", "smoke", "emails", "validate", "sem-arroba.exemplo"]);
    expect(human.code).toBe(1);
    expect(human.stdout).toContain("Resultado: não entregável (undeliverable)");
    expect(human.stdout).toContain("Motivo: sintaxe inválida (invalid_syntax)");
  });

  it("deliveries list encontra a entrega pelo destinatário", async () => {
    const result = await pinga(["-p", "smoke", "deliveries", "list", "--recipient", tenant.to, "--json"]);
    expect(result.code).toBe(0);
    const page = JSON.parse(result.stdout) as { data: Array<{ id: string }> };
    expect(page.data.map((delivery) => delivery.id)).toContain(deliveryId);
  });

  it("deliveries get mostra a entrega e, com o worker rodando, o evento de envio", async () => {
    const deadline = Date.now() + 30_000;
    let delivery: { id: string; status: string; events: Array<{ type: string }> };
    for (;;) {
      const result = await pinga(["-p", "smoke", "deliveries", "get", deliveryId, "--json"]);
      expect(result.code).toBe(0);
      delivery = JSON.parse(result.stdout);
      if (delivery.status !== "queued" || Date.now() > deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(delivery.id).toBe(deliveryId);
    expect(delivery.status).not.toBe("queued");

    const human = await pinga(["-p", "smoke", "deliveries", "get", deliveryId]);
    expect(human.stdout).toContain(`CLI smoke ${runId}`);
    expect(human.stdout).toContain("Eventos:");
  });

  it("erro da API sai com código 1, title, detail e trace_id", async () => {
    const result = await pinga(["-p", "smoke", "emails", "send", "--template", `nao_existe_${runId}`, "--to", tenant.to, "--category", "transactional"]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^Erro: .+ \(HTTP 4\d\d\)/);
    expect(result.stderr).toMatch(/trace_id: \S+/);

    const json = await pinga(["-p", "smoke", "deliveries", "get", "00000000-0000-7000-8000-000000000000", "--json"]);
    expect(json.code).toBe(1);
    const error = (JSON.parse(json.stderr) as { error: { status: number; title: string; trace_id: string } }).error;
    expect(error.status).toBe(404);
    expect(error.title).toBeTruthy();
    expect(error.trace_id).toBeTruthy();
  });

  it("templates: push cria, pull seguido de push sem alteração não cria versão, edição publica", async () => {
    const work = path.dirname(configDir);
    const slug = `cli_smoke_${runId}`;
    const source = path.join(work, "fonte", slug, "template.json");
    await mkdir(path.dirname(source), { recursive: true });
    await writeFile(
      source,
      JSON.stringify({
        version: "pinga.template.v1",
        template: { slug, name: `CLI smoke ${runId}`, from_address: tenant.from },
        version_data: {
          subject: "Olá {{ nome }}",
          mjml: "<mjml><mj-body><mj-section><mj-column><mj-text>Oi {{ nome }}</mj-text></mj-column></mj-section></mj-body></mjml>",
          variables: [{ name: "nome", type: "string", required: true }],
        },
      }),
    );

    const created = await pinga(["-p", "smoke", "templates", "push", path.join(work, "fonte"), "--json"]);
    expect(created.code).toBe(0);
    expect(JSON.parse(created.stdout).templates[0]).toMatchObject({ slug, action: "created", version: 1 });

    const dir = path.join(work, "repo");
    const pulled = await pinga(["-p", "smoke", "templates", "pull", slug, "--dir", dir, "--json"]);
    expect(pulled.code).toBe(0);
    expect(JSON.parse(pulled.stdout).templates[0]).toMatchObject({ slug, version: 1, status: "written" });

    const again = await pinga(["-p", "smoke", "templates", "push", "--dir", dir, "--json"]);
    expect(again.code).toBe(0);
    expect(JSON.parse(again.stdout).templates[0]).toMatchObject({ slug, action: "unchanged", version: 1 });

    const file = path.join(dir, slug, "template.json");
    const envelope = JSON.parse(await readFile(file, "utf8"));
    envelope.version_data.subject = "Olá de novo, {{ nome }}";
    await writeFile(file, JSON.stringify(envelope, null, 2));

    const dry = await pinga(["-p", "smoke", "templates", "push", "--dir", dir, "--dry-run", "--json"]);
    expect(JSON.parse(dry.stdout).templates[0]).toMatchObject({ action: "published", version: 2 });

    const published = await pinga(["-p", "smoke", "templates", "push", "--dir", dir, "--json"]);
    expect(published.code).toBe(0);
    expect(JSON.parse(published.stdout).templates[0]).toMatchObject({ slug, action: "published", version: 2 });

    // Depois de publicar, o mesmo arquivo não gera outra versão.
    const settled = await pinga(["-p", "smoke", "templates", "push", "--dir", dir, "--json"]);
    expect(JSON.parse(settled.stdout).templates[0]).toMatchObject({ action: "unchanged", version: 2 });
  });

  it("domains check: o domínio do tenant aparece com o estado do DKIM", async () => {
    const domain = tenant.from.split("@")[1] as string;
    const result = await pinga(["-p", "smoke", "domains", "check", domain, "--json"]);
    const output = JSON.parse(result.stdout) as { all_verified: boolean; domains: Array<{ domain: string; status: string; dkim: { status: string } }> };
    expect(output.domains.map((item) => item.domain)).toEqual([domain]);
    expect(result.code).toBe(output.all_verified ? 0 : 1);
    expect(output.domains[0]?.dkim.status).toBeTruthy();
  });

  // Só na stack de E2E: o webhook-receiver dela captura a entrega assinada pelo worker de verdade.
  it.skipIf(process.env.PINGA_SMOKE_PROVISION !== "1")("webhooks verify confere uma assinatura gerada pela Pinga", async () => {
    const receiver = process.env.PINGA_SMOKE_WEBHOOK_RECEIVER ?? "http://localhost:9000";
    const internal = process.env.PINGA_SMOKE_WEBHOOK_RECEIVER_INTERNAL ?? "http://webhook-receiver:9000";
    const key = `cli-smoke-${runId}`;
    const api = (method: string, route: string, body?: unknown) =>
      fetch(`${baseUrl}${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${tenant.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `${key}-${route}`,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    const created = await api("POST", "/v1/webhooks", { url: `${internal}/capture/${key}`, events: ["email.delivered"], description: key });
    expect(created.status).toBe(201);
    const webhook = (await created.json()) as { webhook: { id: string }; secret: string };
    expect((await api("POST", `/v1/webhooks/${webhook.webhook.id}/test`)).status).toBeLessThan(300);

    let captured: { headers: Record<string, string>; body: string } | undefined;
    const deadline = Date.now() + 30_000;
    while (!captured && Date.now() < deadline) {
      const response = await fetch(`${receiver}/capture/${key}/last`);
      if (response.status === 200) captured = ((await response.json()) as { captured?: typeof captured }).captured;
      if (!captured) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(captured, "o webhook de teste não chegou ao receiver").toBeDefined();

    const bodyFile = path.join(path.dirname(configDir), "webhook-body.json");
    await writeFile(bodyFile, captured!.body);
    const signature = captured!.headers["x-webhook-signature"] as string;

    const valid = await pinga(["webhooks", "verify", "--payload-file", bodyFile, "--signature", signature, "--json"], undefined, {
      PINGA_WEBHOOK_SECRET: webhook.secret,
    });
    expect(valid.stderr).toBe("");
    expect(valid.code).toBe(0);
    expect(JSON.parse(valid.stdout)).toMatchObject({ valid: true });
    expect(valid.stdout).not.toContain(webhook.secret);

    const wrong = await pinga(["webhooks", "verify", "--payload-file", bodyFile, "--signature", signature], undefined, {
      PINGA_WEBHOOK_SECRET: "whsec_outro_segredo_qualquer",
    });
    expect(wrong.code).toBe(1);
    expect(wrong.stderr).toContain("signature_mismatch");
  });

  it("login com chave revogada ou inexistente é recusado sem gravar", async () => {
    const fake = `pg_test_${"A".repeat(32)}`;
    const result = await pinga(["login", "--profile", "falsa", "--base-url", baseUrl as string], fake);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("HTTP 401");
    expect(result.stderr).not.toContain(fake);
    const config = JSON.parse(await readFile(path.join(configDir, "config.json"), "utf8"));
    expect(config.profiles.falsa).toBeUndefined();
  });
});
