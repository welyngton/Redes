/**
 * Ponto de entrada da aplicação: monta a interface e roda o laço de animação.
 *
 * @module main
 */

import './style.css';
import { Simulator } from './core/simulator';
import type { ProtocolId } from './core/types';
import { ComputerPanel } from './ui/computer';
import { DEMO_DESCRIPTIONS, DemoRunner } from './ui/demos';
import { h } from './ui/dom';
import { Inspector } from './ui/inspector';
import { createLearnSection } from './ui/learn';
import { LogPanel } from './ui/log';
import { SequenceDiagram } from './ui/sequence';
import { Stage } from './ui/stage';
import { PacketTracker } from './ui/tracker';

const PROTOCOLS: { id: ProtocolId; name: string; desc: string }[] = [
  { id: 'tcp', name: 'TCP/IP', desc: 'Confiável, orientado à conexão' },
  { id: 'udp', name: 'UDP/IP', desc: 'Rápido, sem garantias' },
  { id: 't1', name: 'Trabalho 1', desc: 'Enlace com raw socket' },
];

const sim = new Simulator('tcp');
const tracker = new PacketTracker(sim);
const stage = new Stage(sim, tracker);
const pcA = new ComputerPanel(sim, 'A');
const pcB = new ComputerPanel(sim, 'B');
const seq = new SequenceDiagram(sim, tracker);
const inspector = new Inspector(tracker);
const log = new LogPanel(sim);
const demo = new DemoRunner(sim);

// ---------------------------------------------------------------------------
// Controles
// ---------------------------------------------------------------------------

/** Cria um controle deslizante com rótulo e valor ao vivo. */
function slider(label: string, help: string, min: number, max: number, step: number, value: number, fmt: (v: number) => string, onInput: (v: number) => void) {
  const out = h('output', {}, fmt(value));
  const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label });
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = fmt(v);
    onInput(v);
  });
  return { el: h('label', { class: 'ctl', title: help }, h('span', { class: 'ctl-label' }, label, out), input), input, out };
}

const protoTabs = h(
  'div',
  { class: 'proto-tabs', role: 'radiogroup', 'aria-label': 'Protocolo' },
  ...PROTOCOLS.map((p) =>
    h(
      'button',
      { type: 'button', role: 'radio', class: 'proto-tab', 'data-id': p.id, onclick: () => setProtocol(p.id) },
      h('strong', {}, p.name),
      h('small', {}, p.desc),
    ),
  ),
);

const pauseBtn = h('button', { type: 'button', class: 'btn', onclick: () => togglePause() }, '⏸ Pausar');
const stepChk = h('input', { type: 'checkbox' });
const speedSel = h(
  'select',
  { 'aria-label': 'Velocidade' },
  ...[0.25, 0.5, 1, 2, 4].map((v) => h('option', { value: v, selected: v === 1 }, `${v}×`)),
);
speedSel.addEventListener('change', () => (sim.clock.speed = Number(speedSel.value)));

const loss = slider('Perda', 'Probabilidade de cada pacote se perder no cabo.', 0, 50, 5, 0, (v) => `${v}%`, (v) => (sim.link.settings.lossRate = v / 100));
const jitter = slider('Variação de atraso', 'Jitter: quanto o tempo de viagem pode variar. Valores altos fazem pacotes chegarem fora de ordem.', 0, 60, 10, 0, (v) => `±${v}%`, (v) => (sim.link.settings.jitter = v / 100));
const delay = slider('Atraso do cabo', 'Tempo base que um pacote leva de uma aplicação à outra (tempo simulado).', 1, 5, 0.5, 2.6, (v) => `${v.toFixed(1)} s`, (v) => (sim.link.settings.transitMs = v * 1000));
const win = slider('Janela TCP', 'Quantos segmentos o TCP pode enviar sem esperar confirmação. 1 = pare-e-espere.', 1, 4, 1, 1, (v) => `${v} seg`, (v) => (sim.tcpOptions.window = v));
const mss = slider('MSS TCP', 'Maximum Segment Size: máximo de bytes de dados por segmento (pequeno de propósito, para ver a segmentação).', 4, 32, 4, 8, (v) => `${v} B`, (v) => (sim.tcpOptions.mss = v));

const loseBtn = h('button', { type: 'button', class: 'btn btn-warn', title: 'O próximo pacote enviado (por qualquer computador) se perderá no caminho.', onclick: () => { sim.link.loseNext = !sim.link.loseNext; } }, '✂ Perder próximo pacote');
const corruptBtn = h('button', { type: 'button', class: 'btn btn-warn', title: 'O próximo pacote enviado terá bits trocados no caminho (o destino detecta pelo checksum/paridade).', onclick: () => { sim.link.corruptNext = !sim.link.corruptNext; } }, '⚡ Corromper próximo');
const demoBtn = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => runDemo() }, '▶ Demonstração guiada');
const resetBtn = h('button', { type: 'button', class: 'btn', onclick: () => resetAll() }, '↺ Reiniciar');
const demoInfo = h('div', { class: 'demo-info', hidden: true });

const tcpOnly = h('div', { class: 'ctl-group tcp-only' }, win.el, mss.el);

