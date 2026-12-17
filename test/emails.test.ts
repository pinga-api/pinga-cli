import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIVE_KEY, problem, run, tempConfigDir } from "./helpers.js";

const env = { PINGA_API_KEY: LIVE_KEY };
const accepted = { status: 202, body: { delivery_id: "0193a1b2-0000-7000-8000-000000000001", status: "queued" } };

describe("pinga emails send", () => {
  it("envia por template com variáveis de --vars e --var", async () => {
    const result = await run(
      [
        "emails", "send",
        "--template", "resgate_de_brinde",
        "--to", "ana@exemplo.com.br", "--to-name", "Ana",
        "--vars", '{"brinde":"caneca","itens":[1,2]}',
        "--var", "nome=Ana", "--var", "brinde=camiseta=M",
        "--category", "transactional",
        "--idempotency-key", "pedido-8412",
      ],
      { env, responses: [accepted] },
    );

    expect(result.code).toBe(0);
    const [request] = result.requests;
    expect(request?.method).toBe("POST");
    expect(request?.url.pathname).toBe("/v1/emails");
    expect(request?.headers.get("idempotency-key")).toBe("pedido-8412");
    expect(request?.body).toEqual({
      template: { slug: "resgate_de_brinde" },
      recipient: { email: "ana@exemplo.com.br", name: "Ana" },
      variables: { brinde: "camiseta=M", itens: [1, 2], nome: "Ana" },
      category: "transactional",
    });
    expect(result.stdout).toContain("Envio aceito: 0193a1b2-0000-7000-8000-000000000001 (queued)");
    expect(result.stderr).toContain("pinga deliveries get 0193a1b2");
  });

  it("--test manda ?test=true e --template-id usa o id", async () => {
    const result = await run(["emails", "send", "--template-id", "tpl_1", "--to", "a@b.com", "--test"], {
      env,
      responses: [accepted],
    });
    expect(result.requests[0]?.url.searchParams.get("test")).toBe("true");
    expect(result.requests[0]?.body).toMatchObject({ template: { id: "tpl_1" } });
  });

  it("envia HTML direto lendo o corpo de arquivo, com headers extras", async () => {
    const dir = await tempConfigDir();
    const htmlFile = path.join(path.dirname(dir), "recibo.html");
    await writeFile(htmlFile, "<p>Obrigado</p>");

    const result = await run(
      [
        "emails", "send",
        "--from", "no-reply@loja.com.br", "--from-name", "Loja",
        "--to", "ana@exemplo.com.br",
        "--subject", "Seu recibo",
        "--html-file", htmlFile,
        "--text", "Obrigado",
        "--header", "Reply-To: suporte@loja.com.br",
        "--header", "X-Pedido=8412",
        "--json",
      ],
      { env, responses: [accepted] },
    );

    expect(result.code).toBe(0);
    expect(result.requests[0]?.body).toEqual({
      from: { address: "no-reply@loja.com.br", name: "Loja" },
      to: { address: "ana@exemplo.com.br" },
      subject: "Seu recibo",
      html: "<p>Obrigado</p>",
      text: "Obrigado",
      headers: { "Reply-To": "suporte@loja.com.br", "X-Pedido": "8412" },
    });
    expect(JSON.parse(result.stdout)).toEqual(accepted.body);
  });

  it("lê o HTML da entrada padrão com --html-file -", async () => {
    const result = await run(
      ["emails", "send", "--from", "a@loja.com", "--to", "b@c.com", "--subject", "Oi", "--html-file", "-"],
      { env, stdin: "<h1>Oi</h1>", responses: [accepted] },
    );
    expect(result.code).toBe(0);
    expect(result.requests[0]?.body).toMatchObject({ html: "<h1>Oi</h1>" });
  });

  it.each([
    [["emails", "send", "--template", "x"], "--to é obrigatório"],
    [["emails", "send", "--to", "a@b.com"], "Informe --template"],
    [["emails", "send", "--to", "a@b.com", "--template", "x", "--html", "<p/>"], "--html não vale com template"],
    [["emails", "send", "--to", "a@b.com", "--from", "x@y.com", "--subject", "s"], "--html ou --html-file"],
    [["emails", "send", "--to", "a@b.com", "--from", "x@y.com", "--var", "a=b"], "--var só vale com"],
    [["emails", "send", "--to", "a@b.com", "--template", "x", "--var", "semvalor"], "chave=valor"],
    [["emails", "send", "--to", "a@b.com", "--template", "x", "--vars", "[1]"], "objeto JSON"],
    [["emails", "send", "--to", "a@b.com", "--bogus"], "Opção desconhecida: --bogus"],
  ])("erro de uso %j sai com código 2 sem chamar a API", async (argv, message) => {
    const result = await run(argv, { env });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(result.requests).toHaveLength(0);
  });

  it("erro da API mostra title, detail, erros de campo, variáveis e trace_id", async () => {
    const result = await run(["emails", "send", "--template", "boas_vindas", "--to", "a@b.com"], {
      env,
      responses: [
        problem(422, {
          errors: { "recipient.email": ["'Email' is not a valid email address."] },
          variable_errors: [{ name: "nome", code: "missing", message: "Variável obrigatória ausente." }],
        }),
      ],
    });

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Erro: Validation failed (HTTP 422)");
    expect(result.stderr).toContain("One or more fields are invalid.");
    expect(result.stderr).toContain("recipient.email: 'Email' is not a valid email address.");
    expect(result.stderr).toContain("variável nome: Variável obrigatória ausente.");
    expect(result.stderr).toContain("trace_id: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
  });

  it("com --json, o erro da API sai como JSON no stderr", async () => {
    const result = await run(["emails", "send", "--template", "x", "--to", "a@b.com", "--json"], {
      env,
      responses: [problem(422)],
    });

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: {
        type: "https://pinga.api.br/errors/validation",
        status: 422,
        title: "Validation failed",
        detail: "One or more fields are invalid.",
        trace_id: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      },
    });
  });
});

