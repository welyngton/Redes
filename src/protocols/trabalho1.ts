/**
 * Protocolo do "Trabalho 1" — o projeto base deste simulador.
 *
 * O projeto original (em C, 2007) implementava um protocolo próprio de **camada de enlace**
 * sobre um *raw socket* (`socket(PF_PACKET, SOCK_RAW, ...)`): os quadros iam direto na placa
 * de rede, sem IP, sem TCP e sem UDP. O formato do quadro era:
 *
 * ```
 * +--------+---------+-------+--------+--------------+----------+
 * | Marca  | Tamanho |  Seq  |  Tipo  |    Dados     | Paridade |
 * | 8 bits | 8 bits  | 4 bits| 4 bits | 0..255 bytes |  8 bits  |
 * +--------+---------+-------+--------+--------------+----------+
 * ```
 *
 * - **Marca** (sempre 99): indica o início de um quadro do protocolo;
 * - **Tipo**: 0 NACK, 1 ACK, 2 Dados, 7 Comando, 9 Mostra na tela, D Descritor, E Erro, F Fim;
 * - **Paridade**: XOR de todos os bytes do quadro. Se não bater, o receptor responde NACK.
 *
 * Esta versão mantém a ideia original (pare-e-espere com ACK/NACK, comandos `ls`, `cd`,
 * `lls`, `lcd`…) e acrescenta um temporizador de retransmissão — sem ele, um quadro
 * perdido travaria a comunicação para sempre (bom tema para discutir em aula!).
 *
 * @module protocols/trabalho1
 */

import type { Endpoint, EndpointStatus, Packet, PacketKind } from '../core/types';
import { otherHost } from '../core/types';
import { BaseEndpoint, hex, HOSTS, utf8 } from './common';

/** Marca fixa de início de quadro, igual à do código original (`m->marca = 99`). */
export const MARCA = 99;
/** Tamanho máximo de dados por quadro nesta simulação (o original aceitava 255). */
export const T1_MAX_DATA = 12;

/** Tipos de quadro definidos no Trabalho 1. */
export const T1_TYPES = {
  NACK: 0x0,
  ACK: 0x1,
  DADOS: 0x2,
  COMANDO: 0x7,
  MOSTRA: 0x9,
  DESCRITOR: 0xd,
  ERRO: 0xe,
  FIM: 0xf,
} as const;

/** Nome legível de cada tipo. */
export const T1_TYPE_NAMES: Record<number, string> = {
  0x0: 'NACK',
  0x1: 'ACK',
  0x2: 'Dados',
  0x7: 'Comando',
  0x9: 'Mostra na tela',
  0xd: 'Descritor de arquivo',
  0xe: 'Erro',
  0xf: 'Fim de transmissão',
};

/** Um quadro do protocolo do Trabalho 1. */
export interface T1Frame {
  marca: number;
  tamanho: number;
  /** Número de sequência de 4 bits (0 a 15). */
  seq: number;
  /** Tipo de 4 bits. */
  tipo: number;
  dados: string;
  paridade: number;
}

/**
 * Calcula a paridade (XOR byte a byte), como `calc_paridade()` em `msg.c`.
 *
 * Curiosidade: no código original a linha `aux << 4;` não atribuía o resultado,
 * então seq e tipo eram somados sem deslocamento. Aqui usamos `(seq << 4) | tipo`.
 */
export function calcParidade(f: Omit<T1Frame, 'paridade'>): number {
  let p = f.marca ^ f.tamanho ^ (((f.seq & 0xf) << 4) | (f.tipo & 0xf));
  for (const b of utf8(f.dados)) p ^= b;
  return p & 0xff;
}

/** Arquivos "virtuais" de cada computador, listados pelo comando `ls`. */
const FILES: Record<'A' | 'B', string[]> = {
  A: ['principal.c', 'msg.c', 'msg.h', 'raw_socket.c', 'raw_socket.h', 'makefile'],
  B: ['notas.txt', 'redes.pdf', 'fotos/', 'trabalho1.tar.gz'],
};

/** Tempo de espera por ACK/NACK antes de retransmitir (ms virtuais, multiplicado pelo atraso). */
const TIMEOUT_FACTOR = 2.6;

