/**
 * Protocolo personalizado — um protocolo de **camada de enlace** cujo formato de quadro
 * é definido pelo usuário (veja {@link ProtocolSpec}).
 *
 * Nasceu do "Trabalho 1" (Redes I, BCC/UFPR), cujo original em C trocava quadros por um
 * *raw socket* com o formato `marca | tamanho | seq | tipo | dados | paridade` e
 * pare-e-espere com ACK/NACK. Esse formato continua disponível como modelo pronto.
 *
 * O comportamento se adapta aos campos escolhidos, e as consequências aparecem na simulação:
 * - **sem verificação**: bits corrompidos chegam à aplicação sem ninguém perceber;
 * - **sem sequência**: se um ACK se perder, a parte reenviada é entregue duas vezes;
 * - **sem tamanho**: quadros cortados não são percebidos;
 * - **sem tipo**: não há ACK/NACK nem quadro de fim de mensagem;
 * - **verificação curta**: alguns erros passam sem ser detectados.
 *
 * Os quadros são de fato codificados em bytes, e a corrupção troca um bit desses bytes:
 * o receptor decodifica o que realmente chegou.
 *
 * @module protocols/custom
 */

import type { Clock } from '../core/clock';
import type { EventBus } from '../core/events';
import type { Link } from '../core/link';
import type { Endpoint, EndpointStatus, HeaderField, HostId, Packet, PacketKind } from '../core/types';
import { otherHost } from '../core/types';
import { BaseEndpoint, hex, utf8 } from './common';
import {
  ADDRESS,
  decodeFrame,
  encodeFrame,
  FIELD_KINDS,
  type FieldValues,
  type FrameType,
  type ProtocolSpec,
  typeCodes,
  validateSpec,
} from './customSpec';

/** O que viaja no `meta` de cada pacote. */
export interface CustomFrame {
  /** Bytes exatamente como saíram da placa. */
  bytes: Uint8Array;
  values: FieldValues;
  type: FrameType;
  seq: number;
  data: string;
}

/** Arquivos "virtuais" de cada computador, listados pelo comando `ls`. */
const FILES: Record<HostId, string[]> = {
  A: ['principal.c', 'msg.c', 'msg.h', 'raw_socket.c', 'raw_socket.h', 'makefile'],
  B: ['notas.txt', 'redes.pdf', 'fotos/', 'trabalho1.tar.gz'],
};

const SHORT: Record<FrameType, string> = {
  NACK: 'NACK',
  ACK: 'ACK',
  DADOS: 'DADOS',
  FIM: 'FIM',
  COMANDO: 'CMD',
  MOSTRA: 'TELA',
  ERRO: 'ERRO',
};

const KIND: Record<FrameType, PacketKind> = {
  NACK: 'nack',
  ACK: 'ack',
  DADOS: 'data',
  FIM: 'end',
  COMANDO: 'cmd',
  MOSTRA: 'data',
  ERRO: 'error',
};

/** Fator do temporizador de retransmissão em relação ao atraso do cabo. */
const TIMEOUT_FACTOR = 2.6;
/** Intervalo entre quadros no modo sem confirmação (ms virtuais). */
const UNRELIABLE_GAP = 450;

export class CustomEndpoint extends BaseEndpoint implements Endpoint {
  private queue: { type: FrameType; data: string }[] = [];
  /** Quadro aguardando ACK (modo confiável). */
  private waiting: CustomFrame | null = null;
  private timer: number | null = null;
  private gapTimer: number | null = null;
  private seqOut = 0;
  private seqIn = 0;
  private stats = { enviados: 0, acks: 0, nacks: 0, retx: 0, ignorados: 0 };
  private codes: Partial<Record<FrameType, number>> | null;
  private seqMod: number;
  private commands: boolean;

  constructor(
    host: HostId,
    clock: Clock,
    link: Link,
    bus: EventBus,
    private spec: ProtocolSpec,
  ) {
    super(host, clock, link, bus);
    const tipo = spec.fields.find((f) => f.kind === 'tipo');
    this.codes = tipo ? typeCodes(tipo.bits) : null;
    const seq = spec.fields.find((f) => f.kind === 'sequencia');
    this.seqMod = seq ? 2 ** seq.bits : 1;
    this.commands = validateSpec(spec).features.commands;
  }

