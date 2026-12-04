# Bot de WhatsApp da GarageFit

Assistente de atendimento (GFIT) que responde clientes no WhatsApp usando a Claude API. TypeScript, Node >= 22.13, SQLite, Hono. Visão geral e operação no `README.md`.

## Comandos

```bash
npm test           # ~650 testes, ~10 s, não gastam nada (não chamam a API da Anthropic)
npm run typecheck  # tsc --noEmit
npm run chat       # conversa com o bot no terminal (precisa de ANTHROPIC_API_KEY no .env)
npm run dev        # servidor com reinício automático
```

Rode `npm test` e `npm run typecheck` antes de qualquer commit.

## Deploy (cuidado)

- Hospedagem: Render (plano starter, sempre ligado), serviço `garagefit-bot`, disco permanente em `/data` (`DATA_DIR=/data`).
- **Merge na `main` = deploy em produção.** O GitHub Actions (`.github/workflows/deploy.yml`) roda os testes e avisa o Render; o `autoDeploy` do Render também reage à `main`. Não faça merge sem o dono pedir.
- Fluxo: trabalhar em branch, abrir PR para a `main`. Mensagens de commit em português, descrevendo o motivo.
- O Dockerfile copia só `instrucoes.md`, `agenda.json`, `mensagens.md`, `campanha.md` e `src/`. Arquivo novo na raiz que o bot precise ler em produção tem de entrar no `COPY`.

## Arquivos que mudam o comportamento do bot

`instrucoes.md` (prompt do atendimento, ~37 KB), `mensagens.md`, `agenda.json` e `campanha.md` são texto editado pelo dono, não código. `src/prompt.ts` guarda as regras fixas de segurança. Nada que não possa ser dito a um cliente deve ir em `instrucoes.md`: o bot pode repetir. Depois de mexer neles, teste o fluxo de matrícula e de Pix com `npm run chat` ou a página `/teste`.

## WhatsApp: o que já nos enganou

- `WHATSAPP_MODO=qr` usa Baileys (não oficial, risco de banimento). `cloud` usa a API oficial da Meta (`META-WHATSAPP.md`).
- **O painel dizer "conectado" não prova que o bot responde.** O estado vem de eventos da Baileys e já ficou preso em "conectado" com a conexão morta. `/status/whatsapp` (usado pelo monitor externo) lê esse mesmo estado.
- `DriverBaileys.verificarConexao` (`src/baileys.ts`) testa a cada 3 min se o canal responde e reconecta se não. Ele **não** detecta o caso em que o canal está vivo mas as mensagens não são descriptografadas.
- As linhas `transaction failed, rolling back`, `failed to decrypt message` e `error in handling message` do log vêm de dentro da Baileys, não de `src/`.
- Para saber se uma mensagem chegou e foi atendida, procure no log `[atendimento] recebi de` e `respondi a`. `[baileys]` marca eventos da conexão.

## Cuidados

- Nunca commitar `.env`, `data/` nem `*.db`: há chave da Anthropic, token da Meta, CPF e conversas de clientes (LGPD).
- Código, comentários, logs e mensagens ao cliente são em português; siga o estilo dos arquivos vizinhos.
- Os testes de `DriverBaileys` não exercitam `iniciar()`: o vigia e a reconexão não têm teste automatizado, então mudanças ali só se validam em produção (pelo log).
