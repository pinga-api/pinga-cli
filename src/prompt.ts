import { CliError } from "./errors.js";
import type { InputStream, OutputStream } from "./io.js";

const CTRL_C = "\u0003";
const CTRL_D = "\u0004";
const BACKSPACE = "\u007f";
const BACKSPACE_ALT = "\b";

/**
 * Lê um segredo.
 *
 * - Terminal: modo raw, sem eco. O prompt vai para o stderr, para não sujar o stdout de quem redireciona.
 * - Sem terminal (pipe, CI): lê a primeira linha da entrada padrão, ex.:
 *   `printf '%s' "$PINGA_KEY" | pinga login`.
 */
export async function readSecret(stdin: InputStream, stderr: OutputStream, prompt: string): Promise<string> {
  if (stdin.isTTY && typeof stdin.setRawMode === "function") {
    return readFromTerminal(stdin, stderr, prompt);
  }
  return readFirstLine(stdin);
}

function readFromTerminal(stdin: InputStream, stderr: OutputStream, prompt: string): Promise<string> {
  stderr.write(prompt);
  stdin.setEncoding?.("utf8");
  stdin.setRawMode?.(true);
  stdin.resume?.();

  return new Promise<string>((resolve, reject) => {
    let value = "";

    const finish = (error?: Error) => {
      stdin.removeListener("data", onData);
      stdin.setRawMode?.(false);
      stdin.pause?.();
      stderr.write("\n");
      if (error) reject(error);
      else resolve(value);
    };

    const onData = (chunk: string | Uint8Array) => {
      const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      for (const char of text) {
        if (char === "\r" || char === "\n" || char === CTRL_D) {
          finish();
          return;
        }
        if (char === CTRL_C) {
          finish(new CliError("Cancelado."));
          return;
        }
        if (char === BACKSPACE || char === BACKSPACE_ALT) {
          value = value.slice(0, -1);
          continue;
        }
        // Ignora sequências de controle (setas etc.): numa chave só entram caracteres imprimíveis.
        if (char >= " ") value += char;
      }
    };

    stdin.on("data", onData);
  });
}

async function readFirstLine(stdin: InputStream): Promise<string> {
  let buffer = "";
  for await (const chunk of stdin) {
    buffer += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    const newline = buffer.search(/\r?\n/);
    if (newline >= 0) return buffer.slice(0, newline);
  }
  return buffer;
}

/**
 * Lê a entrada padrão inteira como bytes, sem decodificar: um caractere multibyte partido entre
 * chunks, ou um byte que não é UTF-8, chega intacto (`webhooks verify` assina sobre os bytes).
 */
export async function readAllBytes(stdin: InputStream): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of stdin) chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : Buffer.from(chunk));
  return new Uint8Array(Buffer.concat(chunks));
}

/** Lê a entrada padrão inteira (`--html-file -`). */
export async function readAll(stdin: InputStream): Promise<string> {
  let buffer = "";
  for await (const chunk of stdin) {
    buffer += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
  }
  return buffer;
}
