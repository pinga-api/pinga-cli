import type { Delivery, DeliveryListItem, ListDeliveriesParams } from "@pinga/sdk";
import { booleanFlag, integerFlag, stringFlag, type Command } from "../command.js";
import { escapeSlug, table } from "../format.js";

export const deliveriesList: Command = {
  name: ["deliveries", "list"],
  summary: "Lista entregas, das mais recentes para as mais antigas",
  help: `Uso: pinga deliveries list [filtros] [--limit <n>] [--cursor <cursor> | --all]

Filtros:
  --status <status>              queued, sent, delivered, bounced, failed...
  --recipient <email>            destinatário exato
  --recipient-contains <texto>   parte do email do destinatário
  --template-id <id>
  --notification-type <slug>
  --query <texto>                busca livre
  --since <data>                 criadas a partir de (ISO 8601, ex.: 2026-12-01T00:00:00Z)
  --until <data>                 criadas até

Paginação:
  --limit <n>       itens por página (1 a 100, padrão 20)
  --cursor <cursor> continua de onde a página anterior parou
  --all             percorre todas as páginas`,
  options: {
    status: { type: "string" },
    recipient: { type: "string" },
    "recipient-contains": { type: "string" },
    "template-id": { type: "string" },
    "notification-type": { type: "string" },
    query: { type: "string" },
    since: { type: "string" },
    until: { type: "string" },
    limit: { type: "string" },
    cursor: { type: "string" },
    all: { type: "boolean" },
  },
  positionals: { min: 0, max: 0 },
  async run(ctx, values) {
    const params: ListDeliveriesParams = {
      status: stringFlag(values, "status"),
      recipient_email: stringFlag(values, "recipient"),
      recipient_email_contains: stringFlag(values, "recipient-contains"),
      template_id: stringFlag(values, "template-id"),
      notification_type_slug: stringFlag(values, "notification-type"),
      q: stringFlag(values, "query"),
      created_after: stringFlag(values, "since"),
      created_before: stringFlag(values, "until"),
      limit: integerFlag(values, "limit", { min: 1, max: 100 }) ?? 20,
      cursor: stringFlag(values, "cursor"),
    };
    const pinga = await ctx.client();

    let items: DeliveryListItem[];
    let nextCursor: string | null = null;
    let hasMore = false;
    if (booleanFlag(values, "all")) {
      items = [];
      for await (const item of pinga.deliveries.list(params)) items.push(item);
    } else {
      const page = await pinga.deliveries.list(params);
      items = page.data;
      hasMore = page.hasNextPage();
      nextCursor = hasMore ? page.next_cursor : null;
    }

    if (ctx.json) {
      ctx.outJson({ data: items, has_more: hasMore, next_cursor: nextCursor });
      return;
    }
    if (items.length === 0) {
      ctx.err("Nenhuma entrega encontrada.");
      return;
    }
    ctx.out(
      table(
        ["ID", "STATUS", "DESTINATÁRIO", "ASSUNTO", "CRIADA EM"],
        items.map((item) => [item.id, item.status, item.recipient.email, item.subject, item.created_at]),
      ),
    );
    if (nextCursor) ctx.err(`Há mais entregas. Próxima página: --cursor ${escapeSlug(nextCursor)}`);
  },
};

export const deliveriesGet: Command = {
  name: ["deliveries", "get"],
  summary: "Mostra uma entrega e a linha do tempo de eventos",
  help: `Uso: pinga deliveries get <delivery_id> [--html]

Opções:
  --html   imprime só o HTML renderizado (útil para redirecionar para um arquivo)`,
  options: {
    html: { type: "boolean" },
  },
  positionals: { min: 1, max: 1, names: "<delivery_id>" },
  async run(ctx, values, positionals) {
    const id = positionals[0] as string;
    const pinga = await ctx.client();
    const delivery = await pinga.deliveries.get(id);

    if (booleanFlag(values, "html")) {
      ctx.io.stdout.write(delivery.rendered_html);
      return;
    }
    if (ctx.json) {
      ctx.outJson(delivery);
      return;
    }
    ctx.out(describeDelivery(delivery));
  },
};

function describeDelivery(delivery: Delivery): string {
  const recipient = delivery.recipient.name
    ? `${delivery.recipient.name} <${delivery.recipient.email}>`
    : delivery.recipient.email;
  const fields: Array<[string, string | null | undefined]> = [
    ["ID", delivery.id],
    ["Status", delivery.status],
    ["Modo", delivery.mode],
    ["Destinatário", recipient],
    ["Remetente", delivery.from.address],
    ["Assunto", delivery.subject],
    [
      "Template",
      delivery.template
        ? `${escapeSlug(delivery.template.slug)}${delivery.template.version != null ? ` (v${delivery.template.version})` : ""}`
        : null,
    ],
    ["Tipo de notificação", delivery.notification_type ? escapeSlug(delivery.notification_type.slug) : null],
    ["Provedor", delivery.provider],
    ["Falha", delivery.failure_reason],
    ["Reenvio de", delivery.resend_of_delivery_id],
    ["Criada em", delivery.created_at],
  ];

  const lines = fields
    .filter((field): field is [string, string] => typeof field[1] === "string" && field[1].length > 0)
    .map(([label, value]) => `${`${label}:`.padEnd(21)}${label === "Template" || label === "Tipo de notificação" ? value : escapeSlug(value)}`);

  lines.push("", "Eventos:");
  if (delivery.events.length === 0) {
    lines.push("  (nenhum ainda)");
  } else {
    const events = [...delivery.events].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
    for (const event of events) lines.push(`  ${escapeSlug(event.occurred_at)}  ${escapeSlug(event.type)}`);
  }
  return lines.join("\n");
}
