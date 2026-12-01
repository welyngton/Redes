/**
 * Tipos compartilhados por todo o simulador.
 *
 * O simulador é dividido em três partes independentes:
 *
 * 1. **Núcleo** (`src/core`): relógio virtual, enlace (o "cabo") e barramento de eventos.
 * 2. **Protocolos** (`src/protocols`): TCP, UDP e o protocolo personalizado.
 *    Cada protocolo só conhece o enlace e o relógio — nada de interface gráfica.
 * 3. **Interface** (`src/ui`): desenha os computadores, os pacotes e as explicações,
 *    reagindo aos eventos publicados pelo núcleo e pelos protocolos.
 *
 * @module core/types
 */

/** Identificador de cada computador virtual. */
export type HostId = 'A' | 'B';

/** Protocolos que o usuário pode escolher. */
export type ProtocolId = 'tcp' | 'udp' | 'custom';

/** Retorna o outro computador da conversa. */
export function otherHost(h: HostId): HostId {
  return h === 'A' ? 'B' : 'A';
}

/**
 * Camadas do modelo TCP/IP usadas na visualização.
 * A camada física é representada pelo cabo.
 */
export type LayerId = 'aplicacao' | 'transporte' | 'rede' | 'enlace';

/** Um campo de cabeçalho, mostrado no inspetor de pacotes. */
export interface HeaderField {
  /** Nome do campo, ex.: "Número de sequência". */
  name: string;
  /** Valor já formatado para exibição. */
  value: string;
  /** Tamanho do campo em bits (opcional, só para fins didáticos). */
  bits?: number;
  /** Explicação curta do que o campo significa. */
  help: string;
  /** Destaca o campo no inspetor (ex.: flags ativas, números que mudaram). */
  highlight?: boolean;
}

/**
 * Uma camada de encapsulamento do pacote.
 * Ex.: o cabeçalho IP é uma `PacketLayer` com `layer = 'rede'`.
 */
export interface PacketLayer {
  layer: LayerId;
  /** Nome completo, ex.: "IPv4". */
  name: string;
  /** Sigla curta desenhada no pacote animado, ex.: "IP". */
  short: string;
  /** Campos do cabeçalho. */
  fields: HeaderField[];
  /** Tamanho do cabeçalho em bytes (opcional; usado na barra de proporções do inspetor). */
  bytes?: number;
}

/** Classe visual do pacote — define a cor na animação. */
export type PacketKind =
  | 'syn'
  | 'synack'
  | 'ack'
  | 'data'
  | 'fin'
  | 'rst'
  | 'udp'
  | 'nack'
  | 'cmd'
  | 'end'
  | 'error';

/**
 * Um pacote (ou quadro) trafegando pelo enlace.
 *
 * `layers` vai da camada de **transporte** até a de **enlace** — a camada
 * de aplicação é representada por `payload`.
 */
export interface Packet {
  /** Identificador único, crescente. */
  id: number;
  protocol: ProtocolId;
  from: HostId;
  to: HostId;
  /** Rótulo curto exibido sobre o pacote, ex.: "SYN seq=1000". */
  label: string;
  /** Rótulo do conteúdo (dentro do pacote), ex.: "SYN" ou "Olá". */
  inner: string;
  kind: PacketKind;
  /** Cabeçalhos, do mais interno (transporte) para o mais externo (enlace). */
  layers: PacketLayer[];
  /** Dados da aplicação carregados pelo pacote (pode ser vazio). */
  payload: string;
  /** Verdadeiro se o pacote foi corrompido durante a transmissão. */
  corrupted: boolean;
  /** Verdadeiro se é uma retransmissão de algo já enviado. */
  retransmission: boolean;
  /** Explicação didática do motivo deste envio. */
  explanation: string;
  /** Dados específicos do protocolo (segmento TCP, datagrama UDP, quadro T1). */
  meta: unknown;
}

/** Severidade/estilo de uma mensagem de narração. */
export type LogLevel = 'info' | 'success' | 'warning' | 'error' | 'state';

/** Mensagem de narração exibida no painel "O que está acontecendo?". */
export interface LogEntry {
  time: number;
  host?: HostId;
  level: LogLevel;
  text: string;
}

/**
 * Linha de status de um computador, mostrada no painel de variáveis.
 * Ex.: `{ label: 'Próximo SEQ', value: '1015', help: '...' }`.
 */
export interface StatusLine {
  label: string;
  value: string;
  help: string;
}

/** Estado resumido de um computador, consultado pela interface a cada quadro. */
export interface EndpointStatus {
  /** Estado principal, ex.: "ESTABLISHED". */
  state: string;
  /** Explicação do estado. */
  stateHelp: string;
  /** Cor do selo de estado. */
  tone: 'idle' | 'progress' | 'ok' | 'warn';
  lines: StatusLine[];
  /** Pode enviar mensagens agora? */
  canSend: boolean;
  /** Pode iniciar uma conexão agora? (só TCP) */
  canConnect: boolean;
  /** Pode encerrar a conexão agora? (só TCP) */
  canClose: boolean;
  /** Motivo exibido quando `canSend` é falso. */
  sendHint?: string;
}

/**
 * Interface que todo protocolo implementa, uma instância por computador.
 */
export interface Endpoint {
  readonly host: HostId;
  /** Envia uma mensagem digitada pelo usuário. */
  sendMessage(text: string): void;
  /** Chamado pelo enlace quando um pacote chega a este computador. */
  receive(packet: Packet): void;
  /** Abre conexão (TCP). Opcional. */
  connect?(): void;
  /** Encerra conexão (TCP). Opcional. */
  close?(): void;
  /** Estado atual para a interface. */
  status(): EndpointStatus;
  /** Cancela timers e libera recursos. */
  dispose(): void;
}
