/**
 * O "palco": desenha as pilhas de camadas dos dois computadores, o cabo entre eles
 * e anima cada pacote descendo a pilha (encapsulamento), atravessando o cabo e
 * subindo a pilha do destino (desencapsulamento).
 *
 * Trajeto de um pacote (fração `p` do tempo total de trânsito):
 *
 * ```
 *  p = 0 ─ 0,22  desce a pilha do remetente   (ganha cabeçalhos: TCP → IP → ETH)
 *  p = 0,22─0,78 atravessa o cabo             (camada física)
 *  p = 0,78─1    sobe a pilha do destinatário (perde cabeçalhos: ETH → IP → TCP)
 * ```
 *
 * @module ui/stage
 */

import type { Simulator } from '../core/simulator';
import type { HostId, LayerId, ProtocolId } from '../core/types';
import { h, s, clamp } from './dom';
import type { PacketRecord, PacketTracker } from './tracker';

const W = 760;
const H = 400;
const STACK_W = 200;
const STACK_X: Record<HostId, number> = { A: 16, B: W - 16 - STACK_W };
const CX: Record<HostId, number> = { A: STACK_X.A + STACK_W / 2, B: STACK_X.B + STACK_W / 2 };
const ROW_H = 58;
const ROW_GAP = 10;
const TOP = 26;

type Row = LayerId | 'fisica';
const ROWS: Row[] = ['aplicacao', 'transporte', 'rede', 'enlace', 'fisica'];
const rowTop = (r: Row) => TOP + ROWS.indexOf(r) * (ROW_H + ROW_GAP);
const rowMid = (r: Row) => rowTop(r) + ROW_H / 2;
/** Altura das faixas do cabo: A→B passa por cima, B→A por baixo. */
const LANE: Record<HostId, number> = { A: rowMid('fisica') - 13, B: rowMid('fisica') + 13 };

const DOWN_END = 0.22;
const UP_START = 0.78;

/** Nome e protocolo de cada camada, por protocolo escolhido. */
const LAYER_INFO: Record<ProtocolId, Record<Row, [string, string, boolean]>> = {
  tcp: {
    aplicacao: ['Aplicação', 'Chat (mensagens)', true],
    transporte: ['Transporte', 'TCP · portas, SEQ/ACK', true],
    rede: ['Rede', 'IPv4 · endereços IP', true],
    enlace: ['Enlace', 'Ethernet · endereços MAC', true],
    fisica: ['Física', 'placa de rede → cabo', true],
  },
  udp: {
    aplicacao: ['Aplicação', 'Chat (mensagens)', true],
    transporte: ['Transporte', 'UDP · só portas', true],
    rede: ['Rede', 'IPv4 · endereços IP', true],
    enlace: ['Enlace', 'Ethernet · endereços MAC', true],
    fisica: ['Física', 'placa de rede → cabo', true],
  },
  custom: {
    aplicacao: ['Aplicação', 'Chat e comandos (ls, cd…)', true],
    transporte: ['Transporte', 'não usado', false],
    rede: ['Rede', 'não usado', false],
    enlace: ['Enlace', 'Protocolo personalizado', true],
    fisica: ['Física', 'raw socket · eth0', true],
  },
};

interface Sprite {
  g: SVGGElement;
  body: SVGGElement;
  label: SVGTextElement;
  lastHeaders: number;
  removed: boolean;
}

export class Stage {
  readonly el: HTMLElement;
  private svg: SVGSVGElement;
  private layerRows = new Map<string, SVGGElement>();
  private packetLayer: SVGGElement;
  private sprites = new Map<number, Sprite>();
  private callout: HTMLDivElement;
  private calloutTitle: HTMLDivElement;
  private calloutText: HTMLDivElement;

  constructor(
    private sim: Simulator,
    private tracker: PacketTracker,
  ) {
    this.svg = s('svg', {
      viewBox: `0 0 ${W} ${H}`,
      class: 'stage-svg',
      role: 'img',
      'aria-label': 'Animação dos pacotes descendo e subindo as camadas e atravessando o cabo',
    });
    this.packetLayer = s('g', { class: 'packets' });

    this.callout = h('div', { class: 'callout' });
    this.calloutTitle = h('div', { class: 'callout-title' }, 'Pronto para começar');
    this.calloutText = h('div', { class: 'callout-text' });
    this.callout.append(this.calloutTitle, this.calloutText);

    // A caixa de explicação fica logo abaixo da animação.
    this.el = h('div', { class: 'stage' }, this.svg, this.callout);
    this.drawStatic();
    this.svg.append(this.packetLayer);

    tracker.onChange(() => this.updateCallout());
    this.updateCallout();
  }

