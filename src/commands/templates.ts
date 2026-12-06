import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { PingaError, type Pinga, type Template } from "@pinga/sdk";
import { booleanFlag, stringFlag, type Command } from "../command.js";
import type { Context } from "../context.js";
import { CliError, ReportedFailure } from "../errors.js";
import { escapeSlug, quoteSlug } from "../format.js";
import { renderError } from "../render-error.js";
import {
  diff,
  importParams,
  kindOf,
  parseTemplateFile,
  serialize,
  TEMPLATE_FILE,
  toFile,
  updateParams,
  type TemplateDiff,
  type TemplateFile,
} from "../template-file.js";

const DEFAULT_DIR = "templates";
const SAFE_SLUG = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

export const templatesPull: Command = {
  name: ["templates", "pull"],
  summary: "Baixa templates como arquivos (um diretório por slug)",
  help: `Uso: pinga templates pull [slug...] [--dir <diretório>] [--include-archived]

Grava a versão ativa de cada template em <diretório>/<slug>/template.json, no envelope
pinga.template.v1 do export (sem o exported_at, para o git só mostrar mudança de verdade).
Sem slug, baixa todos os templates não arquivados.

Opções:
  --dir <diretório>     destino (padrão: ${DEFAULT_DIR})
  --include-archived    inclui os arquivados (só sem slug)`,
  options: {
    dir: { type: "string" },
    "include-archived": { type: "boolean" },
  },
  positionals: { min: 0, max: Number.POSITIVE_INFINITY, names: "[slug...]" },
  async run(ctx, values, slugs) {
    const dir = stringFlag(values, "dir") ?? DEFAULT_DIR;
    const pinga = await ctx.client();

    const targets: Array<{ id: string; slug: string }> = [];
    if (slugs.length > 0) {
      for (const slug of slugs) {
        const template = await pinga.templates.getBySlug(slug);
        targets.push({ id: template.id, slug: template.slug });
      }
    } else {
      const includeArchived = booleanFlag(values, "include-archived");
      for await (const item of pinga.templates.list({ limit: 100, include_archived: includeArchived || undefined })) {
        targets.push({ id: item.id, slug: item.slug });
      }
    }

    // Valida todos os slugs antes da primeira escrita: um slug inválido no meio não deixa o
    // diretório com metade dos templates gravada.
    const invalid = targets.filter((target) => !SAFE_SLUG.test(target.slug)).map((target) => target.slug);
    if (invalid.length > 0) {
      throw new CliError(
        `Slug ${invalid.map((slug) => quoteSlug(slug)).join(", ")} não serve como nome de diretório; nada foi gravado. Baixe com outro nome à mão.`,
      );
    }

    const results: Array<{ slug: string; version: number | null; path: string; status: "written" | "unchanged" }> = [];
    for (const target of targets) {
      const file = toFile(await pinga.templates.export(target.id));
      const filePath = path.join(dir, target.slug, TEMPLATE_FILE);
      const text = serialize(file);
      const current = await readFile(filePath, "utf8").catch(() => undefined);
      const status = current === text ? "unchanged" : "written";
      if (status === "written") {
        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, text);
      }
      results.push({ slug: target.slug, version: file.version_data.version ?? null, path: filePath, status });
    }

    if (ctx.json) {
      ctx.outJson({ dir, templates: results });
      return;
    }
    if (results.length === 0) {
      ctx.err("Nenhum template encontrado.");
      return;
    }
    for (const result of results) {
      const version = result.version != null ? ` v${result.version}` : "";
      ctx.out(`${result.status === "written" ? "↓" : "="} ${escapeSlug(result.slug)}${version}  ${escapeSlug(result.path)}${result.status === "unchanged" ? " (sem mudanças)" : ""}`);
    }
  },
};

type PushAction = "unchanged" | "created" | "published" | "metadata_updated" | "failed";

interface PushResult {
  slug: string;
  path: string;
  action: PushAction;
  /** Versão ativa depois do push (ou a que seria criada, em --dry-run quando dá para saber). */
  version: number | null;
  changes: TemplateDiff | null;
  warnings: string[];
  error?: Record<string, unknown>;
}

