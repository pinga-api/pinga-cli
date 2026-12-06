import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { CliError } from "./errors.js";
import type { Io } from "./io.js";
import { escapeSlug, quoteSlug } from "./format.js";

export const DEFAULT_PROFILE = "default";
const PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export interface Profile {
  api_key?: string | undefined;
  base_url?: string | undefined;
}

export interface ConfigFile {
  profiles: Record<string, Profile>;
}

/**
 * Onde fica o arquivo de configuração:
 * - Windows: `%APPDATA%\pinga\config.json`;
 * - demais: `$XDG_CONFIG_HOME/pinga/config.json`, com `~/.config` como padrão.
 *
 * `PINGA_CONFIG_DIR` troca o diretório inteiro (testes, CI, mais de uma conta na mesma máquina).
 */
export function configPath(io: Io): string {
  // O sistema vem do `Io`, não do módulo `path` nativo: assim o cálculo é o mesmo em qualquer máquina.
  const paths = io.platform === "win32" ? path.win32 : path.posix;
  const override = io.env["PINGA_CONFIG_DIR"];
  if (override) return paths.join(override, "config.json");

  if (io.platform === "win32") {
    const appData = io.env["APPDATA"] || paths.join(io.homedir, "AppData", "Roaming");
    return paths.join(appData, "pinga", "config.json");
  }

  const xdg = io.env["XDG_CONFIG_HOME"];
  const base = xdg && paths.isAbsolute(xdg) ? xdg : paths.join(io.homedir, ".config");
  return paths.join(base, "pinga", "config.json");
}

export function assertProfileName(name: string): string {
  if (!PROFILE_NAME.test(name)) {
    throw new CliError(`Nome de perfil inválido: ${quoteSlug(name)}. Use letras, números, "-" e "_" (até 64 caracteres).`);
  }
  return name;
}

export async function readConfig(file: string): Promise<ConfigFile> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isNotFound(error)) return { profiles: {} };
    throw new CliError(`Não consegui ler ${escapeSlug(file)}: ${describe(error)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new CliError(`${escapeSlug(file)} não é um JSON válido. Corrija o arquivo ou apague-o e rode \`pinga login\` de novo.`);
  }

  if (!isRecord(parsed) || (parsed["profiles"] !== undefined && !isRecord(parsed["profiles"]))) {
    throw new CliError(`${escapeSlug(file)} não tem o formato esperado ({ "profiles": { ... } }).`);
  }

  const profiles: Record<string, Profile> = {};
  for (const [name, value] of Object.entries((parsed["profiles"] ?? {}) as Record<string, unknown>)) {
    if (!isRecord(value)) continue;
    profiles[name] = {
      api_key: typeof value["api_key"] === "string" ? value["api_key"] : undefined,
      base_url: typeof value["base_url"] === "string" ? value["base_url"] : undefined,
    };
  }
  return { profiles };
}

/**
 * Grava com permissão `0600` (diretório `0700`): o arquivo guarda a API key em texto puro, como o
 * `~/.aws/credentials` e o `~/.npmrc`. A escrita é atômica (arquivo temporário + rename), então um
 * Ctrl+C no meio não deixa a configuração pela metade.
 */
export async function writeConfig(file: string, config: ConfigFile): Promise<void> {
  const dir = path.dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });

  const temp = `${file}.${process.pid}.tmp`;
  const body = `${JSON.stringify(config, null, 2)}\n`;
  try {
    await writeFile(temp, body, { mode: 0o600 });
    // `mode` do writeFile passa pela umask; o chmod garante 0600 mesmo assim.
    await chmod(temp, 0o600);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw new CliError(`Não consegui gravar ${escapeSlug(file)}: ${describe(error)}`);
  }
}

function isNotFound(error: unknown): boolean {
  return isRecord(error) && error["code"] === "ENOENT";
}

/** Mensagem do sistema de arquivos traz o caminho cru: escapa ESC, C1 e bidi. */
function describe(error: unknown): string {
  return escapeSlug(error instanceof Error ? error.message : String(error));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
