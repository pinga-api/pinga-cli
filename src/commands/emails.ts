import { escapeSlug } from "../format.js";
import { readFile } from "node:fs/promises";
import type { EmailValidation, SendEmailParams } from "@pinga/sdk";
import { booleanFlag, listFlag, parsePair, stringFlag, type Command, type Values } from "../command.js";
import type { Context } from "../context.js";
import { CliError, ReportedFailure, UsageError } from "../errors.js";
import { readAll } from "../prompt.js";

export const emailsSend: Command = {
  name: ["emails", "send"],
  summary: "Envio transacional (HTML direto ou template com variáveis)",
  help: `Uso: pinga emails send --to <email> (--template <slug> | --from <email> --subject <texto> --html <html>) [opções]

Enfileira um envio. A resposta diz que a Pinga aceitou o trabalho, não que o email chegou:
acompanhe com \`pinga deliveries get <delivery_id>\`.

Por template (a versão publicada; --test usa o rascunho):
  pinga emails send --template boas_vindas --to ana@exemplo.com.br --var nome=Ana --category transactional

HTML direto:
  pinga emails send --from no-reply@suaempresa.com.br --to ana@exemplo.com.br \\
    --subject "Seu recibo" --html-file recibo.html --category transactional

Destinatário e remetente:
  --to <email>              destinatário (obrigatório)
  --to-name <nome>
  --from <email>            remetente verificado (obrigatório no HTML direto; opcional no template)
  --from-name <nome>

Template:
  --template <slug>         template pelo slug
  --template-id <id>        template pelo id
  --var <chave=valor>       variável de texto; repita para várias
  --vars <json>             variáveis como objeto JSON (números, listas, objetos)
  --vars-file <arquivo>     variáveis de um arquivo JSON
  --test                    renderiza o rascunho em vez da versão publicada

HTML direto:
  --subject <texto>
  --html <html> | --html-file <arquivo>   use "-" para ler da entrada padrão
  --text <texto> | --text-file <arquivo>  versão em texto puro (opcional)

Comum:
  --category <slug>         categoria de consentimento, obrigatória (ex.: transactional)
  --header <Nome: valor>    header extra; repita para vários
  --idempotency-key <chave> chave de idempotência; prefira uma do seu domínio (ex.: pedido-123-recibo)`,
  options: {
    to: { type: "string" },
    "to-name": { type: "string" },
    from: { type: "string" },
    "from-name": { type: "string" },
    template: { type: "string" },
    "template-id": { type: "string" },
    var: { type: "string", multiple: true },
    vars: { type: "string" },
    "vars-file": { type: "string" },
    test: { type: "boolean" },
    subject: { type: "string" },
    html: { type: "string" },
    "html-file": { type: "string" },
    text: { type: "string" },
    "text-file": { type: "string" },
    category: { type: "string" },
    header: { type: "string", multiple: true },
    "idempotency-key": { type: "string" },
  },
  positionals: { min: 0, max: 0 },
  async run(ctx, values) {
    const params = await buildSendParams(ctx, values);
    const pinga = await ctx.client();
    const response = await pinga.emails.send(params, {
      test: booleanFlag(values, "test") || undefined,
      idempotencyKey: stringFlag(values, "idempotency-key"),
    });

    if (ctx.json) {
      ctx.outJson(response);
      return;
    }
    ctx.out(`Envio aceito: ${escapeSlug(response.delivery_id)} (${escapeSlug(response.status)})`);
    if (response.blocked_reason) ctx.out(`Bloqueado: ${escapeSlug(response.blocked_reason)}`);
    ctx.err(`Acompanhe com: pinga deliveries get ${escapeSlug(response.delivery_id)}`);
  },
};

const RESULT_LABELS: Record<string, string> = {
  deliverable: "entregável",
  undeliverable: "não entregável",
  unknown: "indeterminado",
};

const REASON_LABELS: Record<string, string> = {
  invalid_syntax: "sintaxe inválida",
  likely_typo: "provável erro de digitação no domínio",
  undeliverable_domain: "o domínio não recebe email",
};

/** Rótulo em pt-BR seguido do valor da API; valor novo (a união é aberta) sai só como veio. */
function label(labels: Record<string, string>, value: string): string {
  const known = labels[value];
  return known ? `${known} (${escapeSlug(value)})` : escapeSlug(value);
}