export const templatesPush: Command = {
  name: ["templates", "push"],
  summary: "Publica templates a partir dos arquivos",
  help: `Uso: pinga templates push [caminho...] [--dir <diretório>] [--dry-run] [--message <texto>]

Para cada template.json:
  - slug que não existe na Pinga: importa (vira a versão 1);
  - slug que existe: compara com a versão ativa. Igual, não faz nada. Diferente, grava o
    rascunho e publica a próxima versão. Se só mudaram nome, descrição ou remetente, atualiza
    o template sem criar versão.

Num template visual (com "document"), só o document e as variáveis contam: subject, mjml e
text_body são derivados dele e são ignorados no push.

Caminho pode ser um template.json, o diretório de um slug ou um diretório com vários slugs.
Sem caminho, usa --dir.

Opções:
  --dir <diretório>    origem (padrão: ${DEFAULT_DIR})
  --dry-run            mostra o que mudaria, sem escrever nada
  --message <texto>    resumo da mudança gravado na versão publicada`,
  options: {
    dir: { type: "string" },
    "dry-run": { type: "boolean" },
    message: { type: "string" },
  },
  positionals: { min: 0, max: Number.POSITIVE_INFINITY, names: "[caminho...]" },
  async run(ctx, values, paths) {
    const roots = paths.length > 0 ? paths : [stringFlag(values, "dir") ?? DEFAULT_DIR];
    const files = await findTemplateFiles(roots);
    if (files.length === 0) throw new CliError(`Nenhum ${TEMPLATE_FILE} encontrado em ${roots.map(escapeSlug).join(", ")}.`);

    const dryRun = booleanFlag(values, "dry-run");
    const message = stringFlag(values, "message") ?? "pinga templates push";
    const pinga = await ctx.client();

    // Valida todos os arquivos antes de escrever qualquer coisa: um JSON quebrado no meio não deixa
    // metade dos templates publicada.
    const locals: Array<{ file: string; local: TemplateFile }> = [];
    const seen = new Map<string, string>();
    for (const file of files) {
      const local = parseTemplateFile(await readFile(file, "utf8"), file);
      const other = seen.get(local.template.slug);
      if (other) throw new CliError(`Slug ${quoteSlug(local.template.slug)} aparece em ${escapeSlug(other)} e em ${escapeSlug(file)}.`);
      seen.set(local.template.slug, file);
      locals.push({ file, local });
    }

    const results: PushResult[] = [];
    for (const { file, local } of locals) {
      try {
        results.push(await pushOne(pinga, file, local, { dryRun, message }));
      } catch (error) {
        const rendered = renderError(error);
        results.push({
          slug: local.template.slug,
          path: file,
          action: "failed",
          version: null,
          changes: null,
          warnings: [],
          error: rendered.json.error,
        });
        if (!ctx.json) ctx.err(`✗ ${escapeSlug(local.template.slug)} (${escapeSlug(file)})\n${rendered.lines.map((line) => `  ${line}`).join("\n")}`);
      }
    }

    report(ctx, results, dryRun);
    if (results.some((result) => result.action === "failed")) throw new ReportedFailure();
  },
};

