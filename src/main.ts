import { escapeSlug, stringifyJson } from "./format.js";
import { parseArgs } from "node:util";
import type { Command, OptionsConfig, Values } from "./command.js";
import { login, logout } from "./commands/auth.js";
import { deliveriesGet, deliveriesList } from "./commands/deliveries.js";
import { emailsSend, emailsValidate } from "./commands/emails.js";
import { domainsCheck } from "./commands/domains.js";
import { templatesPull, templatesPush } from "./commands/templates.js";
import { webhooksVerify } from "./commands/webhooks.js";
import { Context } from "./context.js";
import { ExitCode, redact, UsageError } from "./errors.js";
import type { Io } from "./io.js";
import { renderError } from "./render-error.js";
import { VERSION } from "./version.js";

export const COMMANDS: readonly Command[] = [
  login,
  logout,
  emailsSend,
  emailsValidate,
  deliveriesList,
  deliveriesGet,
  templatesPull,
  templatesPush,
  domainsCheck,
  webhooksVerify,
];

const GLOBAL_OPTIONS = {
  profile: { type: "string", short: "p" },
  "base-url": { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const satisfies OptionsConfig;

const GLOBAL_HELP = `Opções globais:
  -p, --profile <nome>  perfil do arquivo de configuração (padrão: PINGA_PROFILE ou "default")
      --base-url <url>  URL da API (padrão: PINGA_BASE_URL, o do perfil ou https://api.pinga.api.br)
      --json            saída em JSON no stdout; em erro, o JSON do erro vai para o stderr
  -h, --help            mostra a ajuda`;

const ENVIRONMENT_HELP = `Ambiente:
  PINGA_API_KEY         API key; tem precedência sobre o arquivo de configuração
  PINGA_PROFILE         perfil padrão
  PINGA_BASE_URL        URL da API
  PINGA_CONFIG_DIR      diretório do config.json (padrão: ~/.config/pinga; %APPDATA%\\pinga no Windows)
  PINGA_WEBHOOK_SECRET  segredo para \`pinga webhooks verify\``;

/**
 * Executa o CLI e devolve o código de saída: `0` sucesso, `1` falha (API, rede, configuração),
 * `2` erro de uso.
 */
export async function main(argv: readonly string[], io: Io): Promise<number> {
  const { words, command, rest } = splitCommand(argv);
  const wantsJson = argv.includes("--json");
  let ctx: Context | undefined;

  try {
    if (!command) {
      if (words.length === 0) {
        const flags = parseFlags(GLOBAL_OPTIONS, rest);
        if (flags.values["version"]) {
          io.stdout.write(`pinga ${VERSION}\n`);
          return ExitCode.Ok;
        }
        io.stdout.write(`${rootHelp()}\n`);
        return flags.values["help"] ? ExitCode.Ok : ExitCode.Usage;
      }

      if (words[0] === "help") {
        const target = findCommand(words.slice(1));
        io.stdout.write(`${target ? commandHelp(target) : groupHelp(words[1])}\n`);
        return ExitCode.Ok;
      }

      const group = words[0] as string;
      if (words.length === 1 && COMMANDS.some((candidate) => candidate.name[0] === group)) {
        io.stdout.write(`${groupHelp(group)}\n`);
        return rest.includes("--help") || rest.includes("-h") ? ExitCode.Ok : ExitCode.Usage;
      }
      throw new UsageError(`Comando desconhecido: ${escapeSlug(words.join(" "))}. Rode \`pinga --help\`.`);
    }

    const parsed = parseFlags({ ...GLOBAL_OPTIONS, ...command.options }, rest);
    if (parsed.values["help"]) {
      io.stdout.write(`${commandHelp(command)}\n`);
      return ExitCode.Ok;
    }
    const { min, max, names } = command.positionals;
    if (parsed.positionals.length < min || parsed.positionals.length > max) {
      const expected = max === 0 ? "nenhum argumento" : `${names ?? "argumentos"}`;
      throw new UsageError(`\`pinga ${command.name.join(" ")}\` espera ${expected}. Rode com --help.`);
    }

    ctx = new Context(io, {
      profile: stringValue(parsed.values["profile"]),
      baseUrl: stringValue(parsed.values["base-url"]),
      json: parsed.values["json"] === true,
    });
    await command.run(ctx, parsed.values, parsed.positionals);
    return ExitCode.Ok;
  } catch (error) {
    const rendered = renderError(error);
    if (rendered.reported) return rendered.exitCode;
    const scrub = (text: string) => (ctx ? ctx.redact(text) : redact(text, [io.env["PINGA_API_KEY"] ?? ""]));
    if (wantsJson) {
      io.stderr.write(`${scrub(stringifyJson(rendered.json))}\n`);
    } else {
      io.stderr.write(`${scrub(rendered.lines.join("\n"))}\n`);
    }
    return rendered.exitCode;
  }
}

/**
 * Acha o comando no começo da linha. As opções globais podem vir antes dele
 * (`pinga --profile prod deliveries list`), por isso elas e o valor delas são pulados. Tudo depois do
 * nome do comando fica para o `parseArgs`, já com as opções daquele comando: só ele sabe se `--html`
 * leva valor (em `emails send` leva; em `deliveries get`, não).
 */
function splitCommand(argv: readonly string[]): { words: string[]; command: Command | undefined; rest: string[] } {
  const words: string[] = [];
  const leading: string[] = [];
  let index = 0;
  while (index < argv.length && !findCommand(words)) {
    const token = argv[index] as string;
    if (token.startsWith("-") && token !== "-") {
      const option = globalOption(token);
      if (!option) break;
      leading.push(token);
      if (option.type === "string" && !token.includes("=") && index + 1 < argv.length) {
        leading.push(argv[index + 1] as string);
        index += 1;
      }
    } else {
      words.push(token);
    }
    index += 1;
  }
  return { words, command: findCommand(words), rest: [...leading, ...argv.slice(index)] };
}

function globalOption(token: string): { type: "string" | "boolean" } | undefined {
  const options: OptionsConfig = GLOBAL_OPTIONS;
  if (token.startsWith("--")) return options[token.slice(2).split("=")[0] as string];
  return Object.values(options).find((option) => option.short === token.slice(1));
}

function findCommand(words: readonly string[]): Command | undefined {
  return COMMANDS.find(
    (command) => command.name.length === words.length && command.name.every((part, index) => words[index] === part),
  );
}

function parseFlags(options: OptionsConfig, args: string[]): { values: Values; positionals: string[] } {
  try {
    const { values, positionals } = parseArgs({ args, options, allowPositionals: true, strict: true });
    return { values: values as Values, positionals };
  } catch (error) {
    // Mensagens do parseArgs vêm em inglês; reescreve as comuns.
    const message = error instanceof Error ? error.message : String(error);
    const unknown = /Unknown option '([^']+)'/.exec(message);
    if (unknown) throw new UsageError(`Opção desconhecida: ${escapeSlug(unknown[1] ?? "")}. Rode com --help.`);
    const missing = /Option '([^']+?)(?: <value>)?' argument missing/.exec(message);
    if (missing) throw new UsageError(`${missing[1]?.replace(/^-\w, /, "")} precisa de um valor.`);
    throw new UsageError(message);
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function rootHelp(): string {
  const width = Math.max(...COMMANDS.map((command) => command.name.join(" ").length));
  const lines = COMMANDS.map((command) => `  ${command.name.join(" ").padEnd(width)}  ${command.summary}`);
  return `pinga ${VERSION} — CLI da Pinga (https://docs.pinga.api.br/cli)

Uso: pinga <comando> [opções]

Comandos:
${lines.join("\n")}

${GLOBAL_HELP}

${ENVIRONMENT_HELP}

Rode \`pinga <comando> --help\` para as opções de cada comando.`;
}

function groupHelp(group: string | undefined): string {
  const commands = COMMANDS.filter((command) => command.name[0] === group);
  if (commands.length === 0) return rootHelp();
  const width = Math.max(...commands.map((command) => command.name.join(" ").length));
  return `Uso: pinga ${group} <subcomando> [opções]

Subcomandos:
${commands.map((command) => `  ${command.name.join(" ").padEnd(width)}  ${command.summary}`).join("\n")}`;
}

function commandHelp(command: Command): string {
  return `${command.help}\n\n${GLOBAL_HELP}`;
}
