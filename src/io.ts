// Tudo o que o CLI toca no mundo de fora passa por aqui: processo, terminal, ambiente e rede.
// Os testes trocam cada peça por uma falsa e rodam o CLI inteiro em memória.

export interface InputStream extends AsyncIterable<string | Uint8Array> {
  isTTY?: boolean | undefined;
  setRawMode?: ((mode: boolean) => unknown) | undefined;
  setEncoding?: ((encoding: BufferEncoding) => unknown) | undefined;
  on(event: "data", listener: (chunk: string | Uint8Array) => void): unknown;
  removeListener(event: "data", listener: (chunk: string | Uint8Array) => void): unknown;
  resume?: (() => unknown) | undefined;
  pause?: (() => unknown) | undefined;
}

export interface OutputStream {
  write(chunk: string): unknown;
  isTTY?: boolean | undefined;
}

export interface Io {
  stdin: InputStream;
  stdout: OutputStream;
  stderr: OutputStream;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  homedir: string;
  /** Implementação de `fetch` repassada ao SDK (padrão: a global). */
  fetch?: typeof fetch | undefined;
}
