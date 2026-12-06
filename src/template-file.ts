import type { ImportTemplateParams, TemplateExport, UpdateTemplateParams } from "@pinga/sdk";
import { CliError } from "./errors.js";
import { escapeSlug } from "./format.js";

export const ENVELOPE_VERSION = "pinga.template.v1";
export const TEMPLATE_FILE = "template.json";

/** O envelope como fica em disco: o export da versão ativa, sem o `exported_at`. */
export type TemplateFile = Omit<TemplateExport, "exported_at"> & { exported_at?: string | null };

/**
 * Prepara o export para ir para o git. Sai só o `exported_at`: muda a cada `pull`, e um diff que
 * sempre aparece esconde o que mudou de verdade. O resto é o envelope `pinga.template.v1` como a
 * API devolve, e o `import` aceita o arquivo de volta.
 */
export function toFile(envelope: TemplateExport): TemplateFile {
  const { exported_at: _exportedAt, ...rest } = envelope;
  return rest;
}

export function serialize(file: TemplateFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Lê e confere o mínimo do envelope; o resto quem valida é a API. */
export function parseTemplateFile(text: string, rawSource: string): TemplateFile {
  // O caminho vem do disco e pode ter ESC, bidi etc.: só sai escapado.
  const source = escapeSlug(rawSource);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new CliError(`${source} não é um JSON válido.`);
  }
  if (!isRecord(parsed)) throw new CliError(`${source} não é um envelope de template.`);
  if (parsed["version"] !== ENVELOPE_VERSION) {
    throw new CliError(`${source}: "version" precisa ser "${ENVELOPE_VERSION}".`);
  }
  const template = parsed["template"];
  const versionData = parsed["version_data"];
  if (!isRecord(template) || typeof template["slug"] !== "string" || template["slug"].length === 0) {
    throw new CliError(`${source}: falta "template.slug".`);
  }
  if (!isRecord(versionData)) throw new CliError(`${source}: falta "version_data".`);
  return parsed as unknown as TemplateFile;
}

export type ContentKind = "visual" | "raw";

/** Template visual é editado pelo `document`; o cru, por `subject`/`mjml`/`text_body`. */
export function kindOf(file: Pick<TemplateFile, "version_data">): ContentKind {
  return file.version_data.document ? "visual" : "raw";
}

export interface TemplateDiff {
  /** Campos de metadados do template que mudaram (`name`, `description`, `from_address`). */
  metadata: string[];
  /** Campos de conteúdo da versão que mudaram. Qualquer um gera versão nova. */
  content: string[];
}

const METADATA_FIELDS = ["name", "description", "from_address"] as const;

/**
 * Compara o arquivo com o export da versão ativa. Só entram os campos que o cliente edita: num
 * template visual, `subject`, `mjml` e `text_body` são derivados do `document` e ficam de fora.
 * `version_data.version`, `source` e `blocks` são informativos e nunca contam.
 */
export function diff(local: TemplateFile, remote: TemplateFile): TemplateDiff {
  const metadata = METADATA_FIELDS.filter(
    (field) => !sameValue(local.template[field], remote.template[field]),
  );
  const contentFields =
    kindOf(remote) === "visual"
      ? (["document", "variables"] as const)
      : (["subject", "mjml", "text_body", "variables"] as const);
  const content = contentFields.filter(
    (field) =>
      !sameValue(contentDefault(field, local.version_data[field]), contentDefault(field, remote.version_data[field])),
  );
  return { metadata: [...metadata], content: [...content] };
}

/**
 * Aplica na comparação os mesmos defaults que o envio usa (`updateParams`): `variables` ausente
 * vira `[]` e `text_body` vazio vira `null`. Sem isso, um arquivo sem `variables` nunca converge
 * com o remoto (que guarda `[]`) e cada push cria uma versão nova.
 */
function contentDefault(field: string, value: unknown): unknown {
  if (field === "variables") return value ?? [];
  if (field === "text_body") return value === "" ? null : value;
  return value;
}

/** Corpo do `PUT /v1/templates/{id}` com só o que mudou. */
export function updateParams(local: TemplateFile, remote: TemplateFile, changes: TemplateDiff): UpdateTemplateParams {
  const params: UpdateTemplateParams = {};
  for (const field of changes.metadata) params[field as (typeof METADATA_FIELDS)[number]] = local.template[field as (typeof METADATA_FIELDS)[number]] ?? null;

  if (changes.content.length > 0) {
    params.variables = local.version_data.variables ?? [];
    if (kindOf(remote) === "visual") {
      params.document = local.version_data.document ?? null;
    } else {
      params.subject = local.version_data.subject;
      params.body = local.version_data.mjml;
      params.text_body = local.version_data.text_body || null;
    }
  }
  return params;
}

export function importParams(local: TemplateFile): ImportTemplateParams {
  return local as unknown as ImportTemplateParams;
}

/** Igualdade estrutural: ignora a ordem das chaves e trata `null` e ausente como iguais. */
export function sameValue(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  return JSON.stringify(normalize(value)) ?? "null";
}

function normalize(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map(normalize);
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const item = normalize(value[key]);
      if (item !== null) out[key] = item;
    }
    return out;
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
