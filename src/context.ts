import { DEFAULT_BASE_URL, Pinga } from "@pinga/sdk";
import { assertProfileName, configPath, DEFAULT_PROFILE, readConfig, type ConfigFile } from "./config.js";
import { CliError, redact } from "./errors.js";
import { stringifyJson } from "./format.js";
import type { Io } from "./io.js";
import { VERSION } from "./version.js";

export interface GlobalFlags {
  profile?: string | undefined;
  baseUrl?: string | undefined;
  json: boolean;
}

export type KeySource = "env" | "profile";

export interface Credentials {
  apiKey: string;
  baseUrl: string;
  source: KeySource;
}

/** Estado de uma execução: perfil escolhido, formato de saída e acesso ao cliente da API. */
export class Context {
  readonly io: Io;
  readonly json: boolean;
  readonly profile: string;
  readonly configFile: string;
  readonly #baseUrlFlag: string | undefined;
  /** Chaves conhecidas nesta execução, para a redação de toda saída. */
  readonly #secrets: string[] = [];
  readonly #shortSecrets: string[] = [];
  #config: ConfigFile | undefined;

  constructor(io: Io, flags: GlobalFlags) {
    this.io = io;
    this.json = flags.json;
    this.profile = assertProfileName(flags.profile ?? io.env["PINGA_PROFILE"] ?? DEFAULT_PROFILE);
    this.configFile = configPath(io);
    this.#baseUrlFlag = flags.baseUrl;
    const envKey = io.env["PINGA_API_KEY"];
    if (envKey) this.#secrets.push(envKey);
  }

  /**
   * `anyLength`: redige mesmo se for curto (segredo de webhook informado pelo usuário). Sem ele,
   * vale o mínimo de 8 caracteres do `redact`, para não mutilar a saída com trechos comuns.
   */
  rememberSecret(secret: string, options: { anyLength?: boolean } = {}): void {
    if (options.anyLength) this.#shortSecrets.push(secret);
    else this.#secrets.push(secret);
  }

  async config(): Promise<ConfigFile> {
    if (this.#config === undefined) {
      this.#config = await readConfig(this.configFile);
      for (const profile of Object.values(this.#config.profiles)) {
        if (profile.api_key) this.#secrets.push(profile.api_key);
      }
    }
    return this.#config;
  }

  /** `--base-url` > `PINGA_BASE_URL` > `base_url` do perfil > produção. */
  async baseUrl(): Promise<string> {
    if (this.#baseUrlFlag) return this.#baseUrlFlag;
    const fromEnv = this.io.env["PINGA_BASE_URL"];
    if (fromEnv) return fromEnv;
    const config = await this.config();
    return config.profiles[this.profile]?.base_url ?? DEFAULT_BASE_URL;
  }

  /** `PINGA_API_KEY` no ambiente tem precedência sobre o perfil do arquivo de configuração. */
  async credentials(): Promise<Credentials> {
    const baseUrl = await this.baseUrl();
    const fromEnv = this.io.env["PINGA_API_KEY"];
    if (fromEnv) return { apiKey: fromEnv, baseUrl, source: "env" };

    const config = await this.config();
    const apiKey = config.profiles[this.profile]?.api_key;
    if (apiKey) return { apiKey, baseUrl, source: "profile" };

    const hint = this.profile === DEFAULT_PROFILE ? "pinga login" : `pinga login --profile ${this.profile}`;
    throw new CliError(`Nenhuma API key para o perfil "${this.profile}". Rode \`${hint}\` ou defina PINGA_API_KEY.`);
  }

  createClient(apiKey: string, baseUrl: string): Pinga {
    this.rememberSecret(apiKey);
    return new Pinga({
      apiKey,
      baseUrl,
      fetch: this.io.fetch,
      defaultHeaders: { "User-Agent": `pinga-cli/${VERSION}` },
    });
  }

  async client(): Promise<Pinga> {
    const { apiKey, baseUrl } = await this.credentials();
    return this.createClient(apiKey, baseUrl);
  }

  /** Escreve uma linha no stdout, já redigida. */
  out(text = ""): void {
    this.io.stdout.write(`${redact(text, this.#secrets, this.#shortSecrets)}\n`);
  }

  /** Escreve uma linha no stderr, já redigida. Avisos e progresso, nunca o resultado. */
  err(text = ""): void {
    this.io.stderr.write(`${redact(text, this.#secrets, this.#shortSecrets)}\n`);
  }

  /** Resultado em `--json`: um documento JSON no stdout. */
  outJson(value: unknown): void {
    this.out(stringifyJson(value));
  }

  errJson(value: unknown): void {
    this.err(stringifyJson(value));
  }

  redact(text: string): string {
    return redact(text, this.#secrets, this.#shortSecrets);
  }
}
