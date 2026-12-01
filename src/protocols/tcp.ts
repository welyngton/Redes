/**
 * TCP — Transmission Control Protocol (RFC 9293), em versão didática.
 *
 * O que está implementado (e aparece na animação):
 * - **Handshake de três vias** (SYN → SYN-ACK → ACK) com número de sequência inicial (ISN) aleatório;
 * - **Números de sequência e de confirmação** contados em bytes;
 * - **Segmentação**: mensagens maiores que o MSS são quebradas em vários segmentos;
 * - **Janela deslizante**: até N segmentos enviados sem esperar confirmação;
 * - **ACK cumulativo**: o ACK informa o próximo byte que o receptor espera;
 * - **Buffer de fora de ordem**: segmentos adiantados são guardados até a lacuna ser preenchida;
 * - **Retransmissão por tempo esgotado** (RTO), com recuo exponencial (o tempo dobra a cada falha);
 * - **Retransmissão rápida** ao receber 3 ACKs duplicados;
 * - **Checksum**: segmentos corrompidos são descartados (e depois retransmitidos);
 * - **Encerramento em quatro etapas** (FIN → ACK → FIN → ACK) e o estado TIME_WAIT.
 *
 * Simplificações (para manter o foco didático): não há controle de congestionamento
 * (cwnd/slow start), a janela é contada em segmentos e cada computador volta a
 * escutar (LISTEN) automaticamente quando a conexão termina.
 *
 * @module protocols/tcp
 */

import type { Clock } from '../core/clock';
import type { EventBus } from '../core/events';
import type { Link } from '../core/link';
import type { Endpoint, EndpointStatus, HostId, Packet, PacketKind } from '../core/types';
import { otherHost } from '../core/types';
import { BaseEndpoint, byteLength, ethernetLayer, hex, HOSTS, internetChecksum, ipLayer, ipWords, utf8 } from './common';

/** Estados da máquina de estados do TCP. */
export type TcpState =
  | 'CLOSED'
  | 'LISTEN'
  | 'SYN_SENT'
  | 'SYN_RECEIVED'
  | 'ESTABLISHED'
  | 'FIN_WAIT_1'
  | 'FIN_WAIT_2'
  | 'CLOSE_WAIT'
  | 'CLOSING'
  | 'LAST_ACK'
  | 'TIME_WAIT';

/** Explicação de cada estado, exibida ao passar o mouse sobre o selo. */
export const TCP_STATE_HELP: Record<TcpState, string> = {
  CLOSED: 'Nenhuma conexão existe.',
  LISTEN: 'Aguardando alguém pedir uma conexão (abertura passiva).',
  SYN_SENT: 'Enviei um SYN pedindo conexão e espero o SYN-ACK.',
  SYN_RECEIVED: 'Recebi um SYN, respondi com SYN-ACK e espero o ACK final.',
  ESTABLISHED: 'Conexão aberta: os dois lados podem trocar dados.',
  FIN_WAIT_1: 'Pedi para encerrar (enviei FIN) e espero a confirmação.',
  FIN_WAIT_2: 'Meu FIN foi confirmado. Espero o outro lado também encerrar.',
  CLOSE_WAIT: 'O outro lado encerrou. Minha aplicação ainda pode terminar de enviar antes de fechar.',
  CLOSING: 'Os dois lados enviaram FIN ao mesmo tempo; espero a confirmação do meu.',
  LAST_ACK: 'Enviei meu FIN depois do outro lado; espero o último ACK.',
  TIME_WAIT: 'Espera de segurança (2×MSL) para garantir que o último ACK chegou e que pacotes atrasados morram.',
};

/** Flags (bits de controle) do cabeçalho TCP usadas no simulador. */
export interface TcpFlags {
  syn: boolean;
  ack: boolean;
  fin: boolean;
}

/** Um segmento TCP. */
export interface TcpSegment {
  srcPort: number;
  dstPort: number;
  /** Número de sequência do primeiro byte (ou do SYN/FIN). */
  seq: number;
  /** Próximo byte esperado do outro lado (válido se `flags.ack`). */
  ack: number;
  flags: TcpFlags;
  /** Janela anunciada pelo receptor, em bytes. */
  window: number;
  /** Dados da aplicação. */
  data: string;
  /** Espaço de sequência ocupado: bytes de dados + 1 para SYN + 1 para FIN. */
  len: number;
  checksum: number;
}