async function pushOne(
  pinga: Pinga,
  file: string,
  local: TemplateFile,
  options: { dryRun: boolean; message: string },
): Promise<PushResult> {
  const slug = local.template.slug;
  const base = { slug, path: file, warnings: [] as string[] };
  const dirName = path.basename(path.dirname(file));
  if (path.basename(file) === TEMPLATE_FILE && dirName !== slug && dirName !== ".") {
    base.warnings.push(`o diretório ${quoteSlug(dirName)} não tem o nome do slug ${quoteSlug(slug)}; vale o slug do arquivo.`);
  }

  const existing = await findBySlug(pinga, slug);
  if (!existing) {
    if (options.dryRun) return { ...base, action: "created", version: 1, changes: null };
    const imported = await pinga.templates.import(importParams(local));
    return {
      ...base,
      action: "created",
      version: imported.template.active_version?.version ?? 1,
      changes: null,
      warnings: [...base.warnings, ...imported.warnings],
    };
  }

  const remote = toFile(await pinga.templates.export(existing.id));
  const activeVersion = remote.version_data.version ?? null;
  if (kindOf(local) !== kindOf(remote)) {
    throw new CliError(
      `o arquivo é um template ${kindOf(local) === "visual" ? "visual (com document)" : "cru (sem document)"}, e o da Pinga é ${
        kindOf(remote) === "visual" ? "visual" : "cru"
      }. O tipo é fixo na criação.`,
    );
  }

  const changes = diff(local, remote);
  if (changes.metadata.length === 0 && changes.content.length === 0) {
    return { ...base, action: "unchanged", version: activeVersion, changes };
  }

  const publishes = changes.content.length > 0;
  const action: PushAction = publishes ? "published" : "metadata_updated";
  if (options.dryRun) {
    return { ...base, action, version: publishes && activeVersion != null ? activeVersion + 1 : activeVersion, changes };
  }

  await pinga.templates.update(existing.id, updateParams(local, remote, changes));
  if (!publishes) return { ...base, action, version: activeVersion, changes };

  const published = await pinga.templates.publish(existing.id, { change_summary: options.message });
  return { ...base, action, version: published.active_version?.version ?? null, changes };
}

async function findBySlug(pinga: Pinga, slug: string): Promise<Template | undefined> {
  try {
    return await pinga.templates.getBySlug(slug);
  } catch (error) {
    if (error instanceof PingaError && error.status === 404) return undefined;
    throw error;
  }
}

/** `template.json` direto, diretório de um slug, ou diretório com um subdiretório por slug. */
async function findTemplateFiles(roots: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const root of roots) {
    const info = await stat(root).catch(() => undefined);
    if (!info) throw new CliError(`${escapeSlug(root)} não existe.`);
    if (info.isFile()) {
      found.push(root);
      continue;
    }
    const direct = path.join(root, TEMPLATE_FILE);
    if (await stat(direct).then((s) => s.isFile()).catch(() => false)) {
      found.push(direct);
      continue;
    }
    const entries = await readdir(root, { withFileTypes: true });
    for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const candidate = path.join(root, entry.name, TEMPLATE_FILE);
      if (await stat(candidate).then((s) => s.isFile()).catch(() => false)) found.push(candidate);
    }
  }
  return found;
}

const LABELS: Record<PushAction, { symbol: string; done: string; planned: string }> = {
  unchanged: { symbol: "=", done: "sem mudanças", planned: "sem mudanças" },
  created: { symbol: "+", done: "criado", planned: "seria criado" },
  published: { symbol: "~", done: "publicado", planned: "seria publicado" },
  metadata_updated: { symbol: "~", done: "metadados atualizados", planned: "teria os metadados atualizados" },
  failed: { symbol: "✗", done: "falhou", planned: "falhou" },
};

function report(ctx: Context, results: PushResult[], dryRun: boolean): void {
  if (ctx.json) {
    ctx.outJson({ dry_run: dryRun, templates: results });
    return;
  }
  for (const result of results) {
    if (result.action === "failed") continue;
    const label = LABELS[result.action];
    const version = result.version != null ? ` (v${result.version})` : "";
    const fields = result.changes ? [...result.changes.metadata, ...result.changes.content] : [];
    const detail = fields.length > 0 && result.action !== "unchanged" ? `: ${fields.join(", ")}` : "";
    ctx.out(`${label.symbol} ${escapeSlug(result.slug)} ${dryRun ? label.planned : label.done}${version}${detail}`);
    for (const warning of result.warnings) ctx.err(`  aviso: ${escapeSlug(warning)}`);
  }
  const failed = results.filter((result) => result.action === "failed").length;
  if (failed > 0) ctx.err(`${failed} de ${results.length} template(s) falharam.`);
  if (dryRun) ctx.err("--dry-run: nada foi escrito.");
}
