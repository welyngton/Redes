import { describe, expect, it } from 'vitest';
import { Simulator } from '../src/core/simulator';
import type { Packet } from '../src/core/types';
import type { TcpEndpoint } from '../src/protocols/tcp';
import { calcParidade, MARCA } from '../src/protocols/trabalho1';
import { internetChecksum } from '../src/protocols/common';

/** Cria um simulador determinístico e registra tudo o que acontece. */
function setup(protocol: 'tcp' | 'udp' | 't1') {
  const sim = new Simulator(protocol);
  let seed = 42;
  sim.link.random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const sent: Packet[] = [];
  const lost: Packet[] = [];
  const delivered: Record<'A' | 'B', string> = { A: '', B: '' };
  sim.bus.on('packet:sent', ({ packet }) => sent.push(packet));
  sim.bus.on('packet:lost', ({ packet }) => lost.push(packet));
  sim.bus.on('app:deliver', ({ host, text }) => (delivered[host] += text));
  return { sim, sent, lost, delivered };
}

const tcp = (sim: Simulator, h: 'A' | 'B') => sim.endpoints[h] as TcpEndpoint;

describe('TCP', () => {
  it('faz o handshake de três vias', () => {
    const { sim, sent } = setup('tcp');
    tcp(sim, 'A').connect();
    sim.clock.runUntilIdle();
    expect(sent.map((p) => p.kind)).toEqual(['syn', 'synack', 'ack']);
    expect(tcp(sim, 'A').state).toBe('ESTABLISHED');
    expect(tcp(sim, 'B').state).toBe('ESTABLISHED');
  });

  it('segmenta a mensagem e entrega os bytes na ordem', () => {
    const { sim, sent, delivered } = setup('tcp');
    sim.tcpOptions.window = 3;
    tcp(sim, 'A').connect();
    sim.clock.runUntilIdle();
    sim.endpoints.A.sendMessage('Olá, mundo do TCP!');
    sim.clock.runUntilIdle();
    expect(delivered.B).toBe('Olá, mundo do TCP!\n');
    const data = sent.filter((p) => p.kind === 'data');
    expect(data.length).toBeGreaterThan(1);
  });

  it('retransmite um segmento perdido após o tempo esgotar', () => {
    const { sim, sent, lost, delivered } = setup('tcp');
    tcp(sim, 'A').connect();
    sim.clock.runUntilIdle();
    sim.link.loseNext = true;
    sim.endpoints.A.sendMessage('oi');
    sim.clock.runUntilIdle();
    expect(lost).toHaveLength(1);
    expect(sent.some((p) => p.retransmission)).toBe(true);
    expect(delivered.B).toBe('oi\n');
  });

  it('recupera de perda do SYN', () => {
    const { sim } = setup('tcp');
    sim.link.loseNext = true;
    tcp(sim, 'A').connect();
    sim.clock.runUntilIdle();
    expect(tcp(sim, 'A').state).toBe('ESTABLISHED');
    expect(tcp(sim, 'B').state).toBe('ESTABLISHED');
  });

  it('descarta segmento corrompido e o retransmite', () => {
    const { sim, delivered } = setup('tcp');
    tcp(sim, 'A').connect();
    sim.clock.runUntilIdle();
    sim.link.corruptNext = true;
    sim.endpoints.A.sendMessage('abc');
    sim.clock.runUntilIdle();
    expect(delivered.B).toBe('abc\n');
  });

  it('reordena segmentos com jitter e perda aleatória', () => {
    const { sim, delivered } = setup('tcp');
    sim.tcpOptions.window = 4;
    sim.link.settings.jitter = 0.5;
    sim.link.settings.lossRate = 0.2;
    tcp(sim, 'A').connect();
    sim.clock.runUntilIdle();
    const msg = 'Uma mensagem bem comprida para virar vários segmentos!';
    sim.endpoints.A.sendMessage(msg);
    sim.clock.runUntilIdle();
    expect(delivered.B).toBe(msg + '\n');
  });

  it('encerra a conexão com FIN/ACK e volta a escutar', () => {
    const { sim, sent } = setup('tcp');
    tcp(sim, 'A').connect();
    sim.clock.runUntilIdle();
    tcp(sim, 'A').close();
    sim.clock.runUntilIdle();
    expect(sent.filter((p) => p.kind === 'fin')).toHaveLength(2);
    expect(tcp(sim, 'A').state).toBe('LISTEN');
    expect(tcp(sim, 'B').state).toBe('LISTEN');
  });

  it('encerra mesmo quando o último ACK se perde', () => {
    const { sim } = setup('tcp');
    tcp(sim, 'A').connect();
    sim.clock.runUntilIdle();
    tcp(sim, 'A').close();
    // Perde o ACK final de A (4º pacote do encerramento) quando ele for enviado.
    let count = 0;
    sim.bus.on('packet:sent', () => {
      count++;
      if (count === 3) sim.link.loseNext = true;
    });
    sim.clock.runUntilIdle();
    expect(tcp(sim, 'A').state).toBe('LISTEN');
    expect(tcp(sim, 'B').state).toBe('LISTEN');
  });
});

describe('UDP', () => {
  it('envia sem handshake e sem ACK', () => {
    const { sim, sent, delivered } = setup('udp');
    sim.endpoints.A.sendMessage('olá');
    sim.clock.runUntilIdle();
    expect(sent).toHaveLength(1);
    expect(delivered.B).toBe('olá\n');
  });

  it('perde a mensagem para sempre se o datagrama se perder', () => {
    const { sim, sent, delivered } = setup('udp');
    sim.link.loseNext = true;
    sim.endpoints.A.sendMessage('sumiu');
    sim.clock.runUntilIdle();
    expect(sent).toHaveLength(1);
    expect(delivered.B).toBe('');
  });
});

describe('Trabalho 1', () => {
  it('calcula paridade XOR', () => {
    const f = { marca: MARCA, tamanho: 2, seq: 1, tipo: 2, dados: 'oi' };
    expect(calcParidade(f)).toBe((99 ^ 2 ^ 0x12 ^ 0x6f ^ 0x69) & 0xff);
  });

  it('usa pare-e-espere e entrega a mensagem', () => {
    const { sim, delivered } = setup('t1');
    sim.endpoints.A.sendMessage('mensagem de teste');
    sim.clock.runUntilIdle();
    expect(delivered.B).toBe('mensagem de teste\n');
  });

  it('responde NACK a quadro corrompido e recebe reenvio', () => {
    const { sim, sent, delivered } = setup('t1');
    sim.link.corruptNext = true;
    sim.endpoints.A.sendMessage('oi');
    sim.clock.runUntilIdle();
    expect(sent.some((p) => p.kind === 'nack')).toBe(true);
    expect(delivered.B).toBe('oi\n');
  });

  it('executa ls remoto', () => {
    const { sim, delivered } = setup('t1');
    sim.endpoints.A.sendMessage('ls');
    sim.clock.runUntilIdle();
    expect(delivered.A).toContain('trabalho1.tar.gz');
  });
});

describe('checksum', () => {
  it('segue a RFC 1071', () => {
    // Exemplo clássico: soma de 0x0001 e 0xf203... resulta no complemento.
    expect(internetChecksum([0x4500, 0x0073, 0x0000, 0x4000, 0x4011, 0x0000, 0xc0a8, 0x0001, 0xc0a8, 0x00c7], new Uint8Array())).toBe(0xb861);
  });
});