/** Opções ajustáveis pela interface (compartilhadas pelos dois computadores). */
export interface TcpOptions {
  /** Tamanho máximo de dados por segmento (bytes). Pequeno de propósito, para ver a segmentação. */
  mss: number;
  /** Quantos segmentos podem estar "em voo" sem confirmação (janela). 1 = pare-e-espere. */
  window: number;
}

/** Tempo de espera do TIME_WAIT (2×MSL), em ms virtuais — encurtado para a demonstração. */
const TIME_WAIT_MS = 4000;
/** Desiste da conexão após este número de retransmissões do mesmo segmento. */
const MAX_RETRIES = 6;

interface InFlight {
  seg: TcpSegment;
  retries: number;
}

export class TcpEndpoint extends BaseEndpoint implements Endpoint {
  state: TcpState = 'LISTEN';

  // ---- Variáveis do remetente (nomes iguais aos da RFC) ----
  /** ISS: número de sequência inicial escolhido por este computador. */
  private iss = 0;
  /** SND.UNA: primeiro byte enviado e ainda não confirmado. */
  private sndUna = 0;
  /** SND.NXT: número de sequência do próximo byte a enviar. */
  private sndNxt = 0;
  /** Dados que a aplicação mandou enviar e que ainda não viraram segmentos. */
  private sendQueue = '';
  /** Segmentos enviados e ainda não confirmados (na ordem). */
  private inFlight: InFlight[] = [];
  private rtoTimer: number | null = null;
  /** Multiplicador do recuo exponencial do RTO. */
  private backoff = 1;
  private dupAcks = 0;
  private closeRequested = false;
  private finSent = false;

  // ---- Variáveis do receptor ----
  /** IRS: número de sequência inicial do outro lado. */
  private irs = 0;
  /** RCV.NXT: próximo byte que espero receber (é o valor que vai no meu ACK). */
  private rcvNxt = 0;
  /** Segmentos que chegaram adiantados, aguardando a lacuna ser preenchida. */
  private outOfOrder = new Map<number, TcpSegment>();

  private auxTimers: number[] = [];

  constructor(
    host: HostId,
    clock: Clock,
    link: Link,
    bus: EventBus,
    private options: TcpOptions,
  ) {
    super(host, clock, link, bus);
  }

  /** Tempo de retransmissão atual (ms virtuais), já com o recuo exponencial. */
  get rto(): number {
    const s = this.link.settings;
    const base = s.transitMs * 2 * (1 + s.jitter) + 900;
    return base * this.backoff;
  }

  // =====================================================================
  // Ações do usuário
  // =====================================================================

  /** Abertura ativa: envia SYN para o outro computador. */
  connect(): void {
    if (this.state !== 'LISTEN' && this.state !== 'CLOSED') return;
    this.resetConnection();
    this.iss = this.randomIsn();
    this.sndUna = this.iss;
    this.sndNxt = this.iss;
    this.setState('SYN_SENT');
    this.system('Abrindo conexão (enviando SYN)…');
    this.log(
      `quer conversar e inicia o handshake de três vias. Escolhe um número de sequência inicial ` +
        `aleatório (ISN = ${this.iss}) e envia um SYN.`,
    );
    this.sendSegment({ syn: true, ack: false, fin: false }, '', 'SYN');
  }

  /** Enfileira a mensagem no buffer de envio e transmite o que a janela permitir. */
  sendMessage(text: string): void {
    if (!this.canSendData()) return;
    // A aplicação de chat termina cada mensagem com "\n": o TCP é um fluxo de bytes
    // sem fronteiras, então é a aplicação que precisa marcar onde a mensagem acaba.
    const data = text + '\n';
    this.sendQueue += data;
    const n = byteLength(data);
    const segs = Math.ceil(n / this.options.mss);
    this.bus.emit('app:sent', { host: this.host, text, note: `${n} bytes → ${segs} segmento(s)` });
    this.log(
      `entrega ${n} bytes ao TCP. Com MSS de ${this.options.mss} bytes, a mensagem será dividida ` +
        `em ${segs} segmento(s).`,
    );
    this.pump();
  }