  /** Redesenha as pilhas quando o protocolo muda e limpa os pacotes. */
  reset(): void {
    for (const sp of this.sprites.values()) sp.g.remove();
    this.sprites.clear();
    this.drawStatic();
    this.svg.append(this.packetLayer);
    this.updateCallout();
  }

  private drawStatic(): void {
    this.svg.replaceChildren();
    this.layerRows.clear();
    const info = LAYER_INFO[this.sim.protocol];

    // Cabo (camada física) ligando as duas placas de rede.
    const cy = rowMid('fisica');
    this.svg.append(
      s('line', { x1: CX.A, y1: cy, x2: CX.B, y2: cy, class: 'cable-shadow' }),
      s('line', { x1: CX.A, y1: cy, x2: CX.B, y2: cy, class: 'cable' }),
      s('line', { x1: CX.A, y1: cy, x2: CX.B, y2: cy, class: 'cable-flow' }),
      s('text', { x: W / 2, y: cy + 58, class: 'cable-label' }, 'meio físico (cabo de par trançado)'),
      s('text', { x: W / 2, y: LANE.A - 18, class: 'lane-label' }, 'PC A → PC B'),
      s('text', { x: W / 2, y: LANE.B + 26, class: 'lane-label' }, 'PC B → PC A'),
    );

    for (const host of ['A', 'B'] as HostId[]) {
      const x = STACK_X[host];
      this.svg.append(
        s('text', { x: CX[host], y: TOP - 4, class: `stack-title host-${host}` }, `pilha de protocolos do PC ${host}`),
      );
      for (const row of ROWS) {
        const [name, sub, used] = info[row];
        const y = rowTop(row);
        const g = s(
          'g',
          { class: `layer-row layer-${row} ${used ? '' : 'unused'}` },
          s('rect', { x, y, width: STACK_W, height: ROW_H, rx: 10, class: 'layer-rect' }),
          s('text', { x: x + 12, y: y + 23, class: 'layer-name' }, name),
          s('text', { x: x + 12, y: y + 42, class: 'layer-sub' }, sub),
          s('text', { x: x + STACK_W - 12, y: y + 23, class: 'layer-num' }, String(5 - ROWS.indexOf(row))),
        );
        if (row === 'fisica') {
          // Desenho da placa de rede.
          g.append(
            s('rect', { x: CX[host] - 18, y: y + ROW_H - 12, width: 36, height: 8, rx: 2, class: 'nic' }),
          );
        }
        this.svg.append(g);
        this.layerRows.set(`${host}-${row}`, g);
      }
    }

  }

  /** Atualiza a caixa central com a explicação do pacote selecionado/mais recente. */
  private updateCallout(): void {
    const r = this.tracker.selected;
    if (!r) {
      const tips: Record<ProtocolId, string> = {
        tcp: 'Clique em “Conectar” em um dos computadores para ver o handshake de três vias (SYN → SYN-ACK → ACK). Depois troque mensagens e experimente perder pacotes.',
        udp: 'Digite uma mensagem e envie. Repare: não há conexão nem confirmação. Aumente a perda e veja mensagens sumirem sem ninguém perceber.',
        custom: 'Protocolo personalizado: quadros direto na placa de rede, no formato que você montou no construtor. Envie uma mensagem ou o comando “ls”.',
      };
      this.calloutTitle.textContent = 'Como usar';
      this.calloutTitle.className = 'callout-title';
      this.calloutText.textContent = tips[this.sim.protocol];
      return;
    }
    const st: Record<string, string> = {
      transit: 'em trânsito',
      lost: 'PERDIDO no caminho',
      delivered: 'entregue',
      discarded: 'DESCARTADO (erro detectado)',
    };
    const from = r.packet.from === 'A' ? 'PC A' : 'PC B';
    const to = r.packet.to === 'A' ? 'PC A' : 'PC B';
    this.calloutTitle.textContent = `${r.packet.label}  ·  ${from} → ${to}  ·  ${st[r.status]}`;
    this.calloutTitle.className = `callout-title kind-${r.packet.kind} status-${r.status}`;
    this.calloutText.textContent = r.packet.explanation;
  }

  /** Chamado a cada quadro de animação. */
  render(): void {
    const now = this.sim.clock.now;
    const active = new Set<string>();

    for (const r of this.tracker.records.values()) {
      const visibleUntil = (r.endTime ?? Infinity) + (r.status === 'lost' ? 1100 : 500);
      let sp = this.sprites.get(r.packet.id);
      if (now > visibleUntil) {
        if (sp && !sp.removed) {
          sp.g.remove();
          sp.removed = true;
        }
        continue;
      }
      if (!sp) {
        sp = this.createSprite(r);
        this.sprites.set(r.packet.id, sp);
      }
      if (sp.removed) continue;
      this.positionSprite(sp, r, now, active);
    }

    for (const [key, g] of this.layerRows) g.classList.toggle('active', active.has(key));
  }