export const emailsValidate: Command = {
  name: ["emails", "validate"],
  summary: "Confere se um endereço parece capaz de receber email (sintaxe, domínio, digitação)",
  help: `Uso: pinga emails validate <email>

Confere um endereço antes de enviar: sintaxe, se o domínio recebe email e erros de digitação
comuns no domínio (ex.: gmial.com). Não envia nada e não consulta a caixa postal.

  pinga emails validate ana@gmial.com

Resultados:
  deliverable    o endereço parece capaz de receber email
  undeliverable  não adianta enviar; o motivo diz por quê (invalid_syntax, likely_typo,
                 undeliverable_domain) e, quando houver, vem uma sugestão de correção
  unknown        não deu para conferir o domínio agora; a API deixa o envio passar

Sai com código 0 em deliverable, 1 em undeliverable e 0 em unknown (com aviso no stderr).
Com --json, imprime a resposta da API como veio.`,
  options: {},
  positionals: { min: 1, max: 1, names: "<email>" },
  async run(ctx, _values, positionals) {
    const email = positionals[0] as string;
    const pinga = await ctx.client();
    const validation: EmailValidation = await pinga.emails.validate(email);

    if (ctx.json) {
      ctx.outJson(validation);
    } else {
      ctx.out(`Email: ${escapeSlug(validation.email)}`);
      ctx.out(`Resultado: ${label(RESULT_LABELS, validation.result)}`);
      if (validation.reason) ctx.out(`Motivo: ${label(REASON_LABELS, validation.reason)}`);
      if (validation.suggestion) ctx.out(`Você quis dizer: ${escapeSlug(validation.suggestion)}?`);
    }

    if (validation.result === "unknown") {
      ctx.err("Aviso: não foi possível conferir o domínio agora; a API deixa o envio passar.");
    }
    if (validation.result === "undeliverable") throw new ReportedFailure();
  },
};

export async function buildSendParams(ctx: Context, values: Values): Promise<SendEmailParams> {
  const to = stringFlag(values, "to", true);
  const toName = stringFlag(values, "to-name");
  const fromAddress = stringFlag(values, "from");
  const from = fromAddress ? { address: fromAddress, name: stringFlag(values, "from-name") } : undefined;
  const headers = parseHeaders(listFlag(values, "header"));
  const category = stringFlag(values, "category");

  const slug = stringFlag(values, "template");
  const templateId = stringFlag(values, "template-id");
  const isTemplate = slug !== undefined || templateId !== undefined;

  if (isTemplate) {
    if (slug && templateId) throw new UsageError("Use --template ou --template-id, não os dois.");
    for (const flag of ["subject", "html", "html-file", "text", "text-file"]) {
      if (values[flag] !== undefined) {
        throw new UsageError(`--${flag} não vale com template: assunto e corpo vêm do template.`);
      }
    }
    return {
      template: slug ? { slug } : { id: templateId },
      recipient: { email: to, name: toName },
      variables: await parseVariables(ctx, values),
      from,
      headers,
      category,
    };
  }

  if (booleanFlag(values, "test")) throw new UsageError("--test só vale com --template ou --template-id.");
  for (const flag of ["var", "vars", "vars-file"]) {
    if (values[flag] !== undefined) throw new UsageError(`--${flag} só vale com --template ou --template-id.`);
  }
  if (!from) throw new UsageError("Informe --template, ou --from com --subject e --html para o HTML direto.");

  const html = await textSource(ctx, values, "html");
  if (html === undefined) throw new UsageError("--html ou --html-file é obrigatório no HTML direto.");

  return {
    from,
    to: { address: to, name: toName },
    subject: stringFlag(values, "subject", true),
    html,
    text: await textSource(ctx, values, "text"),
    headers,
    category,
  };
}

async function textSource(ctx: Context, values: Values, name: "html" | "text"): Promise<string | undefined> {
  const inline = stringFlag(values, name);
  const file = stringFlag(values, `${name}-file`);
  if (inline !== undefined && file !== undefined) throw new UsageError(`Use --${name} ou --${name}-file, não os dois.`);
  if (file !== undefined) return readInput(ctx, file);
  return inline;
}

async function readInput(ctx: Context, file: string): Promise<string> {
  if (file === "-") return readAll(ctx.io.stdin);
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    throw new CliError(`Não consegui ler ${escapeSlug(file)}: ${escapeSlug(error instanceof Error ? error.message : String(error))}`);
  }
}

async function parseVariables(ctx: Context, values: Values): Promise<Record<string, unknown> | undefined> {
  const inline = stringFlag(values, "vars");
  const file = stringFlag(values, "vars-file");
  if (inline !== undefined && file !== undefined) throw new UsageError("Use --vars ou --vars-file, não os dois.");

  let variables: Record<string, unknown> = {};
  if (inline !== undefined) variables = parseObject(inline, "--vars");
  if (file !== undefined) variables = parseObject(await readInput(ctx, file), file);

  // --var vem depois: sobrescreve a mesma chave vinda do JSON.
  for (const raw of listFlag(values, "var")) {
    const [key, value] = parsePair(raw, "var");
    variables[key] = value;
  }
  return Object.keys(variables).length > 0 ? variables : undefined;
}

function parseObject(text: string, source: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new UsageError(`${source} não é um JSON válido.`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new UsageError(`${source} precisa ser um objeto JSON ({"nome": "Ana"}).`);
  }
  return parsed as Record<string, unknown>;
}

function parseHeaders(raw: string[]): Record<string, string> | undefined {
  if (raw.length === 0) return undefined;
  const headers: Record<string, string> = {};
  for (const item of raw) {
    const [name, value] = parsePair(item, "header", /:\s*|=/);
    headers[name] = value.trim();
  }
  return headers;
}