  /** Inicia o encerramento da conexão (envia FIN quando terminar de enviar os dados). */
  close(): void {
    if (this.state === 'SYN_SENT' || this.state === 'SYN_RECEIVED') {
      this.log('cancela a abertura da conexão.', 'warning');
      this.toClosed();
      return;
    }
    if (this.state !== 'ESTABLISHED' && this.state !== 'CLOSE_WAIT') return;
    this.closeRequested = true;
    this.system('Encerrando conexão…');
    this.pump();
  }

  // =====================================================================
  // Recepção
  // =====================================================================

  receive(packet: Packet): void {
    const seg = packet.meta as TcpSegment;

    if (packet.corrupted) {
      this.bus.emit('packet:discarded', { packet, time: this.clock.now, reason: 'checksum TCP inválido' });
      this.log(
        `recebe um segmento com checksum inválido (bits corrompidos). O TCP o descarta sem responder: ` +
          `o remetente vai perceber pela falta de ACK e retransmitir.`,
        'error',
      );
      return;
    }

    switch (this.state) {
      case 'CLOSED':
        this.log('recebe um segmento, mas não há conexão. Ignorado.', 'warning');
        return;

      case 'LISTEN':
        if (seg.flags.syn && !seg.flags.ack) {
          this.resetConnection();
          this.irs = seg.seq;
          this.rcvNxt = seg.seq + 1;
          this.iss = this.randomIsn();
          this.sndUna = this.iss;
          this.sndNxt = this.iss;
          this.setState('SYN_RECEIVED');
          this.log(
            `recebe o SYN (seq=${seg.seq}). Guarda o ISN do outro lado, escolhe o seu (ISN = ${this.iss}) ` +
              `e responde com SYN-ACK: "aceito, e espero o seu byte ${this.rcvNxt}".`,
          );
          this.sendSegment({ syn: true, ack: true, fin: false }, '', 'SYN-ACK');
        }
        return;

      case 'SYN_SENT':
        if (seg.flags.syn && seg.flags.ack && seg.ack === this.iss + 1) {
          this.irs = seg.seq;
          this.rcvNxt = seg.seq + 1;
          this.processAck(seg.ack);
          this.setState('ESTABLISHED');
          this.system('Conexão estabelecida.');
          this.log(
            `recebe o SYN-ACK. Seu SYN foi confirmado (ack=${seg.ack}). Envia o ACK final ` +
              `(ack=${this.rcvNxt}) e passa para ESTABLISHED.`,
            'success',
          );
          this.sendAck('ACK final do handshake');
          this.pump();
        }
        return;

      case 'SYN_RECEIVED':
        if (seg.flags.syn && !seg.flags.ack) {
          this.log('recebe o SYN de novo: o SYN-ACK deve ter se perdido. Reenvia o SYN-ACK.', 'warning');
          this.retransmitOldest('SYN repetido');
          return;
        }
        if (seg.flags.ack && seg.ack === this.iss + 1) {
          this.processAck(seg.ack);
          this.setState('ESTABLISHED');
          this.system('Conexão estabelecida.');
          this.log('recebe o ACK final. Handshake concluído: conexão ESTABLISHED.', 'success');
          this.processData(seg);
          this.pump();
        }
        return;

      case 'TIME_WAIT':
        if (seg.flags.fin) {
          this.log('recebe o FIN de novo (o último ACK se perdeu). Reenvia o ACK e reinicia o TIME_WAIT.', 'warning');
          this.sendAck('reconfirma o FIN');
          this.startTimeWait();
        }
        return;

      default:
        // ESTABLISHED, FIN_WAIT_1/2, CLOSE_WAIT, CLOSING, LAST_ACK
        if (seg.flags.syn) {
          // SYN-ACK repetido: nosso ACK do handshake se perdeu.
          this.log('recebe o SYN-ACK de novo (o ACK do handshake se perdeu). Reenvia o ACK.', 'warning');
          this.sendAck('reconfirma o SYN-ACK');
          return;
        }
        if (seg.flags.ack) this.processAck(seg.ack, seg.len === 0);
        const after = this.state as TcpState; // processAck pode ter mudado o estado
        if (after === 'CLOSED' || after === 'LISTEN') return;
        this.processData(seg);
        this.pump();
    }
  }

