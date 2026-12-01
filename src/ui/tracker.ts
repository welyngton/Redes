/**
 * Registro de todos os pacotes da simulação, compartilhado pelas visualizações
 * (palco animado, diagrama de sequência e inspetor).
 *
 * @module ui/tracker
 */

import type { Simulator } from '../core/simulator';
import type { HostId, Packet } from '../core/types';

export type PacketStatus = 'transit' | 'lost' | 'delivered' | 'discarded';

/** Tudo o que a interface sabe sobre um pacote. */
export interface PacketRecord {
  packet: Packet;
  /** Tempo virtual de envio e de chegada prevista. */
  sendTime: number;
  arriveTime: number;
  /** Fração do trajeto em que o pacote se perde (ou `null`). */
  lossPoint: number | null;
  /** Tempo "ativo" do envio (eixo do diagrama de sequência). */
  sendActive: number;
  status: PacketStatus;
  /** Tempo virtual em que o pacote terminou (chegou, perdeu-se ou foi descartado). */
  endTime: number | null;
  discardReason?: string;
}

/** Marcador de mudança de estado, desenhado no diagrama de sequência. */
export interface StateMark {
  host: HostId;
  active: number;
  text: string;
  kind: 'state' | 'timeout';
}

export class PacketTracker {
  records = new Map<number, PacketRecord>();
  marks: StateMark[] = [];
  selectedId: number | null = null;
  private listeners = new Set<() => void>();

  constructor(sim: Simulator) {
    const bus = sim.bus;
    bus.on('packet:sent', ({ packet, sendTime, arriveTime, lossPoint }) => {
      this.records.set(packet.id, {
        packet,
        sendTime,
        arriveTime,
        lossPoint,
        sendActive: sim.clock.activeTime,
        status: 'transit',
        endTime: null,
      });
      // Por padrão, o inspetor acompanha o pacote mais recente.
      if (this.follow) this.selectedId = packet.id;
      this.changed();
    });
    bus.on('packet:lost', ({ packet, time }) => this.finish(packet.id, 'lost', time));
    bus.on('packet:delivered', ({ packet, time }) => this.finish(packet.id, 'delivered', time));
    bus.on('packet:discarded', ({ packet, time, reason }) => {
      const r = this.records.get(packet.id);
      if (r) r.discardReason = reason;
      this.finish(packet.id, 'discarded', time);
    });
    bus.on('log', (e) => {
      if (!e.host) return;
      if (e.level === 'state') {
        const st = e.text.split('→').pop()?.trim() ?? e.text;
        this.marks.push({ host: e.host, active: sim.clock.activeTime, text: st, kind: 'state' });
      } else if (e.text.startsWith('TIMEOUT')) {
        this.marks.push({ host: e.host, active: sim.clock.activeTime, text: 'TIMEOUT', kind: 'timeout' });
      }
    });
  }

  /** Se verdadeiro, a seleção acompanha automaticamente o último pacote enviado. */
  follow = true;

  /** Seleciona um pacote (clique do usuário). */
  select(id: number | null): void {
    this.selectedId = id;
    this.follow = id === null;
    this.changed();
  }

  get selected(): PacketRecord | undefined {
    return this.selectedId === null ? undefined : this.records.get(this.selectedId);
  }

  /** Assina mudanças (novo pacote, mudança de status, seleção). */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  clear(): void {
    this.records.clear();
    this.marks = [];
    this.selectedId = null;
    this.follow = true;
    this.changed();
  }

  private finish(id: number, status: PacketStatus, time: number): void {
    const r = this.records.get(id);
    if (!r) return;
    r.status = status;
    r.endTime = time;
    this.changed();
  }

  private changed(): void {
    for (const fn of this.listeners) fn();
  }
}
