import { describe, expect, it } from 'vitest';
import { Simulator } from '../src/core/simulator';
import type { Packet } from '../src/core/types';
import type { TcpEndpoint } from '../src/protocols/tcp';
import { computeCheck, decodeFrame, encodeFrame, PRESETS, validateSpec, type ProtocolSpec } from '../src/protocols/customSpec';
import { internetChecksum } from '../src/protocols/common';

/** Cria um simulador determinístico e registra tudo o que acontece. */
function setup(protocol: 'tcp' | 'udp' | 'custom', spec?: ProtocolSpec) {
  const sim = new Simulator('tcp');
  if (spec) sim.customSpec = spec;
  sim.setProtocol(protocol);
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

const preset = (id: string) => PRESETS.find((p) => p.id === id)!.make();

describe('Protocolo personalizado', () => {
  it('o modelo do Trabalho 1 é válido e codifica/decodifica um quadro', () => {
    const spec = preset('trabalho1');
    expect(validateSpec(spec).ok).toBe(true);
    const seq = spec.fields.find((f) => f.kind === 'sequencia')!;
    const tipo = spec.fields.find((f) => f.kind === 'tipo')!;
    const { bytes } = encodeFrame(spec, { [seq.id]: 1, [tipo.id]: 2 }, new TextEncoder().encode('oi'));
    // marca 99, tamanho 2, seq/tipo 0x12, "o", "i", paridade XOR
    expect([...bytes]).toEqual([99, 2, 0x12, 0x6f, 0x69, 99 ^ 2 ^ 0x12 ^ 0x6f ^ 0x69]);
    const d = decodeFrame(spec, bytes);
    expect(d.checkOk).toBe(true);
    expect(new TextDecoder().decode(d.data)).toBe('oi');
  });

  it('explica erros de formato', () => {
    const spec = preset('trabalho1');
    spec.fields.find((f) => f.kind === 'sequencia')!.bits = 3; // cabeçalho deixa de ser múltiplo de 8
    spec.fields.find((f) => f.kind === 'tamanho')!.bits = 2; // não cabe 12 bytes
    spec.fields = spec.fields.filter((f) => f.kind !== 'dados');
    const r = validateSpec(spec);
    expect(r.ok).toBe(false);
    const msgs = r.issues.filter((i) => i.severity === 'erro').map((i) => i.message).join(' | ');
    expect(msgs).toMatch(/múltiplo de 8/);
    expect(msgs).toMatch(/Tamanho/);
    expect(msgs).toMatch(/Dados/);
  });

  it('exige campo Tipo para confirmação', () => {
    const spec = preset('minimo');
    spec.reliable = true;
    expect(validateSpec(spec).ok).toBe(false);
  });

  it('usa pare-e-espere e entrega a mensagem', () => {
    const { sim, delivered } = setup('custom');
    sim.endpoints.A.sendMessage('mensagem de teste');
    sim.clock.runUntilIdle();
    expect(delivered.B).toBe('mensagem de teste\n');
  });

  it('responde NACK a quadro corrompido e recebe reenvio', () => {
    const { sim, sent, delivered } = setup('custom');
    sim.link.corruptNext = true;
    sim.endpoints.A.sendMessage('oi');
    sim.clock.runUntilIdle();
    expect(sent.some((p) => p.kind === 'nack') || sent.some((p) => p.retransmission)).toBe(true);
    expect(delivered.B).toBe('oi\n');
  });

  it('executa ls remoto', () => {
    const { sim, delivered } = setup('custom');
    sim.endpoints.A.sendMessage('ls');
    sim.clock.runUntilIdle();
    expect(delivered.A).toContain('trabalho1.tar.gz');
  });

  it('sem verificação, a corrupção chega à aplicação', () => {
    const { sim, delivered } = setup('custom', preset('minimo'));
    sim.link.corruptNext = true;
    sim.endpoints.A.sendMessage('abc');
    sim.clock.runUntilIdle();
    expect(delivered.B).not.toBe('abc\n');
    expect(delivered.B.length).toBeGreaterThan(0);
  });

  it('sem sequência, a perda de um ACK duplica os dados', () => {
    const spec = preset('trabalho1');
    spec.fields = spec.fields.filter((f) => f.kind !== 'sequencia');
    spec.fields.find((f) => f.kind === 'tipo')!.bits = 8;
    expect(validateSpec(spec).ok).toBe(true);
    const { sim, delivered } = setup('custom', spec);
    let n = 0;
    sim.bus.on('packet:sent', () => {
      n++;
      if (n === 1) sim.link.loseNext = true; // perde o 2º pacote: o ACK do 1º quadro
    });
    sim.endpoints.A.sendMessage('oi');
    sim.clock.runUntilIdle();
    expect(delivered.B).toBe('oioi\n');
  });

  it('funciona com endereços e checksum por soma', () => {
    const { sim, delivered } = setup('custom', preset('enderecos'));
    sim.link.settings.lossRate = 0.2;
    sim.endpoints.B.sendMessage('Olá, PC A! Mensagem com acentuação.');
    sim.clock.runUntilIdle();
    expect(delivered.A).toBe('Olá, PC A! Mensagem com acentuação.\n');
  });

  it('soma de 4 bits não detecta troca no bit mais alto de um byte', () => {
    const data = new Uint8Array([0x10, 0x20]);
    const flipped = new Uint8Array([0x90, 0x20]);
    expect(computeCheck(data, 'soma', 4)).toBe(computeCheck(flipped, 'soma', 4));
  });
});

describe('checksum', () => {
  it('segue a RFC 1071', () => {
    // Exemplo clássico: soma de 0x0001 e 0xf203... resulta no complemento.
    expect(internetChecksum([0x4500, 0x0073, 0x0000, 0x4000, 0x4011, 0x0000, 0xc0a8, 0x0001, 0xc0a8, 0x00c7], new Uint8Array())).toBe(0xb861);
  });
});
