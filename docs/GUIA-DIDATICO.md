# Guia didático — sugestões para a sala de aula

## Antes de começar

- Projete o simulador em tela cheia. Use velocidade **0,5×** ou o modo **Passo a passo** nas primeiras
  demonstrações; a **barra de espaço** pausa e continua.
- Passe o mouse sobre qualquer campo do inspetor, variável do protocolo ou selo de estado: há uma
  explicação para cada um.
- O botão **Demonstração guiada** executa um roteiro pronto para o protocolo selecionado.

## Aula 1 — Camadas e encapsulamento (UDP)

1. Selecione **UDP/IP** e envie "Oi". Pause quando o pacote estiver no cabo.
2. Mostre no palco que ele ganhou um cabeçalho a cada camada (`UDP`, `IP`, `ETH`).
3. No inspetor, abra as caixas aninhadas e compare os endereços: **portas** (transporte),
   **IPs** (rede), **MACs** (enlace).
4. Pergunte: qual a porcentagem de "carga útil"? (A barra do inspetor responde.)

## Aula 2 — UDP não garante nada

1. Coloque perda em 30% e mande as mensagens rápidas várias vezes.
2. O remetente sabe o que se perdeu? E o destinatário?
3. Coloque variação de atraso em ±60% e envie várias mensagens seguidas: algumas chegam fora de ordem.
4. Discussão: por que, mesmo assim, jogos e chamadas de vídeo usam UDP?

## Aula 3 — Handshake e números de sequência (TCP)

1. Selecione **TCP/IP**, ative **Passo a passo** e clique em **Conectar** no PC A.
2. A cada pausa, anote no quadro: flags, `seq`, `ack` e o estado de cada lado.
3. Envie "Olá!" (MSS 8 B): conte os segmentos e verifique que `seq` avança em **bytes**.
4. Observe na tela do PC B que o texto chega **aos pedaços** (fluxo de bytes).

## Aula 4 — Confiabilidade (TCP)

1. **Perda de dados:** "Perder próximo pacote" e envie. Acompanhe o temporizador nas variáveis e veja
   o ↻ (retransmissão) no diagrama. Repita perdendo de novo: o RTO dobra (recuo exponencial).
2. **Perda de ACK:** arme a perda logo depois que o segmento de dados chegar. O receptor recebe uma
   cópia — o que ele faz?
3. **Corrupção:** "Corromper próximo". Quem detecta? Por que o TCP não responde nada?
4. **Janela:** compare o tempo para enviar a mensagem longa com janela 1 e janela 4.
5. **Fora de ordem e retransmissão rápida:** janela 4, jitter alto, perca o 1º segmento de uma mensagem
   longa e conte os ACKs duplicados.
6. **Encerramento:** clique em Encerrar e identifique FIN_WAIT_1, FIN_WAIT_2, CLOSE_WAIT, LAST_ACK e
   TIME_WAIT no diagrama de sequência.

## Aula 5 — Protocolo de enlace próprio (Trabalho 1)

1. Selecione **Trabalho 1**. Mostre que as camadas de transporte e rede estão vazias: os quadros vão
   direto na placa (raw socket).
2. Envie `ls` e depois `lls`: um vai pela rede, o outro não.
3. Use "Corromper próximo": a paridade falha, o receptor responde **NACK** e o quadro é reenviado.
4. Discuta as limitações: paridade XOR detecta qualquer número ímpar de bits trocados numa mesma
   posição, mas não todos os erros; sequência de 4 bits; pare-e-espere é lento.
5. Desafio: o código original (`docs/trabalho1-original/`) não tinha timeout. O que acontece se um
   quadro se perder? Compare com o TCP.

## Exercícios para casa

- Desenhe o diagrama de sequência de uma conexão TCP em que o SYN-ACK se perde. Confira no simulador.
- Calcule o checksum UDP de um datagrama pequeno e compare com o valor do inspetor.
- Explique por que o TCP precisa do estado TIME_WAIT.
