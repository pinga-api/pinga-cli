import { PingaError } from "@pinga/sdk";
import { escapeSlug as e } from "./format.js";
import { CliError, ExitCode, ReportedFailure, UsageError } from "./errors.js";

export interface RenderedError {
  exitCode: number;
  /** Linhas para o stderr, no modo humano. */
  lines: string[];
  /** Documento do `--json`. */
  json: { error: Record<string, unknown> };
  /** O comando já escreveu a falha; nada mais a imprimir. */
  reported?: boolean;
}

/**
 * Traduz qualquer falha para a saída do CLI. Erro da API mostra `title`, `detail` e `trace_id` do
 * Problem Details, mais as listas de validação, que é o que o usuário precisa para corrigir o pedido
 * ou abrir chamado.
 */
export function renderError(error: unknown): RenderedError {
  if (error instanceof ReportedFailure) {
    return { exitCode: ExitCode.Failure, lines: [], json: { error: {} }, reported: true };
  }

  if (error instanceof UsageError) {
    return {
      exitCode: ExitCode.Usage,
      lines: [`Erro: ${e(error.message)}`],
      json: { error: { type: "usage_error", message: error.message } },
    };
  }

  if (error instanceof PingaError) {
    return renderApiError(error);
  }

  if (error instanceof CliError) {
    return {
      exitCode: ExitCode.Failure,
      lines: [`Erro: ${e(error.message)}`],
      json: { error: { type: "cli_error", message: error.message } },
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    exitCode: ExitCode.Failure,
    lines: [`Erro inesperado: ${e(message)}`],
    json: { error: { type: "unexpected_error", message } },
  };
}

function renderApiError(error: PingaError): RenderedError {
  const lines: string[] = [];
  const title = e(error.title ?? error.type);
  lines.push(error.status > 0 ? `Erro: ${title} (HTTP ${error.status})` : `Erro: ${title}`);
  if (error.detail) lines.push(`  ${e(error.detail)}`);

  const errors = error.errors;
  if (Array.isArray(errors)) {
    for (const item of errors) {
      const where = item.line != null ? ` (linha ${item.line}${item.column != null ? `, coluna ${item.column}` : ""})` : "";
      lines.push(`  - ${item.stage ? `${e(item.stage)}: ` : ""}${e(item.message ?? "")}${where}`);
    }
  } else if (errors && typeof errors === "object") {
    for (const [field, messages] of Object.entries(errors)) {
      for (const message of messages) lines.push(`  - ${e(field)}: ${e(message)}`);
    }
  }

  for (const item of error.variableErrors ?? []) {
    const name = e(item.name ?? item.field ?? "?");
    lines.push(`  - variável ${name}: ${e(item.message ?? item.reason ?? item.code ?? "inválida")}`);
  }

  if (error.traceId) lines.push(`  trace_id: ${e(error.traceId)}`);

  return {
    exitCode: ExitCode.Failure,
    lines,
    json: {
      error: {
        type: error.type,
        status: error.status,
        title: error.title ?? null,
        detail: error.detail ?? null,
        trace_id: error.traceId ?? null,
        code: error.code ?? null,
        errors: error.errors ?? null,
        variable_errors: error.variableErrors ?? null,
      },
    },
  };
}
