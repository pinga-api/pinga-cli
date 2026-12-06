import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach } from "vitest";
import type { Io } from "../src/io.js";
import { main } from "../src/main.js";

export const LIVE_KEY = "pg_live_AbCdEfGhIjKlMnOpQrStUvWxYz012345";
export const TEST_KEY = "pg_test_ZyXwVuTsRqPoNmLkJiHgFeDcBa987654";

export interface RecordedRequest {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}

export interface FakeResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

export async function tempConfigDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pinga-cli-test-"));
  tempDirs.push(dir);
  return path.join(dir, "pinga");
}

/** `fetch` falso: devolve as respostas na ordem e grava cada requisição. */
export function fakeFetch(responses: FakeResponse[]) {
  const requests: RecordedRequest[] = [];
  const queue = [...responses];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const text = await request.text();
    requests.push({
      method: request.method,
      url: new URL(request.url),
      headers: request.headers,
      body: text ? (JSON.parse(text) as unknown) : undefined,
    });
    const next = queue.shift() ?? { status: 500, body: { title: "fila de respostas vazia" } };
    const status = next.status ?? 200;
    const isProblem = status >= 400;
    return new Response(next.body === undefined ? null : JSON.stringify(next.body), {
      status,
      headers: { "Content-Type": isProblem ? "application/problem+json" : "application/json", ...next.headers },
    });
  }) as typeof fetch;
  return { fetch: impl, requests };
}

export interface RunOptions {
  env?: Record<string, string | undefined>;
  stdin?: string | Array<string | Uint8Array>;
  responses?: FakeResponse[];
  configDir?: string;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  requests: RecordedRequest[];
  configDir: string;
}

/** Roda o CLI inteiro em memória. */
export async function run(argv: string[], options: RunOptions = {}): Promise<RunResult> {
  const configDir = options.configDir ?? (await tempConfigDir());
  const { fetch, requests } = fakeFetch(options.responses ?? []);
  let stdout = "";
  let stderr = "";
  const io: Io = {
    stdin: Readable.from(options.stdin === undefined ? [] : Array.isArray(options.stdin) ? options.stdin : [options.stdin]) as unknown as Io["stdin"],
    stdout: { write: (chunk: string) => (stdout += chunk) },
    stderr: { write: (chunk: string) => (stderr += chunk) },
    env: { PINGA_CONFIG_DIR: configDir, ...options.env },
    platform: process.platform,
    homedir: "/home/teste",
    fetch,
  };
  const code = await main(argv, io);
  return { code, stdout, stderr, requests, configDir };
}

export const problem = (status: number, extra: Record<string, unknown> = {}): FakeResponse => ({
  status,
  body: {
    type: "https://pinga.api.br/errors/validation",
    title: "Validation failed",
    status,
    detail: "One or more fields are invalid.",
    trace_id: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    ...extra,
  },
});
