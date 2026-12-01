/**
 * Construtor de protocolo: interface para o usuário montar o formato do quadro do
 * protocolo personalizado, com validação ao vivo e feedback didático.
 *
 * @module ui/builder
 */

import type { Simulator } from '../core/simulator';
import {
  cloneSpec,
  FIELD_KINDS,
  type FieldKind,
  type FieldSpec,
  newFieldId,
  PRESETS,
  type ProtocolSpec,
  validateSpec,
} from '../protocols/customSpec';
import { h } from './dom';

export class ProtocolBuilder {
  readonly el: HTMLElement;
  private draft: ProtocolSpec;
  private rows: HTMLDivElement;
  private diagram: HTMLDivElement;
  private feedback: HTMLDivElement;
  private summary: HTMLDivElement;
  private applyBtn: HTMLButtonElement;
  private applied: HTMLSpanElement;
  private nameInput: HTMLInputElement;
  private maxInput: HTMLInputElement;
  private reliableChk: HTMLInputElement;

  /**
   * @param onApply chamado quando o usuário aplica um protocolo válido (a simulação é reiniciada).
   */
  constructor(
    private sim: Simulator,
    private onApply: () => void,
  ) {
    this.draft = cloneSpec(sim.customSpec);

    const preset = h('select', { 'aria-label': 'Modelo' }, ...PRESETS.map((p) => h('option', { value: p.id, title: p.description }, p.label)));
    const loadBtn = h('button', { type: 'button', class: 'btn btn-small', onclick: () => this.load(PRESETS.find((p) => p.id === preset.value)!.make()) }, 'Carregar modelo');

    this.nameInput = h('input', { type: 'text', maxlength: 30, 'aria-label': 'Nome do protocolo' });
    this.nameInput.addEventListener('input', () => {
      this.draft.name = this.nameInput.value;
      this.refresh(false);
    });
    this.maxInput = h('input', { type: 'number', min: 1, max: 255, step: 1, class: 'num', 'aria-label': 'Máximo de dados por quadro' });
    this.maxInput.addEventListener('input', () => {
      this.draft.maxData = Number(this.maxInput.value);
      this.refresh(false);
    });
    this.reliableChk = h('input', { type: 'checkbox' });
    this.reliableChk.addEventListener('change', () => {
      this.draft.reliable = this.reliableChk.checked;
      this.refresh(false);
    });

    const addKind = h(
      'select',
      { 'aria-label': 'Tipo do novo campo' },
      ...(Object.keys(FIELD_KINDS) as FieldKind[]).map((k) => h('option', { value: k }, FIELD_KINDS[k].label)),
    );
    const addBtn = h('button', { type: 'button', class: 'btn btn-small', onclick: () => this.addField(addKind.value as FieldKind) }, 'Adicionar campo');

    this.rows = h('div', { class: 'b-rows' });
    this.diagram = h('div', { class: 'b-diagram', 'aria-label': 'Formato do quadro' });
    this.feedback = h('div', { class: 'b-feedback', 'aria-live': 'polite' });
    this.summary = h('div', { class: 'b-summary' });
    this.applyBtn = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => this.apply() }, 'Aplicar protocolo');
    this.applied = h('span', { class: 'b-applied' });

    this.el = h(
      'section',
      { class: 'card builder', 'aria-label': 'Construtor de protocolo' },
      h('h2', { class: 'card-title' }, 'Construtor de protocolo'),
      h(
        'p',
        { class: 'muted small b-intro' },
        'Monte o formato do quadro que os dois computadores vão usar. Escolha os campos, a ordem e o tamanho de cada um em bits. ',
        'Os erros impedem o uso. Os avisos explicam o que vai acontecer, e você pode ver isso na simulação.',
      ),
      h(
        'div',
        { class: 'b-top' },
        h('label', { class: 'b-ctl' }, h('span', {}, 'Modelo'), h('div', { class: 'b-inline' }, preset, loadBtn)),
        h('label', { class: 'b-ctl' }, h('span', {}, 'Nome do protocolo'), this.nameInput),
        h('label', { class: 'b-ctl' }, h('span', {}, 'Dados por quadro (bytes)'), this.maxInput),
        h('label', { class: 'b-ctl b-check', title: 'Pare-e-espere: cada quadro precisa de ACK; NACK ou tempo esgotado causam reenvio.' }, this.reliableChk, h('span', {}, 'Confirmação (ACK/NACK) e reenvio')),
      ),
      h('div', { class: 'b-head-row' }, h('span', {}, '#'), h('span', {}, 'Nome'), h('span', {}, 'Tipo de campo'), h('span', {}, 'Bits'), h('span', {}, 'Valor / algoritmo'), h('span', {}, '')),
      this.rows,
      h('div', { class: 'b-add' }, addKind, addBtn),
      h('h3', { class: 'b-sub' }, 'Formato do quadro'),
      this.diagram,
      this.summary,
      h('h3', { class: 'b-sub' }, 'Verificação'),
      this.feedback,
      h('div', { class: 'b-apply' }, this.applyBtn, this.applied),
    );

    this.syncInputs();
    this.refresh(true);
  }

  /** Substitui o rascunho por um modelo pronto. */
  private load(spec: ProtocolSpec): void {
    this.draft = spec;
    this.syncInputs();
    this.refresh(true);
  }

  private syncInputs(): void {
    this.nameInput.value = this.draft.name;
    this.maxInput.value = String(this.draft.maxData);
    this.reliableChk.checked = this.draft.reliable;
  }

  private addField(kind: FieldKind): void {
    const k = FIELD_KINDS[kind];
    const f: FieldSpec = { id: newFieldId(), name: k.label.split(' (')[0], kind, bits: k.defaultBits };
    if (kind === 'marca') f.value = 99;
    if (kind === 'verificacao') f.algorithm = 'xor';
    // Por padrão, novos campos entram antes da verificação (que costuma ficar no fim).
    const chkIndex = this.draft.fields.findIndex((x) => x.kind === 'verificacao');
    if (kind !== 'verificacao' && chkIndex >= 0) this.draft.fields.splice(chkIndex, 0, f);
    else this.draft.fields.push(f);
    this.refresh(true);
  }

  private move(i: number, delta: number): void {
    const j = i + delta;
    const f = this.draft.fields;
    if (j < 0 || j >= f.length) return;
    [f[i], f[j]] = [f[j], f[i]];
    this.refresh(true);
  }

  private remove(i: number): void {
    this.draft.fields.splice(i, 1);
    this.refresh(true);
  }

  /** Redesenha as linhas (se `rebuild`), o diagrama e o feedback. */
  private refresh(rebuild: boolean): void {
    const report = validateSpec(this.draft);
    if (rebuild) this.buildRows();

    const bad = new Set(report.issues.filter((i) => i.severity === 'erro' && i.fieldId).map((i) => i.fieldId));
    const warned = new Set(report.issues.filter((i) => i.severity === 'aviso' && i.fieldId).map((i) => i.fieldId));
    for (const row of this.rows.children) {
      const id = (row as HTMLElement).dataset.id;
      row.classList.toggle('has-error', bad.has(id));
      row.classList.toggle('has-warning', !bad.has(id) && warned.has(id));
    }

    this.drawDiagram();

    const headerBytes = report.headerBits / 8;
    const maxData = this.draft.maxData;
    this.summary.textContent = Number.isInteger(headerBytes)
      ? `Cabeçalho: ${report.headerBits} bits = ${headerBytes} byte(s). Um quadro cheio tem ${headerBytes + (maxData || 0)} bytes, ` +
        `dos quais ${maxData || 0} são dados (${Math.round(((maxData || 0) / Math.max(1, headerBytes + (maxData || 0))) * 100)}% de carga útil).`
      : `Cabeçalho: ${report.headerBits} bits.`;

    const errors = report.issues.filter((i) => i.severity === 'erro');
    const warnings = report.issues.filter((i) => i.severity === 'aviso');
    this.feedback.replaceChildren(
      errors.length === 0
        ? h('div', { class: 'b-ok' }, h('strong', {}, 'OK'), ' O formato é válido e pode ser usado.')
        : h('div', { class: 'b-count' }, `${errors.length} erro(s) para corrigir antes de usar.`),
      ...[...errors, ...warnings].map((i) =>
        h(
          'div',
          { class: `b-issue b-${i.severity}` },
          h('span', { class: 'b-tag' }, i.severity === 'erro' ? 'ERRO' : 'AVISO'),
          h('div', {}, h('strong', {}, i.message), h('p', {}, i.why)),
        ),
      ),
    );

    this.applyBtn.disabled = !report.ok;
    this.applyBtn.textContent = report.ok ? 'Aplicar protocolo' : 'Corrija os erros para aplicar';
    const same = JSON.stringify(this.draft) === JSON.stringify(this.sim.customSpec);
    this.applied.textContent = same ? `Em uso na simulação: "${this.sim.customSpec.name}".` : 'Há alterações ainda não aplicadas.';
    this.applied.classList.toggle('pending', !same);
  }

  private buildRows(): void {
    const kinds = Object.keys(FIELD_KINDS) as FieldKind[];
    this.rows.replaceChildren(
      ...this.draft.fields.map((f, i) => {
        const name = h('input', { type: 'text', value: f.name, maxlength: 20, 'aria-label': 'Nome do campo' });
        name.addEventListener('input', () => {
          f.name = name.value;
          this.refresh(false);
        });

        const kind = h(
          'select',
          { 'aria-label': 'Tipo de campo', title: FIELD_KINDS[f.kind].help },
          ...kinds.map((k) => h('option', { value: k, selected: k === f.kind }, FIELD_KINDS[k].label)),
        );
        kind.addEventListener('change', () => {
          f.kind = kind.value as FieldKind;
          if (f.kind !== 'dados' && !f.bits) f.bits = FIELD_KINDS[f.kind].defaultBits;
          if (f.kind === 'marca' && f.value === undefined) f.value = 99;
          if (f.kind === 'verificacao' && !f.algorithm) f.algorithm = 'xor';
          this.refresh(true);
        });

        const bits = h('input', { type: 'number', min: 1, max: 32, step: 1, value: f.kind === 'dados' ? '' : f.bits, class: 'num', 'aria-label': 'Bits', disabled: f.kind === 'dados', placeholder: f.kind === 'dados' ? 'variável' : '' });
        bits.addEventListener('input', () => {
          f.bits = bits.value === '' ? NaN : Number(bits.value);
          this.refresh(false);
        });

        let extra: HTMLElement = h('span', { class: 'muted small' }, f.kind === 'dados' ? `até ${this.draft.maxData} bytes` : 'automático');
        if (f.kind === 'marca') {
          const v = h('input', { type: 'number', min: 0, step: 1, value: f.value ?? '', class: 'num', 'aria-label': 'Valor da marca' });
          v.addEventListener('input', () => {
            f.value = v.value === '' ? undefined : Number(v.value);
            this.refresh(false);
          });
          extra = v;
        } else if (f.kind === 'verificacao') {
          const a = h(
            'select',
            { 'aria-label': 'Algoritmo' },
            h('option', { value: 'xor', selected: f.algorithm !== 'soma' }, 'XOR (paridade)'),
            h('option', { value: 'soma', selected: f.algorithm === 'soma' }, 'Soma dos bytes'),
          );
          a.addEventListener('change', () => {
            f.algorithm = a.value as 'xor' | 'soma';
            this.refresh(false);
          });
          extra = a;
        } else if (f.kind === 'destino' || f.kind === 'origem') {
          extra = h('span', { class: 'muted small' }, 'PC A = 0, PC B = 1');
        }

        return h(
          'div',
          { class: `b-row kind-${f.kind}`, 'data-id': f.id },
          h('span', { class: 'b-num' }, String(i + 1)),
          name,
          kind,
          bits,
          extra,
          h(
            'div',
            { class: 'b-actions' },
            h('button', { type: 'button', class: 'btn btn-tiny', title: 'Mover para cima', disabled: i === 0, onclick: () => this.move(i, -1) }, 'Subir'),
            h('button', { type: 'button', class: 'btn btn-tiny', title: 'Mover para baixo', disabled: i === this.draft.fields.length - 1, onclick: () => this.move(i, 1) }, 'Descer'),
            h('button', { type: 'button', class: 'btn btn-tiny btn-danger', title: 'Remover campo', onclick: () => this.remove(i) }, 'Remover'),
          ),
        );
      }),
    );
  }

  /** Desenha o quadro como nas RFCs: uma faixa com cada campo proporcional aos bits. */
  private drawDiagram(): void {
    const fields = this.draft.fields;
    if (fields.length === 0) {
      this.diagram.replaceChildren(h('div', { class: 'muted small' }, 'Nenhum campo ainda.'));
      return;
    }
    let bitPos = 0;
    this.diagram.replaceChildren(
      ...fields.map((f) => {
        const isData = f.kind === 'dados';
        const bits = Number.isFinite(f.bits) && f.bits > 0 ? f.bits : 0;
        const label = isData ? `${f.name || 'Dados'}` : `${f.name || '?'}`;
        const size = isData ? `0..${this.draft.maxData || '?'} B` : `${bits} bit${bits === 1 ? '' : 's'}`;
        const start = bitPos;
        if (!isData) bitPos += bits;
        return h(
          'div',
          {
            class: `b-cell kind-${f.kind}`,
            style: `flex:${isData ? 24 : Math.max(bits, 2)}`,
            title: `${FIELD_KINDS[f.kind].label}: ${FIELD_KINDS[f.kind].help}`,
          },
          h('span', { class: 'b-cell-name' }, label),
          h('span', { class: 'b-cell-size' }, size),
          isData ? null : h('span', { class: 'b-cell-pos' }, `bit ${start}`),
        );
      }),
    );
  }

  private apply(): void {
    if (!validateSpec(this.draft).ok) return;
    this.sim.customSpec = cloneSpec(this.draft);
    this.onApply();
    this.refresh(false);
  }
}