  private createSprite(r: PacketRecord): Sprite {
    const p = r.packet;
    const body = s('g', { class: 'pkt-body' });
    const label = s('text', { class: 'pkt-label', y: p.from === 'A' ? -18 : 32 }, p.label);
    const g = s('g', { class: `pkt kind-${p.kind} ${p.corrupted ? 'corrupted' : ''} ${p.retransmission ? 'retx' : ''}` }, body, label);
    g.addEventListener('click', (e) => {
      e.stopPropagation();
      this.tracker.select(p.id);
    });
    const title = s('title', {}, `${p.label} — clique para inspecionar`);
    g.append(title);
    this.packetLayer.append(g);
    return { g, body, label, lastHeaders: -1, removed: false };
  }

  /** Calcula posição e encapsulamento do pacote no instante `now`. */
  private positionSprite(sp: Sprite, r: PacketRecord, now: number, active: Set<string>): void {
    const p = r.packet;
    const total = r.arriveTime - r.sendTime;
    let t = clamp((now - r.sendTime) / total, 0, 1);
    if (r.status === 'lost' && r.lossPoint !== null) t = Math.min(t, r.lossPoint);

    let x: number;
    let y: number;
    let host: HostId | null = null;
    if (t < DOWN_END) {
      host = p.from;
      x = CX[p.from];
      y = rowMid('aplicacao') + (LANE[p.from] - rowMid('aplicacao')) * (t / DOWN_END);
    } else if (t <= UP_START) {
      const k = (t - DOWN_END) / (UP_START - DOWN_END);
      const eased = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      x = CX[p.from] + (CX[p.to] - CX[p.from]) * eased;
      y = LANE[p.from];
    } else {
      host = p.to;
      x = CX[p.to];
      y = LANE[p.from] + (rowMid('aplicacao') - LANE[p.from]) * ((t - UP_START) / (1 - UP_START));
    }

    // Quais cabeçalhos estão presentes nesta altura? (encapsulamento visual)
    const headers = p.layers.filter((l) => y >= rowTop(l.layer) - 4).length;
    if (headers !== sp.lastHeaders) {
      this.drawBody(sp, r, headers);
      sp.lastHeaders = headers;
    }

    if (host) {
      const row = ROWS.find((rw) => y >= rowTop(rw) - 2 && y <= rowTop(rw) + ROW_H + 2);
      if (row) active.add(`${host}-${row}`);
    } else {
      active.add(`A-fisica`);
      active.add(`B-fisica`);
    }

    sp.g.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`);
    sp.g.classList.toggle('lost', r.status === 'lost' && now >= (r.endTime ?? Infinity));
    sp.g.classList.toggle('arrived', r.status === 'delivered' && now >= r.arriveTime);
    sp.g.classList.toggle('discarded', r.status === 'discarded');
    sp.g.classList.toggle('selected', this.tracker.selectedId === p.id);
  }

  /** Desenha o pacote como blocos coloridos: [ETH][IP][TCP][dados]. */
  private drawBody(sp: Sprite, r: PacketRecord, headerCount: number): void {
    const p = r.packet;
    const visible = p.layers.slice(0, headerCount).reverse(); // mais externo primeiro
    const HW = 30;
    const text = p.inner.length > 12 ? p.inner.slice(0, 11) + '…' : p.inner;
    const payloadW = clamp(text.length * 7 + 16, 38, 100);
    const total = visible.length * HW + payloadW + (visible.some((l) => l.layer === 'enlace') ? 10 : 0);
    let x = -total / 2;
    const parts: SVGElement[] = [];
    for (const l of visible) {
      parts.push(
        s('rect', { x, y: -12, width: HW, height: 24, class: `hdr hdr-${l.layer}` }),
        s('text', { x: x + HW / 2, y: 4, class: 'hdr-text' }, l.short),
      );
      x += HW;
    }
    parts.push(
      s('rect', { x, y: -12, width: payloadW, height: 24, class: 'payload' }),
      s('text', { x: x + payloadW / 2, y: 4, class: 'payload-text' }, text),
    );
    x += payloadW;
    if (visible.some((l) => l.layer === 'enlace')) {
      parts.push(s('rect', { x, y: -12, width: 10, height: 24, class: 'hdr hdr-enlace trailer' }));
    }
    parts.push(s('rect', { x: -total / 2 - 2, y: -14, width: total + 4, height: 28, rx: 5, class: 'pkt-outline' }));
    if (p.corrupted) parts.push(s('text', { x: total / 2 + 4, y: -8, class: 'bolt' }, '!'));
    parts.push(s('text', { x: 0, y: 8, class: 'lost-x' }, 'X'));
    sp.body.replaceChildren(...parts);
  }
}
