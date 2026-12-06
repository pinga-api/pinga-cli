import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { serialize, toFile } from "../src/template-file.js";
import { rawEnvelope, visualEnvelope } from "./fixtures.js";
import { LIVE_KEY, problem, run } from "./helpers.js";

const env = { PINGA_API_KEY: LIVE_KEY };

const template = (id: string, slug: string, version = 1) => ({
  body: { id, slug, name: slug, kind: "email", has_draft: false, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", active_version: { version } },
});

async function workdir(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), "pinga-cli-templates-"));
}

async function writeTemplate(dir: string, envelope: ReturnType<typeof rawEnvelope>): Promise<string> {
  const file = path.join(dir, envelope.template.slug, "template.json");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, serialize(toFile(envelope)));
  return file;
}

describe("pinga templates pull", () => {
  it("grava um diretório por slug com o envelope sem exported_at, e não reescreve o que não mudou", async () => {
    const dir = path.join(await workdir(), "templates");
    const responses = () => [
      { body: { data: [{ id: "t1", slug: "pedido-confirmado" }, { id: "t2", slug: "pedido-visual" }], has_more: false } },
      { body: rawEnvelope() },
      { body: visualEnvelope() },
    ];

    const first = await run(["templates", "pull", "--dir", dir], { env, responses: responses() });
    expect(first.code).toBe(0);
    expect(first.requests.map((request) => request.url.pathname)).toEqual([
      "/v1/templates",
      "/v1/templates/t1/export",
      "/v1/templates/t2/export",
    ]);
    const saved = JSON.parse(await readFile(path.join(dir, "pedido-confirmado", "template.json"), "utf8"));
    expect(saved).not.toHaveProperty("exported_at");
    expect(saved.version).toBe("pinga.template.v1");
    expect(first.stdout).toContain("↓ pedido-confirmado v1");

    const second = await run(["templates", "pull", "--dir", dir, "--json"], { env, responses: responses() });
    expect(JSON.parse(second.stdout).templates.map((t: { status: string }) => t.status)).toEqual(["unchanged", "unchanged"]);
  });

  it("com slugs, busca só esses", async () => {
    const dir = await workdir();
    const result = await run(["templates", "pull", "pedido-confirmado", "--dir", dir], {
      env,
      responses: [template("t1", "pedido-confirmado"), { body: rawEnvelope() }],
    });
    expect(result.code).toBe(0);
    expect(result.requests.map((request) => request.url.pathname)).toEqual([
      "/v1/templates/by-slug/pedido-confirmado",
      "/v1/templates/t1/export",
    ]);
  });

  it("recusa slug com path traversal vindo do servidor e não escreve fora de --dir", async () => {
    const root = await workdir();
    const dir = path.join(root, "templates");
    const evil = rawEnvelope({ slug: "../fora" });
    const result = await run(["templates", "pull", "--dir", dir], {
      env,
      responses: [{ body: { data: [{ id: "t1", slug: "../fora" }], has_more: false } }, { body: evil }],
    });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("../fora");
    expect(result.requests.map((request) => request.url.pathname)).toEqual(["/v1/templates"]);
    await expect(readdir(root)).resolves.toEqual([]);
  });

  it("slug hostil (ESC, C1, bidi) vindo do servidor não sai cru no pull", async () => {
    const dir = path.join(await workdir(), "templates");
    const result = await run(["templates", "pull", "--dir", dir], {
      env,
      responses: [{ body: { data: [{ id: "t1", slug: "x\u001b[2Jy\u009bz\u202ew" }], has_more: false } }, { body: rawEnvelope({ slug: "x\u001b[2Jy\u009bz\u202ew" }) }],
    });
    for (const out of [result.stdout, result.stderr]) expect(out).not.toMatch(/[\u001b\u009b\u202e]/);
    expect(result.stderr).toContain("\\u001b");
  });

  it("slug com caractere de controle sai escapado na mensagem de erro", async () => {
    const dir = path.join(await workdir(), "templates");
    const result = await run(["templates", "pull", "--dir", dir], {
      env,
      responses: [{ body: { data: [{ id: "t1", slug: "x\u001b[31my" }], has_more: false } }],
    });
    expect(result.code).not.toBe(0);
    expect(result.stderr).not.toContain("\u001b");
    expect(result.stderr).toContain("\\u001b");
  });

  it("slug com DEL (U+007F) sai escapado e slug comum não muda", async () => {
    const dir = path.join(await workdir(), "templates");
    const result = await run(["templates", "pull", "--dir", dir], {
      env,
      responses: [{ body: { data: [{ id: "t1", slug: "ab\u007fcd" }, { id: "t2", slug: "boas vindas" }], has_more: false } }],
    });
    expect(result.code).not.toBe(0);
    expect(result.stderr).not.toContain("\u007f");
    expect(result.stderr).toContain('"ab\\u007fcd", "boas vindas"');
  });

  it("slug inválido no meio não deixa arquivo parcial: nada é gravado", async () => {
    const dir = path.join(await workdir(), "templates");
    const result = await run(["templates", "pull", "--dir", dir], {
      env,
      responses: [
        { body: { data: [{ id: "t1", slug: "pedido-confirmado" }, { id: "t2", slug: "a/b" }], has_more: false } },
        { body: rawEnvelope() },
      ],
    });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("nada foi gravado");
    expect(result.requests.map((request) => request.url.pathname)).toEqual(["/v1/templates"]);
    await expect(readdir(dir)).rejects.toThrow();
  });
});

