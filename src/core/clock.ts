/**
 * Relógio virtual do simulador.
 *
 * Todo o tempo da simulação é **virtual** (em milissegundos simulados). Isso permite:
 * - pausar tudo (pacotes e temporizadores de retransmissão param juntos);
 * - acelerar ou desacelerar a simulação;
 * - executar os testes automatizados instantaneamente, sem esperar tempo real.
 *
 * A interface chama {@link Clock.advance} a cada quadro de animação com o tempo real
 * decorrido; o relógio converte para tempo virtual usando a velocidade escolhida.
 *
 * @module core/clock
 */

interface Timer {
  id: number;
  at: number;
  fn: () => void;
  /** Temporizadores "de fundo" não contam como atividade no diagrama de sequência. */
  background: boolean;
}

export class Clock {
  /** Tempo virtual atual, em ms. */
  now = 0;
  /**
   * Tempo "ativo": só avança enquanto há algo acontecendo (pacotes no cabo ou
   * temporizadores pendentes). Usado no eixo vertical do diagrama de sequência,
   * para que períodos ociosos não gerem espaços vazios enormes.
   */
  activeTime = 0;
  /** Multiplicador de velocidade (1 = normal). */
  speed = 1;
  paused = false;

  private timers: Timer[] = [];
  private nextId = 1;
  /** Contador de "atividades" externas (ex.: pacotes em trânsito). */
  private busy = 0;

  /**
   * Agenda uma função para daqui a `delay` ms virtuais.
   * @param background se verdadeiro, não mantém o diagrama "ativo" (ex.: TIME_WAIT).
   * @returns identificador para {@link Clock.cancel}.
   */
  schedule(delay: number, fn: () => void, background = false): number {
    const id = this.nextId++;
    this.timers.push({ id, at: this.now + Math.max(0, delay), fn, background });
    return id;
  }

  /** Cancela um temporizador agendado. Ignora identificadores inexistentes. */
  cancel(id: number | null | undefined): void {
    if (id == null) return;
    this.timers = this.timers.filter((t) => t.id !== id);
  }

  /** Tempo restante (ms virtuais) de um temporizador, ou `null` se não existe. */
  remaining(id: number | null | undefined): number | null {
    if (id == null) return null;
    const t = this.timers.find((x) => x.id === id);
    return t ? Math.max(0, t.at - this.now) : null;
  }

  /** Marca o início de uma atividade (mantém o tempo ativo correndo). */
  beginActivity(): void {
    this.busy++;
  }

  /** Marca o fim de uma atividade. */
  endActivity(): void {
    this.busy = Math.max(0, this.busy - 1);
  }

  /** Há algo acontecendo agora? */
  get active(): boolean {
    return this.busy > 0 || this.timers.some((t) => !t.background);
  }

  /**
   * Avança o relógio em `realMs` milissegundos **reais**, aplicando a velocidade.
   * Executa, em ordem cronológica, todos os temporizadores que vencerem.
   */
  advance(realMs: number): void {
    if (this.paused) return;
    this.advanceVirtual(realMs * this.speed);
  }

  /**
   * Avança o relógio em `ms` milissegundos **virtuais**, ignorando pausa e velocidade.
   * Usado pelos testes automatizados.
   */
  advanceVirtual(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      if (this.paused) return;
      const next = this.nextTimer();
      if (!next || next.at > target) break;
      this.moveTo(next.at);
      this.timers = this.timers.filter((t) => t !== next);
      next.fn();
    }
    this.moveTo(target);
  }

  /** Executa até não haver mais temporizadores (com limite de segurança). Para testes. */
  runUntilIdle(maxMs = 600_000): void {
    const limit = this.now + maxMs;
    for (;;) {
      const next = this.nextTimer();
      if (!next || next.at > limit) return;
      this.advanceVirtual(next.at - this.now);
    }
  }

  /** Remove todos os temporizadores e zera o tempo. */
  reset(): void {
    this.timers = [];
    this.now = 0;
    this.activeTime = 0;
    this.busy = 0;
  }

  private moveTo(t: number): void {
    if (t <= this.now) return;
    if (this.active) this.activeTime += t - this.now;
    this.now = t;
  }

  private nextTimer(): Timer | undefined {
    let best: Timer | undefined;
    for (const t of this.timers) if (!best || t.at < best.at || (t.at === best.at && t.id < best.id)) best = t;
    return best;
  }
}
