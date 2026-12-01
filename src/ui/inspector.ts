/**
 * Inspetor de pacotes: mostra o pacote selecionado como caixas aninhadas
 * (Ethernet ⊃ IP ⊃ TCP/UDP ⊃ Dados), deixando o **encapsulamento** visível,
 * com todos os campos de cada cabeçalho e uma explicação de cada um.
 *
 * @module ui/inspector
 */

import type { Packet, PacketLayer } from '../core/types';
import { byteLength } from '../protocols/common';
import { h } from './dom';
import type { PacketTracker } from './tracker';

/** Tamanho, em bytes, de cada cabeçalho (para a barra de proporções). */
const HEADER_BYTES: Record<string, number> = { TCP: 20, UDP: 8, IP: 20, ETH: 14, T1: 3 };

const STATUS: Record<string, string> = {
  transit: '🚚 em trânsito',
  lost: '✖ perdido no caminho',
  delivered: '✔ entregue',
  discarded: '🗑 descartado pelo destino',
};

export class Inspector {
  readonly el: HTMLElement;
  private body: HTMLDivElement;
  private lastKey = '';

  constructor(private tracker: PacketTracker) {
    this.body = h('div', { class: 'insp-body' });
    this.el = h('div', { class: 'inspector' }, this.body);
    tracker.onChange(() => this.render());
    this.render();
  }

  render(): void {
    const r = this.tracker.selected;
    const key = r ? `${r.packet.id}-${r.status}` : 'none';
    if (key === this.lastKey) return;
    this.lastKey = key;

    if (!r) {
      this.body.replaceChildren(
        h('p', { class: 'muted' }, 'Nenhum pacote ainda. Quando um pacote for enviado, seus cabeçalhos aparecerão aqui. Clique em qualquer pacote (na animação ou no diagrama) para inspecioná-lo.'),
      );
      return;
    }
    const p = r.packet;
    const from = p.from === 'A' ? 'PC A' : 'PC B';
    const to = p.to === 'A' ? 'PC A' : 'PC B';

    this.body.replaceChildren(
      h(
        'div',
        { class: `insp-title kind-${p.kind}` },
        h('span', { class: 'insp-dot' }),
        h('strong', {}, `#${p.id} ${p.label}`),
        h('span', { class: `insp-status status-${r.status}` }, STATUS[r.status] + (r.discardReason ? ` (${r.discardReason})` : '')),
      ),
      h('div', { class: 'insp-route' }, `${from} → ${to}`, p.corrupted ? h('span', { class: 'tag tag-bad' }, '⚡ corrompido') : null, p.retransmission ? h('span', { class: 'tag' }, '↻ retransmissão') : null),
      h('p', { class: 'insp-expl' }, p.explanation),
      this.sizeBar(p),
      this.nested(p),
      this.tracker.follow
        ? h('p', { class: 'muted small' }, 'Acompanhando o pacote mais recente. Clique em um pacote para fixá-lo.')
        : h('button', { class: 'btn btn-small', type: 'button', onclick: () => this.tracker.select(null) }, '↺ Voltar a acompanhar o mais recente'),
    );
  }

  /** Barra horizontal mostrando quantos bytes cada parte ocupa. */
  private sizeBar(p: Packet): HTMLElement {
    const dataBytes = byteLength(p.payload);
    const parts = [...p.layers].reverse().map((l) => ({ cls: `hdr-${l.layer}`, label: l.short, bytes: HEADER_BYTES[l.short] ?? 4 }));
    parts.push({ cls: 'payload', label: 'Dados', bytes: dataBytes });
    if (p.layers.some((l) => l.short === 'ETH')) parts.push({ cls: 'hdr-enlace', label: 'FCS', bytes: 4 });
    if (p.layers.some((l) => l.short === 'T1')) parts.push({ cls: 'hdr-enlace', label: 'Par.', bytes: 1 });
    const total = parts.reduce((a, b) => a + b.bytes, 0);
    return h(
      'div',
      { class: 'sizebar-wrap' },
      h(
        'div',
        { class: 'sizebar' },
        ...parts.map((x) =>
          h(
            'div',
            { class: `sb ${x.cls}`, style: `flex:${Math.max(x.bytes, 2)}`, title: `${x.label}: ${x.bytes} bytes` },
            h('span', {}, `${x.label} ${x.bytes}B`),
          ),
        ),
      ),
      h('div', { class: 'muted small' }, `Total no cabo: ${total} bytes, sendo ${dataBytes} de dados da aplicação (${total ? Math.round((dataBytes / total) * 100) : 0}% de “carga útil”).`),
    );
  }

  /** Caixas aninhadas: a mais externa é o enlace, a mais interna são os dados. */
  private nested(p: Packet): HTMLElement {
    let inner: HTMLElement = h(
      'div',
      { class: 'box box-app' },
      h('div', { class: 'box-head' }, h('span', { class: 'box-layer' }, 'Aplicação'), h('strong', {}, 'Dados')),
      h('code', { class: 'payload-code' }, p.payload ? JSON.stringify(p.payload) : '(sem dados — só cabeçalhos de controle)'),
    );
    for (const layer of p.layers) inner = this.box(layer, inner);
    return inner;
  }

  private box(layer: PacketLayer, child: HTMLElement): HTMLElement {
    const names: Record<string, string> = { transporte: 'Transporte', rede: 'Rede', enlace: 'Enlace' };
    return h(
      'details',
      { class: `box box-${layer.layer}`, open: true },
      h('summary', { class: 'box-head' }, h('span', { class: 'box-layer' }, names[layer.layer]), h('strong', {}, layer.name)),
      h(
        'dl',
        { class: 'fields' },
        ...layer.fields.flatMap((f) => [
          h('dt', { title: f.help, class: f.highlight ? 'hl' : '' }, f.name, f.bits ? h('small', {}, ` ${f.bits}b`) : null),
          h('dd', { title: f.help, class: f.highlight ? 'hl' : '' }, f.value, h('span', { class: 'field-help' }, f.help)),
        ]),
      ),
      child,
    );
  }
}
