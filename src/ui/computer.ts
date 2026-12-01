/**
 * Painel de um computador virtual: monitor com a tela do chat, campo para digitar,
 * botões de conexão (TCP) e o quadro de variáveis internas do protocolo.
 *
 * @module ui/computer
 */

import type { Simulator } from '../core/simulator';
import type { HostId, ProtocolId } from '../core/types';
import { otherHost } from '../core/types';
import { HOSTS } from '../protocols/common';
import { h, setText } from './dom';

/** Mensagens prontas para clicar, por protocolo. */
const QUICK: Record<ProtocolId, string[]> = {
  tcp: ['Olá!', 'Tudo bem por aí?', 'Esta mensagem é longa e vira vários segmentos TCP.'],
  udp: ['Olá!', 'Mensagem 1', 'Mensagem 2', 'Mensagem 3'],
  custom: ['ls', 'lls', 'cd /home', 'Olá, PC vizinho!', 'get arquivo'],
};

export class ComputerPanel {
  readonly el: HTMLElement;
  private screen: HTMLDivElement;
  private partial: HTMLDivElement | null = null;
  private input: HTMLInputElement;
  private sendBtn: HTMLButtonElement;
  private connectBtn: HTMLButtonElement;
  private closeBtn: HTMLButtonElement;
  private badge: HTMLSpanElement;
  private hint: HTMLDivElement;
  private vars: HTMLDListElement;
  private quick: HTMLDivElement;
  private connRow: HTMLDivElement;
  private varCells: { dt: HTMLElement; dd: HTMLElement }[] = [];

