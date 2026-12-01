/**
 * Diagrama de sequência (diagrama de "escada"): o tempo corre de cima para baixo
 * e cada pacote é uma seta inclinada de um computador para o outro.
 *
 * É a forma clássica de representar protocolos nos livros de redes — ver a
 * animação e o diagrama lado a lado ajuda a ligar as duas representações.
 *
 * @module ui/sequence
 */

import type { Simulator } from '../core/simulator';
import type { HostId } from '../core/types';
import { h, s } from './dom';
import type { PacketRecord, PacketTracker } from './tracker';

const W = 520;
const XA = 105;
const XB = W - 105;
const X: Record<HostId, number> = { A: XA, B: XB };
const TOP = 40;
/** Pixels por milissegundo de tempo ativo. */
const PX_PER_MS = 0.032;

interface Arrow {
  g: SVGGElement;
  line: SVGLineElement;
  text: SVGTextElement;
  x: SVGTextElement;
}

export class SequenceDiagram {
  readonly el: HTMLElement;
  private scroller: HTMLDivElement;
  private svg: SVGSVGElement;
  private arrows = new Map<number, Arrow>();
  private marksLayer: SVGGElement;
  private arrowLayer: SVGGElement;
  private lifelines: SVGLineElement[] = [];
  private drawnMarks = 0;
  private height = 200;
  private stickToBottom = true;

  constructor(
    private sim: Simulator,
    private tracker: PacketTracker,
  ) {
    this.svg = s('svg', { viewBox: `0 0 ${W} ${this.height}`, class: 'seq-svg' });
    this.marksLayer = s('g');
    this.arrowLayer = s('g');
    this.scroller = h('div', { class: 'seq-scroll' }, this.svg);
    this.scroller.addEventListener('scroll', () => {
      const sc = this.scroller;
      this.stickToBottom = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 30;
    });
    this.el = h('div', { class: 'seq' }, this.scroller);
    this.reset();
  }

  reset(): void {
    this.arrows.clear();
    this.drawnMarks = 0;
    this.height = 200;
    this.svg.replaceChildren();
    this.lifelines = (['A', 'B'] as HostId[]).map((hh) =>
      s('line', { x1: X[hh], y1: TOP - 6, x2: X[hh], y2: this.height, class: `lifeline host-${hh}` }),
    );
    this.svg.append(
      s('rect', { x: XA - 42, y: 6, width: 84, height: 24, rx: 12, class: 'seq-head host-A' }),
      s('text', { x: XA, y: 22, class: 'seq-head-text' }, 'PC A'),
      s('rect', { x: XB - 42, y: 6, width: 84, height: 24, rx: 12, class: 'seq-head host-B' }),
      s('text', { x: XB, y: 22, class: 'seq-head-text' }, 'PC B'),
      ...this.lifelines,
      this.marksLayer,
      this.arrowLayer,
    );
    this.marksLayer.replaceChildren();
    this.arrowLayer.replaceChildren();
    this.resize(200);
  }

  private y(active: number): number {
    return TOP + active * PX_PER_MS;
  }

  private resize(hgt: number): void {
    this.height = hgt;
    this.svg.setAttribute('viewBox', `0 0 ${W} ${hgt}`);
    this.svg.style.aspectRatio = `${W} / ${hgt}`;
    for (const l of this.lifelines) l.setAttribute('y2', String(hgt));
  }