  private get reliable(): boolean {
    return this.spec.reliable && this.codes !== null;
  }

  // =====================================================================
  // Envio
  // =====================================================================

  sendMessage(text: string): void {
    const trimmed = text.trim();
    const cmd = trimmed.split(/\s+/)[0];

    if (this.commands && (cmd === 'lls' || cmd === 'lcd')) {
      this.bus.emit('app:sent', { host: this.host, text, note: 'comando local' });
      this.system(cmd === 'lls' ? FILES[this.host].join('  ') : 'lcd: diretório local alterado');
      this.log(`executa "${cmd}" localmente. Comandos com "l" na frente são locais: nenhum quadro vai para a rede.`);
      return;
    }
    if (this.commands && ['ls', 'cd', 'get', 'put'].includes(cmd)) {
      this.bus.emit('app:sent', { host: this.host, text, note: 'comando remoto' });
      this.log(`envia o comando remoto "${trimmed}" num quadro do tipo Comando.`);
      this.enqueue('COMANDO', trimmed);
      return;
    }

    const chunks = this.split(text);
    const end = this.codes ? ' + fim' : '';
    this.bus.emit('app:sent', { host: this.host, text, note: `${chunks.length} quadro(s) de dados${end}` });
    this.log(
      `divide a mensagem em ${chunks.length} quadro(s) de até ${this.spec.maxData} bytes` +
        (this.codes ? ' e um quadro de Fim.' : '. Sem campo Tipo, não há como avisar o fim da mensagem.') +
        (this.reliable ? ' Cada quadro só sai depois do ACK do anterior (pare-e-espere).' : ' Sem confirmação: os quadros saem um atrás do outro.'),
    );
    for (const c of chunks) this.enqueue('DADOS', c);
    if (this.codes) this.enqueue('FIM', '');
  }

  private enqueue(type: FrameType, data: string): void {
    this.queue.push({ type, data });
    this.next();
  }

  /** Envia o próximo quadro da fila, respeitando o pare-e-espere (ou o intervalo, sem confirmação). */
  private next(): void {
    if (this.waiting || this.gapTimer !== null || this.queue.length === 0) return;
    const { type, data } = this.queue.shift()!;
    const frame = this.build(type, this.seqOut, data);
    this.stats.enviados++;
    if (this.reliable) {
      this.waiting = frame;
      this.transmit(frame, false);
      this.armTimer();
    } else {
      this.transmit(frame, false);
      this.seqOut = (this.seqOut + 1) % this.seqMod;
      this.gapTimer = this.clock.schedule(UNRELIABLE_GAP, () => {
        this.gapTimer = null;
        this.next();
      });
    }
  }

  private retransmit(reason: string): void {
    if (!this.waiting) return;
    this.stats.retx++;
    this.transmit(this.waiting, true, reason);
    this.armTimer();
  }

  private armTimer(): void {
    this.clock.cancel(this.timer);
    const s = this.link.settings;
    this.timer = this.clock.schedule(s.transitMs * TIMEOUT_FACTOR * (1 + s.jitter), () => {
      this.timer = null;
      this.log(`TIMEOUT: nenhuma resposta para o quadro seq=${this.waiting?.seq}. Reenvia por tempo esgotado.`, 'warning');
      this.retransmit('tempo esgotado');
    });
  }

  private sendControl(type: 'ACK' | 'NACK', seq: number): void {
    this.transmit(this.build(type, seq, ''), false);
  }

  /** Codifica um quadro de acordo com a especificação. */
  private build(type: FrameType, seq: number, data: string): CustomFrame {
    const to = otherHost(this.host);
    const values: FieldValues = {};
    for (const f of this.spec.fields) {
      if (f.kind === 'sequencia') values[f.id] = seq % 2 ** f.bits;
      if (f.kind === 'tipo' && this.codes) values[f.id] = this.codes[type] ?? 0;
      if (f.kind === 'destino') values[f.id] = ADDRESS[to];
      if (f.kind === 'origem') values[f.id] = ADDRESS[this.host];
    }
    const { bytes, values: full } = encodeFrame(this.spec, values, utf8(data));
    return { bytes, values: full, type, seq: seq % this.seqMod, data };
  }

