/**
 * Barramento de eventos tipado.
 *
 * Protocolos e enlace publicam eventos aqui; a interface gráfica assina e reage.
 * Assim o código de rede não depende do código visual (e pode ser testado sozinho).
 *
 * @module core/events
 */

import type { HostId, LogEntry, Packet } from './types';

/** Mapa de todos os eventos do simulador e seus dados. */
export interface SimEvents {
  /** Um pacote saiu da aplicação de origem e começou a descer a pilha. */
  'packet:sent': { packet: Packet; sendTime: number; arriveTime: number; lossPoint: number | null };
  /** Um pacote se perdeu no meio do caminho. */
  'packet:lost': { packet: Packet; time: number };
  /** Um pacote chegou ao destino (antes do protocolo processá-lo). */
  'packet:delivered': { packet: Packet; time: number };
  /** Um pacote chegou corrompido e foi descartado pelo destino. */
  'packet:discarded': { packet: Packet; time: number; reason: string };
  /** Dados entregues à aplicação (aparecem na tela do computador). */
  'app:deliver': { host: HostId; from: HostId; text: string };
  /** Mensagem do sistema exibida na tela de um computador. */
  'app:system': { host: HostId; text: string };
  /** O usuário enviou uma mensagem (aparece na tela de quem enviou). */
  'app:sent': { host: HostId; text: string; note: string };
  /** Narração didática. */
  log: LogEntry;
}

type Handler<T> = (payload: T) => void;

/** Barramento simples de publicação/assinatura. */
export class EventBus {
  private handlers = new Map<keyof SimEvents, Set<Handler<never>>>();

  /**
   * Assina um evento.
   * @returns função que cancela a assinatura.
   */
  on<K extends keyof SimEvents>(event: K, handler: Handler<SimEvents[K]>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as Handler<never>);
    return () => set!.delete(handler as Handler<never>);
  }

  /** Publica um evento para todos os assinantes. */
  emit<K extends keyof SimEvents>(event: K, payload: SimEvents[K]): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const h of [...set]) (h as Handler<SimEvents[K]>)(payload);
  }
}
