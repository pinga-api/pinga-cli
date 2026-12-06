import { describe, expect, it } from "vitest";
import { escapeSlug, quoteSlug } from "../src/format.js";

describe("escapeSlug / quoteSlug", () => {
  it("slug comum não muda", () => {
    expect(escapeSlug("boas-vindas")).toBe("boas-vindas");
    expect(quoteSlug("boas-vindas")).toBe('"boas-vindas"');
  });

  it.each([
    ["ESC", "\u001b", "\\u001b"],
    ["DEL", "\u007f", "\\u007f"],
    ["C1 CSI", "\u009b", "\\u009b"],
    ["C1 NEL", "\u0085", "\\u0085"],
    ["RLO", "‮", "\\u202e"],
    ["LRI", "⁦", "\\u2066"],
    ["LINE SEPARATOR", " ", "\\u2028"],
    ["PARAGRAPH SEPARATOR", " ", "\\u2029"],
    ["ZWSP", "​", "\\u200b"],
  ])("escapa %s", (_name, char, escaped) => {
    for (const out of [escapeSlug(`a${char}b`), quoteSlug(`a${char}b`)]) {
      expect(out).not.toContain(char);
      expect(out).toContain(`a${escaped}b`);
    }
  });
});

describe("quoteSlug: intervalos bidi e BOM", () => {
  it.each([
    ["LRI U+2066", "⁦", "\\u2066"],
    ["RLI U+2067", "⁧", "\\u2067"],
    ["FSI U+2068", "⁨", "\\u2068"],
    ["PDI U+2069", "⁩", "\\u2069"],
    ["BOM U+FEFF", "﻿", "\\ufeff"],
  ])("escapa %s", (_name, char, escaped) => {
    expect(quoteSlug(`a${char}b`)).toBe(`"a${escaped}b"`);
    expect(quoteSlug(`a${char}b`)).not.toContain(char);
  });
});
