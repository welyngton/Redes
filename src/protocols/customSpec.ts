/**
 * Especificação de um **protocolo personalizado** de camada de enlace, criado pelo usuário.
 *
 * O usuário monta o formato do quadro escolhendo campos (marca, tamanho, sequência,
 * tipo, dados, verificação…) e seus tamanhos em bits. Este módulo:
 *
 * - define os tipos da especificação;
 * - valida a especificação, gerando **feedback didático** (erros que impedem o uso e
 *   avisos que explicam as consequências de uma escolha);
 * - codifica um quadro em bytes e decodifica bytes de volta em campos;
 * - traz modelos prontos, entre eles o protocolo original do Trabalho 1.
 *
 * @module protocols/customSpec
 */

/** Tipos de campo disponíveis no construtor. */
export type FieldKind =
  | 'marca'
  | 'destino'
  | 'origem'
  | 'tamanho'
  | 'sequencia'
  | 'tipo'
  | 'dados'
  | 'verificacao'
  | 'reservado';

/** Algoritmo do campo de verificação. */
export type CheckAlgorithm = 'xor' | 'soma';

/** Um campo do cabeçalho. */
export interface FieldSpec {
  /** Identificador interno (estável durante a edição). */
  id: string;
  /** Nome escolhido pelo usuário. */
  name: string;
  kind: FieldKind;
  /** Tamanho em bits (ignorado para `dados`, que tem tamanho variável). */
  bits: number;
  /** Valor fixo (só para `marca`). */
  value?: number;
  /** Algoritmo (só para `verificacao`). */
  algorithm?: CheckAlgorithm;
}

/** Especificação completa do protocolo. */
export interface ProtocolSpec {
  name: string;
  fields: FieldSpec[];
  /** Máximo de bytes de dados por quadro. */
  maxData: number;
  /** Pare-e-espere com ACK/NACK e retransmissão (verdadeiro) ou "envia e esquece" (falso). */
  reliable: boolean;
}

/** Descrição de cada tipo de campo, mostrada no construtor. */
export const FIELD_KINDS: Record<FieldKind, { label: string; help: string; defaultBits: number }> = {
  marca: {
    label: 'Marca (início de quadro)',
    help: 'Valor fixo que identifica o início de um quadro. Quem não começa com a marca é ignorado.',
    defaultBits: 8,
  },
  destino: { label: 'Endereço de destino', help: 'Para quem é o quadro (PC A = 0, PC B = 1). Quem não é o destino ignora.', defaultBits: 4 },
  origem: { label: 'Endereço de origem', help: 'Quem enviou o quadro (PC A = 0, PC B = 1).', defaultBits: 4 },
  tamanho: { label: 'Tamanho dos dados', help: 'Quantos bytes de dados o quadro carrega. Permite conferir se o quadro chegou inteiro.', defaultBits: 8 },
  sequencia: { label: 'Número de sequência', help: 'Numera os quadros para o receptor reconhecer repetições.', defaultBits: 4 },
  tipo: { label: 'Tipo', help: 'Diz o que o quadro significa: dados, ACK, NACK, fim, comando…', defaultBits: 4 },
  dados: { label: 'Dados', help: 'A mensagem em si. Tamanho variável.', defaultBits: 0 },
  verificacao: {
    label: 'Verificação (checksum)',
    help: 'Valor calculado a partir de todos os bytes. O receptor recalcula: se não bater, houve erro.',
    defaultBits: 8,
  },
  reservado: { label: 'Reservado (preenchimento)', help: 'Bits sempre zero, usados para completar bytes ou para uso futuro.', defaultBits: 4 },
};

/** Tipos de quadro e seus códigos, conforme o número de bits do campo Tipo. */
export type FrameType = 'NACK' | 'ACK' | 'DADOS' | 'FIM' | 'COMANDO' | 'MOSTRA' | 'ERRO';

/**
 * Tabela de códigos de tipo. Com 4 bits ou mais usa os mesmos códigos do Trabalho 1
 * original; com menos bits, os códigos são compactados.
 * @returns `null` se não houver bits suficientes nem para o mínimo (NACK, ACK, Dados, Fim).
 */