  /**
   * Processa o número de confirmação recebido.
   * @param pureAck verdadeiro se o segmento não carrega dados (para contar ACKs duplicados).
   */
  private processAck(ack: number, pureAck = false): void {
    if (ack > this.sndUna && ack <= this.sndNxt) {
      const confirmed = ack - this.sndUna;
      this.sndUna = ack;
      this.inFlight = this.inFlight.filter((f) => f.seg.seq + f.seg.len > ack);
      this.dupAcks = 0;
      this.backoff = 1;
      this.clock.cancel(this.rtoTimer);
      this.rtoTimer = null;
      if (this.inFlight.length > 0) this.armTimer();

      if (this.state === 'ESTABLISHED' || this.state === 'CLOSE_WAIT') {
        this.log(`recebe ACK ${ack}: ${confirmed} byte(s) confirmados. A janela anda para frente.`, 'success');
      }

      const finAcked = this.finSent && ack === this.sndNxt;
      if (finAcked) {
        if (this.state === 'FIN_WAIT_1') {
          this.setState('FIN_WAIT_2');
          this.log('tem seu FIN confirmado. Agora espera o outro lado encerrar também (FIN_WAIT_2).');
        } else if (this.state === 'CLOSING') {
          this.setState('TIME_WAIT');
          this.startTimeWait();
        } else if (this.state === 'LAST_ACK') {
          this.log('recebe o último ACK. Conexão encerrada dos dois lados.', 'success');
          this.toClosed();
        }
      }
    } else if (ack === this.sndUna && pureAck && this.inFlight.length > 0) {
      this.dupAcks++;
      this.log(
        `recebe um ACK duplicado (ack=${ack}, ${this.dupAcks}º). O outro lado está avisando que ainda falta o byte ${ack}.`,
        'warning',
      );
      if (this.dupAcks === 3) {
        this.log('recebeu 3 ACKs duplicados: faz retransmissão rápida, sem esperar o tempo esgotar.', 'warning');
        this.retransmitOldest('retransmissão rápida (3 ACKs duplicados)');
      }
    }
  }

  /** Processa dados e/ou FIN de um segmento recebido. */
  private processData(seg: TcpSegment): void {
    if (seg.len === 0) return; // ACK puro: nada a entregar.

    if (seg.seq === this.rcvNxt) {
      this.acceptInOrder(seg);
      // Drena o buffer de fora de ordem enquanto houver continuidade.
      let next = this.outOfOrder.get(this.rcvNxt);
      while (next) {
        this.outOfOrder.delete(this.rcvNxt);
        this.log(`usa o segmento seq=${next.seq} que estava guardado no buffer: a lacuna foi preenchida.`, 'success');
        this.acceptInOrder(next);
        next = this.outOfOrder.get(this.rcvNxt);
      }
      // Se a FIN levou ao fechamento completo (LISTEN/CLOSED), não há o que confirmar.
      if (this.state !== 'LISTEN' && this.state !== 'CLOSED') this.sendAck();
    } else if (seg.seq > this.rcvNxt) {
      this.outOfOrder.set(seg.seq, seg);
      this.log(
        `recebe seq=${seg.seq}, mas esperava ${this.rcvNxt}: chegou fora de ordem (algo se perdeu ou atrasou). ` +
          `Guarda no buffer e repete o ACK ${this.rcvNxt}.`,
        'warning',
      );
      this.sendAck('ACK duplicado: ainda falta um pedaço');
    } else {
      this.log(`recebe seq=${seg.seq} de novo (já tinha esses bytes). Descarta a cópia e reconfirma.`, 'warning');
      this.sendAck('reconfirma dados duplicados');
    }
  }

  /** Aceita um segmento que está exatamente na posição esperada. */
  private acceptInOrder(seg: TcpSegment): void {
    if (seg.data) {
      this.rcvNxt += byteLength(seg.data);
      this.bus.emit('app:deliver', { host: this.host, from: otherHost(this.host), text: seg.data });
      this.log(
        `recebe seq=${seg.seq} na ordem certa e entrega ${byteLength(seg.data)} byte(s) à aplicação. ` +
          `Próximo esperado: ${this.rcvNxt}.`,
        'success',
      );
    }
    if (seg.flags.fin) {
      this.rcvNxt += 1;
      this.onFin();
    }
  }

