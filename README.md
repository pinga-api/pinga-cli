# pinga-cli

CLI oficial da [Pinga](https://pinga.api.br), API de email transacional. Escrito em TypeScript
sobre o [`@pinga/sdk`](https://github.com/pinga-api/pinga-node).

> Versão `0.x`: comandos e flags podem mudar entre versões menores.

## Instalação

**Homebrew** (macOS e Linux):

```bash
brew install pinga-api/tap/pinga
```

**npm** (Node 20 ou mais novo):

```bash
npm install -g pinga-cli
# ou, sem instalar:
npx pinga-cli --help
```

**Binário** (sem Node): baixe o pacote do seu sistema na
[página de releases](https://github.com/pinga-api/pinga-cli/releases/latest) — `linux-x64`,
`linux-arm64`, `darwin-arm64` (Apple Silicon), `darwin-x64` (Intel) ou `windows-x64` — e confira o
`SHA256SUMS`:

```bash
version=0.3.0 target=linux-x64
curl -fsSLO "https://github.com/pinga-api/pinga-cli/releases/download/v${version}/pinga-v${version}-${target}.tar.gz"
curl -fsSLO "https://github.com/pinga-api/pinga-cli/releases/download/v${version}/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS   # no macOS: shasum -a 256 --check --ignore-missing SHA256SUMS
tar -xzf "pinga-v${version}-${target}.tar.gz"
sudo install pinga /usr/local/bin/pinga
pinga --version
```

No Windows, o pacote é um `.zip` com `pinga.exe`; extraia para uma pasta que esteja no `PATH`.

## Login

```bash
pinga login
```

Pede a API key (painel → **Configurações → API keys**) sem ecoar, confere a chave contra a API e
grava em `~/.config/pinga/config.json` (`$XDG_CONFIG_HOME/pinga/` se definido;
`%APPDATA%\pinga\` no Windows), com permissão `0600`.

- **Perfis:** `pinga login --profile staging`. Escolha o perfil por `--profile` (ou `-p`) em qualquer
  comando, ou por `PINGA_PROFILE`.
- **Outra URL de API:** `pinga login --profile local --base-url http://localhost:8080` grava a URL
  no perfil.
- **CI:** não precisa de login. Defina `PINGA_API_KEY`, que tem precedência sobre o arquivo de
  configuração. Se quiser gravar mesmo assim, a chave vem da entrada padrão:
  `printf '%s' "$PINGA_KEY" | pinga login --profile ci`.
- `pinga logout` apaga o perfil do arquivo. Não revoga a chave: isso é no painel.

## Envio

Por template (a versão publicada):

```bash
pinga emails send \
  --template resgate_de_brinde \
  --to ana@exemplo.com.br --to-name Ana \
  --var nome=Ana --var brinde="camiseta tamanho M" \
  --category transactional \
  --idempotency-key pedido-8412-brinde
```

- `--var chave=valor` manda texto; para números, listas e objetos, use `--vars '{"itens": [1, 2]}'`
  ou `--vars-file variaveis.json`. `--var` sobrescreve a mesma chave do JSON;
- `--test` renderiza o rascunho em vez da versão publicada.

HTML direto:

```bash
pinga emails send \
  --from no-reply@suaempresa.com.br --to ana@exemplo.com.br \
  --subject "Seu recibo" --html-file recibo.html \
  --category transactional
```

`--html-file -` lê o HTML da entrada padrão. `--header "Reply-To: suporte@suaempresa.com.br"`
acrescenta header (repita para vários).

`--category` é obrigatório: é a categoria de consentimento do envio (`transactional` existe em toda
organização). O envio é assíncrono: a resposta diz que a Pinga aceitou o trabalho, não que o email
chegou.

## Validar endereço

```bash
pinga emails validate ana@gmial.com
```

```
Email: ana@gmial.com
Resultado: não entregável (undeliverable)
Motivo: provável erro de digitação no domínio (likely_typo)
Você quis dizer: ana@gmail.com?
```

Confere sintaxe, se o domínio recebe email e erros de digitação comuns no domínio, sem enviar nada.
Use antes de cadastrar um destinatário, por exemplo num formulário.

- Resultados: `deliverable`, `undeliverable` (com o motivo: `invalid_syntax`, `likely_typo`,
  `undeliverable_domain`, e uma sugestão quando houver) e `unknown`, quando não deu para conferir o
  domínio agora — a API deixa o envio passar nesse caso;
- sai com `0` em `deliverable`, `1` em `undeliverable` e `0` em `unknown` (com aviso no stderr), o que
  serve para scripts: `pinga emails validate "$email" > /dev/null && ...`;
- `--json` imprime a resposta da API como veio (`email`, `result`, `reason`, `suggestion`), com os
  mesmos códigos de saída;
- uma chave de escopo `send` basta.

## Entregas

```bash
pinga deliveries list --status bounced --since 2026-12-01T00:00:00Z
pinga deliveries list --recipient ana@exemplo.com.br --all --json
pinga deliveries get 0193a1b2-...           # status e linha do tempo de eventos
pinga deliveries get 0193a1b2-... --html > email.html
```

A listagem mostra 20 por página (`--limit` até 100). Para a página seguinte, passe o `--cursor`
que o comando imprime; `--all` percorre todas.

## Templates como código

Versione os templates no git e publique pelo seu CI.

```bash
pinga templates pull                  # todos os templates → templates/<slug>/template.json
pinga templates pull boas_vindas      # só esses slugs
git add templates && git commit -m "templates: estado atual"

# edite templates/boas_vindas/template.json, e então:
pinga templates push --dry-run        # o que mudaria
pinga templates push --message "novo assunto"
```

Cada `template.json` é o envelope `pinga.template.v1` da versão ativa, o mesmo do export do
painel, sem o `exported_at` (que mudaria a cada `pull` e sujaria o diff).

O `push` decide por template:

| Situação | O que acontece |
|---|---|
| Slug não existe na Pinga | importa o arquivo como versão 1 |
| Igual à versão ativa | nada — `pull` seguido de `push` não cria versão |
| Conteúdo diferente | grava o rascunho e publica a próxima versão |
| Só nome, descrição ou remetente diferentes | atualiza o template, sem versão nova |

- Num template visual (com `document`), só o `document` e as `variables` contam: `subject`, `mjml`
  e `text_body` são derivados dele.
- Se um template falha, os demais seguem e o comando sai com código `1`. Arquivo inválido barra tudo
  antes da primeira escrita.
- Os caminhos podem ser um `template.json`, o diretório de um slug ou um diretório com vários
  (padrão: `templates/`, ou `--dir`).

No CI, com a chave num secret:

```yaml
- run: npx pinga-cli templates push --message "$COMMIT_MESSAGE"
  env:
    PINGA_API_KEY: ${{ secrets.PINGA_API_KEY }}
    # Pela env, nunca interpolado no `run`: a mensagem de commit é texto de quem fez o commit.
    COMMIT_MESSAGE: ${{ github.event.head_commit.message }}
```

## Domínios remetentes

```bash
pinga domains check                    # todos os domínios da organização
pinga domains check loja.com.br        # só esse
pinga domains check --refresh          # reconsulta DKIM e DNS antes de mostrar
```

Mostra o estado do DKIM, do SPF, do DMARC e do MX. Domínio ainda não verificado vem com a tabela dos
registros DNS a configurar; domínio verificado sem SPF ou DMARC vem com o registro recomendado. Sai
com código `1` se algum domínio mostrado não estiver verificado, o que serve de checagem no CI.
`--refresh` faz escrita na API (reconsulta) e exige chave com escopo total.

## Verificar assinatura de webhook

Confere o header `X-Webhook-Signature` contra o corpo bruto e o segredo, localmente, do mesmo jeito
que o seu endpoint deve conferir. Útil para depurar uma integração que recusa entregas.

```bash
export PINGA_WEBHOOK_SECRET="whsec_..."
pinga webhooks verify --payload-file corpo.json --signature "t=1764950000,v1=5257a8..."
```

- o corpo precisa ser o **bruto**, exatamente como chegou: JSON reformatado não confere;
- o segredo vem de `PINGA_WEBHOOK_SECRET`, `--secret-file` ou `--secret` (este fica no histórico do
  shell). Na rotação, passe o novo e o antigo: vale se conferir com qualquer um;
- assinatura com mais de 5 minutos é recusada; para um corpo capturado há tempo, use
  `--ignore-timestamp` (ou `--tolerance <segundos>`);
- sai com `0` se confere e `1` se não, dizendo o motivo (`signature_mismatch`,
  `timestamp_out_of_tolerance`, `malformed_signature`). O segredo nunca aparece na saída.

## Saída, erros e códigos de saída

- `--json` em qualquer comando: o resultado vai como JSON para o stdout. Avisos e dicas vão sempre
  para o stderr, então `pinga ... --json | jq` recebe só o JSON.
- Erro da API mostra `title`, `detail`, os erros de campo e o `trace_id` do Problem Details — mande o
  `trace_id` ao pedir suporte. Com `--json`, o erro sai como JSON no **stderr**:
  `{ "error": { "type", "status", "title", "detail", "trace_id", "errors", "variable_errors" } }`.
- Códigos de saída: `0` sucesso, `1` falha (API, rede, configuração), `2` erro de uso (flag
  desconhecida, argumento faltando).
  `webhooks verify` e `emails validate` também saem com `1` quando a resposta é negativa (assinatura
  que não confere, endereço `undeliverable`).
- A API key nunca aparece na saída do CLI, nem em `--json`, nem em mensagem de erro. O mesmo vale
  para o segredo de webhook.

## Ambiente

| Variável | Uso |
|---|---|
| `PINGA_API_KEY` | API key; tem precedência sobre o arquivo de configuração |
| `PINGA_PROFILE` | perfil padrão (padrão: `default`) |
| `PINGA_BASE_URL` | URL da API (padrão: `https://api.pinga.api.br`) |
| `PINGA_CONFIG_DIR` | diretório do `config.json` |
| `PINGA_WEBHOOK_SECRET` | segredo para `pinga webhooks verify` |

## Desenvolvimento

```bash
bun install
bun run test        # testes unitários (o CLI inteiro em memória, com fetch falso)
bun run typecheck
bun run build
bun run dev -- --help

# Smoke: o binário construído contra a stack de E2E local do monorepo
bun run build && PINGA_SMOKE_BASE_URL=http://localhost:8080 PINGA_SMOKE_PROVISION=1 bun run smoke

# O mesmo smoke contra o binário compilado
bun run build:bin && PINGA_SMOKE_BIN=bin/pinga PINGA_SMOKE_BASE_URL=http://localhost:8080 PINGA_SMOKE_PROVISION=1 bun run smoke
```

### Release

Fazer push de uma tag `v<maior>.<menor>.<patch>` que aponte para um commit da `main` (com o
`package.json` na mesma versão) dispara o `release.yml`, que cria o release no GitHub: testes, binários compilados com `bun build --compile` (os de macOS compilados e
assinados ad hoc num runner macOS), cada binário rodado no sistema nativo, npm por Trusted
Publishing, pacotes e `SHA256SUMS` anexados ao release e a fórmula regravada em
[`pinga-api/homebrew-tap`](https://github.com/pinga-api/homebrew-tap), seguida de um
`brew install` de verdade. O npm só publica se todos os binários passarem.

A publicação no tap usa o secret `HOMEBREW_TAP_TOKEN`: um token fine-grained com
**Contents: read and write** só no repositório `pinga-api/homebrew-tap`. Sem ele, o release segue e
a fórmula fica no resumo do job.

Argumentos são lidos com `parseArgs` de `node:util`, sem framework de CLI. A única dependência de
runtime é o `@pinga/sdk`.

## Licença

MIT
