import type { CursorPageResponse } from "@pinga/sdk";
import { apiRequest, pathSegment } from "../api.js";
import { booleanFlag, type Command } from "../command.js";
import type { Context } from "../context.js";
import { CliError, ReportedFailure } from "../errors.js";
import { escapeSlug, table } from "../format.js";

// Tipos do contrato público (`SenderDomainListItem`, `SenderDomainDetailResponse`), escritos à mão
// enquanto o SDK não cobre domínios remetentes. Só os campos que o comando usa.
interface DnsCheck {
  status: string;
  record?: string | null;
  last_checked_at?: string | null;
}

interface SenderDomainListItem {
  id: string;
  domain: string;
  status: string;
}

export interface SenderDomain {
  id: string;
  domain: string;
  nickname?: string | null;
  status: string;
  managed: boolean;
  verified_at?: string | null;
  last_checked_at?: string | null;
  last_check_error?: string | null;
  dkim: { status: string; tokens_count: number | string };
  spf?: DnsCheck | null;
  dmarc?: DnsCheck | null;
  mx?: DnsCheck | null;
  dns_records: Array<{ type: string; name: string; value: string; purpose?: string | null }>;
}

const VERIFIED = "verified";

export const domainsCheck: Command = {
  name: ["domains", "check"],
  summary: "Estado da verificação (DKIM, SPF, DMARC) dos domínios remetentes",
  help: `Uso: pinga domains check [domínio...] [--refresh]

Mostra o estado de cada domínio remetente: verificação de DKIM, SPF, DMARC e MX. Para domínio
ainda não verificado, lista os registros DNS que faltam configurar. Sem domínio, mostra todos.

Sai com código 1 se algum domínio mostrado não estiver verificado — serve de checagem no CI.

Opções:
  --refresh   antes de mostrar, pede à Pinga para reconsultar o DKIM no provedor e o DNS
              (SPF, DMARC, MX). Exige chave com escopo total`,
  options: {
    refresh: { type: "boolean" },
  },
  positionals: { min: 0, max: Number.POSITIVE_INFINITY, names: "[domínio...]" },
  async run(ctx, values, names) {
    const all = await listDomains(ctx);
    const wanted = names.map((name) => name.toLowerCase().replace(/\.$/, ""));
    const missing = wanted.filter((name) => !all.some((domain) => domain.domain.toLowerCase() === name));
    if (missing.length > 0) {
      throw new CliError(`Domínio não encontrado nesta organização: ${missing.map(escapeSlug).join(", ")}. Rode \`pinga domains check\` para ver todos.`);
    }
    const selected = wanted.length > 0 ? all.filter((domain) => wanted.includes(domain.domain.toLowerCase())) : all;

    const refresh = booleanFlag(values, "refresh");
    const domains: SenderDomain[] = [];
    for (const item of selected) {
      if (refresh) {
        await apiRequest<SenderDomain>(ctx, { method: "POST", path: `/v1/sender-domains/${pathSegment(item.id)}/verify`, idempotent: true });
        domains.push(await apiRequest<SenderDomain>(ctx, { method: "POST", path: `/v1/sender-domains/${pathSegment(item.id)}/check-dns`, idempotent: true }));
      } else {
        domains.push(await apiRequest<SenderDomain>(ctx, { method: "GET", path: `/v1/sender-domains/${pathSegment(item.id)}` }));
      }
    }

    const allVerified = domains.every((domain) => domain.status === VERIFIED);
    if (ctx.json) {
      ctx.outJson({ all_verified: allVerified, domains });
    } else if (domains.length === 0) {
      ctx.err("Nenhum domínio remetente cadastrado. Cadastre um no painel, em Configurações → Domínios.");
    } else {
      ctx.out(domains.map(describe).join("\n\n"));
    }
    if (!allVerified) throw new ReportedFailure();
  },
};

async function listDomains(ctx: Context): Promise<SenderDomainListItem[]> {
  const items: SenderDomainListItem[] = [];
  let cursor: string | undefined;
  for (;;) {
    // O contrato declara `Cursor`/`Limit` em PascalCase; o binding do ASP.NET não diferencia caixa.
    const page = await apiRequest<CursorPageResponse<SenderDomainListItem>>(ctx, {
      method: "GET",
      path: "/v1/sender-domains",
      query: { limit: 100, cursor },
    });
    items.push(...page.data);
    if (!page.has_more || !page.next_cursor) return items;
    cursor = page.next_cursor;
  }
}

function describe(domain: SenderDomain): string {
  const lines = [`${escapeSlug(domain.domain)}  ${escapeSlug(domain.status)}${domain.nickname ? `  (${escapeSlug(domain.nickname)})` : ""}${domain.managed ? "  [gerenciado pela Pinga]" : ""}`];
  lines.push(`  DKIM   ${escapeSlug(domain.dkim.status)} (${domain.dkim.tokens_count} chave(s))`);
  for (const [label, check] of [["SPF", domain.spf], ["DMARC", domain.dmarc], ["MX", domain.mx]] as const) {
    if (check) lines.push(`  ${label.padEnd(5)}  ${escapeSlug(check.status)}${check.record ? `  ${escapeSlug(check.record)}` : ""}`);
  }
  if (domain.verified_at) lines.push(`  Verificado em ${escapeSlug(domain.verified_at)}`);
  if (domain.last_checked_at) lines.push(`  Última checagem ${escapeSlug(domain.last_checked_at)}`);
  if (domain.last_check_error) lines.push(`  Erro na última checagem: ${escapeSlug(domain.last_check_error)}`);

  // Domínio pendente: todos os registros. Verificado: só o SPF/DMARC recomendado que a última checagem
  // de DNS achou ausente ou em conflito (o DKIM já está resolvido).
  const records =
    domain.status !== VERIFIED
      ? domain.dns_records
      : domain.dns_records.filter((record) => {
          const check = record.purpose === "spf_recommended" ? domain.spf : record.purpose === "dmarc_recommended" ? domain.dmarc : undefined;
          return check != null && check.status !== "ok" && check.status !== "unknown";
        });
  if (records.length > 0) {
    lines.push("", domain.status !== VERIFIED ? "  Registros DNS a configurar:" : "  Registros DNS recomendados:");
    const rendered = table(
      ["TIPO", "NOME", "VALOR", "PARA"],
      records.map((record) => [record.type, record.name, record.value, record.purpose ?? "dkim"]),
    );
    lines.push(...rendered.split("\n").map((line) => `  ${line}`));
  }
  return lines.join("\n");
}