  /** Reage a um FIN recebido na ordem certa. */
  private onFin(): void {
    switch (this.state) {
      case 'ESTABLISHED':
        this.setState('CLOSE_WAIT');
        this.system('O outro lado encerrou a conexão.');
        this.log('recebe FIN: o outro lado não vai mais enviar dados. Confirma e vai para CLOSE_WAIT.');
        // A aplicação de chat também fecha logo em seguida.
        this.auxTimers.push(
          this.clock.schedule(700, () => {
            if (this.state === 'CLOSE_WAIT') {
              this.log('(aplicação) também decide fechar: enviará seu próprio FIN.');
              this.closeRequested = true;
              this.pump();
            }
          }),
        );
        break;
      case 'FIN_WAIT_1':
        this.setState('CLOSING');
        this.log('recebe FIN enquanto esperava confirmação do seu: encerramento simultâneo (CLOSING).');
        break;
      case 'FIN_WAIT_2':
        this.log('recebe o FIN do outro lado. Envia o último ACK e entra em TIME_WAIT.');
        this.setState('TIME_WAIT');
        this.startTimeWait();
        break;
      default:
        break;
    }
  }

  // =====================================================================
  // Envio
  // =====================================================================

  /** Transmite o máximo de dados que a janela permite; envia FIN quando for a hora. */
  private pump(): void {
    if (this.state !== 'ESTABLISHED' && this.state !== 'CLOSE_WAIT') return;

    while (this.sendQueue.length > 0 && this.inFlight.length < this.options.window) {
      // Corta um pedaço de até MSS bytes, sem partir caracteres acentuados ao meio.
      let chunk = '';
      for (const ch of this.sendQueue) {
        if (byteLength(chunk + ch) > this.options.mss) break;
        chunk += ch;
      }
      this.sendQueue = this.sendQueue.slice(chunk.length);
      this.sendSegment({ syn: false, ack: true, fin: false }, chunk, 'DADOS');
    }

    if (this.closeRequested && !this.finSent && this.sendQueue.length === 0 && this.inFlight.length < this.options.window) {
      this.finSent = true;
      const next: TcpState = this.state === 'ESTABLISHED' ? 'FIN_WAIT_1' : 'LAST_ACK';
      this.setState(next);
      this.log(
        `envia FIN (seq=${this.sndNxt}): "não tenho mais nada a enviar". O FIN ocupa 1 número de sequência. Estado: ${next}.`,
      );
      this.sendSegment({ syn: false, ack: true, fin: true }, '', 'FIN');
    }
  }

  /** Monta, registra e envia um novo segmento que ocupa espaço de sequência. */
  private sendSegment(flags: TcpFlags, data: string, kindLabel: string): void {
    const len = byteLength(data) + (flags.syn ? 1 : 0) + (flags.fin ? 1 : 0);
    const seg = this.buildSegment(this.sndNxt, flags, data, len);
    this.sndNxt += len;
    if (len > 0) {
      this.inFlight.push({ seg, retries: 0 });
      if (this.rtoTimer === null) this.armTimer();
    }
    this.transmit(seg, false, kindLabel);
  }

  /** Envia um ACK puro (não ocupa espaço de sequência, não é retransmitido). */
  private sendAck(reason?: string): void {
    const seg = this.buildSegment(this.sndNxt, { syn: false, ack: true, fin: false }, '', 0);
    this.transmit(seg, false, 'ACK', reason);
  }

