/**
 * Demonstrações guiadas: roteiros automáticos que mostram os pontos principais
 * de cada protocolo sem o usuário precisar saber o que clicar.
 *
 * Cada roteiro é uma lista de passos. Um passo espera uma condição (ex.: "a rede
 * está ociosa") e então executa uma ação (ex.: "PC A envia uma mensagem").
 *
 * @module ui/demos
 */

import type { Simulator } from '../core/simulator';
import type { ProtocolId } from '../core/types';

interface Step {
  /** Condição para executar o passo (padrão: rede ociosa). */
  when?: (sim: Simulator) => boolean;
  /** Espera extra (ms virtuais) depois que a condição for satisfeita. */
  delay?: number;
  run: (sim: Simulator) => void;
}

/** A rede está ociosa: nenhum pacote no cabo e nenhum temporizador relevante. */
const idle = (sim: Simulator) => !sim.clock.active;

const SCRIPTS: Record<ProtocolId, Step[]> = {
  tcp: [
    { run: (s) => s.endpoints.A.connect?.() },
    { delay: 500, run: (s) => { s.link.loseNext = true; s.endpoints.A.sendMessage('Olá, PC B! Tudo bem?'); } },
    { delay: 500, run: (s) => s.endpoints.B.sendMessage('Tudo ótimo!') },
    { delay: 500, run: (s) => s.endpoints.A.close?.() },
  ],
  udp: [
    { run: (s) => s.endpoints.A.sendMessage('Mensagem 1') },
    { when: () => true, delay: 700, run: (s) => { s.link.loseNext = true; s.endpoints.A.sendMessage('Mensagem 2'); } },
    { when: () => true, delay: 700, run: (s) => s.endpoints.A.sendMessage('Mensagem 3') },
    { delay: 500, run: (s) => s.endpoints.B.sendMessage('Chegaram a 1 e a 3. Cadê a 2?') },
  ],
  custom: [
    { run: (s) => s.endpoints.A.sendMessage('ls') },
    { delay: 500, run: (s) => { s.link.corruptNext = true; s.endpoints.A.sendMessage('Olá!'); } },
    { delay: 500, run: (s) => { s.link.loseNext = true; s.endpoints.B.sendMessage('Oi!'); } },
  ],
};

/** Descrição curta de cada demonstração, exibida ao iniciá-la. */
export const DEMO_DESCRIPTIONS: Record<ProtocolId, string> = {
  tcp: 'Handshake → mensagem com o 1º segmento perdido (veja o timeout e a retransmissão) → resposta → encerramento com FIN.',
  udp: 'Três datagramas, o 2º se perde. Ninguém percebe nem retransmite: a mensagem 2 some para sempre.',
  custom: 'Comando remoto "ls" → quadro corrompido (com verificação: NACK e reenvio) → quadro perdido (com confirmação: reenvio por tempo esgotado). Mude os campos no construtor e repita para comparar.',
};

export class DemoRunner {
  private timer: number | null = null;
  private steps: Step[] = [];
  running = false;

  constructor(private sim: Simulator) {}

  start(): void {
    this.stop();
    this.steps = [...SCRIPTS[this.sim.protocol]];
    this.running = true;
    this.tick(0);
  }

  stop(): void {
    this.sim.clock.cancel(this.timer);
    this.timer = null;
    this.running = false;
  }

  private tick(waited: number): void {
    const step = this.steps[0];
    if (!step) {
      this.running = false;
      return;
    }
    const ready = (step.when ?? idle)(this.sim);
    if (ready && waited >= (step.delay ?? 0)) {
      this.steps.shift();
      step.run(this.sim);
      this.timer = this.sim.clock.schedule(100, () => this.tick(0), true);
    } else {
      this.timer = this.sim.clock.schedule(100, () => this.tick(ready ? waited + 100 : 0), true);
    }
  }
}
