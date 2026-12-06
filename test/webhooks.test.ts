import { createHmac } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "./helpers.js";

const secret = "whsec_novo_0123456789abcdef";
const oldSecret = "whsec_antigo_0123456789abcdef";
const payload = JSON.stringify({
  id: "evt_1",
  type: "email.delivered",
  created_at: "2026-12-05T12:00:00Z",
  data: { delivery: { id: "d1", status: "delivered" } },
});
const now = () => Math.floor(Date.now() / 1000);
const sign = (body: string, key: string, t = now()) => `t=${t},v1=${createHmac("sha256", key).update(`${t}.${body}`).digest("hex")}`;

async function tempFile(name: string, content: string): Promise<string> {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), "pinga-cli-webhook-")), name);
  await writeFile(file, content);
  return file;
}

describe("pinga webhooks verify", () => {
  it("assinatura válida: código 0, evento resumido e nenhuma chamada à API", async () => {
    const result = await run(["webhooks", "verify", "--payload", payload, "--signature", sign(payload, secret), "--secret", secret]);
    expect(result.code).toBe(0);
    expect(result.requests).toHaveLength(0);
    expect(result.stdout).toContain("Assinatura válida: evento email.delivered (evt_1)");
    expect(result.stdout).toContain("Entrega: d1 (delivered)");
  });

  it("lê corpo de arquivo, segredo de arquivo e do ambiente; aceita qualquer um na rotação", async () => {
    const body = await tempFile("corpo.json", payload);
    const secretFile = await tempFile("segredo.txt", `${oldSecret}\n`);
    const result = await run(["webhooks", "verify", "--payload-file", body, "--signature", sign(payload, secret), "--secret-file", secretFile, "--json"], {
      env: { PINGA_WEBHOOK_SECRET: secret },
    });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ valid: true, event: { id: "evt_1", type: "email.delivered" } });
  });

  it("lê o corpo da entrada padrão com --payload-file -", async () => {
    const result = await run(["webhooks", "verify", "--payload-file", "-", "--signature", sign(payload, secret), "--secret", secret], { stdin: payload });
    expect(result.code).toBe(0);
  });

  it("corpo reformatado não confere: código 1 e dica, sem vazar o segredo", async () => {
    const reformatted = JSON.stringify(JSON.parse(payload), null, 2);
    const result = await run(["webhooks", "verify", "--payload", reformatted, "--signature", sign(payload, secret), "--secret", secret]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("signature_mismatch");
    expect(result.stderr).toContain("corpo é o bruto");
    expect(result.stdout + result.stderr).not.toContain(secret);
  });

  it("assinatura antiga: recusa por horário, e --ignore-timestamp aceita", async () => {
    const old = sign(payload, secret, now() - 3600);
    const refused = await run(["webhooks", "verify", "--payload", payload, "--signature", old, "--secret", secret, "--json"]);
    expect(refused.code).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({ valid: false, reason: "timestamp_out_of_tolerance" });

    const accepted = await run(["webhooks", "verify", "--payload", payload, "--signature", old, "--secret", secret, "--ignore-timestamp"]);
    expect(accepted.code).toBe(0);

    const tolerant = await run(["webhooks", "verify", "--payload", payload, "--signature", old, "--secret", secret, "--tolerance", "7200"]);
    expect(tolerant.code).toBe(0);
  });

  it.each([
    [["--payload", "{}", "--secret", "x"], "--signature é obrigatório"],
    [["--signature", "t=1,v1=a", "--secret", "x"], "Informe --payload ou --payload-file"],
    [["--signature", "t=1,v1=a", "--payload", "{}"], "Informe o segredo"],
    [["--signature", "t=1,v1=a", "--payload", "{}", "--secret", "x", "--tolerance", "1", "--ignore-timestamp"], "não os dois"],
  ])("erro de uso %j", async (args, message) => {
    const result = await run(["webhooks", "verify", ...args]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
  });

  it("header malformado", async () => {
    const result = await run(["webhooks", "verify", "--payload", payload, "--signature", "lixo", "--secret", secret]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("malformed_signature");
  });
});

describe("pinga webhooks verify: bytes, redação e corpo", () => {
  const signBytes = (body: Buffer, key: string, t = now()) =>
    `t=${t},v1=${createHmac("sha256", key).update(Buffer.concat([Buffer.from(`${t}.`), body])).digest("hex")}`;

  it("stdin com caractere multibyte partido entre chunks confere (lê bytes, não texto)", async () => {
    const body = Buffer.from(JSON.stringify({ id: "evt_2", type: "email.delivered", created_at: "2026-12-05T12:00:00Z", data: { nome: "Conceição" } }));
    const cut = body.indexOf(Buffer.from("ç")) + 1; // no meio dos dois bytes do ç
    const result = await run(["webhooks", "verify", "--payload-file", "-", "--signature", signBytes(body, secret), "--secret", secret], {
      stdin: [new Uint8Array(body.subarray(0, cut)), new Uint8Array(body.subarray(cut))],
    });
    expect(result.stderr).not.toContain("signature_mismatch");
    expect(result.code).toBe(0);
  });

  it("stdin com byte que não é UTF-8 é assinado sobre os bytes, sem virar U+FFFD", async () => {
    const body = Buffer.concat([Buffer.from('{"id":"evt_3","type":"email.delivered","created_at":"2026-12-05T12:00:00Z","x":"'), Buffer.from([0xff]), Buffer.from('"}')]);
    const result = await run(["webhooks", "verify", "--payload-file", "-", "--signature", signBytes(body, secret), "--secret", secret, "--json"], {
      stdin: [new Uint8Array(body.subarray(0, 40)), new Uint8Array(body.subarray(40))],
    });
    expect(result.stdout).not.toContain("signature_mismatch");
    expect(result.code).toBe(0);
  });

  it("o segredo do webhook ecoado no corpo sai redigido na saída --json", async () => {
    const leaky = JSON.stringify({ id: "evt_4", type: "email.delivered", created_at: "2026-12-05T12:00:00Z", data: { note: secret } });
    const result = await run(["webhooks", "verify", "--payload", leaky, "--signature", sign(leaky, secret), "--secret", secret, "--json"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("[redacted]");
    expect(result.stdout + result.stderr).not.toContain(secret);
  });

  it("segredo curto também é redigido", async () => {
    const short = "s3cr3t";
    const leaky = JSON.stringify({ id: "evt_5", type: "email.delivered", created_at: "2026-12-05T12:00:00Z", data: { note: short } });
    const result = await run(["webhooks", "verify", "--payload", leaky, "--signature", sign(leaky, short), "--secret", short, "--json"]);
    expect(result.code).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(short);
  });

  it("corpo assinado que é JSON null: erro claro, não 'Erro inesperado'", async () => {
    const result = await run(["webhooks", "verify", "--payload", "null", "--signature", sign("null", secret), "--secret", secret]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("não é um evento de webhook");
    expect(result.stderr).not.toContain("inesperado");
  });
});
