import { describe, expect, it } from "vitest";
import { stringifyJson } from "../src/format.js";
import { LIVE_KEY, problem, run } from "./helpers.js";

const env = { PINGA_API_KEY: LIVE_KEY };
// C1 (CSI), DEL, bidi, U+2028 e ESC: o JSON.stringify puro só escapa o ESC.
const HOSTILE = "a\u009b2Jb\u007fc\u202ed\u2028e\u001bf";
const RAW = /[\u001b\u007f\u009b\u202e\u2028]/;

describe("--json não deixa passar caractere perigoso", () => {
  it("stringifyJson: escapa e continua JSON válido com o mesmo valor", () => {
    const text = stringifyJson({ v: HOSTILE, n: 1 });
    expect(text).not.toMatch(RAW);
    expect(text).toContain("a\\u009b2Jb\\u007fc\\u202ed\\u2028e\\u001bf");
    expect(JSON.parse(text)).toEqual({ v: HOSTILE, n: 1 });
  });

  it("stringifyJson: dado comum sai igual ao JSON.stringify", () => {
    const value = { nome: "Ana", acentos: "ação ✓", lista: [1, "x\ny"], vazio: {} };
    expect(stringifyJson(value)).toBe(JSON.stringify(value, null, 2));
  });

  it("stdout (outJson): resposta da API", async () => {
    const result = await run(["emails", "send", "--to", "a@b.c", "--from", "x@y.z", "--subject", "s", "--html", "<p>x</p>", "--json"], {
      env,
      responses: [{ status: 202, body: { delivery_id: HOSTILE, status: "queued" } }],
    });
    expect(result.code).toBe(0);
    expect(result.stdout).not.toMatch(RAW);
    expect(JSON.parse(result.stdout).delivery_id).toBe(HOSTILE);
  });

  it("stderr (main.ts): erro da API renderizado em --json", async () => {
    const result = await run(["deliveries", "get", "d1", "--json"], { env, responses: [problem(422, { detail: HOSTILE })] });
    expect(result.code).not.toBe(0);
    expect(result.stderr).not.toMatch(RAW);
    expect(JSON.parse(result.stderr).error.detail).toBe(HOSTILE);
  });
});

describe("stringifyJson com valor não serializável", () => {
  it.each([
    ["undefined", undefined],
    ["função", () => 1],
    ["símbolo", Symbol("x")],
  ])("%s não lança e devolve null", (_nome, value) => {
    expect(stringifyJson(value)).toBe("null");
  });
});