  private transmit(f: CustomFrame, retransmission: boolean, reason?: string): void {
    const to = otherHost(this.host);
    const name = SHORT[f.type];
    const hasSeq = this.seqMod > 1;
    const explanations: Record<FrameType, string> = {
      NACK: `${this.me} avisa que o quadro seq=${f.seq} chegou com erro e pede reenvio.`,
      ACK: `${this.me} confirma que o quadro${hasSeq ? ` seq=${f.seq}` : ''} chegou íntegro.`,
      DADOS: `Quadro de dados com ${utf8(f.data).length} byte(s).` + (this.reliable ? ' O remetente espera o ACK antes de mandar o próximo.' : ''),
      FIM: 'Avisa que a mensagem terminou.',
      COMANDO: `Pede ao outro computador que execute "${f.data}" e devolva o resultado.`,
      MOSTRA: 'Resultado de um comando remoto, para ser mostrado na tela de quem pediu.',
      ERRO: `Informa um erro: "${f.data}".`,
    };

    this.link.send({
      protocol: 'custom',
      from: this.host,
      to,
      kind: KIND[f.type],
      label: `${retransmission ? 'RETX ' : ''}${name}${hasSeq ? ` seq=${f.seq}` : ''}`,
      inner: f.data ? f.data.replace(/\n/g, '¶') : name,
      payload: f.data,
      retransmission,
      explanation: (retransmission ? `RETRANSMISSÃO (${reason}): ` : '') + explanations[f.type],
      meta: f,
      layers: [
        {
          layer: 'enlace',
          name: this.spec.name || 'Protocolo personalizado',
          short: 'PP',
          bytes: f.bytes.length - utf8(f.data).length,
          fields: this.describeFields(f),
        },
      ],
    });
  }

