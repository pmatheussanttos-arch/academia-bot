# Rascunhos de alterações

**Situação:** o item 1 (mensagem de valores) já foi aplicado no bot. O item 2 (pagamento por cartão com link da InfinitePay) também foi aplicado em 24/10/2026; os valores dos links do 3x e do Livre ficam como estão (decisão de 19/11/2026).

Aqui ficam as mudanças combinadas com o Matheus. Este arquivo não afeta o bot: serve para juntar as ideias e aplicar quando o Matheus mandar. O texto vivo da mensagem de valores fica no `mensagens.md` (seção `valores`).

---

## 1. Mensagem de valores (24/10/2026) — APLICADA em 24/10/2026

**Quando usar:** depois que o cliente responde se quer treinar 3x por semana ou todos os dias (hoje o bot manda só o plano que a pessoa escolheu + os VIP, em texto corrido).

**Texto exato pedido pelo Matheus (gravado sem nenhuma alteração):**

```
Temos opções que se encaixam no seu momento:

💪 3x por semana — R$ 89,90
💪 Acesso todos os dias — R$ 99,90

Mas quem realmente quer resultado escolhe nossos planos VIP, que saem muito mais em conta:

🔥 Trimestral VIP — R$ 89,90/mês
🔥 Semestral VIP — R$ 79,90/mês
🔥 Anual VIP — R$ 69,90/mês

✅ Todos com acesso livre
✅ Avaliação gratuita (Trimestral e Anual)
✅ Convidado grátis (15 dias no Trimestral | 1 meses no Anual)

Qual desses encaixa melhor no seu objetivo? 💪🏼
```

### Decisões do Matheus (24/10/2026)

- **Texto igual ao enviado**, sem reescrever nada.
- **Não mandar mensagem grande:** dividir em mensagens menores (proposta abaixo; o texto continua idêntico, só separado).
- **A pergunta "3x por semana ou todos os dias?" sai do fluxo** (o texto já traz os dois). As regras "não dar preço antes de saber a frequência" e "não despejar vários planos" precisam ser reescritas ao aplicar, junto com os testes que conferem essas frases.
- **Avaliação gratuita vale nos 3 planos VIP** (confirmado pelo Matheus). No texto a linha passa a ser: `✅ Avaliação gratuita (nos 3 planos VIP)` (o original dizia "Trimestral e Anual"; conferir a redação final ao aplicar).
- **Convidado grátis (15 dias no Trimestral | 1 meses no Anual):** manter como está. (O Semestral não tem convidado.)
- **VIP continuam sendo parcelas no cartão** (3x, 6x, 12x) ou o total à vista: manter essa explicação nas instruções para quando o cliente perguntar como paga. O "/mês" do texto fica como o Matheus escreveu.
- **Só gravar por enquanto:** nada foi aplicado no `instrucoes.md`.

### Proposta de divisão em mensagens menores (ainda não aplicada)

Mensagem 1:
```
Temos opções que se encaixam no seu momento:

💪 3x por semana — R$ 89,90
💪 Acesso todos os dias — R$ 99,90
```

Mensagem 2:
```
Mas quem realmente quer resultado escolhe nossos planos VIP, que saem muito mais em conta:

🔥 Trimestral VIP — R$ 89,90/mês
🔥 Semestral VIP — R$ 79,90/mês
🔥 Anual VIP — R$ 69,90/mês
```

Mensagem 3:
```
✅ Todos com acesso livre
✅ Avaliação gratuita (nos 3 planos VIP)
✅ Convidado grátis (15 dias no Trimestral | 1 meses no Anual)

Qual desses encaixa melhor no seu objetivo? 💪🏼
```

**Decidido: 3 mensagens** (cada uma cabe na tela do celular sem rolar).

---

## 2. Pagamento por cartão pelo bot — APLICADO em 24/10/2026 (link da InfinitePay)

