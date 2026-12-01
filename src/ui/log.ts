/**
 * Painel "O que está acontecendo?": narra, em português simples, cada passo
 * dos protocolos — por que um pacote foi enviado, o que mudou de estado, etc.
 *
 * @module ui/log
 */

import type { Simulator } from '../core/simulator';
import { h } from './dom';

const MAX_ENTRIES = 300;

export class LogPanel {
  readonly el: HTMLElement;
  private list: HTMLOListElement;
  private showStates = true;

  constructor(sim: Simulator) {
    this.list = h('ol', { class: 'log-list', 'aria-live': 'polite' });
    const toggle = h('input', { type: 'checkbox', checked: true });
    toggle.addEventListener('change', () => {
      this.showStates = toggle.checked;
      this.el.classList.toggle('hide-states', !this.showStates);
    });
    this.el = h(
      'div',
      { class: 'log' },
      h('label', { class: 'log-opt' }, toggle, ' mostrar mudanças de estado'),
      this.list,
    );

    sim.bus.on('log', (e) => {
      const who = e.host ? h('span', { class: `who host-${e.host}` }, `PC ${e.host}`) : null;
      const li = h(
        'li',
        { class: `lv-${e.level}` },
        h('span', { class: 'time' }, `${(e.time / 1000).toFixed(1)}s`),
        who,
        h('span', { class: 'msg' }, e.text),
      );
      this.list.append(li);
      while (this.list.children.length > MAX_ENTRIES) this.list.firstElementChild?.remove();
      this.list.scrollTop = this.list.scrollHeight;
    });
  }

  clear(): void {
    this.list.replaceChildren();
  }
}