  /** Lista os campos do quadro para o inspetor. */
  private describeFields(f: CustomFrame): HeaderField[] {
    const out: HeaderField[] = this.spec.fields.map((fs) => {
      const help = FIELD_KINDS[fs.kind].help;
      if (fs.kind === 'dados') {
        return { name: fs.name, value: f.data ? JSON.stringify(f.data) : 'nenhum', help };
      }
      const v = f.values[fs.id] ?? 0;
      let shown = `${v}`;
      if (fs.kind === 'tipo') shown = this.codes ? `${v} = ${f.type}` : `${v} (não usado)`;
      if (fs.kind === 'destino' || fs.kind === 'origem') shown = `${v} (PC ${v === ADDRESS.A ? 'A' : 'B'})`;
      if (fs.kind === 'verificacao') shown = `${hex(v, Math.ceil(fs.bits / 4))} (${fs.algorithm === 'soma' ? 'soma' : 'XOR'})`;
      if (fs.kind === 'marca') shown = `${v} (${hex(v, Math.ceil(fs.bits / 4))})`;
      return { name: fs.name, value: shown, bits: fs.bits, help, highlight: fs.kind === 'sequencia' || fs.kind === 'tipo' };
    });
    out.push({
      name: 'Bytes no cabo',
      value: [...f.bytes].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' '),
      help: 'O quadro inteiro, byte a byte, em hexadecimal: é isso que a placa de rede transmite.',
    });
    return out;
  }

  // =====================================================================
  // Recepção
  // =====================================================================

  receive(packet: Packet): void {
    const sent = packet.meta as CustomFrame;
    let bytes = sent.bytes;
    let flipped = '';
    if (packet.corrupted && bytes.length > 0) {
      // Troca um bit de verdade: o receptor decodifica o que realmente chegou.
      bytes = bytes.slice();
      const bit = Math.floor(this.link.random() * bytes.length * 8);
      bytes[bit >> 3] ^= 0x80 >> (bit & 7);
      flipped = `o bit ${bit} (byte ${bit >> 3}) foi trocado no cabo`;
    }
    const d = decodeFrame(this.spec, bytes);
    const fieldOf = (kind: string) => this.spec.fields.find((f) => f.kind === kind);

    const ignore = (why: string) => {
      this.stats.ignorados++;
      this.bus.emit('packet:discarded', { packet, time: this.clock.now, reason: why });
      this.log(`ignora o quadro: ${why}${flipped ? ` (${flipped})` : ''}.`, 'error');
    };

    // 1. Marca de início
    const marca = fieldOf('marca');
    if (marca && d.values[marca.id] !== marca.value) {
      ignore(`não começa com a marca ${marca.value} (veio ${d.values[marca.id]})`);
      return;
    }
    // 2. Destino
    const dest = fieldOf('destino');
    if (dest && d.values[dest.id] !== ADDRESS[this.host]) {
      ignore(`o destino é ${d.values[dest.id]}, não ${ADDRESS[this.host]}: não é para mim`);
      return;
    }
    // 3. Verificação e formato
    const seqField = fieldOf('sequencia');
    const seq = seqField ? d.values[seqField.id] : 0;
    if (d.checkOk === false || d.malformed) {
      const why = d.checkOk === false ? 'a verificação não confere' : d.malformed!;
      if (this.reliable && sent.type !== 'ACK' && sent.type !== 'NACK') {
        this.stats.ignorados++;
        this.bus.emit('packet:discarded', { packet, time: this.clock.now, reason: why });
        this.log(`detecta erro no quadro: ${why}${flipped ? ` (${flipped})` : ''}. Responde NACK pedindo reenvio.`, 'error');
        this.sendControl('NACK', seq);
      } else {
        ignore(why);
      }
      return;
    }
    if (flipped) {
      this.log(
        `recebe um quadro com ${flipped}, mas ${this.spec.fields.some((f) => f.kind === 'verificacao') ? 'a verificação curta não percebeu' : 'não há campo de verificação'}: o erro passa despercebido!`,
        'error',
      );
    }

    // 4. Tipo
    const tipoField = fieldOf('tipo');
    let type: FrameType = 'DADOS';
    if (tipoField && this.codes) {
      const code = d.values[tipoField.id];
      const found = (Object.entries(this.codes) as [FrameType, number][]).find(([, c]) => c === code);
      if (!found) {
        ignore(`tipo ${code} desconhecido`);
        return;
      }
      type = found[0];
    }
    const text = new TextDecoder().decode(d.data);

    // 5. Respostas ao que eu enviei
    if (type === 'ACK' || type === 'NACK') {
      if (!this.waiting || (seqField && seq !== this.waiting.seq)) {
        this.log(`recebe ${type}${seqField ? ` seq=${seq}` : ''} atrasado (já tratado). Ignora.`, 'warning');
        return;
      }
      if (type === 'ACK') {
        this.stats.acks++;
        this.log(`recebe ACK${seqField ? ` seq=${seq}` : ''}: o quadro chegou íntegro. Pode enviar o próximo.`, 'success');
        this.clock.cancel(this.timer);
        this.timer = null;
        this.waiting = null;
        this.seqOut = (this.seqOut + 1) % this.seqMod;
        this.next();
      } else {
        this.stats.nacks++;
        this.log(`recebe NACK: o outro lado detectou erro. Reenvia o mesmo quadro.`, 'warning');
        this.retransmit('NACK recebido');
      }
      return;
    }

    // 6. Duplicatas
    if (this.reliable) {
      if (seqField && seq !== this.seqIn) {
        this.log(`recebe o quadro seq=${seq} repetido (o ACK anterior se perdeu). Descarta e confirma de novo.`, 'warning');
        this.sendControl('ACK', seq);
        return;
      }
      if (!seqField && packet.retransmission) {
        this.log(
          'recebe uma cópia reenviada, mas sem número de sequência não tem como saber que é repetida: entrega de novo à aplicação!',
          'error',
        );
      }
      this.seqIn = (this.seqIn + 1) % this.seqMod;
      this.sendControl('ACK', seq);
    }

    this.handleContent(type, text, packet.from, seq);
  }

  private handleContent(type: FrameType, text: string, from: HostId, seq: number): void {
    switch (type) {
      case 'DADOS':
        this.bus.emit('app:deliver', { host: this.host, from, text: this.codes ? text : text + '\n' });
        this.log(`recebe Dados${this.seqMod > 1 ? ` seq=${seq}` : ''} e entrega "${text}" à aplicação${this.reliable ? ', respondendo ACK' : ''}.`, 'success');
        break;
      case 'FIM':
        this.bus.emit('app:deliver', { host: this.host, from, text: '\n' });
        this.log('recebe Fim: a mensagem está completa.', 'success');
        break;
      case 'MOSTRA':
        this.bus.emit('app:deliver', { host: this.host, from, text });
        this.log('recebe "Mostra na tela": exibe a saída do comando remoto.', 'success');
        break;
      case 'ERRO':
        this.bus.emit('app:deliver', { host: this.host, from, text: `[erro] ${text}\n` });
        this.log(`recebe um quadro de Erro: "${text}".`, 'warning');
        break;
      case 'COMANDO':
        this.executeCommand(text);
        break;
      default:
        break;
    }
  }

  private executeCommand(cmdLine: string): void {
    const cmd = cmdLine.split(/\s+/)[0];
    this.system(`executando comando remoto: ${cmdLine}`);
    if (cmd === 'ls') {
      this.log('recebe o comando "ls", executa e devolve o resultado em quadros "Mostra na tela".');
      for (const c of this.split(FILES[this.host].join('  ') + '\n')) this.enqueue('MOSTRA', c);
      this.enqueue('FIM', '');
    } else if (cmd === 'cd') {
      this.log('recebe "cd": muda de diretório e devolve uma confirmação.');
      this.enqueue('MOSTRA', 'cd ok\n');
    } else {
      this.log(`recebe "${cmd}", que não foi implementado nesta simulação: responde com quadro de Erro.`, 'warning');
      this.enqueue('ERRO', 'Comando invalido!');
    }
  }

  /** Divide um texto em pedaços de até `maxData` bytes sem partir caracteres. */
  private split(text: string): string[] {
    const out: string[] = [];
    let cur = '';
    for (const ch of text) {
      if (cur && utf8(cur + ch).length > this.spec.maxData) {
        out.push(cur);
        cur = '';
      }
      cur += ch;
    }
    if (cur) out.push(cur);
    return out;
  }

  status(): EndpointStatus {
    const remaining = this.clock.remaining(this.timer);
    return {
      state: this.waiting ? 'AGUARDANDO ACK' : 'PRONTO',
      stateHelp: this.waiting ? 'Pare-e-espere: enviou um quadro e só envia o próximo depois do ACK.' : 'Nenhum quadro pendente.',
      tone: this.waiting ? 'progress' : 'idle',
      canSend: true,
      canConnect: false,
      canClose: false,
      lines: [
        { label: 'Próxima seq (envio)', value: this.seqMod > 1 ? String(this.seqOut) : 'sem campo', help: 'Sequência do próximo quadro a enviar.' },
        { label: 'Seq esperada', value: this.seqMod > 1 ? String(this.seqIn) : 'sem campo', help: 'Sequência do próximo quadro aceito. Outra = duplicata.' },
        { label: 'Quadros na fila', value: String(this.queue.length), help: 'Quadros esperando a vez.' },
        { label: 'ACK / NACK recebidos', value: `${this.stats.acks} / ${this.stats.nacks}`, help: 'Confirmações positivas e negativas.' },
        { label: 'Retransmissões', value: String(this.stats.retx), help: 'Quadros reenviados por NACK ou tempo esgotado.' },
        { label: 'Quadros ignorados', value: String(this.stats.ignorados), help: 'Descartados por marca, destino, verificação ou formato.' },
        { label: 'Temporizador', value: remaining !== null ? `${(remaining / 1000).toFixed(1)} s` : 'parado', help: 'Tempo até reenviar se nenhuma resposta chegar.' },
      ],
    };
  }

  dispose(): void {
    this.clock.cancel(this.timer);
    this.clock.cancel(this.gapTimer);
  }
}
