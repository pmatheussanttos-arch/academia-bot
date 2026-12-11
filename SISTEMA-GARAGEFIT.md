# Mensagens automáticas vindas do sistema GarageFit

O sistema da academia decide **quem** recebe **qual** mensagem (plano vencendo, conta em atraso, aniversário,
boas-vindas, aluno sumido há 7/15/30 dias). Você liga, desliga e edita os textos na aba **WhatsApp** do sistema.
O bot só **busca uma mensagem por vez**, envia pelo número da academia e conta o resultado.

## Travas (aplicadas pelo sistema, não dá para o bot passar delas)

- No máximo **12 mensagens a cada 15 minutos**, com pelo menos 60 segundos entre elas (o bot soma uns segundos ao acaso).
- Só entre **9h e 20h** (Brasília). Nunca repete o mesmo aviso para o mesmo aluno.
- Antes de enviar, o sistema confere de novo se o aviso ainda vale (o aluno já renovou? já voltou a treinar?).
- O bot confere se o número **tem WhatsApp** antes de enviar (número sem WhatsApp é sinal de bloqueio).
- Assistente **pausado** (botão do painel ou comando `pausar`) = nada automático sai.
- `NUMEROS_PERMITIDOS` preenchido (modo de teste) = o recurso fica desligado, para não gastar a fila de alunos reais.
- Se o aluno escrever **PARAR** (ou "não quero mais mensagens"), o sistema grava e ele nunca mais recebe aviso automático; a IA não entra nessa conversa.

Estas mensagens têm contagem própria: não entram no teto de 10 por dia das rotinas antigas do bot (lembrete de avaliação e retomada de conversa).

## Como ligar

1. No sistema (aba **WhatsApp**), clique em **Gerar chave do robô**. A chave você mesmo cola no bot; não a envie por conversa.
2. No Render, defina `GARAGEFIT_BOT_TOKEN` (a chave). `GARAGEFIT_URL` já vem no `render.yaml`.
3. Publique. No log deve aparecer `📨 Mensagens do sistema LIGADAS`. Na aba WhatsApp do sistema, o selo muda para **Conectado**.
4. No sistema, ligue **uma** mensagem por vez e acompanhe o **Histórico**.

Só funciona no modo `qr`.