const controls = h(
  'section',
  { class: 'controls card', 'aria-label': 'Controles da simulação' },
  h('div', { class: 'ctl-row' }, protoTabs, h('div', { class: 'ctl-actions' }, demoBtn, resetBtn)),
  h(
    'div',
    { class: 'ctl-row ctl-row-2' },
    h(
      'div',
      { class: 'ctl-group' },
      pauseBtn,
      h('label', { class: 'ctl-inline', title: 'Pausa a simulação toda vez que um pacote chega, para você ler com calma.' }, stepChk, ' Passo a passo'),
      h('label', { class: 'ctl-inline' }, 'Velocidade ', speedSel),
    ),
    h('div', { class: 'ctl-group' }, loss.el, jitter.el, delay.el),
    tcpOnly,
    h('div', { class: 'ctl-group' }, loseBtn, corruptBtn),
  ),
  demoInfo,
);

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

const legend = h(
  'div',
  { class: 'legend' },
  ...[
    ['hdr-transporte', 'Transporte (TCP/UDP)'],
    ['hdr-rede', 'Rede (IP)'],
    ['hdr-enlace', 'Enlace (Ethernet/T1)'],
    ['payload', 'Dados'],
  ].map(([c, t]) => h('span', { class: 'lg' }, h('i', { class: c }), t)),
  h('span', { class: 'lg muted' }, 'Clique em um pacote para inspecionar'),
);

const app = document.querySelector<HTMLDivElement>('#app')!;
app.append(
  SequenceDiagram.defs(),
  h(
    'header',
    { class: 'top' },
    h('div', { class: 'brand' }, h('div', { class: 'logo', 'aria-hidden': 'true' }, '⇄'), h('div', {}, h('h1', {}, 'Simulador de Redes'), h('p', {}, 'Veja dois computadores conversando com TCP, UDP ou o protocolo do Trabalho 1, pacote por pacote.'))),
    h('a', { class: 'btn btn-ghost', href: '#entenda' }, '📚 Entenda'),
  ),
  controls,
  h('main', { class: 'lab' }, pcA.el, h('section', { class: 'card stage-card', 'aria-label': 'Animação' }, stage.el, legend), pcB.el),
  h(
    'section',
    { class: 'lower' },
    h('div', { class: 'card' }, h('h2', { class: 'card-title' }, '📈 Diagrama de sequência'), seq.el),
    h('div', { class: 'card' }, h('h2', { class: 'card-title' }, '🔍 Inspetor de pacote'), inspector.el),
    h('div', { class: 'card' }, h('h2', { class: 'card-title' }, '💬 O que está acontecendo?'), log.el),
  ),
  createLearnSection(),
  h('footer', { class: 'foot' }, 'Simulador didático de redes de computadores · TypeScript + Vite · código aberto em ', h('a', { href: 'https://github.com/welyngton/Redes' }, 'github.com/welyngton/Redes')),
);

// ---------------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------------

function setProtocol(p: ProtocolId): void {
  demo.stop();
  sim.setProtocol(p);
  afterReset();
}

function resetAll(): void {
  demo.stop();
  sim.reset();
  afterReset();
}

function afterReset(): void {
  tracker.clear();
  stage.reset();
  seq.reset();
  log.clear();
  pcA.reset();
  pcB.reset();
  demoInfo.hidden = true;
  for (const b of protoTabs.querySelectorAll<HTMLButtonElement>('.proto-tab')) {
    b.setAttribute('aria-checked', String(b.dataset.id === sim.protocol));
  }
  tcpOnly.hidden = sim.protocol !== 'tcp';
  document.body.dataset.protocol = sim.protocol;
}

function togglePause(): void {
  sim.clock.paused = !sim.clock.paused;
}

function runDemo(): void {
  resetAll();
  demoInfo.hidden = false;
  demoInfo.textContent = `Demonstração: ${DEMO_DESCRIPTIONS[sim.protocol]}`;
  demo.start();
}

// Modo passo a passo: pausa toda vez que um pacote chega (ou se perde).
sim.bus.on('packet:delivered', () => {
  if (stepChk.checked) sim.clock.paused = true;
});
sim.bus.on('packet:lost', () => {
  if (stepChk.checked) sim.clock.paused = true;
});

// Barra de espaço pausa/continua (fora de campos de texto).
document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && tag !== 'BUTTON') {
    e.preventDefault();
    togglePause();
  }
});

afterReset();

// ---------------------------------------------------------------------------
// Laço de animação
// ---------------------------------------------------------------------------

let last = performance.now();
function frame(t: number): void {
  const dt = Math.min(100, t - last); // evita saltos ao voltar de outra aba
  last = t;
  sim.clock.advance(dt);
  stage.render();
  seq.render();
  pcA.update();
  pcB.update();

  pauseBtn.textContent = sim.clock.paused ? '▶ Continuar' : '⏸ Pausar';
  pauseBtn.classList.toggle('btn-primary', sim.clock.paused);
  document.body.classList.toggle('paused', sim.clock.paused);
  loseBtn.classList.toggle('armed', sim.link.loseNext);
  corruptBtn.classList.toggle('armed', sim.link.corruptNext);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Expõe o simulador no console do navegador para quem quiser explorar.
(window as unknown as { sim: Simulator }).sim = sim;
