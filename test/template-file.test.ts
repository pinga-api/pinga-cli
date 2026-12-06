import { describe, expect, it } from "vitest";
import { diff, kindOf, parseTemplateFile, sameValue, toFile, updateParams, type TemplateFile } from "../src/template-file.js";
import { rawEnvelope, visualEnvelope } from "./fixtures.js";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe("toFile", () => {
  it("tira só o exported_at", () => {
    const file = toFile(rawEnvelope());
    expect(file).not.toHaveProperty("exported_at");
    expect(file.version).toBe("pinga.template.v1");
    expect(file.version_data.mjml).toBe(rawEnvelope().version_data.mjml);
  });
});

describe("diff", () => {
  it("arquivo igual ao export não tem diferença, mesmo com outra ordem de chaves e null ausente", () => {
    const remote = toFile(rawEnvelope());
    const local = JSON.parse(JSON.stringify({ version_data: remote.version_data, template: remote.template, version: remote.version })) as TemplateFile;
    delete (local.template as Record<string, unknown>)["description"];
    (remote.template as Record<string, unknown>)["description"] = null;
    expect(diff(local, remote)).toEqual({ metadata: [], content: [] });
  });

  it("ignora version_data.version, source e blocks", () => {
    const remote = toFile(rawEnvelope());
    const local = clone(remote);
    local.version_data.version = 99;
    local.source = { organization_id_hash: "x" };
    expect(diff(local, remote)).toEqual({ metadata: [], content: [] });
  });

  it("separa metadados de conteúdo", () => {
    const remote = toFile(rawEnvelope());
    const local = clone(remote);
    local.template.name = "Outro nome";
    local.version_data.subject = "Outro assunto";
    expect(diff(local, remote)).toEqual({ metadata: ["name"], content: ["subject"] });
  });

  it("num template visual, só document e variáveis contam", () => {
    const remote = toFile(visualEnvelope());
    const local = clone(remote);
    local.version_data.mjml = "<mjml>editado à mão</mjml>";
    expect(diff(local, remote).content).toEqual([]);
    (local.version_data.document as { subject: string }).subject = "novo";
    expect(diff(local, remote).content).toEqual(["document"]);
  });
});

describe("updateParams", () => {
  it("template cru manda subject, body e text_body; metadados só os que mudaram", () => {
    const remote = toFile(rawEnvelope());
    const local = clone(remote);
    local.template.description = "nova";
    local.version_data.mjml = "<mjml>novo</mjml>";
    expect(updateParams(local, remote, diff(local, remote))).toEqual({
      description: "nova",
      subject: remote.version_data.subject,
      body: "<mjml>novo</mjml>",
      text_body: remote.version_data.text_body,
      variables: remote.version_data.variables,
    });
  });

  it("template visual manda só document e variáveis", () => {
    const remote = toFile(visualEnvelope());
    const local = clone(remote);
    (local.version_data.document as { subject: string }).subject = "novo";
    const params = updateParams(local, remote, diff(local, remote));
    expect(Object.keys(params).sort()).toEqual(["document", "variables"]);
  });

  it("só metadados: nada de conteúdo, e portanto nenhum rascunho", () => {
    const remote = toFile(rawEnvelope());
    const local = clone(remote);
    local.template.name = "x";
    expect(updateParams(local, remote, diff(local, remote))).toEqual({ name: "x" });
  });
});

describe("parseTemplateFile", () => {
  it.each([
    ["{", "não é um JSON válido"],
    ['{"version":"pinga.template.v2","template":{"slug":"a"},"version_data":{}}', "pinga.template.v1"],
    ['{"version":"pinga.template.v1","template":{},"version_data":{}}', "template.slug"],
    ['{"version":"pinga.template.v1","template":{"slug":"a"}}', "version_data"],
  ])("recusa %s", (text, message) => {
    expect(() => parseTemplateFile(text, "x.json")).toThrow(message);
  });

  it("kindOf olha o document", () => {
    expect(kindOf(toFile(rawEnvelope()))).toBe("raw");
    expect(kindOf(toFile(visualEnvelope()))).toBe("visual");
  });

  it("sameValue compara estrutura", () => {
    expect(sameValue({ a: 1, b: [1, { c: null }] }, { b: [1, {}], a: 1 })).toBe(true);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
  });
});

describe("parseTemplateFile: origem hostil", () => {
  it.each(["\u001b[31m", "\u202e", "\u009b"])("escapa %j no caminho em todas as mensagens", (raw) => {
    const source = `dir/${raw}/template.json`;
    const texts = ["{ quebrado", "[]", '{"version":"x"}', '{"version":"pinga.template.v1","template":{}}', '{"version":"pinga.template.v1","template":{"slug":"a"}}'];
    for (const text of texts) {
      let message = "";
      try {
        parseTemplateFile(text, source);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain("template.json");
      expect(message).not.toContain(raw);
      expect(message).toContain("\\u");
    }
  });
});