**Como ficou:** os 5 links (3x, Livre, Trimestral, Semestral e Anual VIP) estão no `mensagens.md`, seção `links-pagamento` (linha com `#` na frente fica desligada). Decisões do Matheus: **os VIP ficam com link também** (para não perder a primeira impressão de venda); **a página do link parcela**, então o bot informa até 3x (Trimestral), 6x (Semestral) e 12x (Anual) e os básicos seguem sem parcelamento; **o comprovante é sempre pedido** para finalizar a matrícula (Pix ou link). O bot manda o link do plano (ferramenta `enviar_link_pagamento`, e automaticamente na mensagem de matrícula no cartão), pede o comprovante e chama a equipe; nunca confirma pagamento. Os links do 3x e do Livre cobram R$ 90,00 e R$ 100,00 (os planos custam R$ 89,90 e R$ 99,90): **o Matheus decidiu deixar assim (19/11/2026).**

Ideia do Matheus: integrar pagamento por cartão para o bot conduzir o cliente até pagar.

**Decisões (24/10/2026):**
- Gateway: **Mercado Pago** (o Matheus já tem conta).
- **Só os planos "3x por semana" e "Acesso livre"** pagam por cartão pelo bot. Os **VIP continuam pagos direto na recepção** (a taxa é menor lá), ou por Pix como hoje.
- Cartão nunca passa pelo WhatsApp: o bot manda um link de pagamento do Mercado Pago. A chave de acesso (Access Token) vai só em variável da Render, nunca no chat.
- Fases sugeridas: (1) bot manda o link e, quando o Mercado Pago avisar "aprovado", avisa a equipe, que lança a matrícula; (2) só então o bot confirma o pagamento ao cliente (a regra "nunca confirmar pagamento" só muda com a confirmação vinda do Mercado Pago); (3) integração com a plataforma da academia, se existir.

**Taxa vista no simulador do Mercado Pago (24/10/2026, print do Matheus):** cobrar R$ 100,00 no cartão, recebendo em 7 dias, custa **até R$ 4,98** (≈ 5%), mais a taxa de parcelamento se parcelar. Para o 3x por semana (R$ 89,90) são ≈ R$ 4,50; para o Livre (R$ 99,90) ≈ R$ 5,00. O Matheus achou caro. Alternativa levantada por Claude: **Pix gerado pelo Mercado Pago** (valor fixo, aviso automático de pagamento aprovado, taxa normalmente bem menor que a do cartão; conferir no simulador escolhendo Pix) e cartão continua só na recepção. Comparar também com a taxa da maquininha da recepção e com os outros prazos de recebimento do simulador (14 e 30 dias, se existirem na conta dele).

**Nova direção (24/10/2026): InfinitePay em vez de Mercado Pago.** Taxa do cartão informada pelo Matheus: **4,2% sem taxa extra, recebendo em 1 dia**; Pix 0%. Mas o **Pix continua na chave CNPJ do Bradesco** (o Matheus quer manter a conta para movimentar), então o Pix do bot **não muda**. Só o cartão passa a ter link de pagamento da InfinitePay.
- Versão simples (sem integração, sem chave secreta): o Matheus cria no app da InfinitePay um link fixo por valor (3x por semana R$ 89,90; Acesso livre R$ 99,90; e, se escolher a opção B, os de R$ 124,90 e R$ 134,90) e cola os endereços aqui. O bot manda o link do plano escolhido, pede o comprovante e chama a equipe para conferir (o bot continua sem confirmar pagamento sozinho).
- Confirmação automática de pagamento exigiria a integração/API da InfinitePay: verificar a documentação antes de prometer.
- Só os planos básicos (3x e Livre); VIP segue na recepção.

**ABERTO:**
0. (superado pela InfinitePay) Seguir com cartão online (taxa ≈ 5%), trocar por Pix do Mercado Pago, ou deixar tudo como está?
1. O link cobra o quê? (a) só a 1ª mensalidade (R$ 89,90 ou R$ 99,90); (b) 1ª mensalidade + avaliação de R$ 35 (R$ 124,90 ou R$ 134,90), que é o que o cliente novo paga hoje "no ato"; (c) outro.
2. As mensalidades seguintes dos planos básicos: como são cobradas hoje (recepção, plataforma)? O link pagaria só a primeira vez; cobrança automática todo mês seria outra etapa (Assinaturas do Mercado Pago), mais complexa.
3. Nome da plataforma da academia (para saber se dá para integrar a matrícula).

---

## 3. Ajustes de 24/10/2026 — APLICADOS