export function typeCodes(bits: number): Partial<Record<FrameType, number>> | null {
  if (bits >= 4) return { NACK: 0x0, ACK: 0x1, DADOS: 0x2, COMANDO: 0x7, MOSTRA: 0x9, ERRO: 0xe, FIM: 0xf };
  if (bits === 3) return { NACK: 0, ACK: 1, DADOS: 2, FIM: 3, COMANDO: 4, MOSTRA: 5, ERRO: 6 };
  if (bits === 2) return { NACK: 0, ACK: 1, DADOS: 2, FIM: 3 };
  return null;
}

/** Endereço de cada computador nos campos de origem/destino. */
export const ADDRESS = { A: 0, B: 1 } as const;

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

/** Um problema encontrado na especificação. */
export interface SpecIssue {
  /** Campo relacionado (para destacar a linha no construtor). */
  fieldId?: string;
  severity: 'erro' | 'aviso';
  /** O que está errado. */
  message: string;
  /** Explicação didática: por que isso importa e como resolver. */
  why: string;
}

/** Resultado da validação. */
export interface SpecReport {
  issues: SpecIssue[];
  /** Pode ser usado na simulação (nenhum erro)? */
  ok: boolean;
  /** Bits do cabeçalho (todos os campos menos Dados). */
  headerBits: number;
  /** Recursos disponíveis com esta especificação. */
  features: { commands: boolean; detectsErrors: boolean; detectsDuplicates: boolean; marksEnd: boolean };
}

/**
 * Valida uma especificação e explica cada problema.
 * Erros impedem o uso; avisos descrevem consequências que o usuário pode querer observar.
 */
