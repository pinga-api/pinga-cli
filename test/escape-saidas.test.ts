import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readConfig, writeConfig } from "../src/config.js";
import { serialize, toFile } from "../src/template-file.js";
import { rawEnvelope } from "./fixtures.js";
import { LIVE_KEY, problem, run } from "./helpers.js";

const env = { PINGA_API_KEY: LIVE_KEY };
const HOSTILE = "a\u001b[2Jb\u009bc‮d";
const ESCAPED = "a\\u001b[2Jb\\u009bc\\u202ed";
const RAW = /[\u001b\u009b‮]/;
const isWindows = process.platform === "win32";

async function tmp(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), "pinga-cli-escape-"));
}

/** Nada é criado com ESC/bidi: o caminho não existe, só aparece na mensagem. */
async function missing(): Promise<string> {
  return path.join(await tmp(), HOSTILE);
}

function expectEscaped(text: string): void {
  expect(text).not.toMatch(RAW);
  expect(text).toContain(ESCAPED);
}

async function rejection(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(Error);
  return (error as Error).message;
}

describe("caminho e erro do fs não saem crus", () => {
  it("webhooks --payload-file inexistente", async () => {
    const result = await run(["webhooks", "verify", "--payload-file", await missing(), "--signature", "t=1,v1=00", "--secret", "s"]);
    expect(result.code).not.toBe(0);
    expectEscaped(result.stderr);
  });

  it("webhooks --secret-file inexistente", async () => {
    const result = await run(["webhooks", "verify", "--payload-file", "-", "--signature", "t=1,v1=00", "--secret-file", await missing()], { stdin: "{}" });
    expect(result.code).not.toBe(0);
    expectEscaped(result.stderr);
  });

  it("emails send com --html-file inexistente", async () => {
    const result = await run(["emails", "send", "--to", "a@b.c", "--from", "x@y.z", "--subject", "s", "--html-file", await missing()], { env });
    expect(result.code).not.toBe(0);
    expectEscaped(result.stderr);
  });

  it("templates push com caminho inexistente", async () => {
    const result = await run(["templates", "push", await missing()], { env });
    expect(result.code).toBe(1);
    expectEscaped(result.stderr);
  });

  it("comando desconhecido ecoa a entrada escapada", async () => {
    const result = await run([HOSTILE]);
    expect(result.code).not.toBe(0);
    expectEscaped(result.stderr);
  });

  it.skipIf(isWindows)("config: erro de leitura (ENOTDIR) escapa caminho e error.message", async () => {
    const file = path.join(await tmp(), "arquivo");
    await writeFile(file, "x");
    const message = await rejection(readConfig(path.join(file, HOSTILE)));
    expect(message).toMatch(/^Não consegui ler /);
    expectEscaped(message);
    expect(message.split(ESCAPED).length).toBe(3); // no caminho e no error.message
  });

  it.skipIf(isWindows)("config: JSON inválido e formato errado escapam o caminho", async () => {
    const dir = path.join(await tmp(), HOSTILE);
    await mkdir(dir);
    await writeFile(path.join(dir, "bad.json"), "{");
    await writeFile(path.join(dir, "shape.json"), "[]");
    expectEscaped(await rejection(readConfig(path.join(dir, "bad.json"))));
    expectEscaped(await rejection(readConfig(path.join(dir, "shape.json"))));
  });

  it.skipIf(isWindows)("config: falha ao gravar escapa caminho e error.message", async () => {
    const target = path.join(await tmp(), HOSTILE);
    await mkdir(path.join(target, "cheio"), { recursive: true });
    const message = await rejection(writeConfig(target, { profiles: {} }));
    expect(message).toMatch(/^Não consegui gravar /);
    expectEscaped(message);
    expect(message.split(ESCAPED).length).toBeGreaterThanOrEqual(3);
  });
});

describe.skipIf(isWindows)("templates: caminho hostil no filesystem", () => {
  async function hostileTemplate(slug = "x"): Promise<{ root: string; file: string }> {
    const root = await tmp();
    const file = path.join(root, HOSTILE, "template.json");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, serialize(toFile(rawEnvelope({ slug }))));
    return { root, file };
  }

  it("sem arquivos", async () => {
    const dir = path.join(await tmp(), HOSTILE);
    await mkdir(dir);
    const result = await run(["templates", "push", dir], { env });
    expect(result.stderr).toContain("Nenhum template.json");
    expectEscaped(result.stderr);
  });

  it("slug duplicado", async () => {
    const { root } = await hostileTemplate("dup");
    await mkdir(path.join(root, "outro"));
    await writeFile(path.join(root, "outro", "template.json"), serialize(toFile(rawEnvelope({ slug: "dup" }))));
    const result = await run(["templates", "push", root], { env });
    expect(result.stderr).toContain("aparece em");
    expectEscaped(result.stderr);
  });

  it("falha no push", async () => {
    const { root } = await hostileTemplate();
    const result = await run(["templates", "push", root], { env, responses: [problem(500), problem(500), problem(500)] });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("✗ x (");
    expectEscaped(result.stderr);
  });

  it("caminho do pull", async () => {
    const dir = path.join(await tmp(), HOSTILE);
    const result = await run(["templates", "pull", "--dir", dir], {
      env,
      responses: [{ body: { data: [{ id: "t1", slug: "x" }], has_more: false } }, { body: rawEnvelope({ slug: "x" }) }],
    });
    expect(result.code).toBe(0);
    expectEscaped(result.stdout);
  });
});

describe("caminho comum não muda", () => {
  it("templates push com caminho inexistente sem caracteres especiais", async () => {
    const dir = path.join(await tmp(), "nao-existe");
    const result = await run(["templates", "push", dir], { env });
    expect(result.stderr).toContain(`${dir} não existe.`);
  });
});
