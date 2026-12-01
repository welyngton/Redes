/**
 * O simulador: junta relógio, enlace, barramento de eventos e os dois computadores.
 *
 * É a única classe que a interface precisa conhecer para controlar a simulação.
 *
 * @module core/simulator
 */

import { Clock } from './clock';
import { EventBus } from './events';
import { Link } from './link';
import type { Endpoint, HostId, ProtocolId } from './types';
import { TcpEndpoint, type TcpOptions } from '../protocols/tcp';
import { UdpEndpoint } from '../protocols/udp';
import { CustomEndpoint } from '../protocols/custom';
import { PRESETS, type ProtocolSpec } from '../protocols/customSpec';

export class Simulator {
  readonly clock = new Clock();
  readonly bus = new EventBus();
  readonly link = new Link(this.clock, this.bus);
  /** Opções do TCP, alteradas ao vivo pelos controles da interface. */
  readonly tcpOptions: TcpOptions = { mss: 8, window: 1 };
  /** Formato do protocolo personalizado em uso (começa com o do Trabalho 1). */
  customSpec: ProtocolSpec = PRESETS[0].make();

  protocol: ProtocolId = 'tcp';
  endpoints!: Record<HostId, Endpoint>;

  constructor(protocol: ProtocolId = 'tcp') {
    this.setProtocol(protocol);
  }

  /** Troca o protocolo e reinicia tudo (pacotes em trânsito são descartados). */
  setProtocol(protocol: ProtocolId): void {
    this.protocol = protocol;
    this.reset();
  }

  /** Reinicia a simulação mantendo o protocolo e os ajustes. */
  reset(): void {
    if (this.endpoints) for (const e of Object.values(this.endpoints)) e.dispose();
    this.link.reset();
    this.clock.reset();
    const make = (h: HostId): Endpoint => {
      switch (this.protocol) {
        case 'tcp':
          return new TcpEndpoint(h, this.clock, this.link, this.bus, this.tcpOptions);
        case 'udp':
          return new UdpEndpoint(h, this.clock, this.link, this.bus);
        case 'custom':
          return new CustomEndpoint(h, this.clock, this.link, this.bus, this.customSpec);
      }
    };
    this.endpoints = { A: make('A'), B: make('B') };
    this.link.attach(this.endpoints.A);
    this.link.attach(this.endpoints.B);
  }
}
