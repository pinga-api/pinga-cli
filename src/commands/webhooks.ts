import { readFile } from "node:fs/promises";
import { constructWebhookEvent, DEFAULT_WEBHOOK_TOLERANCE_SECONDS, PingaWebhookVerificationError } from "@pinga/sdk";
import { booleanFlag, integerFlag, listFlag, stringFlag, type Command } from "../command.js";
import { CliError, ReportedFailure, UsageError } from "../errors.js";
import { readAllBytes } from "../prompt.js";
import { escapeSlug } from "../format.js";

export const webhooksVerify: Command = {
  name: ["webhooks", "verify"],
  summary: "Confere a assinatura de um webhook (corpo, header e segredo)",
  help: `Uso: pinga webhooks verify --signature <header> (--payload <corpo> | --payload-file <arquivo>) [opções]

Confere o header X-Webhook-Signature contra o corpo bruto e o segredo do webhook, do mesmo jeito
que o seu endpoint deve conferir. Não chama a API: tudo acontece localmente.

  pinga webhooks verify --payload-file corpo.json \\
    --signature "t=1764950000,v1=5257a8..." --secret-file segredo.txt

Segredo (whsec_...); as fontes se somam, e a assinatura vale se conferir com qualquer um:
  PINGA_WEBHOOK_SECRET      no ambiente
  --secret-file <arquivo>   primeira linha do arquivo
  --secret <segredo>        na linha de comando (fica no histórico do shell)
Na rotação, passe o novo e o antigo (ex.: repetindo --secret).

Opções:
  --signature <header>      valor do header X-Webhook-Signature (obrigatório)
  --payload <corpo>         corpo bruto, exatamente como chegou
  --payload-file <arquivo>  corpo bruto de um arquivo; "-" lê da entrada padrão
  --tolerance <segundos>    diferença máxima entre o t= da assinatura e agora (padrão ${DEFAULT_WEBHOOK_TOLERANCE_SECONDS})
  --ignore-timestamp        não confere o horário (útil para um corpo capturado há tempo)

Sai com código 0 se a assinatura confere e 1 se não confere.`,
  options: {
    signature: { type: "string" },
    payload: { type: "string" },
    "payload-file": { type: "string" },
    secret: { type: "string", multiple: true },
    "secret-file": { type: "string" },
    tolerance: { type: "string" },
    "ignore-timestamp": { type: "boolean" },
  },
  positionals: { min: 0, max: 0 },
  async run(ctx, values) {
    const signature = stringFlag(values, "signature", true);
    const secrets = await readSecrets(values, ctx.io.env["PINGA_WEBHOOK_SECRET"]);
    for (const secret of secrets) ctx.rememberSecret(secret, { anyLength: true });

    const inline = stringFlag(values, "payload");
    const file = stringFlag(values, "payload-file");
    if ((inline === undefined) === (file === undefined)) throw new UsageError("Informe --payload ou --payload-file (um dos dois).");
    // O corpo vai como bytes, sem nenhuma conversão: um \n a mais ou a menos muda o HMAC.
    const payload = inline !== undefined ? inline : file === "-" ? await readAllBytes(ctx.io.stdin) : await readBytes(file as string);

    if (booleanFlag(values, "ignore-timestamp") && values["tolerance"] !== undefined) {
      throw new UsageError("Use --tolerance ou --ignore-timestamp, não os dois.");
    }
    const toleranceSeconds = booleanFlag(values, "ignore-timestamp")
      ? Number.POSITIVE_INFINITY
      : integerFlag(values, "tolerance", { min: 0, max: 31_536_000 });

    try {
      const event = await constructWebhookEvent({ payload, signature, secret: secrets, toleranceSeconds });
      if (typeof event !== "object" || event === null || Array.isArray(event) || typeof event.type !== "string") {
        throw new CliError("A assinatura confere, mas o corpo não é um evento de webhook (esperava um objeto JSON com \"type\").");
      }
      if (ctx.json) {
        ctx.outJson({ valid: true, event });
        return;
      }
      ctx.out(`Assinatura válida: evento ${escapeSlug(event.type)} (${escapeSlug(String(event.id))}), criado em ${escapeSlug(String(event.created_at))}.`);
      if (event.data?.delivery?.id) ctx.out(`Entrega: ${escapeSlug(String(event.data.delivery.id))} (${escapeSlug(String(event.data.delivery.status))})`);
    } catch (error) {
      if (!(error instanceof PingaWebhookVerificationError)) {
        throw error instanceof SyntaxError ? new CliError("A assinatura confere, mas o corpo não é JSON válido.") : error;
      }
      if (ctx.json) {
        ctx.outJson({ valid: false, reason: error.reason, message: error.message });
      } else {
        ctx.err(`Assinatura inválida: ${escapeSlug(error.message)} (${escapeSlug(String(error.reason))}).`);
        if (error.reason === "timestamp_out_of_tolerance") {
          ctx.err("Para um corpo capturado há mais tempo, use --ignore-timestamp.");
        }
        if (error.reason === "signature_mismatch") {
          ctx.err("Confira se o corpo é o bruto (sem reformatar o JSON) e se o segredo é o atual.");
        }
      }
      throw new ReportedFailure();
    }
  },
};

async function readSecrets(values: Parameters<Command["run"]>[1], fromEnv: string | undefined): Promise<string[]> {
  const secrets = [...listFlag(values, "secret")];
  const file = stringFlag(values, "secret-file");
  if (file !== undefined) {
    const text = await readFile(file, "utf8").catch((error: unknown) => {
      throw new CliError(`Não consegui ler ${escapeSlug(file)}: ${escapeSlug(error instanceof Error ? error.message : String(error))}`);
    });
    const firstLine = text.split(/\r?\n/)[0]?.trim();
    if (firstLine) secrets.push(firstLine);
  }
  if (fromEnv) secrets.push(fromEnv);
  if (secrets.length === 0) {
    throw new UsageError("Informe o segredo: PINGA_WEBHOOK_SECRET, --secret-file ou --secret.");
  }
  return secrets;
}

async function readBytes(file: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await readFile(file));
  } catch (error) {
    throw new CliError(`Não consegui ler ${escapeSlug(file)}: ${escapeSlug(error instanceof Error ? error.message : String(error))}`);
  }
}
