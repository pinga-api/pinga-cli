import { quoteSlug } from "./format.js";
import type { ParseArgsConfig } from "node:util";
import type { Context } from "./context.js";
import { UsageError } from "./errors.js";

export type OptionsConfig = NonNullable<ParseArgsConfig["options"]>;
export type Values = Record<string, string | boolean | Array<string | boolean> | undefined>;

export interface Command {
  /** Nome como aparece na linha de comando, ex.: `["deliveries", "list"]`. */
  name: readonly string[];
  summary: string;
  /** Texto do `--help`, sem as opções globais (o despachante acrescenta). */
  help: string;
  options: OptionsConfig;
  /** Quantos argumentos posicionais o comando aceita. */
  positionals: { min: number; max: number; names?: string };
  run(ctx: Context, values: Values, positionals: string[]): Promise<void>;
}

/** Valor de uma flag de texto; erro de uso se ela for obrigatória e faltar. */
export function stringFlag(values: Values, name: string): string | undefined;
export function stringFlag(values: Values, name: string, required: true): string;
export function stringFlag(values: Values, name: string, required = false): string | undefined {
  const value = values[name];
  if (typeof value === "string" && value.length > 0) return value;
  if (required) throw new UsageError(`--${name} é obrigatório.`);
  return undefined;
}

export function listFlag(values: Values, name: string): string[] {
  const value = values[name];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return typeof value === "string" ? [value] : [];
}

export function booleanFlag(values: Values, name: string): boolean {
  return values[name] === true;
}

export function integerFlag(values: Values, name: string, range: { min: number; max: number }): number | undefined {
  const raw = stringFlag(values, name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < range.min || value > range.max) {
    throw new UsageError(`--${name} precisa ser um inteiro entre ${range.min} e ${range.max}.`);
  }
  return value;
}

/** Converte `chave=valor` em par; o valor pode conter `=`. */
export function parsePair(raw: string, flag: string, separator: RegExp = /=/): [string, string] {
  const match = separator.exec(raw);
  if (!match || match.index === 0) {
    throw new UsageError(`--${flag} espera chave=valor, recebeu ${quoteSlug(raw)}.`);
  }
  return [raw.slice(0, match.index).trim(), raw.slice(match.index + match[0].length)];
}
