import { PingaError, SdkErrorType } from "@pinga/sdk";
import type { Context } from "./context.js";
import { CliError } from "./errors.js";
import { VERSION } from "./version.js";

/**
 * Codifica um id vindo da API para entrar como um segmento do path. "." e ".." são recusados:
 * `encodeURIComponent` não os altera e o parser de URL os resolve como segmentos de ponto
 * (inclusive %2E%2E), o que tiraria a chamada de /v1/sender-domains/.
 */
export function pathSegment(id: string): string {
  if (id === "" || id === "." || id === "..") throw new CliError(`A API devolveu um id inválido: ${JSON.stringify(id)}.`);
  return encodeURIComponent(id);
}

const TIMEOUT_MS = 30_000;

export interface ApiRequest {
  method: "GET" | "POST";
  path: string;
  query?: Record<string, string | number | undefined>;
  /** Escrita protegida por `Idempotency-Key`: o CLI manda uma chave nova por chamada. */
  idempotent?: boolean;
}

/**
 * Chamada direta à API para as operações que o `@pinga/sdk` ainda não cobre (domínios remetentes).
 * Mesma autenticação, mesmo `User-Agent` e o mesmo `PingaError` do SDK, para o erro sair igual aos
 * demais comandos. Quando o SDK ganhar o recurso, os comandos passam a usá-lo e este arquivo sai.
 */
export async function apiRequest<T>(ctx: Context, request: ApiRequest): Promise<T> {
  const { apiKey, baseUrl } = await ctx.credentials();
  ctx.rememberSecret(apiKey);

  const url = new URL(`${baseUrl.replace(/\/+$/, "")}${request.path}`);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${apiKey}`,
    "User-Agent": `pinga-cli/${VERSION}`,
  };
  if (request.idempotent) headers["Idempotency-Key"] = globalThis.crypto.randomUUID();

  const fetchImpl = ctx.io.fetch ?? globalThis.fetch;
  let response: Response;
  try {
    response = await fetchImpl(url, { method: request.method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new PingaError({
      status: 0,
      type: timedOut ? SdkErrorType.Timeout : SdkErrorType.Connection,
      title: timedOut ? "Tempo esgotado esperando a API" : "Falha de conexão com a API",
      detail: error instanceof Error ? error.message : String(error),
      cause: error,
    });
  }

  const text = await response.text();
  if (!response.ok) throw PingaError.fromResponse(response, text);
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new PingaError({
      status: response.status,
      type: SdkErrorType.InvalidResponse,
      title: "Resposta da API não é JSON válido",
      cause: error,
    });
  }
}