  private buildSegment(seq: number, flags: TcpFlags, data: string, len: number): TcpSegment {
    const to = otherHost(this.host);
    const src = HOSTS[this.host];
    const dst = HOSTS[to];
    const ack = flags.ack ? this.rcvNxt : 0;
    const window = this.options.window * this.options.mss;
    const bytes = utf8(data);
    const flagBits = (flags.fin ? 1 : 0) | (flags.syn ? 2 : 0) | (flags.ack ? 16 : 0);
    const tcpLen = 20 + bytes.length;
    const checksum = internetChecksum(
      [
        ...ipWords(src.ip),
        ...ipWords(dst.ip),
        6,
        tcpLen,
        src.port,
        dst.port,
        seq >>> 16,
        seq & 0xffff,
        ack >>> 16,
        ack & 0xffff,
        (5 << 12) | flagBits,
        window,
        0,
        0,
      ],
      bytes,
    );
    return { srcPort: src.port, dstPort: dst.port, seq, ack, flags, window, data, len, checksum };
  }

  /** Converte o segmento em pacote (com cabeçalhos IP/Ethernet) e coloca no cabo. */
  private transmit(seg: TcpSegment, retransmission: boolean, kindLabel: string, reason?: string): void {
    const to = otherHost(this.host);
    const { kind, label, inner, explanation } = this.describe(seg, kindLabel, retransmission, reason);
    const flagNames = [seg.flags.syn && 'SYN', seg.flags.ack && 'ACK', seg.flags.fin && 'FIN'].filter(Boolean).join(', ');
    const relSeq = seg.seq - this.iss;
    const relAck = seg.ack - this.irs;
    const bytes = byteLength(seg.data);

    this.link.send({
      protocol: 'tcp',
      from: this.host,
      to,
      kind,
      label: (retransmission ? 'RETX ' : '') + label,
      inner,
      payload: seg.data,
      retransmission,
      explanation,
      meta: seg,
      layers: [
        {
          layer: 'transporte',
          name: 'TCP',
          short: 'TCP',
          fields: [
            { name: 'Porta de origem', value: String(seg.srcPort), bits: 16, help: 'Porta da aplicação que enviou.' },
            { name: 'Porta de destino', value: String(seg.dstPort), bits: 16, help: 'Porta da aplicação de destino.' },
            {
              name: 'Número de sequência',
              value: `${seg.seq} (relativo: ${relSeq})`,
              bits: 32,
              help: seg.flags.syn
                ? 'No SYN, é o número de sequência inicial (ISN), escolhido ao acaso.'
                : 'Posição do primeiro byte deste segmento no fluxo de dados.',
              highlight: true,
            },
            {
              name: 'Número de confirmação',
              value: seg.flags.ack ? `${seg.ack} (relativo: ${relAck})` : '— (flag ACK desligada)',
              bits: 32,
              help: 'Próximo byte que eu espero receber. Confirma tudo o que veio antes dele (ACK cumulativo).',
              highlight: seg.flags.ack,
            },
            { name: 'Tamanho do cabeçalho', value: '20 bytes', bits: 4, help: 'Sem opções, o cabeçalho TCP tem 20 bytes.' },
            { name: 'Flags', value: flagNames || '—', bits: 9, help: 'SYN abre conexão, ACK indica que o nº de confirmação é válido, FIN encerra.', highlight: true },
            { name: 'Janela', value: `${seg.window} bytes`, bits: 16, help: 'Quantos bytes eu aceito receber sem confirmar (controle de fluxo).' },
            { name: 'Checksum', value: hex(seg.checksum), bits: 16, help: 'Detecta erros no segmento. Se não bater, o segmento é descartado.' },
            { name: 'Ponteiro de urgência', value: '0', bits: 16, help: 'Raramente usado.' },
            { name: 'Dados', value: bytes ? `${bytes} bytes` : 'nenhum', help: 'Bytes da aplicação carregados neste segmento.' },
          ],
        },
        ipLayer(this.host, to, 6, 20 + bytes),
        ethernetLayer(this.host, to),
      ],
    });
  }