export class Trabalho1Endpoint extends BaseEndpoint implements Endpoint {
  /** Quadros aguardando a vez de serem enviados (pare-e-espere: um de cada vez). */
  private queue: { tipo: number; dados: string }[] = [];
  /** Quadro enviado aguardando ACK. */
  private waiting: T1Frame | null = null;
  private timer: number | null = null;
  /** Próximo número de sequência a usar no envio. */
  private seqOut = 0;
  /** Próximo número de sequência esperado na recepção. */
  private seqIn = 0;
  private stats = { enviados: 0, acks: 0, nacks: 0, retx: 0 };

  sendMessage(text: string): void {
    const trimmed = text.trim();
    const cmd = trimmed.split(/\s+/)[0];

    // Comandos locais: executados aqui mesmo, nada trafega pela rede.
    if (cmd === 'lls' || cmd === 'lcd') {
      this.bus.emit('app:sent', { host: this.host, text, note: 'comando local' });
      this.system(cmd === 'lls' ? FILES[this.host].join('  ') : 'lcd: diretório local alterado');
      this.log(`executa "${cmd}" localmente. Comandos com "l" na frente são locais: nenhum quadro vai para a rede.`);
      return;
    }

    if (['ls', 'cd', 'get', 'put'].includes(cmd)) {
      this.bus.emit('app:sent', { host: this.host, text, note: 'comando remoto (tipo 7)' });
      this.log(`envia o comando remoto "${trimmed}" num quadro do tipo 7 (Comando).`);
      this.enqueue(T1_TYPES.COMANDO, trimmed);
      return;
    }

    const chunks = this.split(text);
    this.bus.emit('app:sent', { host: this.host, text, note: `${chunks.length} quadro(s) de dados + fim` });
    this.log(
      `divide a mensagem em ${chunks.length} quadro(s) de Dados (máx. ${T1_MAX_DATA} bytes cada) ` +
        `e um quadro de Fim de transmissão. Cada quadro só sai depois do ACK do anterior (pare-e-espere).`,
    );
    for (const c of chunks) this.enqueue(T1_TYPES.DADOS, c);
    this.enqueue(T1_TYPES.FIM, '');
  }

  receive(packet: Packet): void {
    const f = packet.meta as T1Frame;
    const parityOk = !packet.corrupted && calcParidade(f) === f.paridade;

    // ---- Quadros de controle (respostas ao que eu enviei) ----
    if (f.tipo === T1_TYPES.ACK || f.tipo === T1_TYPES.NACK) {
      if (!parityOk) {
        this.log('recebe uma resposta com paridade errada. Ignora e espera o tempo esgotar.', 'error');
        this.bus.emit('packet:discarded', { packet, time: this.clock.now, reason: 'paridade inválida' });
        return;
      }
      if (!this.waiting || f.seq !== this.waiting.seq) {
        this.log(`recebe ${T1_TYPE_NAMES[f.tipo]} seq=${f.seq} atrasado (já tratado). Ignora.`, 'warning');
        return;
      }
      if (f.tipo === T1_TYPES.ACK) {
        this.stats.acks++;
        this.log(`recebe ACK seq=${f.seq}: o quadro chegou íntegro. Pode enviar o próximo.`, 'success');
        this.clock.cancel(this.timer);
        this.timer = null;
        this.waiting = null;
        this.seqOut = (this.seqOut + 1) & 0xf;
        this.next();
      } else {
        this.stats.nacks++;
        this.log(`recebe NACK seq=${f.seq}: o outro lado detectou erro de paridade. Reenvia o mesmo quadro.`, 'warning');
        this.retransmit('NACK recebido');
      }
      return;
    }

    // ---- Quadros com conteúdo ----
    if (!parityOk) {
      this.bus.emit('packet:discarded', { packet, time: this.clock.now, reason: 'paridade inválida' });
      this.log(`recebe quadro seq=${f.seq} com paridade errada (bits trocados). Responde NACK pedindo reenvio.`, 'error');
      this.sendControl(T1_TYPES.NACK, f.seq);
      return;
    }

    if (f.seq !== this.seqIn) {
      this.log(`recebe o quadro seq=${f.seq} repetido (o ACK anterior se perdeu). Descarta e confirma de novo.`, 'warning');
      this.sendControl(T1_TYPES.ACK, f.seq);
      return;
    }

    this.seqIn = (this.seqIn + 1) & 0xf;
    this.sendControl(T1_TYPES.ACK, f.seq);
    this.handleContent(f, packet);
  }