1. Lembrete de avaliação **no mesmo dia, ~4 h antes** (manhã cedo: véspera 17h–20h).
2. Avaliação: o bot oferece **só 3 horários** (os primeiros livres, ~1 h entre eles: 7h, 8h, 9h).
3. Depois do comprovante: **não transfere**. (Ajustado em 24/10: a resposta é só "Recebi a imagem! A equipe vai dar uma olhada e já te retorna.", sem pedir nome nem fazer perguntas.) Arquivo no QR não silencia o bot. **Cliente que escreve 2 vezes depois de transferido** volta ao bot.
4. Conversa parada: **15 minutos** ("Conseguiu ver minha mensagem? Vamos continuar?").
5. **Bot vendedor:** seção "Como vender" nas instruções (quebra de objeções, curto, amigável).

---

## 4. Black GarageFit (03/11/2026) — APLICADA

Texto no `campanha.md` (entra e sai do prompt sozinho: 02/11 a 30/11; encerramento até 31/12). GoNutri e "funcional" removidos das instruções. O bot envia o link de pagamento ele mesmo (Semestral e Anual). Avaliação física pode ser marcada com até 90 dias. Guia: `CAMPANHA.md`.

---

**Correção (03/11/2026):** convidado grátis = **Trimestral: não tem; Semestral: 15 dias; Anual: 1 mês** (o texto antigo dizia "15 dias no Trimestral"). Aplicada em `mensagens.md`, `instrucoes.md` e no texto de reserva.

---

## 5. Treinar não precisa agendar (12/11/2026) — APLICADA

Pedido do Matheus (print da Mariana: o bot ofereceu horário só para ela vir treinar). Agora:
- **Só a avaliação física tem horário marcado.** Treino e aula experimental: é só vir no horário de funcionamento. Se o bot tentar marcar horário de aula experimental, o sistema bloqueia e manda ele dizer "é só vir".
- **Aluno novo:** o bot pergunta sempre "Você já tem o seu treino próprio, ou quer que a gente monte o seu treino?". Sem treino: explica que o professor monta o treino na avaliação física (20 a 30 min) e oferece agendar. Com treino: pode vir direto.
- **Anúncio:** recebido em 12/11 (ver item 6).

---

## 6. Leads do anúncio e acolhimento (12/11/2026) — APLICADA

- **Quem vem do anúncio** (botão "clique para o WhatsApp", texto pronto "Olá! Posso ter mais informações sobre isso?") é reconhecido de dois jeitos: pelo cartão do anúncio que o WhatsApp manda junto e pelo texto pronto. O bot não pergunta se a pessoa quer ver a promoção (ela já quer).
- **Nome primeiro, sempre** (pedido do Matheus): mensagem 0 = gancho da oferta + só o nome; depois o objetivo (1b); depois a oferta (2) terminando com "Qual dos dois combina mais com você?"; escolheu → link de pagamento; depois pergunta do treino próprio / avaliação.
- **Painel (aba Vendas):** quantas conversas vieram do anúncio no mês e quantas fecharam matrícula pelo WhatsApp.
- **Saúde, dor, medo (caso da Silvana):** o bot não transfere mais. Acolhe em 2 mensagens curtas, no estilo do Matheus, e leva para a avaliação física. Sem diagnóstico e sem prometer melhora. Emergência e dor forte agora continuam indo para a equipe.

---

## 7. Bot reiniciando por falta de memória (19/11/2026) — CORRIGIDO

E-mail da Render: "exceeded its memory limit" depois de lançar as ações pendentes no painel. Causa: o bot criava um formatador de data novo a cada data formatada, e essa memória (fora do JavaScript) quase nunca era devolvida. O painel formata cada avaliação da agenda; com a agenda cheia, 100 recargas passavam de 2,6 GB (o plano tem 512 MB). Agora os formatadores são reaproveitados: 300 recargas ficam em ~95 MB. Também: memória no /health e no log (linha "[memória]"), e limite de memória do Node no Dockerfile.

---

**Decisões de 19/11/2026:** interruptor "Retomada" ligado no painel. Responder quem escreveu com o bot fora do ar: não fazer por enquanto (o bot raramente fica fora). Links da InfinitePay do 3x e do Livre: ficam com R$ 90,00 e R$ 100,00.

---