export function validateSpec(spec: ProtocolSpec): SpecReport {
  const issues: SpecIssue[] = [];
  const err = (message: string, why: string, fieldId?: string) => issues.push({ severity: 'erro', message, why, fieldId });
  const warn = (message: string, why: string, fieldId?: string) => issues.push({ severity: 'aviso', message, why, fieldId });
  const fields = spec.fields;
  const byKind = (k: FieldKind) => fields.filter((f) => f.kind === k);

  if (fields.length === 0) {
    err('O quadro não tem nenhum campo.', 'Adicione pelo menos um campo de Dados para carregar a mensagem.');
  }

  // Nomes
  const seen = new Map<string, string>();
  for (const f of fields) {
    const n = f.name.trim().toLowerCase();
    if (!n) err('Há um campo sem nome.', 'Dê um nome a cada campo: ele aparece no inspetor de pacotes e ajuda a entender o quadro.', f.id);
    else if (seen.has(n)) err(`Dois campos se chamam "${f.name.trim()}".`, 'Nomes repetidos deixam o quadro ambíguo. Use nomes diferentes.', f.id);
    else seen.set(n, f.id);
  }

  // Tamanhos
  for (const f of fields) {
    if (f.kind === 'dados') continue;
    if (!Number.isInteger(f.bits) || f.bits < 1 || f.bits > 32) {
      err(
        `O campo "${f.name || FIELD_KINDS[f.kind].label}" tem ${Number.isFinite(f.bits) ? f.bits : '?'} bits.`,
        'Cada campo precisa ter um número inteiro de bits entre 1 e 32. Um campo com 0 bits não guarda nada.',
        f.id,
      );
    }
  }

  // Campos únicos
  for (const k of Object.keys(FIELD_KINDS) as FieldKind[]) {
    if (k === 'reservado') continue;
    const list = byKind(k);
    if (list.length > 1) {
      err(
        `Há ${list.length} campos do tipo "${FIELD_KINDS[k].label}".`,
        'O receptor não saberia qual deles usar. Deixe apenas um.',
        list[1].id,
      );
    }
  }

  const dados = byKind('dados')[0];
  if (!dados) {
    err('Falta o campo de Dados.', 'Sem ele o quadro não carrega a mensagem: seria só cabeçalho, como um envelope vazio.');
  }

  // Alinhamento em bytes
  const headerBits = fields.filter((f) => f.kind !== 'dados').reduce((a, f) => a + (Number.isFinite(f.bits) ? f.bits : 0), 0);
  if (headerBits % 8 !== 0) {
    const missing = 8 - (headerBits % 8);
    err(
      `O cabeçalho soma ${headerBits} bits, que não é múltiplo de 8.`,
      `A placa de rede transmite bytes inteiros (8 bits). Faltam ${missing} bit(s) para completar o último byte: ` +
        `aumente algum campo ou adicione um campo "Reservado" de ${missing} bit(s).`,
    );
  }

  // Dados por quadro
  if (!Number.isInteger(spec.maxData) || spec.maxData < 1 || spec.maxData > 255) {
    err('O máximo de dados por quadro precisa estar entre 1 e 255 bytes.', 'Quadros muito grandes demoram mais e perdem mais dados quando há erro; zero bytes não carrega nada.');
  }

  // Marca
  const marca = byKind('marca')[0];
  if (marca) {
    const max = 2 ** marca.bits - 1;
    if (marca.value === undefined || !Number.isInteger(marca.value) || marca.value < 0) {
      err('A marca precisa de um valor inteiro (ex.: 99).', 'É o padrão que o receptor procura para saber que começou um quadro.', marca.id);
    } else if (marca.bits >= 1 && marca.value > max) {
      err(
        `A marca vale ${marca.value}, mas ${marca.bits} bits só guardam valores de 0 a ${max}.`,
        `Aumente o campo para pelo menos ${Math.ceil(Math.log2(marca.value + 1))} bits ou escolha um valor menor.`,
        marca.id,
      );
    } else if (marca.bits < 8) {
      warn(
        `A marca tem só ${marca.bits} bits.`,
        `Com ${marca.bits} bits há ${2 ** marca.bits} valores possíveis: lixo na rede coincidiria com a marca por acaso com frequência.`,
        marca.id,
      );
    }
  } else {
    warn(
      'O quadro não tem marca de início.',
      'Com raw socket em modo promíscuo a placa recebe tudo o que passa na rede. Sem marca, qualquer pacote seria interpretado como um quadro seu.',
    );
  }

  // Tamanho
  const tamanho = byKind('tamanho')[0];
  if (tamanho && tamanho.bits >= 1 && Number.isInteger(spec.maxData) && 2 ** tamanho.bits - 1 < spec.maxData) {
    err(
      `O campo Tamanho tem ${tamanho.bits} bits (até ${2 ** tamanho.bits - 1}), mas cada quadro pode levar ${spec.maxData} bytes.`,
      `Ele não conseguiria registrar o tamanho real dos dados. Use pelo menos ${Math.ceil(Math.log2(spec.maxData + 1))} bits ou diminua o máximo de dados por quadro.`,
      tamanho.id,
    );
  }
  if (!tamanho) {
    warn('O quadro não tem campo de Tamanho.', 'O receptor vai supor que tudo depois do cabeçalho são dados. Ele não percebe se o quadro chegar cortado.');
  }

  // Tipo
  const tipo = byKind('tipo')[0];
  const codes = tipo ? typeCodes(tipo.bits) : null;
  if (spec.reliable && !tipo) {
    err(
      'A confirmação (ACK/NACK) precisa de um campo Tipo.',
      'O receptor responde com quadros ACK ou NACK, e o remetente precisa distinguir isso de dados. Adicione um campo Tipo ou desligue a confirmação.',
    );
  } else if (tipo && !codes) {
    if (spec.reliable) {
      err(
        `O campo Tipo tem ${tipo.bits} bit: só distingue ${2 ** tipo.bits} tipos.`,
        'São necessários pelo menos 4 tipos (NACK, ACK, Dados e Fim), ou seja, 2 bits.',
        tipo.id,
      );
    } else {
      warn(`O campo Tipo tem ${tipo.bits} bit e não será usado.`, 'São necessários 2 bits para Dados e Fim de mensagem.', tipo.id);
    }
  } else if (tipo && codes && codes.COMANDO === undefined) {
    warn(
      `Com ${tipo.bits} bits no Tipo, os comandos remotos (ls, cd) ficam desativados.`,
      'Há códigos só para NACK, ACK, Dados e Fim. Com 3 bits cabem também Comando, Mostra na tela e Erro.',
      tipo.id,
    );
  }
  if (!tipo) {
    warn(
      'Sem campo Tipo, o receptor não sabe onde a mensagem termina.',
      'Não há como mandar um quadro de "Fim". Cada quadro será mostrado como uma linha separada.',
    );
  }

  // Sequência
  const seq = byKind('sequencia')[0];
  if (spec.reliable && !seq) {
    warn(
      'Sem número de sequência, duplicatas não são detectadas.',
      'Se um ACK se perder, o remetente reenvia o quadro e o receptor vai entregar a mesma parte duas vezes. Teste com "Perder próximo pacote" no ACK.',
    );
  }

  // Verificação
  const chk = byKind('verificacao')[0];
  if (!chk) {
    warn(
      'O quadro não tem campo de verificação.',
      'Bits trocados no cabo passam despercebidos: a mensagem chega errada e ninguém percebe. Experimente "Corromper próximo".',
    );
  } else if (chk.bits < 8) {
    warn(
      `A verificação tem só ${chk.bits} bits.`,
      chk.algorithm === 'soma'
        ? `A soma é guardada módulo ${2 ** chk.bits}: um bit trocado nas posições altas de um byte não muda o resultado e o erro passa.`
        : `O XOR de 8 bits é reduzido a ${chk.bits} bits: alguns erros passarão sem ser detectados.`,
      chk.id,
    );
  }

  // Endereços
  for (const f of [...byKind('destino'), ...byKind('origem')]) {
    if (f.bits >= 1 && f.bits < 1) {
      err('Endereço sem bits.', 'Use pelo menos 1 bit.', f.id);
    }
  }

  if (!spec.reliable) {
    warn(
      'Sem confirmação: quadros perdidos não são reenviados.',
      'É o comportamento do UDP: rápido, mas sem garantia de entrega.',
    );
  }

  return {
    issues,
    ok: !issues.some((i) => i.severity === 'erro'),
    headerBits,
    features: {
      commands: !!(codes && codes.COMANDO !== undefined),
      detectsErrors: !!chk,
      detectsDuplicates: !!seq,
      marksEnd: !!codes,
    },
  };
}

