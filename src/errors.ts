/** Erro de uso: flag desconhecida, argumento faltando, combinação inválida. Sai com código 2. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** Erro do próprio CLI, sem resposta da API (configuração, arquivo, entrada). Sai com código 1. */
export class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliError";
  }
}

/**
 * Falha que o comando já relatou na própria saída (ex.: `templates push` com um template recusado
 * entre vários). Só muda o código de saída para 1; o despachante não imprime mais nada.
 */
export class ReportedFailure extends Error {
  constructor() {
    super("falha já relatada");
    this.name = "ReportedFailure";
  }
}

export const ExitCode = {
  Ok: 0,
  Failure: 1,
  Usage: 2,
} as const;

const API_KEY_PATTERN = /pg_(live|test)_[A-Za-z0-9]+/g;

/**
 * Segunda barreira contra vazar a API key: todo texto que sai do CLI passa por aqui. A primeira é
 * nunca pôr a chave numa mensagem; esta pega o que escapar (ex.: um erro de terceiro que ecoe a URL
 * ou o header).
 */
export function redact(text: string, secrets: readonly string[] = [], anyLength: readonly string[] = []): string {
  let result = text.replace(API_KEY_PATTERN, "pg_$1_[redacted]");
  for (const secret of secrets) {
    if (secret.length >= 8) result = result.split(secret).join("[redacted]");
  }
  // Mais longos primeiro, para um segredo que contém outro não sair parcialmente redigido.
  for (const secret of [...anyLength].sort((a, b) => b.length - a.length)) {
    if (secret.length > 0) result = result.split(secret).join("[redacted]");
  }
  return result;
}