  /** Executa a ação correspondente ao tipo do quadro recebido (como `dec_tipo_msg()`). */
  private handleContent(f: T1Frame, packet: Packet): void {
    const from = packet.from;
    switch (f.tipo) {
      case T1_TYPES.DADOS:
        this.bus.emit('app:deliver', { host: this.host, from, text: f.dados });
        this.log(`recebe Dados seq=${f.seq}, paridade OK. Entrega "${f.dados}" e responde ACK.`, 'success');
        break;
      case T1_TYPES.FIM:
        this.bus.emit('app:deliver', { host: this.host, from, text: '\n' });
        this.log('recebe Fim de transmissão: a mensagem está completa.', 'success');
        break;
      case T1_TYPES.MOSTRA:
        this.bus.emit('app:deliver', { host: this.host, from, text: f.dados });
        this.log(`recebe "Mostra na tela" seq=${f.seq}: exibe a saída do comando remoto.`, 'success');
        break;
      case T1_TYPES.ERRO:
        this.bus.emit('app:deliver', { host: this.host, from, text: `[erro] ${f.dados}\n` });
        this.log(`recebe um quadro de Erro: "${f.dados}".`, 'warning');
        break;
      case T1_TYPES.COMANDO:
        this.executeCommand(f.dados);
        break;
      default:
        this.log(`recebe tipo ${hex(f.tipo, 1)} — não tratado.`, 'warning');
    }
  }

  /** Executa um comando remoto recebido, respondendo com quadros "Mostra na tela". */
  private executeCommand(cmdLine: string): void {
    const cmd = cmdLine.split(/\s+/)[0];
    this.system(`executando comando remoto: ${cmdLine}`);
    if (cmd === 'ls') {
      const listing = FILES[this.host].join('  ') + '\n';
      this.log(`recebe o comando "ls", executa e devolve o resultado em quadros do tipo 9 (Mostra na tela).`);
      for (const c of this.split(listing)) this.enqueue(T1_TYPES.MOSTRA, c);
      this.enqueue(T1_TYPES.FIM, '');
    } else if (cmd === 'cd') {
      this.log('recebe "cd": muda de diretório e devolve uma confirmação.');
      this.enqueue(T1_TYPES.MOSTRA, `cd ok\n`);
    } else {
      this.log(`recebe "${cmd}", que não foi implementado nesta simulação: responde com quadro de Erro.`, 'warning');
      this.enqueue(T1_TYPES.ERRO, 'Comando invalido!');
    }
  }

  // ---- Envio ----

  private enqueue(tipo: number, dados: string): void {
    this.queue.push({ tipo, dados });
    this.next();
  }

