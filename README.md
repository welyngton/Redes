# ⇄ Simulador de Redes — TCP, UDP e o Trabalho 1

Simulador **visual e didático** para o ensino de redes de computadores. Dois computadores virtuais
conversam pela rede e você vê **cada pacote** descendo as camadas do remetente (encapsulamento),
atravessando o cabo e subindo as camadas do destino (desencapsulamento).

Escolha o protocolo:

| Protocolo | O que você vê |
|---|---|
| **TCP/IP** | Handshake de três vias (SYN → SYN-ACK → ACK), números de sequência e de confirmação, segmentação (MSS), janela deslizante, ACK cumulativo, buffer de fora de ordem, retransmissão por timeout (com recuo exponencial), retransmissão rápida (3 ACKs duplicados), checksum e encerramento com FIN/TIME_WAIT. |
| **UDP/IP** | Envio sem conexão e sem confirmação: um datagrama por mensagem, "dispara e esquece". Perdeu? A mensagem some e ninguém fica sabendo. |
| **Trabalho 1** | O protocolo de enlace do projeto original em C (raw socket): quadros com marca, sequência de 4 bits, tipo e paridade XOR, pare-e-espere com ACK/NACK e comandos remotos (`ls`, `cd`) e locais (`lls`, `lcd`). |

## Recursos didáticos

- **Pilhas de camadas animadas** — a camada por onde o pacote passa acende, e o pacote ganha/perde
  cabeçalhos (`[ETH][IP][TCP][dados]`) conforme desce/sobe.
- **Diagrama de sequência** — o clássico diagrama em "escada" dos livros, desenhado ao vivo, com as
  mudanças de estado (ESTABLISHED, FIN_WAIT_1…) e os timeouts marcados.
- **Inspetor de pacotes** — clique em qualquer pacote para ver os cabeçalhos como caixas aninhadas
  (Ethernet ⊃ IP ⊃ TCP ⊃ Dados), com todos os campos explicados e a proporção cabeçalho × dados.
- **Narração** — o painel "O que está acontecendo?" explica cada passo em português simples.
- **Variáveis internas** — SND.UNA, SND.NXT, RCV.NXT, janela, buffer, temporizador de retransmissão…
- **Controle da rede** — perda (%), variação de atraso (jitter, que reordena pacotes), atraso do cabo,
  botões **"Perder próximo pacote"** e **"Corromper próximo"**.
- **Controle do tempo** — pausar (barra de espaço), modo **passo a passo** (pausa a cada chegada) e velocidade.
- **Demonstrações guiadas** para cada protocolo e uma lista de **experimentos para a aula**.
- Tema claro/escuro automático e layout responsivo (funciona no celular).

## Como rodar

Pré-requisito: [Node.js](https://nodejs.org/) 20 ou mais recente.

```bash
npm install
npm run dev        # abre em http://localhost:5173
npm test           # testes automatizados dos protocolos
npm run build      # gera o site estático em dist/
```

## Publicação no GitHub Pages

O workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) publica o site a cada push na
branch `main`. É preciso habilitar uma única vez:

1. Abra **Settings → Pages** do repositório;
2. Em **Build and deployment → Source**, escolha **GitHub Actions**.

O site ficará em `https://welyngton.github.io/Redes/`.

## Estrutura do código

```
src/
├── core/                 Núcleo, sem interface gráfica
│   ├── types.ts          Tipos compartilhados (Packet, Endpoint, …)
│   ├── clock.ts          Relógio virtual (pausa, velocidade, temporizadores)
│   ├── link.ts           O "cabo": atraso, jitter, perda e corrupção
│   ├── events.ts         Barramento de eventos tipado
│   └── simulator.ts      Junta tudo e troca de protocolo
├── protocols/            Um arquivo por protocolo
│   ├── common.ts         Endereços, checksum da Internet, cabeçalhos IP/Ethernet
│   ├── tcp.ts            Máquina de estados TCP completa (didática)
│   ├── udp.ts            UDP
│   └── trabalho1.ts      Protocolo do projeto original
├── ui/                   Interface (HTML/SVG puro, sem framework)
│   ├── stage.ts          Animação das pilhas e do cabo
│   ├── computer.ts       Painel de cada computador
│   ├── sequence.ts       Diagrama de sequência
│   ├── inspector.ts      Inspetor de cabeçalhos
│   ├── log.ts            Narração
│   ├── demos.ts          Demonstrações guiadas
│   ├── learn.ts          Conteúdo teórico
│   └── tracker.ts        Registro dos pacotes compartilhado pelas visualizações
├── main.ts               Monta a página e roda o laço de animação
└── style.css
tests/protocols.test.ts   Testes (handshake, perdas, reordenação, NACK…)
docs/                     Documentação e o código original do Trabalho 1
```

Mais detalhes em [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md) e sugestões de uso em sala em
[`docs/GUIA-DIDATICO.md`](docs/GUIA-DIDATICO.md).

## Projeto base

Este simulador parte do **Trabalho 1** (2007): um cliente/servidor em C que trocava quadros por um
*raw socket*, com protocolo próprio de enlace. O código original está preservado em
[`docs/trabalho1-original/`](docs/trabalho1-original/) e o protocolo foi reimplementado em
[`src/protocols/trabalho1.ts`](src/protocols/trabalho1.ts).

> Dica para curiosos: o objeto `sim` fica disponível no console do navegador
> (ex.: `sim.link.loseNext = true`).