## 8. Descoberta no jeito do Matheus (19/11/2026) — APLICADA

Modelo do Matheus (conversa de 17/11): entender a pessoa com perguntas-chave e chamar para a avaliação. Ordem: nome → objetivo → "o treino é montado pra isso" + "já treinou antes?" → horário que pretende vir → 3x ou todos os dias → "Então já vamos deixar a sua avaliação agendada?" → se recusar, aula experimental gratuita → se recusar, porta aberta. Preço continua sendo respondido na hora em que pedem. Muda a decisão de 24/10 ("não perguntar 3x ou todos os dias"): agora a pergunta faz parte da descoberta, mas nunca atrasa o preço. Na Black: quem diz "sim" à promoção segue o roteiro da campanha; quem não responde ou não quer segue a descoberta.

---

## 9. Cadastro antes do pagamento e fim da Black (30/11/2026) — APLICADA

- Caso Eduardo (30/11): o bot vendeu o Anual pelo link, mas não cadastrou. Agora cliente novo que fecha plano é cadastrado ANTES do link ou da chave Pix: o bot pede numa mensagem só **nome completo, idade e CPF** (telefone = o do WhatsApp) e usa registrar_matricula, que já manda o link/Pix. O CPF é conferido (dígitos verificadores); quem não quiser passar o CPF pelo WhatsApp é registrado sem ele (a recepção pega). Se o bot tentar mandar o link para alguém sem cadastro, o sistema avisa para cadastrar antes. Painel e aviso à equipe mostram idade e CPF.
- **Black encerrada em 30/11** (pedido do Matheus): planos normais. Só fala da Black se perguntarem ("A Black já encerrou, mas temos ótimas opções...").

---

**Ajuste (30/11/2026, Matheus: "pode pagar primeiro, depois pega o cadastro"):** cliente novo **paga primeiro** (link com matricula_nova ou ferramenta enviar_pix) e, quando o comprovante chega, o sistema responde "Recebi a imagem!" e já pede **nome completo, idade e CPF** (uma vez por venda, até 7 dias depois do link/Pix). Com os dados, o bot registra a matrícula como já paga. Aluno pagando mensalidade não recebe pedido de cadastro. Textos editáveis no mensagens.md: seções `pix` e `cadastro-pos-pagamento`.

---

## 10. Aviso de falta de crédito da IA (02/12/2026) — APLICADA

Quando a API da Anthropic recusa por falta de crédito (ou chave inválida), a equipe recebe no WhatsApp "🚨 O assistente PAROU de responder: acabou o crédito da IA... recarregue em console.anthropic.com → Billing". O aviso sai uma vez a cada 3 horas. O cliente continua sendo passado para a equipe, como antes. O bot não sabe o saldo real: ele só descobre quando a IA recusa.

---

## 11. Mensagens que sumiam em silêncio (02/12/2026) — CORRIGIDO

Alunos escreveram e o bot não respondeu; os logs de 08:20 mostravam "timed out waiting for message" (o WhatsApp entregou sem o bot conseguir abrir). Achado: o bot descartava mensagens sem nenhuma linha no log, em três casos: (1) mensagem que o WhatsApp não consegue abrir; (2) mensagem recente que chega como "histórico" logo depois de uma reconexão; (3) tipos sem suporte. Agora: (1) a equipe recebe "⚠️ +55… mandou uma mensagem que o WhatsApp não conseguiu entregar... respondam pelo celular" (1 vez a cada 10 min por pessoa); (2) mensagem de cliente com menos de 2 h que chega como histórico é atendida; (3) tudo que é descartado deixa uma linha no log. O /health mostra "ultima_mensagem_cliente_min" e "falhas_de_entrega_24h". Achado na biblioteca do WhatsApp: mensagens que chegam sem criptografia (caso dos anúncios que levam ao WhatsApp) chegam SEM o texto, e a biblioteca pede o conteúdo ao celular da academia; o "timed out waiting for message" dos logs é esse pedido sem resposta. O bot agora espera 2 min pelo conteúdo e só avisa a equipe se ele não chegar. Outras causas de silêncio que são normais: equipe respondeu pelo celular (bot cala 1 h), pausa ligada, limite de mensagens por hora.

---

(próximas alterações entram aqui embaixo)