  /** Envia o próximo quadro da fila, se nenhum estiver aguardando ACK. */
  private next(): void {
    if (this.waiting || this.queue.length === 0) return;
    const { tipo, dados } = this.queue.shift()!;
    const frame = this.buildFrame(this.seqOut, tipo, dados);
    this.waiting = frame;
    this.stats.enviados++;
    this.transmit(frame, false);
    this.armTimer();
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
      this.log(`⏱ não recebeu ACK nem NACK do quadro seq=${this.waiting?.seq}. Reenvia por tempo esgotado.`, 'warning');
      this.retransmit('tempo esgotado');
    });
  }

  /** Envia ACK ou NACK (quadros de controle não esperam confirmação). */
  private sendControl(tipo: number, seq: number): void {
    this.transmit(this.buildFrame(seq, tipo, ''), false);
  }

  private buildFrame(seq: number, tipo: number, dados: string): T1Frame {
    const base = { marca: MARCA, tamanho: utf8(dados).length, seq: seq & 0xf, tipo, dados };
    return { ...base, paridade: calcParidade(base) };
  }

  private transmit(f: T1Frame, retransmission: boolean, reason?: string): void {
    const to = otherHost(this.host);
    const kinds: Record<number, PacketKind> = {
      0x0: 'nack',
      0x1: 'ack',
      0x2: 'data',
      0x7: 'cmd',
      0x9: 'data',
      0xe: 'error',
      0xf: 'end',
    };
    const short: Record<number, string> = { 0x0: 'NACK', 0x1: 'ACK', 0x2: 'DADOS', 0x7: 'CMD', 0x9: 'TELA', 0xe: 'ERRO', 0xf: 'FIM' };
    const name = short[f.tipo] ?? T1_TYPE_NAMES[f.tipo];
    const explanations: Record<number, string> = {
      0x0: `${this.me} avisa que o quadro seq=${f.seq} chegou com erro de paridade e pede reenvio.`,
      0x1: `${this.me} confirma que o quadro seq=${f.seq} chegou íntegro.`,
      0x2: `Quadro de dados com ${f.tamanho} byte(s). O remetente fica parado esperando o ACK antes do próximo.`,
      0x7: `Pede ao outro computador que execute "${f.dados}" e devolva o resultado.`,
      0x9: `Resultado de um comando remoto, para ser mostrado na tela de quem pediu.`,
      0xe: `Informa um erro: "${f.dados}".`,
      0xf: `Avisa que a transmissão terminou.`,
    };

    this.link.send({
      protocol: 't1',
      from: this.host,
      to,
      kind: kinds[f.tipo] ?? 'data',
      label: `${retransmission ? '↻ ' : ''}${name} seq=${f.seq}`,
      inner: f.dados ? f.dados.replace(/\n/g, '↵') : name,
      payload: f.dados,
      retransmission,
      explanation: (retransmission ? `RETRANSMISSÃO (${reason}): ` : '') + (explanations[f.tipo] ?? ''),
      meta: f,
      layers: [
        {
          layer: 'enlace',
          name: 'Quadro do Trabalho 1 (raw socket)',
          short: 'T1',
          fields: [
            { name: 'Marca', value: `${f.marca} (${hex(f.marca, 2)})`, bits: 8, help: 'Byte fixo que indica o início de um quadro do protocolo. O receptor ignora tudo que não começa com 99.' },
            { name: 'Tamanho', value: `${f.tamanho} bytes`, bits: 8, help: 'Quantidade de bytes no campo de dados (máx. 255).' },
            { name: 'Sequência', value: String(f.seq), bits: 4, help: 'Número de 0 a 15 que identifica o quadro, para detectar duplicatas.', highlight: true },
            { name: 'Tipo', value: `${hex(f.tipo, 1)} — ${T1_TYPE_NAMES[f.tipo]}`, bits: 4, help: 'O que o quadro significa: dados, ACK, NACK, comando...', highlight: true },
            { name: 'Dados', value: f.dados ? JSON.stringify(f.dados) : 'nenhum', help: 'Conteúdo do quadro.' },
            { name: 'Paridade', value: hex(f.paridade, 2), bits: 8, help: 'XOR de todos os bytes anteriores. Se o receptor recalcular e não bater, há erro.' },
            { name: 'Interface', value: 'eth0 (modo promíscuo)', help: `Enviado direto pela placa de rede, de ${HOSTS[this.host].mac} — sem IP, sem TCP/UDP.` },
          ],
        },
      ],
    });
  }

  /** Divide um texto em pedaços de até T1_MAX_DATA bytes sem partir caracteres. */
  private split(text: string): string[] {
    const out: string[] = [];
    let cur = '';
    for (const ch of text) {
      if (utf8(cur + ch).length > T1_MAX_DATA) {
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
      stateHelp: this.waiting
        ? 'Pare-e-espere: enviou um quadro e só envia o próximo depois do ACK.'
        : 'Nenhum quadro pendente. Pode enviar.',
      tone: this.waiting ? 'progress' : 'idle',
      canSend: true,
      canConnect: false,
      canClose: false,
      lines: [
        { label: 'Próxima seq (envio)', value: String(this.seqOut), help: 'Sequência de 4 bits do próximo quadro a enviar (0–15, depois volta a 0).' },
        { label: 'Seq esperada (recepção)', value: String(this.seqIn), help: 'Sequência do próximo quadro que aceito. Outra seq = duplicata.' },
        { label: 'Quadros na fila', value: String(this.queue.length), help: 'Quadros esperando sua vez (só um pode estar em trânsito).' },
        { label: 'ACK / NACK recebidos', value: `${this.stats.acks} / ${this.stats.nacks}`, help: 'Confirmações positivas e negativas recebidas.' },
        { label: 'Retransmissões', value: String(this.stats.retx), help: 'Quadros reenviados por NACK ou tempo esgotado.' },
        {
          label: 'Temporizador',
          value: remaining !== null ? `${(remaining / 1000).toFixed(1)} s` : 'parado',
          help: 'Tempo restante até reenviar o quadro se nenhuma resposta chegar.',
        },
      ],
    };
  }

  dispose(): void {
    this.clock.cancel(this.timer);
  }
}