  /** Gera os textos didáticos de um segmento. */
  private describe(
    seg: TcpSegment,
    kindLabel: string,
    retransmission: boolean,
    reason?: string,
  ): { kind: PacketKind; label: string; inner: string; explanation: string } {
    const re = retransmission ? 'RETRANSMISSÃO: ' : '';
    if (seg.flags.syn && !seg.flags.ack) {
      return {
        kind: 'syn',
        label: `SYN seq=${seg.seq}`,
        inner: 'SYN',
        explanation: `${re}1ª etapa do handshake. ${this.me} pede para abrir a conexão e informa seu número de sequência inicial (${seg.seq}).`,
      };
    }
    if (seg.flags.syn && seg.flags.ack) {
      return {
        kind: 'synack',
        label: `SYN-ACK seq=${seg.seq} ack=${seg.ack}`,
        inner: 'SYN+ACK',
        explanation: `${re}2ª etapa do handshake. ${this.me} aceita (ACK ${seg.ack} = ISN do outro + 1) e envia seu próprio ISN (${seg.seq}).`,
      };
    }
    if (seg.flags.fin) {
      return {
        kind: 'fin',
        label: `FIN seq=${seg.seq} ack=${seg.ack}`,
        inner: 'FIN',
        explanation: `${re}${this.me} avisa que terminou de enviar dados e quer encerrar a conexão.`,
      };
    }
    if (seg.data) {
      const n = byteLength(seg.data);
      return {
        kind: 'data',
        label: `DADOS seq=${seg.seq} (${n} B)`,
        inner: seg.data.replace(/\n/g, '¶'),
        explanation:
          `${re}Segmento com ${n} bytes de dados, do byte ${seg.seq} ao ${seg.seq + n - 1}. ` +
          `Também confirma o que já recebeu (ack=${seg.ack}).`,
      };
    }
    return {
      kind: 'ack',
      label: `ACK ack=${seg.ack}`,
      inner: kindLabel === 'ACK' ? 'ACK' : kindLabel,
      explanation: `${this.me} confirma: "recebi tudo até o byte ${seg.ack - 1}, mande o ${seg.ack}".${reason ? ` (${reason})` : ''}`,
    };
  }

  // =====================================================================
  // Temporizadores
  // =====================================================================

  /** (Re)inicia o temporizador de retransmissão do segmento mais antigo. */
  private armTimer(): void {
    this.clock.cancel(this.rtoTimer);
    this.rtoTimer = this.clock.schedule(this.rto, () => this.onTimeout());
  }

  private onTimeout(): void {
    this.rtoTimer = null;
    const oldest = this.inFlight[0];
    if (!oldest) return;
    if (oldest.retries >= MAX_RETRIES) {
      this.log(`desiste após ${MAX_RETRIES} retransmissões sem resposta. A conexão é abortada.`, 'error');
      this.system('Conexão abortada: o outro lado não responde.');
      this.toClosed();
      return;
    }
    this.backoff = Math.min(this.backoff * 2, 8);
    this.log(
      `TIMEOUT: tempo esgotado sem ACK para seq=${oldest.seg.seq}. Retransmite o segmento e dobra o tempo de espera ` +
        `(recuo exponencial).`,
      'warning',
    );
    this.retransmitOldest('tempo esgotado');
  }

  /** Reenvia o segmento não confirmado mais antigo. */
  private retransmitOldest(reason: string): void {
    const oldest = this.inFlight[0];
    if (!oldest) return;
    oldest.retries++;
    // Atualiza o ACK que vai "de carona" com o valor atual.
    const seg = this.buildSegment(oldest.seg.seq, oldest.seg.flags, oldest.seg.data, oldest.seg.len);
    oldest.seg = seg;
    this.transmit(seg, true, 'RETX', reason);
    this.armTimer();
  }

  private startTimeWait(): void {
    for (const t of this.auxTimers) this.clock.cancel(t);
    this.auxTimers = [
      this.clock.schedule(
        TIME_WAIT_MS,
        () => {
          this.log('termina o TIME_WAIT. Conexão totalmente encerrada.', 'success');
          this.toClosed();
        },
        false,
      ),
    ];
  }

  // =====================================================================
  // Estado
  // =====================================================================

  private setState(s: TcpState): void {
    if (this.state === s) return;
    const old = this.state;
    this.state = s;
    this.bus.emit('log', {
      time: this.clock.now,
      host: this.host,
      level: 'state',
      text: `estado: ${old} → ${s}`,
    });
  }

  /** Vai para CLOSED e, logo depois, volta a escutar (LISTEN) para novas conexões. */
  private toClosed(): void {
    this.setState('CLOSED');
    this.clearTimers();
    this.system('Conexão encerrada.');
    this.auxTimers.push(
      this.clock.schedule(
        1200,
        () => {
          if (this.state === 'CLOSED') {
            this.resetConnection();
            this.setState('LISTEN');
          }
        },
        true,
      ),
    );
  }