  /** Chamado a cada quadro de animação. */
  render(): void {
    const now = this.sim.clock.now;
    const nowActive = this.sim.clock.activeTime;

    for (const r of this.tracker.records.values()) {
      let a = this.arrows.get(r.packet.id);
      if (!a) {
        a = this.createArrow(r);
        this.arrows.set(r.packet.id, a);
      }
      this.updateArrow(a, r, now);
    }

    // Marcadores de estado (ESTABLISHED, FIN_WAIT_1, timeout...)
    const marks = this.tracker.marks;
    for (; this.drawnMarks < marks.length; this.drawnMarks++) {
      const m = marks[this.drawnMarks];
      const y = this.y(m.active);
      const right = m.host === 'B';
      const x = right ? XB + 8 : XA - 8;
      this.marksLayer.append(
        s('circle', { cx: X[m.host], cy: y, r: 3.5, class: `mark-dot mark-${m.kind}` }),
        s('text', { x, y: y + 4, class: `mark-text mark-${m.kind}`, 'text-anchor': right ? 'start' : 'end' }, m.text),
      );
    }

    const needed = Math.max(200, this.y(nowActive) + 60);
    if (needed > this.height + 1) {
      this.resize(Math.ceil(needed / 100) * 100);
    }
    if (this.stickToBottom) this.scroller.scrollTop = this.scroller.scrollHeight;
  }

  private createArrow(r: PacketRecord): Arrow {
    const p = r.packet;
    const line = s('line', { class: 'arrow-line', 'marker-end': '' });
    const text = s('text', { class: 'arrow-text' }, p.label);
    const x = s('text', { class: 'arrow-x' }, 'X');
    const hit = s('line', { class: 'arrow-hit' });
    const g = s('g', { class: `arrow kind-${p.kind} ${p.retransmission ? 'retx' : ''}` }, hit, line, text, x, s('title', {}, p.explanation));
    g.addEventListener('click', () => this.tracker.select(p.id));
    this.arrowLayer.append(g);
    return { g, line, text, x };
  }

  private updateArrow(a: Arrow, r: PacketRecord, now: number): void {
    const p = r.packet;
    const total = r.arriveTime - r.sendTime;
    let t = Math.min(1, Math.max(0, (now - r.sendTime) / total));
    if (r.lossPoint !== null) t = Math.min(t, r.lossPoint);
    const x1 = X[p.from];
    const y1 = this.y(r.sendActive);
    const x2full = X[p.to];
    const y2full = this.y(r.sendActive + total);
    const x2 = x1 + (x2full - x1) * t;
    const y2 = y1 + (y2full - y1) * t;

    for (const el of a.g.querySelectorAll('line')) {
      el.setAttribute('x1', String(x1));
      el.setAttribute('y1', String(y1));
      el.setAttribute('x2', x2.toFixed(1));
      el.setAttribute('y2', y2.toFixed(1));
    }
    const done = r.status !== 'transit';
    a.line.setAttribute('marker-end', done && r.status !== 'lost' ? `url(#arrowhead)` : '');

    // Rótulo no meio da seta completa, inclinado na mesma direção.
    const mx = (x1 + x2full) / 2;
    const my = (y1 + y2full) / 2;
    const angle = (Math.atan2(y2full - y1, x2full - x1) * 180) / Math.PI;
    const upright = angle > 90 || angle < -90 ? angle + 180 : angle;
    a.text.setAttribute('transform', `translate(${mx},${my - 5}) rotate(${upright})`);
    a.text.style.opacity = t > 0.15 ? '1' : '0';

    const lost = r.status === 'lost';
    a.x.setAttribute('x', x2.toFixed(1));
    a.x.setAttribute('y', (y2 + 5).toFixed(1));
    a.x.style.display = lost ? '' : 'none';
    a.g.classList.toggle('lost', lost);
    a.g.classList.toggle('discarded', r.status === 'discarded');
    a.g.classList.toggle('selected', this.tracker.selectedId === p.id);
  }

  /** Define a ponta de seta (chamado uma vez pelo `main`). */
  static defs(): SVGSVGElement {
    return s(
      'svg',
      { width: 0, height: 0, style: 'position:absolute' , 'aria-hidden': 'true' },
      s(
        'defs',
        {},
        s(
          'marker',
          { id: 'arrowhead', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
          s('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'context-stroke' }),
        ),
      ),
    );
  }
}
