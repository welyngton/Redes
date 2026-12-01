/**
 * O enlace (o "cabo") que liga os dois computadores.
 *
 * Responsável por:
 * - calcular quanto tempo cada pacote leva para chegar (atraso + variação/jitter);
 * - decidir se o pacote se perde ou é corrompido (aleatoriamente ou por comando do usuário);
 * - entregar o pacote ao computador de destino no tempo certo.
 *
 * Ele **não** conhece TCP nem UDP: só transporta pacotes. É exatamente o papel das
 * camadas física e de enlace — a confiabilidade, quando existe, é responsabilidade
 * das camadas acima (como o TCP).
 *
 * @module core/link
 */

import type { Clock } from './clock';
import type { EventBus } from './events';
import type { Endpoint, HostId, Packet } from './types';

/** Parâmetros ajustáveis do enlace (controlados pelos sliders da interface). */
export interface LinkSettings {
  /** Tempo base (ms virtuais) que um pacote leva de uma aplicação à outra. */
  transitMs: number;
  /** Probabilidade de perda de cada pacote (0 a 1). */
  lossRate: number;
  /** Variação do atraso (0 a 1): 0,5 = atraso pode variar ±50%. Pode reordenar pacotes. */
  jitter: number;
}

/** Pacote como os protocolos o criam: sem `id` e sem `corrupted` (o enlace decide). */
export type OutgoingPacket = Omit<Packet, 'id' | 'corrupted'>;

export class Link {
  settings: LinkSettings = { transitMs: 2600, lossRate: 0, jitter: 0 };
  /** Se verdadeiro, o próximo pacote enviado será perdido (botão "Perder próximo"). */
  loseNext = false;
  /** Se verdadeiro, o próximo pacote enviado será corrompido (botão "Corromper próximo"). */
  corruptNext = false;
  /** Função aleatória — substituível nos testes para resultados determinísticos. */
  random: () => number = Math.random;

  private endpoints = new Map<HostId, Endpoint>();
  private nextId = 1;
  private pending = new Set<number>();

  constructor(
    private clock: Clock,
    private bus: EventBus,
  ) {}

  /** Conecta um computador a esta ponta do cabo. */
  attach(endpoint: Endpoint): void {
    this.endpoints.set(endpoint.host, endpoint);
  }

  /** Remove todos os pacotes em trânsito e computadores conectados. */
  reset(): void {
    for (const id of this.pending) this.clock.cancel(id);
    this.pending.clear();
    this.endpoints.clear();
    this.loseNext = false;
    this.corruptNext = false;
  }

  /**
   * Coloca um pacote no cabo.
   * @returns o pacote completo (com `id`), útil para os testes.
   */
  send(out: OutgoingPacket): Packet {
    const s = this.settings;
    const jitterFactor = 1 + (this.random() * 2 - 1) * s.jitter;
    const transit = Math.max(400, s.transitMs * jitterFactor);

    const lost = this.loseNext || this.random() < s.lossRate;
    const corrupted = !lost && this.corruptNext;
    if (lost) this.loseNext = false;
    if (corrupted) this.corruptNext = false;

    const packet: Packet = { ...out, id: this.nextId++, corrupted };
    const sendTime = this.clock.now;
    // A perda acontece em algum ponto do cabo (entre 35% e 65% do trajeto total).
    const lossPoint = lost ? 0.35 + this.random() * 0.3 : null;

    this.clock.beginActivity();
    this.bus.emit('packet:sent', {
      packet,
      sendTime,
      arriveTime: sendTime + transit,
      lossPoint,
    });

    if (lossPoint !== null) {
      const timer = this.clock.schedule(transit * lossPoint, () => {
        this.pending.delete(timer);
        this.clock.endActivity();
        this.bus.emit('packet:lost', { packet, time: this.clock.now });
      });
      this.pending.add(timer);
    } else {
      const timer = this.clock.schedule(transit, () => {
        this.pending.delete(timer);
        this.clock.endActivity();
        this.bus.emit('packet:delivered', { packet, time: this.clock.now });
        this.endpoints.get(packet.to)?.receive(packet);
      });
      this.pending.add(timer);
    }
    return packet;
  }
}
