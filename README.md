# pinga-cli

CLI oficial da [Pinga](https://pinga.api.br), API de email transacional. Escrito em TypeScript
sobre o [`@pinga/sdk`](https://github.com/pinga-api/pinga-node).

> Versão `0.x`: comandos e flags podem mudar entre versões menores.

## Instalação

```bash
npm install -g pinga-cli
# ou
bun add -g pinga-cli
```

Exige Node 20 ou mais novo. Para rodar uma vez, sem instalar: `npx pinga-cli --help`.

Binários compilados e tap do Homebrew entram numa versão seguinte.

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

## Entregas

```bash
pinga deliveries list --status bounced --since 2026-12-01T00:00:00Z
pinga deliveries list --recipient ana@exemplo.com.br --all --json
pinga deliveries get 0193a1b2-...           # status e linha do tempo de eventos
pinga deliveries get 0193a1b2-... --html > email.html
```

A listagem mostra 20 por página (`--limit` até 100). Para a página seguinte, passe o `--cursor`
que o comando imprime; `--all` percorre todas.

## Saída, erros e códigos de saída

- `--json` em qualquer comando: o resultado vai como JSON para o stdout. Avisos e dicas vão sempre
  para o stderr, então `pinga ... --json | jq` recebe só o JSON.
- Erro da API mostra `title`, `detail`, os erros de campo e o `trace_id` do Problem Details — mande o
  `trace_id` ao pedir suporte. Com `--json`, o erro sai como JSON no **stderr**:
  `{ "error": { "type", "status", "title", "detail", "trace_id", "errors", "variable_errors" } }`.
- Códigos de saída: `0` sucesso, `1` falha (API, rede, configuração), `2` erro de uso (flag
  desconhecida, argumento faltando).
- A API key nunca aparece na saída do CLI, nem em `--json`, nem em mensagem de erro.

## Ambiente

| Variável | Uso |
|---|---|
| `PINGA_API_KEY` | API key; tem precedência sobre o arquivo de configuração |
| `PINGA_PROFILE` | perfil padrão (padrão: `default`) |
| `PINGA_BASE_URL` | URL da API (padrão: `https://api.pinga.api.br`) |
| `PINGA_CONFIG_DIR` | diretório do `config.json` |

## Desenvolvimento

```bash
bun install
bun run test        # testes unitários (o CLI inteiro em memória, com fetch falso)
bun run typecheck
bun run build
bun run dev -- --help

# Smoke: o binário construído contra a stack de E2E local do monorepo
bun run build && PINGA_SMOKE_BASE_URL=http://localhost:8080 PINGA_SMOKE_PROVISION=1 bun run smoke
```

Argumentos são lidos com `parseArgs` de `node:util`, sem framework de CLI. A única dependência de
runtime é o `@pinga/sdk`.

## Licença

MIT
