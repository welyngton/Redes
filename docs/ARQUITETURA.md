# Arquitetura do simulador

O código é dividido em três camadas que só dependem "para baixo":

```
  ui/  ──────────►  protocols/  ──────────►  core/
 (desenha)          (TCP, UDP, T1)           (relógio, cabo, eventos)
```

Os protocolos **não conhecem a interface**: eles só publicam eventos. Por isso podem ser
testados sem navegador (`tests/protocols.test.ts`).

## Tempo virtual (`core/clock.ts`)

Tudo acontece em **milissegundos simulados**. A cada quadro de animação, `main.ts` chama
`clock.advance(dtReal)`; o relógio multiplica pela velocidade e executa, em ordem, os temporizadores
que vencerem (chegadas de pacotes, timeouts de retransmissão, TIME_WAIT…).

Consequências:

- **Pausar** congela pacotes *e* temporizadores ao mesmo tempo — o RTO não "estoura" enquanto o
  professor explica algo;
- os **testes** rodam instantaneamente com `clock.runUntilIdle()`;
- existe também o `activeTime`, que só corre quando há algo acontecendo. Ele é o eixo vertical do
  diagrama de sequência, para não surgirem espaços vazios enormes enquanto ninguém digita.

## O cabo (`core/link.ts`)

`link.send(pacote)`:

1. sorteia o tempo de trânsito: `transitMs × (1 ± jitter)`;
2. decide se o pacote se perde (`lossRate` ou botão "Perder próximo") ou se é corrompido;
3. publica `packet:sent` (com os tempos, para a animação);
4. agenda `packet:lost` no meio do caminho **ou** `packet:delivered` + `endpoint.receive()` na chegada.

O cabo não sabe nada de TCP. Detectar a corrupção (checksum/paridade) e recuperar perdas é
responsabilidade de cada protocolo — exatamente como na vida real.

## Protocolos (`protocols/`)

Cada protocolo implementa a interface `Endpoint` (`core/types.ts`), uma instância por computador:

| Método | Função |
|---|---|
| `sendMessage(texto)` | a aplicação pede para enviar |
| `receive(pacote)` | o cabo entrega um pacote |
| `connect()` / `close()` | só no TCP |
| `status()` | estado e variáveis para o painel do computador |

Cada pacote criado carrega, além dos dados, **tudo o que a interface precisa para ensinar**:
`label` (rótulo), `explanation` (por que foi enviado) e `layers` (os cabeçalhos com campos e
explicação de cada campo). Os checksums TCP/UDP/IP são calculados de verdade (RFC 1071), com
pseudo-cabeçalho.

### TCP (`tcp.ts`)

Máquina de estados com os nomes da RFC 9293 (`LISTEN`, `SYN_SENT`, `SYN_RECEIVED`, `ESTABLISHED`,
`FIN_WAIT_1`, `FIN_WAIT_2`, `CLOSE_WAIT`, `CLOSING`, `LAST_ACK`, `TIME_WAIT`, `CLOSED`) e as variáveis
`ISS`, `SND.UNA`, `SND.NXT`, `IRS`, `RCV.NXT`.

- Remetente: fila de envio → segmentos de até `MSS` bytes, no máximo `window` segmentos em voo;
  um temporizador para o segmento mais antigo; recuo exponencial; retransmissão rápida com 3 ACKs duplicados.
- Receptor: aceita na ordem, guarda os adiantados num buffer e envia ACK cumulativo (ACK duplicado
  quando há lacuna).
- Perdas no handshake e no encerramento também são tratadas (SYN, SYN-ACK, ACK final, FIN e último ACK).

Simplificações conscientes: sem controle de congestionamento (cwnd/slow start), janela contada em
segmentos, RTO calculado a partir do atraso configurado (sem estimar RTT) e cada computador volta
a `LISTEN` ao fim da conexão.

### UDP (`udp.ts`)

Um datagrama por mensagem, checksum com pseudo-cabeçalho, descarte silencioso se corrompido.

### Protocolo personalizado (`customSpec.ts` e `custom.ts`)

`customSpec.ts` define a especificação (`ProtocolSpec`: lista de campos com tipo e bits, máximo de dados
por quadro e se há confirmação), a validação didática (`validateSpec`, que devolve erros e avisos com
explicação) e a codificação real em bits (`encodeFrame` / `decodeFrame`). O modelo `Trabalho 1 (original)`
reproduz o protocolo do projeto em C.

`custom.ts` usa a especificação para enviar e receber. A corrupção troca um bit de verdade nos bytes
do quadro, e o receptor decodifica o que chegou: por isso a falta de verificação, de sequência ou de
tamanho tem consequências visíveis na simulação.

## Interface (`ui/`)

Sem framework: elementos criados com os helpers `h()` (HTML) e `s()` (SVG) de `ui/dom.ts`.

- `PacketTracker` assina os eventos do barramento e mantém o histórico de pacotes e a seleção;
  `Stage`, `SequenceDiagram` e `Inspector` leem dele.
- `Stage.render()` e `SequenceDiagram.render()` rodam a cada quadro e posicionam cada pacote pela
  fração `(agora − envio) / (chegada − envio)` do trajeto.
- `ComputerPanel` mostra a tela do chat. No TCP os bytes chegam aos pedaços: a linha só fecha quando
  chega o `\n` (o TCP é um fluxo de bytes; quem marca o fim da mensagem é a aplicação).

## Como adicionar um protocolo

1. Crie `src/protocols/meu.ts` com uma classe que estende `BaseEndpoint` e implementa `Endpoint`;
2. adicione o id em `ProtocolId` (`core/types.ts`) e no `switch` de `Simulator.reset()`;
3. adicione a aba em `PROTOCOLS` (`main.ts`), as camadas em `LAYER_INFO` (`ui/stage.ts`) e as
   mensagens rápidas em `QUICK` (`ui/computer.ts`);
4. escreva testes em `tests/`.