  constructor(
    private sim: Simulator,
    readonly host: HostId,
  ) {
    const a = HOSTS[host];
    this.badge = h('span', { class: 'state-badge' }, '—');
    this.screen = h('div', { class: 'screen', 'aria-live': 'polite' });
    this.input = h('input', {
      type: 'text',
      maxlength: 120,
      placeholder: 'Digite uma mensagem…',
      'aria-label': `Mensagem do ${a.name}`,
    });
    this.sendBtn = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Enviar');
    const form = h('form', { class: 'composer' }, this.input, this.sendBtn);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.send(this.input.value);
    });

    this.connectBtn = h('button', { type: 'button', class: 'btn btn-connect', onclick: () => this.endpoint.connect?.() }, 'Conectar');
    this.closeBtn = h('button', { type: 'button', class: 'btn btn-close', onclick: () => this.endpoint.close?.() }, 'Encerrar');
    this.connRow = h('div', { class: 'conn-row' }, this.connectBtn, this.closeBtn);
    this.hint = h('div', { class: 'send-hint' });
    this.quick = h('div', { class: 'quick' });
    this.vars = h('dl', { class: 'vars' });

    this.el = h(
      'section',
      { class: `pc pc-${host}`, 'aria-label': a.name },
      h(
        'header',
        { class: 'pc-head' },
        h('div', { class: 'pc-icon', 'aria-hidden': 'true' }, host),
        h(
          'div',
          { class: 'pc-id' },
          h('h2', {}, a.name),
          h('div', { class: 'pc-addr' }, `IP ${a.ip} · porta ${a.port}`),
          h('div', { class: 'pc-addr mac' }, `MAC ${a.mac}`),
        ),
        this.badge,
      ),
      h('div', { class: 'monitor' }, this.screen, h('div', { class: 'monitor-stand' })),
      this.connRow,
      form,
      this.hint,
      this.quick,
      h('details', { class: 'vars-box', open: true }, h('summary', {}, 'Variáveis do protocolo'), this.vars),
    );

    const bus = sim.bus;
    bus.on('app:sent', ({ host: hh, text, note }) => {
      if (hh === host) this.line('me', `você › ${text}`, note);
    });
    bus.on('app:deliver', ({ host: hh, from, text }) => {
      if (hh === host) this.stream(from, text);
    });
    bus.on('app:system', ({ host: hh, text }) => {
      if (hh === host) this.line('sys', text);
    });

    this.reset();
  }

  private get endpoint() {
    return this.sim.endpoints[this.host];
  }

  /** Limpa a tela e ajusta os botões ao protocolo atual. */
  reset(): void {
    this.screen.replaceChildren();
    this.partial = null;
    const p = this.sim.protocol;
    this.connRow.hidden = p !== 'tcp';
    this.input.placeholder = p === 'custom' ? 'Mensagem ou comando (ls, cd, lls)…' : 'Digite uma mensagem…';
    this.quick.replaceChildren(
      ...QUICK[p].map((q) => h('button', { type: 'button', class: 'chip', onclick: () => this.send(q) }, q)),
    );
    this.line('sys', this.welcome(p));
    this.vars.replaceChildren();
    this.varCells = [];
  }

  private welcome(p: ProtocolId): string {
    if (p === 'tcp') return 'TCP pronto. Aguardando conexões (LISTEN).';
    if (p === 'udp') return 'UDP pronto. Pode enviar quando quiser.';
    return `Protocolo personalizado "${this.sim.customSpec.name}": raw socket aberto em eth0 (modo promíscuo).`;
  }

  private send(text: string): void {
    const t = text.trim();
    if (!t) return;
    if (!this.endpoint.status().canSend) {
      this.flashHint();
      return;
    }
    this.endpoint.sendMessage(t);
    this.input.value = '';
  }

  private flashHint(): void {
    this.hint.classList.remove('flash');
    void this.hint.offsetWidth;
    this.hint.classList.add('flash');
  }

  /** Adiciona uma linha completa à tela. */
  private line(kind: 'me' | 'sys' | 'in', text: string, note?: string): void {
    const el = h('div', { class: `ln ln-${kind}` }, text, note ? h('span', { class: 'ln-note' }, note) : null);
    if (this.partial) this.screen.insertBefore(el, this.partial);
    else this.screen.append(el);
    this.scroll();
  }

  /**
   * Recebe bytes da camada de transporte. No TCP eles chegam aos pedaços
   * (é um fluxo de bytes!): a linha só se completa quando chega o "\n".
   */
  private stream(from: HostId, text: string): void {
    const name = HOSTS[from].name;
    for (const part of text.split(/(\n)/)) {
      if (part === '') continue;
      if (part === '\n') {
        if (this.partial) {
          this.partial.classList.remove('partial');
          this.partial = null;
        } else {
          this.line('in', `${name} › `);
        }
        continue;
      }
      if (!this.partial) {
        this.partial = h('div', { class: 'ln ln-in partial' }, h('span', {}, `${name} › `), h('span', { class: 'ln-body' }));
        this.screen.append(this.partial);
      }
      const body = this.partial.querySelector('.ln-body')!;
      const chunk = h('span', { class: 'chunk' }, part);
      body.append(chunk);
    }
    this.scroll();
  }

  private scroll(): void {
    this.screen.scrollTop = this.screen.scrollHeight;
  }

  /** Atualiza estado, botões e variáveis (chamado a cada quadro). */
  update(): void {
    const st = this.endpoint.status();
    setText(this.badge, st.state);
    this.badge.className = `state-badge tone-${st.tone}`;
    this.badge.title = st.stateHelp;

    const peer = this.sim.endpoints[otherHost(this.host)].status();
    // Evita abertura simultânea: só conecta se o outro lado está escutando.
    this.connectBtn.disabled = !st.canConnect || !peer.canConnect;
    this.closeBtn.disabled = !st.canClose;
    this.input.disabled = !st.canSend;
    this.sendBtn.disabled = !st.canSend;
    for (const b of this.quick.querySelectorAll('button')) (b as HTMLButtonElement).disabled = !st.canSend;
    setText(this.hint, st.canSend ? '' : (st.sendHint ?? ''));

    if (this.varCells.length !== st.lines.length) {
      this.vars.replaceChildren();
      this.varCells = st.lines.map(() => {
        const dt = h('dt');
        const dd = h('dd');
        this.vars.append(dt, dd);
        return { dt, dd };
      });
    }
    st.lines.forEach((l, i) => {
      const c = this.varCells[i];
      setText(c.dt, l.label);
      if (c.dd.textContent !== l.value) {
        c.dd.textContent = l.value;
        // Destaca o valor que mudou (exceto contadores de tempo, que mudam sempre).
        if (!/^(Timer|Temporizador)/.test(l.label)) {
          c.dd.classList.remove('changed');
          void c.dd.offsetWidth;
          c.dd.classList.add('changed');
        }
      }
      c.dt.title = l.help;
      c.dd.title = l.help;
    });
  }
}