  private resetConnection(): void {
    this.clearTimers();
    this.sendQueue = '';
    this.inFlight = [];
    this.outOfOrder.clear();
    this.backoff = 1;
    this.dupAcks = 0;
    this.closeRequested = false;
    this.finSent = false;
    this.iss = this.sndUna = this.sndNxt = 0;
    this.irs = this.rcvNxt = 0;
  }

  private clearTimers(): void {
    this.clock.cancel(this.rtoTimer);
    this.rtoTimer = null;
    for (const t of this.auxTimers) this.clock.cancel(t);
    this.auxTimers = [];
  }

  private canSendData(): boolean {
    return (this.state === 'ESTABLISHED' || this.state === 'CLOSE_WAIT') && !this.closeRequested;
  }

  private randomIsn(): number {
    return 1000 + Math.floor(this.link.random() * 8000);
  }

  status(): EndpointStatus {
    const s = this.state;
    const tone: EndpointStatus['tone'] =
      s === 'ESTABLISHED' ? 'ok' : s === 'LISTEN' || s === 'CLOSED' ? 'idle' : s === 'SYN_SENT' || s === 'SYN_RECEIVED' ? 'progress' : 'warn';
    const connected = s !== 'LISTEN' && s !== 'CLOSED';
    const inFlightBytes = this.inFlight.reduce((a, f) => a + f.seg.len, 0);
    const remaining = this.clock.remaining(this.rtoTimer);
    const lines = connected
      ? [
          { label: 'ISN (meu)', value: String(this.iss), help: 'Número de sequência inicial que escolhi, ao acaso.' },
          { label: 'SND.UNA', value: String(this.sndUna), help: 'Primeiro byte que enviei e ainda não foi confirmado.' },
          { label: 'SND.NXT (próx. SEQ)', value: String(this.sndNxt), help: 'Número de sequência do próximo byte que vou enviar.' },
          { label: 'RCV.NXT (meu ACK)', value: this.rcvNxt ? String(this.rcvNxt) : '—', help: 'Próximo byte que espero receber: é o número que vai nos meus ACKs.' },
          {
            label: 'Em voo / janela',
            value: `${this.inFlight.length} / ${this.options.window} seg (${inFlightBytes} B)`,
            help: 'Segmentos enviados aguardando confirmação, comparados ao tamanho da janela.',
          },
          { label: 'Fila de envio', value: `${byteLength(this.sendQueue)} B`, help: 'Bytes que a aplicação já mandou, esperando a janela abrir.' },
          {
            label: 'Buffer fora de ordem',
            value: this.outOfOrder.size ? [...this.outOfOrder.keys()].map((k) => `seq ${k}`).join(', ') : 'vazio',
            help: 'Segmentos que chegaram adiantados e aguardam a lacuna ser preenchida.',
          },
          {
            label: 'Timer de retransmissão',
            value: remaining !== null ? `${(remaining / 1000).toFixed(1)} s (RTO ${(this.rto / 1000).toFixed(1)} s)` : 'parado',
            help: 'Se zerar antes de chegar o ACK, o segmento mais antigo é retransmitido.',
          },
        ]
      : [
          { label: 'Porta local', value: String(HOSTS[this.host].port), help: 'Porta em que a aplicação de chat escuta.' },
          { label: 'Conexão', value: 'nenhuma', help: 'Clique em "Conectar" para iniciar o handshake de três vias.' },
        ];
    return {
      state: s,
      stateHelp: TCP_STATE_HELP[s],
      tone,
      lines,
      canSend: this.canSendData(),
      canConnect: s === 'LISTEN' || s === 'CLOSED',
      canClose: s === 'ESTABLISHED' || s === 'CLOSE_WAIT' || s === 'SYN_SENT' || s === 'SYN_RECEIVED',
      sendHint: connected ? (this.closeRequested ? 'Conexão encerrando…' : 'Aguarde o handshake terminar…') : 'Conecte primeiro (TCP é orientado à conexão).',
    };
  }

  dispose(): void {
    this.clearTimers();
  }
}