// ---------------------------------------------------------------------------
// Codificação
// ---------------------------------------------------------------------------

/** Valores dos campos de um quadro (a chave é o `id` do campo). */
export type FieldValues = Record<string, number>;

/** Escreve bits em sequência (do mais significativo para o menos). */
class BitWriter {
  bits: number[] = [];
  write(value: number, n: number): void {
    for (let i = n - 1; i >= 0; i--) this.bits.push(Math.floor(value / 2 ** i) % 2);
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    this.bits.forEach((b, i) => {
      if (b) out[i >> 3] |= 0x80 >> (i & 7);
    });
    return out;
  }
}

/** Lê bits em sequência. */
class BitReader {
  pos = 0;
  constructor(private data: Uint8Array) {}
  get remaining(): number {
    return this.data.length * 8 - this.pos;
  }
  read(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const bit = (this.data[this.pos >> 3] >> (7 - (this.pos & 7))) & 1;
      v = v * 2 + bit;
      this.pos++;
    }
    return v;
  }
}

/** Calcula o valor de verificação sobre os bytes do quadro (com o campo zerado). */
export function computeCheck(bytes: Uint8Array, algorithm: CheckAlgorithm, bits: number): number {
  const mod = 2 ** bits;
  if (algorithm === 'xor') {
    let x = 0;
    for (const b of bytes) x ^= b;
    // Reduz para o tamanho do campo, dobrando o valor sobre si mesmo.
    let v = 0;
    while (x > 0) {
      v ^= x % mod;
      x = Math.floor(x / mod);
    }
    return v;
  }
  let sum = 0;
  for (const b of bytes) sum = (sum + b) % mod;
  return sum;
}

/** Serializa os campos (sem calcular verificação). */
function serialize(spec: ProtocolSpec, values: FieldValues, data: Uint8Array): Uint8Array {
  const w = new BitWriter();
  for (const f of spec.fields) {
    if (f.kind === 'dados') for (const b of data) w.write(b, 8);
    else w.write((values[f.id] ?? 0) % 2 ** f.bits, f.bits);
  }
  return w.bytes();
}

/**
 * Monta os bytes de um quadro: preenche marca, tamanho e verificação automaticamente.
 * @param values valores de sequência, tipo, origem e destino
 */
export function encodeFrame(spec: ProtocolSpec, values: FieldValues, data: Uint8Array): { bytes: Uint8Array; values: FieldValues } {
  const v: FieldValues = { ...values };
  for (const f of spec.fields) {
    if (f.kind === 'marca') v[f.id] = f.value ?? 0;
    if (f.kind === 'tamanho') v[f.id] = data.length;
    if (f.kind === 'reservado') v[f.id] = 0;
    if (f.kind === 'verificacao') v[f.id] = 0;
  }
  const chk = spec.fields.find((f) => f.kind === 'verificacao');
  if (chk) v[chk.id] = computeCheck(serialize(spec, v, data), chk.algorithm ?? 'xor', chk.bits);
  return { bytes: serialize(spec, v, data), values: v };
}