describe("pinga templates push", () => {
  it("arquivo sem variables e com text_body vazio converge: o segundo push não cria versão", async () => {
    const dir = await workdir();
    const local = rawEnvelope({ subject: "Novo" });
    const vd = local.version_data as Record<string, unknown>;
    delete vd["variables"];
    vd["text_body"] = "";
    await writeTemplate(dir, local);

    const first = await run(["templates", "push", dir], {
      env,
      responses: [template("t1", "pedido-confirmado"), { body: rawEnvelope() }, template("t1", "pedido-confirmado"), template("t1", "pedido-confirmado", 2)],
    });
    expect(first.code).toBe(0);
    const sent = first.requests[2]?.body as Record<string, unknown>;
    expect(sent).toMatchObject({ variables: [], text_body: null });

    // O remoto guarda o que o primeiro push mandou: variables [] e text_body null.
    const stored = rawEnvelope({ subject: "Novo", version: 2 });
    stored.version_data.variables = [];
    stored.version_data.text_body = null;
    const second = await run(["templates", "push", dir], {
      env,
      responses: [template("t1", "pedido-confirmado", 2), { body: stored }],
    });
    expect(second.code).toBe(0);
    expect(second.requests.map((request) => request.method)).toEqual(["GET", "GET"]);
    expect(second.stdout).toContain("= pedido-confirmado sem mudanças (v2)");
  });
  it("arquivo igual à versão ativa: não escreve nada", async () => {
    const dir = await workdir();
    await writeTemplate(dir, rawEnvelope());
    const result = await run(["templates", "push", dir], { env, responses: [template("t1", "pedido-confirmado"), { body: rawEnvelope() }] });

    expect(result.code).toBe(0);
    expect(result.requests.map((request) => request.method)).toEqual(["GET", "GET"]);
    expect(result.stdout).toContain("= pedido-confirmado sem mudanças (v1)");
  });

  it("slug novo: importa o envelope", async () => {
    const dir = await workdir();
    await writeTemplate(dir, rawEnvelope({ slug: "novo" }));
    const result = await run(["templates", "push", dir, "--json"], {
      env,
      responses: [
        problem(404, { title: "Resource not found" }),
        { status: 201, body: { template: template("t9", "novo").body, warnings: ["remetente não verificado"] } },
      ],
    });

    expect(result.code).toBe(0);
    const importRequest = result.requests[1];
    expect(importRequest?.method).toBe("POST");
    expect(importRequest?.url.pathname).toBe("/v1/templates/import");
    expect(importRequest?.body).toMatchObject({ version: "pinga.template.v1", template: { slug: "novo" } });
    expect(JSON.parse(result.stdout).templates[0]).toMatchObject({ slug: "novo", action: "created", version: 1, warnings: ["remetente não verificado"] });
  });

  it("conteúdo diferente: grava o rascunho e publica", async () => {
    const dir = await workdir();
    await writeTemplate(dir, rawEnvelope({ subject: "Novo assunto" }));
    const result = await run(["templates", "push", "--dir", dir, "--message", "assunto novo"], {
      env,
      responses: [template("t1", "pedido-confirmado"), { body: rawEnvelope() }, template("t1", "pedido-confirmado"), template("t1", "pedido-confirmado", 2)],
    });

    expect(result.code).toBe(0);
    const [, , update, publish] = result.requests;
    expect(update?.method).toBe("PUT");
    expect(update?.url.pathname).toBe("/v1/templates/t1");
    expect(update?.body).toMatchObject({ subject: "Novo assunto", body: rawEnvelope().version_data.mjml });
    expect(publish?.url.pathname).toBe("/v1/templates/t1/publish");
    expect(publish?.body).toEqual({ change_summary: "assunto novo" });
    expect(result.stdout).toContain("~ pedido-confirmado publicado (v2): subject");
  });

  it("só metadados: atualiza sem publicar", async () => {
    const dir = await workdir();
    const envelope = rawEnvelope();
    envelope.template.name = "Nome novo";
    await writeTemplate(dir, envelope);
    const result = await run(["templates", "push", dir], {
      env,
      responses: [template("t1", "pedido-confirmado"), { body: rawEnvelope() }, template("t1", "pedido-confirmado")],
    });

    expect(result.code).toBe(0);
    expect(result.requests.map((request) => request.method)).toEqual(["GET", "GET", "PUT"]);
    expect(result.requests[2]?.body).toEqual({ name: "Nome novo" });
    expect(result.stdout).toContain("metadados atualizados");
  });

  it("--dry-run só lê", async () => {
    const dir = await workdir();
    await writeTemplate(dir, rawEnvelope({ subject: "Novo" }));
    await writeTemplate(dir, rawEnvelope({ slug: "novo" }));
    const result = await run(["templates", "push", dir, "--dry-run"], {
      env,
      responses: [problem(404), template("t1", "pedido-confirmado"), { body: rawEnvelope() }],
    });

    expect(result.code).toBe(0);
    expect(result.requests.every((request) => request.method === "GET")).toBe(true);
    expect(result.stdout).toContain("+ novo seria criado (v1)");
    expect(result.stdout).toContain("~ pedido-confirmado seria publicado (v2): subject");
    expect(result.stderr).toContain("nada foi escrito");
  });

  it("um template recusado não impede os outros, e o código de saída é 1", async () => {
    const dir = await workdir();
    await writeTemplate(dir, rawEnvelope({ slug: "a-quebrado", subject: "x" }));
    await writeTemplate(dir, rawEnvelope({ slug: "b-ok" }));
    const result = await run(["templates", "push", dir, "--json"], {
      env,
      responses: [
        template("t1", "a-quebrado"),
        { body: rawEnvelope({ slug: "a-quebrado" }) },
        problem(422, { errors: { subject: ["Unknown variable."] } }),
        template("t2", "b-ok"),
        { body: rawEnvelope({ slug: "b-ok" }) },
      ],
    });

    expect(result.code).toBe(1);
    const output = JSON.parse(result.stdout) as { templates: Array<{ slug: string; action: string; error?: { trace_id: string } }> };
    expect(output.templates.map((t) => [t.slug, t.action])).toEqual([["a-quebrado", "failed"], ["b-ok", "unchanged"]]);
    expect(output.templates[0]?.error?.trace_id).toMatch(/^00-/);
    expect(result.stderr).toBe("");
  });

  it("erro em modo humano mostra o template, o detalhe e o trace_id", async () => {
    const dir = await workdir();
    await writeTemplate(dir, rawEnvelope({ subject: "x" }));
    const result = await run(["templates", "push", dir], {
      env,
      responses: [template("t1", "pedido-confirmado"), { body: rawEnvelope() }, problem(409, { title: "Conflict", detail: "Template is archived." })],
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("✗ pedido-confirmado");
    expect(result.stderr).toContain("Template is archived.");
    expect(result.stderr).toContain("trace_id:");
  });

  it("arquivo inválido barra tudo antes de qualquer requisição", async () => {
    const dir = await workdir();
    await writeTemplate(dir, rawEnvelope());
    await mkdir(path.join(dir, "zz"), { recursive: true });
    await writeFile(path.join(dir, "zz", "template.json"), "{ quebrado");
    const result = await run(["templates", "push", dir], { env });
    expect(result.code).toBe(1);
    expect(result.requests).toHaveLength(0);
    expect(result.stderr).toContain("não é um JSON válido");
  });

  it("recusa trocar o tipo do template", async () => {
    const dir = await workdir();
    await writeTemplate(dir, visualEnvelope({ slug: "pedido-confirmado" }));
    const result = await run(["templates", "push", dir], {
      env,
      responses: [template("t1", "pedido-confirmado"), { body: rawEnvelope() }],
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("O tipo é fixo na criação");
  });

  it("slug duplicado com caractere de controle sai escapado", async () => {
    const dir = await workdir();
    for (const sub of ["a", "b"]) {
      await mkdir(path.join(dir, sub), { recursive: true });
      await writeFile(path.join(dir, sub, "template.json"), serialize(toFile(rawEnvelope({ slug: "x\u007fy" }))));
    }
    const result = await run(["templates", "push", dir], { env });
    expect(result.code).toBe(1);
    expect(result.stderr).not.toContain("\u007f");
    expect(result.stderr).toContain('"x\\u007fy" aparece em');
  });

  it("slug hostil (ESC, C1, bidi) não sai cru em push", async () => {
    const dir = await workdir();
    await writeTemplate(dir, rawEnvelope({ slug: "x" }));
    const file = path.join(dir, "x", "template.json");
    await writeFile(file, serialize(toFile(rawEnvelope({ slug: "x\u001b[2Jy\u009bz\u202ew" }))));
    const result = await run(["templates", "push", dir, "--dry-run"], { env, responses: [problem(404)] });
    for (const out of [result.stdout, result.stderr]) expect(out).not.toMatch(/[\u001b\u009b\u202e]/);
    expect(result.stdout).toContain("x\\u001b[2Jy\\u009bz\\u202ew");
  });

  // ESC é inválido em nome de arquivo no Windows: só aqui o diretório hostil é criado de verdade.
  it.skipIf(process.platform === "win32")("caminho hostil (ESC, bidi) não sai cru em push", async () => {
    const dir = await workdir();
    const sub = path.join(dir, "a\u001bb\u202e");
    await mkdir(sub, { recursive: true });
    await writeFile(path.join(sub, "template.json"), serialize(toFile(rawEnvelope({ slug: "x" }))));
    const result = await run(["templates", "push", dir, "--dry-run"], { env, responses: [problem(404)] });
    for (const out of [result.stdout, result.stderr]) expect(out).not.toMatch(/[\u001b\u009b\u202e]/);
  });

  it("diretório sem template.json", async () => {
    const result = await run(["templates", "push", await workdir()], { env });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Nenhum template.json");
  });
});