describe("pinga emails validate", () => {
  const validation = (body: Record<string, unknown>) => ({ status: 200, body: { email: "ana@exemplo.com.br", reason: null, suggestion: null, ...body } });

  it("deliverable sai com 0 e manda o endereço no corpo", async () => {
    const result = await run(["emails", "validate", "ana@exemplo.com.br"], { env, responses: [validation({ result: "deliverable" })] });

    expect(result.code).toBe(0);
    const [request] = result.requests;
    expect(request?.method).toBe("POST");
    expect(request?.url.pathname).toBe("/v1/emails/validate");
    expect(request?.body).toEqual({ email: "ana@exemplo.com.br" });
    expect(result.stdout).toContain("Email: ana@exemplo.com.br");
    expect(result.stdout).toContain("Resultado: entregável (deliverable)");
    expect(result.stdout).not.toContain("Motivo:");
    expect(result.stdout).not.toContain("Você quis dizer");
    expect(result.stderr).toBe("");
  });

  it("undeliverable sai com 1, com motivo e sugestão", async () => {
    const result = await run(["emails", "validate", "ana@gmial.com"], {
      env,
      responses: [validation({ email: "ana@gmial.com", result: "undeliverable", reason: "likely_typo", suggestion: "ana@gmail.com" })],
    });

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("Resultado: não entregável (undeliverable)");
    expect(result.stdout).toContain("Motivo: provável erro de digitação no domínio (likely_typo)");
    expect(result.stdout).toContain("Você quis dizer: ana@gmail.com?");
    expect(result.stderr).toBe("");
  });

  it("undeliverable sem sugestão não mostra a linha de sugestão", async () => {
    const result = await run(["emails", "validate", "ana@"], {
      env,
      responses: [validation({ email: "ana@", result: "undeliverable", reason: "invalid_syntax" })],
    });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("Motivo: sintaxe inválida (invalid_syntax)");
    expect(result.stdout).not.toContain("Você quis dizer");
  });

  it("unknown sai com 0 e avisa no stderr", async () => {
    const result = await run(["emails", "validate", "ana@exemplo.com.br"], { env, responses: [validation({ result: "unknown" })] });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Resultado: indeterminado (unknown)");
    expect(result.stderr).toContain("Aviso: não foi possível conferir o domínio agora");
  });

  it("--json imprime o objeto da API e mantém o código de saída", async () => {
    const body = { email: "ana@gmial.com", result: "undeliverable", reason: "likely_typo", suggestion: "ana@gmail.com" };
    const result = await run(["emails", "validate", "ana@gmial.com", "--json"], { env, responses: [{ status: 200, body }] });

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual(body);
    expect(result.stderr).toBe("");

    const unknown = await run(["emails", "validate", "ana@exemplo.com.br", "--json"], { env, responses: [validation({ result: "unknown" })] });
    expect(unknown.code).toBe(0);
    expect(JSON.parse(unknown.stdout)).toMatchObject({ result: "unknown" });
    expect(unknown.stderr).toContain("Aviso:");
  });

  it("valor de resultado novo da API sai como veio, com código 0", async () => {
    const result = await run(["emails", "validate", "ana@exemplo.com.br"], { env, responses: [validation({ result: "risky", reason: "novo_motivo" })] });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Resultado: risky");
    expect(result.stdout).toContain("Motivo: novo_motivo");
  });

  it("erro da API sai com 1 e mostra o Problem Details", async () => {
    const result = await run(["emails", "validate", "ana@exemplo.com.br"], { env, responses: [problem(400)] });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Validation failed");
  });

  it.each([
    [["emails", "validate"], "espera <email>"],
    [["emails", "validate", "a@b.com", "c@d.com"], "espera <email>"],
  ])("erro de uso %j sai com código 2 sem chamar a API", async (argv, message) => {
    const result = await run(argv, { env });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(result.requests).toHaveLength(0);
  });

  it("--help descreve o comando e os códigos de saída", async () => {
    const result = await run(["emails", "validate", "--help"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Uso: pinga emails validate <email>");
    expect(result.stdout).toContain("Sai com código 0 em deliverable, 1 em undeliverable");
    expect(result.requests).toHaveLength(0);
  });
});