/** Resultado da decodificação de um quadro recebido. */
export interface DecodedFrame {
  values: FieldValues;
  data: Uint8Array;
  /** Problema de formato encontrado (quadro cortado, tamanho incoerente…). */
  malformed?: string;
  /** Resultado da verificação (`null` se o protocolo não tem verificação). */
  checkOk: boolean | null;
}

/** Lê os bytes recebidos de acordo com a especificação. */
export function decodeFrame(spec: ProtocolSpec, bytes: Uint8Array): DecodedFrame {
  const headerBits = spec.fields.filter((f) => f.kind !== 'dados').reduce((a, f) => a + f.bits, 0);
  const dataBytes = Math.floor((bytes.length * 8 - headerBits) / 8);
  const r = new BitReader(bytes);
  const values: FieldValues = {};
  let data = new Uint8Array();
  if (dataBytes < 0) return { values, data, malformed: 'quadro menor que o cabeçalho', checkOk: null };
  for (const f of spec.fields) {
    if (f.kind === 'dados') {
      data = new Uint8Array(dataBytes);
      for (let i = 0; i < dataBytes; i++) data[i] = r.read(8);
    } else {
      values[f.id] = r.read(f.bits);
    }
  }
  const tamanho = spec.fields.find((f) => f.kind === 'tamanho');
  const malformed =
    tamanho && values[tamanho.id] !== dataBytes
      ? `o campo Tamanho diz ${values[tamanho.id]} bytes, mas chegaram ${dataBytes}`
      : undefined;
  const chk = spec.fields.find((f) => f.kind === 'verificacao');
  let checkOk: boolean | null = null;
  if (chk) {
    const zeroed = { ...values, [chk.id]: 0 };
    checkOk = computeCheck(serialize(spec, zeroed, data), chk.algorithm ?? 'xor', chk.bits) === values[chk.id];
  }
  return { values, data, malformed, checkOk };
}

// ---------------------------------------------------------------------------
// Modelos prontos
// ---------------------------------------------------------------------------

let idCounter = 0;
/** Gera um identificador único para um novo campo. */
export function newFieldId(): string {
  return `f${++idCounter}`;
}

function field(name: string, kind: FieldKind, bits: number, extra: Partial<FieldSpec> = {}): FieldSpec {
  return { id: newFieldId(), name, kind, bits, ...extra };
}

/** Modelos de protocolo para começar. */
export const PRESETS: { id: string; label: string; description: string; make: () => ProtocolSpec }[] = [
  {
    id: 'trabalho1',
    label: 'Trabalho 1 (original)',
    description: 'O formato do projeto base em C: marca 99, tamanho, sequência e tipo de 4 bits, paridade XOR.',
    make: () => ({
      name: 'Trabalho 1',
      maxData: 12,
      reliable: true,
      fields: [
        field('Marca', 'marca', 8, { value: 99 }),
        field('Tamanho', 'tamanho', 8),
        field('Seq', 'sequencia', 4),
        field('Tipo', 'tipo', 4),
        field('Dados', 'dados', 0),
        field('Paridade', 'verificacao', 8, { algorithm: 'xor' }),
      ],
    }),
  },
  {
    id: 'enderecos',
    label: 'Com endereços e checksum de 16 bits',
    description: 'Inclui origem e destino (como um mini-Ethernet) e uma soma de verificação maior.',
    make: () => ({
      name: 'Meu protocolo',
      maxData: 16,
      reliable: true,
      fields: [
        field('Início', 'marca', 8, { value: 0x7e }),
        field('Destino', 'destino', 4),
        field('Origem', 'origem', 4),
        field('Tamanho', 'tamanho', 8),
        field('Seq', 'sequencia', 4),
        field('Tipo', 'tipo', 4),
        field('Dados', 'dados', 0),
        field('Checksum', 'verificacao', 16, { algorithm: 'soma' }),
      ],
    }),
  },
  {
    id: 'minimo',
    label: 'Mínimo (só dados)',
    description: 'Nenhum cabeçalho e nenhuma garantia. Ótimo para ver o que falta!',
    make: () => ({ name: 'Mínimo', maxData: 8, reliable: false, fields: [field('Dados', 'dados', 0)] }),
  },
];

/** Cópia profunda de uma especificação. */
export function cloneSpec(spec: ProtocolSpec): ProtocolSpec {
  return { ...spec, fields: spec.fields.map((f) => ({ ...f })) };
}
