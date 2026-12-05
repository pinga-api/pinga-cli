import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import type { InputStream } from "../src/io.js";
import { readSecret } from "../src/prompt.js";

function fakeTerminal() {
  const emitter = new EventEmitter();
  const rawModes: boolean[] = [];
  const stream = Object.assign(emitter, {
    isTTY: true,
    setRawMode: (mode: boolean) => rawModes.push(mode),
    setEncoding: () => undefined,
    resume: () => undefined,
    pause: () => undefined,
    async *[Symbol.asyncIterator]() {},
  }) as unknown as InputStream & EventEmitter;
  return { stream, rawModes };
}

describe("readSecret no terminal", () => {
  it("não ecoa, trata backspace e devolve o terminal ao modo normal", async () => {
    const { stream, rawModes } = fakeTerminal();
    let written = "";
    const promise = readSecret(stream, { write: (chunk: string) => (written += chunk) }, "Chave: ");
    stream.emit("data", "pg_test_abX");
    stream.emit("data", "\u007fc\r");

    await expect(promise).resolves.toBe("pg_test_abc");
    expect(written).toBe("Chave: \n");
    expect(rawModes).toEqual([true, false]);
  });

  it("Ctrl+C cancela", async () => {
    const { stream, rawModes } = fakeTerminal();
    const promise = readSecret(stream, { write: () => undefined }, "> ");
    stream.emit("data", "abc\u0003");
    await expect(promise).rejects.toThrow("Cancelado.");
    expect(rawModes).toEqual([true, false]);
  });
});
