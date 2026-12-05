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
