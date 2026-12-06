import { escapeSlug } from "../format.js";
import { PingaError } from "@pinga/sdk";
import { booleanFlag, type Command } from "../command.js";
import { writeConfig } from "../config.js";
import { CliError } from "../errors.js";
import { readSecret } from "../prompt.js";

const API_KEY_FORMAT = /^pg_(live|test)_[A-Za-z0-9]{32}$/;

export const login: Command = {
  name: ["login"],
  summary: "Grava a API key no arquivo de configuração",
  help: `Uso: pinga login [--profile <nome>] [--base-url <url>] [--skip-verify]

Pede a API key sem ecoar e grava no perfil escolhido, em arquivo com permissão 0600.
Antes de gravar, confere a chave contra a API (uma listagem de entregas com limit 1).

Sem terminal, lê a chave da primeira linha da entrada padrão:
  printf '%s' "$CHAVE" | pinga login --profile ci

Opções:
  --skip-verify   grava sem conferir a chave contra a API`,
  options: {
    "skip-verify": { type: "boolean" },
  },
  positionals: { min: 0, max: 0 },
  async run(ctx, values) {
    if (ctx.io.env["PINGA_API_KEY"]) {
      ctx.err("Aviso: PINGA_API_KEY está definida e continua tendo precedência sobre o arquivo de configuração.");
    }

    const apiKey = (await readSecret(ctx.io.stdin, ctx.io.stderr, "API key (pg_live_... ou pg_test_...): ")).trim();
    ctx.rememberSecret(apiKey);
    if (!apiKey) throw new CliError("Nenhuma API key informada.");
    const match = API_KEY_FORMAT.exec(apiKey);
    if (!match) {
      // A chave digitada não entra na mensagem, nem mascarada.
      throw new CliError("A chave não tem o formato esperado: pg_live_ ou pg_test_ seguido de 32 letras e números.");
    }
    const mode = match[1] as "live" | "test";

    const config = await ctx.config();
    const targetBaseUrl = await ctx.baseUrl();
    const verify = !booleanFlag(values, "skip-verify");
    if (verify) {
      try {
        await ctx.createClient(apiKey, targetBaseUrl).deliveries.list({ limit: 1 }, { maxRetries: 1 });
      } catch (error) {
        if (error instanceof PingaError && error.status === 401) {
          throw new CliError(
            `A API recusou a chave (HTTP 401) em ${targetBaseUrl}. Confira se ela foi revogada ou se é de outro ambiente.${
              error.traceId ? ` trace_id: ${error.traceId}` : ""
            }`,
          );
        }
        throw error;
      }
    }

    const previous = config.profiles[ctx.profile] ?? {};
    // Só `--base-url` fica gravado no perfil; `PINGA_BASE_URL` vale para a execução, não para sempre.
    const baseUrl = typeof values["base-url"] === "string" ? values["base-url"] : previous.base_url;
    config.profiles[ctx.profile] = { ...previous, api_key: apiKey, base_url: baseUrl };
    await writeConfig(ctx.configFile, config);

    if (ctx.json) {
      ctx.outJson({ profile: ctx.profile, mode, verified: verify, config_path: ctx.configFile });
      return;
    }
    ctx.out(`Chave ${mode} gravada no perfil "${escapeSlug(ctx.profile)}" (${escapeSlug(ctx.configFile)}).`);
    if (!verify) ctx.out("A chave não foi conferida contra a API (--skip-verify).");
  },
};

export const logout: Command = {
  name: ["logout"],
  summary: "Remove a API key de um perfil",
  help: `Uso: pinga logout [--profile <nome>]

Apaga o perfil do arquivo de configuração. Não revoga a chave na Pinga: para isso, use o painel.`,
  options: {},
  positionals: { min: 0, max: 0 },
  async run(ctx) {
    const config = await ctx.config();
    const removed = ctx.profile in config.profiles;
    if (removed) {
      delete config.profiles[ctx.profile];
      await writeConfig(ctx.configFile, config);
    }

    if (ctx.json) {
      ctx.outJson({ profile: ctx.profile, removed });
      return;
    }
    ctx.out(removed ? `Perfil "${ctx.profile}" removido.` : `Perfil "${ctx.profile}" não existe; nada a fazer.`);
    if (ctx.io.env["PINGA_API_KEY"]) ctx.err("Aviso: PINGA_API_KEY continua definida no ambiente.");
  },
};
