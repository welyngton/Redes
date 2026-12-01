/**
 * UDP — User Datagram Protocol (RFC 768).
 *
 * O UDP é o protocolo de transporte mais simples possível:
 * - **sem conexão**: não há handshake, o primeiro pacote já leva dados;
 * - **sem confirmação**: o remetente nunca sabe se o datagrama chegou;
 * - **sem retransmissão**: se o datagrama se perder, a mensagem some;
 * - **sem ordenação**: datagramas podem chegar fora de ordem;
 * - **preserva fronteiras**: cada `sendMessage` vira exatamente um datagrama.
 *
 * Em troca, é rápido e leve (cabeçalho de apenas 8 bytes). É usado em DNS, jogos,
 * chamadas de voz/vídeo e streaming, onde atraso é pior que uma perda ocasional.
 *
 * @module protocols/udp
 */

import type { Endpoint, EndpointStatus, Packet } from '../core/types';
import { otherHost } from '../core/types';
import { BaseEndpoint, ethernetLayer, hex, HOSTS, internetChecksum, ipLayer, ipWords, utf8 } from './common';

/** Dados específicos de um datagrama UDP. */
export interface UdpDatagram {
  srcPort: number;
  dstPort: number;
  /** Cabeçalho (8 bytes) + dados. */
  length: number;
  checksum: number;
  /** Número do datagrama (apenas para a visualização — não existe no UDP real!). */
  number: number;
}

export class UdpEndpoint extends BaseEndpoint implements Endpoint {
  private sent = 0;
  private received = 0;
  private discarded = 0;

  sendMessage(text: string): void {
    const to = otherHost(this.host);
    const data = utf8(text);
    const src = HOSTS[this.host];
    const dst = HOSTS[to];
    const length = 8 + data.length;
    // Pseudo-cabeçalho (IPs, protocolo, tamanho) + cabeçalho UDP entram no checksum.
    const checksum = internetChecksum(
      [...ipWords(src.ip), ...ipWords(dst.ip), 17, length, src.port, dst.port, length, 0],
      data,
    );
    this.sent++;
    const dgram: UdpDatagram = { srcPort: src.port, dstPort: dst.port, length, checksum, number: this.sent };

    this.link.send({
      protocol: 'udp',
      from: this.host,
      to,
      kind: 'udp',
      label: `UDP #${this.sent} (${data.length} B)`,
      inner: text,
      payload: text,
      retransmission: false,
      explanation:
        `${this.me} envia a mensagem num único datagrama UDP. Não houve handshake e ninguém vai confirmar ` +
        `o recebimento: se este pacote se perder, a mensagem simplesmente some.`,
      meta: dgram,
      layers: [
        {
          layer: 'transporte',
          name: 'UDP',
          short: 'UDP',
          fields: [
            { name: 'Porta de origem', value: String(src.port), bits: 16, help: 'Porta da aplicação que enviou.' },
            { name: 'Porta de destino', value: String(dst.port), bits: 16, help: 'Porta da aplicação que vai receber.', highlight: true },
            { name: 'Comprimento', value: `${length} bytes`, bits: 16, help: 'Cabeçalho UDP (8 bytes) + dados.' },
            { name: 'Checksum', value: hex(checksum), bits: 16, help: 'Detecta erros. Se não bater, o datagrama é descartado em silêncio — e ninguém pede de novo.' },
          ],
        },
        ipLayer(this.host, to, 17, length),
        ethernetLayer(this.host, to),
      ],
    });

    this.bus.emit('app:sent', { host: this.host, text, note: 'enviado — sem confirmação' });
    this.log(`envia o datagrama UDP #${this.sent} (${data.length} bytes). Sem conexão, sem ACK: "dispara e esquece".`);
  }

  receive(packet: Packet): void {
    const d = packet.meta as UdpDatagram;
    if (packet.corrupted) {
      this.discarded++;
      this.bus.emit('packet:discarded', { packet, time: this.clock.now, reason: 'checksum UDP inválido' });
      this.log(
        `recebe o datagrama #${d.number}, mas o checksum não confere (bits trocados no caminho). ` +
          `Ele é descartado em silêncio: o UDP não pede retransmissão.`,
        'error',
      );
      return;
    }
    this.received++;
    this.bus.emit('app:deliver', { host: this.host, from: packet.from, text: packet.payload + '\n' });
    this.log(`recebe o datagrama #${d.number} na porta ${d.dstPort} e entrega a mensagem inteira à aplicação.`, 'success');
  }

  status(): EndpointStatus {
    return {
      state: 'SEM CONEXÃO',
      stateHelp: 'O UDP não tem estados de conexão: qualquer um pode enviar a qualquer momento.',
      tone: 'idle',
      canSend: true,
      canConnect: false,
      canClose: false,
      lines: [
        { label: 'Porta local', value: String(HOSTS[this.host].port), help: 'Porta em que a aplicação de chat escuta.' },
        { label: 'Datagramas enviados', value: String(this.sent), help: 'Quantos datagramas este computador colocou no cabo.' },
        { label: 'Datagramas recebidos', value: String(this.received), help: 'Quantos chegaram íntegros e foram entregues.' },
        { label: 'Descartados (erro)', value: String(this.discarded), help: 'Chegaram com checksum inválido e foram jogados fora.' },
      ],
    };
  }

  dispose(): void {
    /* UDP não mantém temporizadores. */
  }
}
