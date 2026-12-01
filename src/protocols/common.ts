/**
 * Utilidades comuns aos protocolos: endereços dos computadores, cálculo de
 * checksum e construção dos cabeçalhos IP e Ethernet.
 *
 * @module protocols/common
 */

import type { Clock } from '../core/clock';
import type { EventBus } from '../core/events';
import type { Link } from '../core/link';
import type { HeaderField, HostId, LogLevel, PacketLayer } from '../core/types';

/** Endereços de cada computador virtual. */
export interface HostAddress {
  name: string;
  ip: string;
  mac: string;
  /** Porta usada pela aplicação de chat neste computador. */
  port: number;
}

/** Endereçamento fixo da rede virtual. */
export const HOSTS: Record<HostId, HostAddress> = {
  A: { name: 'PC A', ip: '192.168.0.10', mac: '02:00:00:00:00:0A', port: 49152 },
  B: { name: 'PC B', ip: '192.168.0.20', mac: '02:00:00:00:00:0B', port: 5000 },
};

/** Bytes de uma string em UTF-8 (o que realmente trafegaria no cabo). */
export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** Tamanho em bytes (UTF-8) de um texto. "ã" ocupa 2 bytes, por exemplo. */
export function byteLength(text: string): number {
  return utf8(text).length;
}

/**
 * Checksum da Internet (RFC 1071): soma em complemento de um de palavras de 16 bits.
 * É o mesmo algoritmo usado pelos cabeçalhos IP, TCP e UDP.
 *
 * @param words números de 16 bits do cabeçalho (com o campo checksum zerado)
 * @param data  bytes dos dados
 */
export function internetChecksum(words: number[], data: Uint8Array): number {
  let sum = 0;
  for (const w of words) sum += w & 0xffff;
  for (let i = 0; i < data.length; i += 2) {
    sum += (data[i] << 8) | (data[i + 1] ?? 0);
  }
  while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16);
  return ~sum & 0xffff;
}

/** Converte um IPv4 "a.b.c.d" em duas palavras de 16 bits (para o pseudo-cabeçalho). */
export function ipWords(ip: string): number[] {
  const [a, b, c, d] = ip.split('.').map(Number);
  return [(a << 8) | b, (c << 8) | d];
}

/** Formata um número como hexadecimal com `digits` dígitos: `hex(26, 4)` → "0x001A". */
export function hex(n: number, digits = 4): string {
  return '0x' + n.toString(16).toUpperCase().padStart(digits, '0');
}

let ipIdCounter = 0x1c46;

/**
 * Monta o cabeçalho IPv4 (camada de rede) de um pacote.
 * @param protocolNumber 6 = TCP, 17 = UDP
 * @param segmentBytes tamanho do segmento/datagrama que vai dentro do IP
 */
export function ipLayer(from: HostId, to: HostId, protocolNumber: number, segmentBytes: number): PacketLayer {
  const total = 20 + segmentBytes;
  const id = ipIdCounter++ & 0xffff;
  const src = HOSTS[from].ip;
  const dst = HOSTS[to].ip;
  const words = [0x4500, total, id, 0x4000, (64 << 8) | protocolNumber, 0, ...ipWords(src), ...ipWords(dst)];
  const checksum = internetChecksum(words, new Uint8Array());
  return {
    layer: 'rede',
    name: 'IPv4',
    short: 'IP',
    fields: [
      { name: 'Versão', value: '4', bits: 4, help: 'Versão do protocolo IP.' },
      { name: 'Tamanho do cabeçalho', value: '20 bytes', bits: 4, help: 'Sem opções, o cabeçalho IPv4 tem 20 bytes.' },
      { name: 'Comprimento total', value: `${total} bytes`, bits: 16, help: 'Cabeçalho IP + tudo o que vem dentro dele.' },
      { name: 'Identificação', value: hex(id), bits: 16, help: 'Usado para remontar fragmentos de um mesmo pacote.' },
      { name: 'Flags', value: 'DF (não fragmentar)', bits: 3, help: 'Pede aos roteadores que não fragmentem o pacote.' },
      { name: 'TTL', value: '64', bits: 8, help: 'Tempo de vida: cada roteador subtrai 1; ao chegar a 0 o pacote é descartado. Evita pacotes rodando em círculos para sempre.' },
      {
        name: 'Protocolo',
        value: protocolNumber === 6 ? '6 (TCP)' : '17 (UDP)',
        bits: 8,
        help: 'Indica para qual protocolo de transporte entregar o conteúdo.',
        highlight: true,
      },
      { name: 'Checksum do cabeçalho', value: hex(checksum), bits: 16, help: 'Detecta erros apenas no cabeçalho IP.' },
      { name: 'IP de origem', value: src, bits: 32, help: `Endereço lógico de quem envia (${HOSTS[from].name}).`, highlight: true },
      { name: 'IP de destino', value: dst, bits: 32, help: `Endereço lógico de quem recebe (${HOSTS[to].name}).`, highlight: true },
    ],
  };
}

/**
 * Monta o cabeçalho Ethernet (camada de enlace) de um quadro.
 * @param etherType 0x0800 = IPv4
 */
export function ethernetLayer(from: HostId, to: HostId, etherType = 0x0800, extra: HeaderField[] = []): PacketLayer {
  return {
    layer: 'enlace',
    name: 'Ethernet II',
    short: 'ETH',
    fields: [
      { name: 'MAC de destino', value: HOSTS[to].mac, bits: 48, help: 'Endereço físico da placa de rede de destino.' },
      { name: 'MAC de origem', value: HOSTS[from].mac, bits: 48, help: 'Endereço físico da placa de rede de origem.' },
      {
        name: 'EtherType',
        value: `${hex(etherType)}${etherType === 0x0800 ? ' (IPv4)' : ''}`,
        bits: 16,
        help: 'Diz qual protocolo está dentro do quadro.',
      },
      ...extra,
      { name: 'FCS (CRC-32)', value: 'calculado pela placa', bits: 32, help: 'Código de verificação no final do quadro: detecta bits trocados no cabo.' },
    ],
  };
}

/**
 * Classe base com o que todos os protocolos compartilham:
 * acesso ao relógio, ao enlace e ao barramento de eventos, e atalhos de narração.
 */
export abstract class BaseEndpoint {
  constructor(
    readonly host: HostId,
    protected clock: Clock,
    protected link: Link,
    protected bus: EventBus,
  ) {}

  /** Nome amigável deste computador ("PC A"). */
  protected get me(): string {
    return HOSTS[this.host].name;
  }

  /** Publica uma narração didática. */
  protected log(text: string, level: LogLevel = 'info'): void {
    this.bus.emit('log', { time: this.clock.now, host: this.host, level, text });
  }

  /** Escreve uma mensagem do sistema na tela deste computador. */
  protected system(text: string): void {
    this.bus.emit('app:system', { host: this.host, text });
  }
}
