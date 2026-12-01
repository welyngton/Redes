/**
 * Conteúdo teórico exibido abaixo do simulador ("Entenda os protocolos").
 * Texto estático, organizado em abas.
 *
 * @module ui/learn
 */

import { h } from './dom';

interface Tab {
  id: string;
  title: string;
  html: string;
}

const TABS: Tab[] = [
  {
    id: 'camadas',
    title: 'Camadas e encapsulamento',
    html: `
      <p>Redes são organizadas em <strong>camadas</strong>. Cada camada resolve um problema e usa os serviços da camada de baixo.
      Ao enviar, cada camada <strong>acrescenta seu cabeçalho</strong> (encapsulamento); ao receber, cada camada <strong>retira o seu</strong>
      (desencapsulamento). É exatamente o que a animação mostra quando o pacote desce e sobe as pilhas.</p>
      <table class="tbl">
        <thead><tr><th>#</th><th>Camada</th><th>Unidade</th><th>Endereço</th><th>Exemplos</th></tr></thead>
        <tbody>
          <tr><td>5</td><td>Aplicação</td><td>mensagem</td><td>—</td><td>HTTP, DNS, SMTP, o chat do simulador</td></tr>
          <tr><td>4</td><td>Transporte</td><td>segmento (TCP) / datagrama (UDP)</td><td>porta</td><td>TCP, UDP</td></tr>
          <tr><td>3</td><td>Rede</td><td>pacote</td><td>endereço IP</td><td>IPv4, IPv6, ICMP</td></tr>
          <tr><td>2</td><td>Enlace</td><td>quadro</td><td>endereço MAC</td><td>Ethernet, Wi-Fi, o protocolo personalizado</td></tr>
          <tr><td>1</td><td>Física</td><td>bits</td><td>—</td><td>cabo de par trançado, fibra, rádio</td></tr>
        </tbody>
      </table>
      <p class="muted">Dica: no inspetor, a barra colorida mostra quantos bytes são de cabeçalho e quantos são dados. Mensagens curtas
      “pagam” proporcionalmente muito mais cabeçalho!</p>`,
  },
  {
    id: 'tcp',
    title: 'TCP',
    html: `
      <p>O <strong>TCP</strong> entrega um <strong>fluxo de bytes confiável e ordenado</strong> entre dois programas. Para isso ele:</p>
      <ol>
        <li><strong>Abre uma conexão</strong> com o <em>handshake de três vias</em>:
          <div class="hs">
            <div><span class="pill kind-syn">SYN</span> “Quero conversar. Meu número inicial é <em>x</em>.”</div>
            <div><span class="pill kind-synack">SYN-ACK</span> “Aceito. Espero seu byte <em>x+1</em>. Meu número inicial é <em>y</em>.”</div>
            <div><span class="pill kind-ack">ACK</span> “Combinado. Espero seu byte <em>y+1</em>.”</div>
          </div>
        </li>
        <li><strong>Numera cada byte</strong> (número de sequência). O receptor responde com o <strong>ACK</strong>: o número do próximo byte que espera.</li>
        <li><strong>Retransmite</strong> o que não foi confirmado: se o temporizador (RTO) estourar, ou se chegarem 3 ACKs duplicados.</li>
        <li><strong>Reordena</strong>: segmentos adiantados ficam no buffer até a lacuna ser preenchida.</li>
        <li><strong>Controla o fluxo</strong> com a janela: só envia o que o receptor consegue guardar.</li>
        <li><strong>Encerra</strong> com FIN/ACK nos dois sentidos e espera um pouco em <code>TIME_WAIT</code>.</li>
      </ol>
      <p>Por que o número inicial é aleatório? Para que segmentos atrasados de uma conexão antiga não sejam confundidos com os de uma conexão nova
      (e para dificultar ataques que tentam “adivinhar” a sequência).</p>`,
  },
  {
    id: 'udp',
    title: 'UDP',
    html: `
      <p>O <strong>UDP</strong> só acrescenta ao IP o que é indispensável: <strong>portas</strong> (para saber a qual programa entregar)
      e um <strong>checksum</strong>. Cabeçalho de apenas 8 bytes.</p>
      <ul>
        <li>Sem conexão: o primeiro pacote já leva dados.</li>
        <li>Sem confirmação nem retransmissão: perdeu, sumiu.</li>
        <li>Sem ordenação: com variação de atraso, mensagens podem chegar trocadas.</li>
        <li>Preserva as fronteiras: cada envio é um datagrama, entregue inteiro ou não entregue.</li>
      </ul>
      <p>Usado quando <strong>rapidez importa mais que perfeição</strong>: DNS, jogos online, voz e vídeo em tempo real, streaming —
      ou quando a própria aplicação cuida da confiabilidade (como o QUIC/HTTP3).</p>`,
  },
  {
    id: 'comparacao',
    title: 'TCP × UDP',
    html: `
      <table class="tbl">
        <thead><tr><th></th><th>TCP</th><th>UDP</th></tr></thead>
        <tbody>
          <tr><td>Conexão</td><td>Sim (handshake de 3 vias)</td><td>Não</td></tr>
          <tr><td>Confiabilidade</td><td>ACK + retransmissão</td><td>Nenhuma</td></tr>
          <tr><td>Ordem</td><td>Garantida (números de sequência)</td><td>Não garantida</td></tr>
          <tr><td>Fronteiras de mensagem</td><td>Não (fluxo de bytes)</td><td>Sim (datagramas)</td></tr>
          <tr><td>Controle de fluxo/congestionamento</td><td>Sim (janelas)</td><td>Não</td></tr>
          <tr><td>Cabeçalho</td><td>20 a 60 bytes</td><td>8 bytes</td></tr>
          <tr><td>Latência</td><td>Maior (handshake, espera de ACK)</td><td>Menor</td></tr>
          <tr><td>Usos típicos</td><td>Web (HTTP/1.1, HTTP/2), e-mail, SSH, transferência de arquivos</td><td>DNS, VoIP, jogos, streaming ao vivo, DHCP</td></tr>
        </tbody>
      </table>`,
  },
  {
    id: 'personalizado',
    title: 'Protocolo personalizado',
    html: `
      <p>No modo <strong>Protocolo personalizado</strong> você inventa o seu próprio protocolo de <strong>camada de enlace</strong>.
      Os quadros vão direto para a placa de rede (raw socket), sem IP, TCP ou UDP. Cada campo que você coloca no quadro
      resolve um problema:</p>
      <table class="tbl">
        <thead><tr><th>Campo</th><th>Problema que resolve</th><th>Sem ele…</th></tr></thead>
        <tbody>
          <tr><td>Marca</td><td>Saber onde começa um quadro</td><td>qualquer lixo da rede vira “quadro”</td></tr>
          <tr><td>Endereços</td><td>Saber de quem é e para quem é</td><td>todos tratam tudo como seu</td></tr>
          <tr><td>Tamanho</td><td>Saber se o quadro chegou inteiro</td><td>quadros cortados passam despercebidos</td></tr>
          <tr><td>Sequência</td><td>Reconhecer quadros repetidos</td><td>dados duplicados quando um ACK se perde</td></tr>
          <tr><td>Tipo</td><td>Distinguir dados, ACK, NACK, fim e comandos</td><td>sem confirmação e sem fim de mensagem</td></tr>
          <tr><td>Verificação</td><td>Detectar bits trocados</td><td>mensagens corrompidas chegam como se estivessem certas</td></tr>
        </tbody>
      </table>
      <p>O modelo <strong>Trabalho 1 (original)</strong> reproduz o formato do projeto em C que deu origem a este simulador:</p>
      <pre class="frame">+--------+---------+-------+--------+--------------+----------+
| Marca  | Tamanho |  Seq  |  Tipo  |    Dados     | Paridade |
| 8 bits | 8 bits  | 4 bits| 4 bits | 0..255 bytes |  8 bits  |
+--------+---------+-------+--------+--------------+----------+</pre>
      <p>Tipos (4 bits): 0 NACK, 1 ACK, 2 Dados, 7 Comando, 9 Mostra na tela, E Erro, F Fim. Comandos remotos: <code>ls</code>, <code>cd</code>;
      locais (não vão pela rede): <code>lls</code>, <code>lcd</code>. O código C original está em <code>docs/trabalho1-original/</code>.
      Uma curiosidade para discutir: o original não tinha temporizador. O que acontece se um quadro se perder?</p>`,
  },
  {
    id: 'experimentos',
    title: 'Experimentos para a aula',
    html: `
      <ol class="exp">
        <li><strong>Handshake:</strong> no TCP, ative “Passo a passo” e clique em Conectar. Anote os números de sequência e de confirmação
        de cada um dos 3 pacotes. Qual a relação entre eles?</li>
        <li><strong>Perda e retransmissão:</strong> conecte, clique em “Perder próximo pacote” e envie uma mensagem. Observe o temporizador
        nas variáveis do protocolo e a retransmissão (RETX) no diagrama.</li>
        <li><strong>Perda do ACK:</strong> agora perca o <em>ACK</em> (clique em “Perder próximo” logo depois que o segmento de dados chegar).
        O receptor recebe os dados duas vezes? O que ele faz com a cópia?</li>
        <li><strong>Janela:</strong> com janela 1 (pare-e-espere) envie a mensagem longa e meça o tempo. Repita com janela 4. Por que é mais rápido?</li>
        <li><strong>Fora de ordem:</strong> janela 4 e variação de atraso alta. Veja segmentos chegarem trocados e o buffer de fora de ordem trabalhando.</li>
        <li><strong>Retransmissão rápida:</strong> janela 4, perca o 1º segmento de uma mensagem longa. Conte os ACKs duplicados.</li>
        <li><strong>UDP sem garantias:</strong> perda de 30% e envie 10 mensagens. Quantas chegaram? O remetente ficou sabendo?</li>
        <li><strong>Erros de bits:</strong> use “Corromper próximo” no UDP, no TCP e no protocolo personalizado. Quem detecta? Quem corrige? Como?</li>
        <li><strong>Projete um protocolo:</strong> no construtor, remova o campo de verificação e corrompa um quadro. Depois use uma verificação de 4 bits por soma e tente de novo várias vezes. Algum erro passou?</li>
        <li><strong>Sem sequência:</strong> remova o campo Seq, envie uma mensagem e perca um ACK. O que aparece na tela do receptor?</li>
        <li><strong>Sobrecarga:</strong> no inspetor, compare o percentual de dados úteis de uma mensagem “Oi” no UDP e no TCP.</li>
      </ol>`,
  },
  {
    id: 'creditos',
    title: 'Créditos',
    html: `
      <p>Simulador criado a partir do <strong>Trabalho 1</strong> da disciplina <strong>Redes I</strong> do curso de
      <strong>Bacharelado em Ciência da Computação (BCC) da UFPR</strong>.</p>
      <ul>
        <li><strong>Fabricio Pombo Koch</strong>, autor do Trabalho 1 original em C (raw socket, protocolo com marca, sequência, tipo e paridade).</li>
        <li><strong>Welyngton</strong> e <strong>Rafael Rotelok</strong>, autores deste simulador.</li>
        <li><strong>Prof. Luiz Carlos Pessoa Albini</strong>, professor da disciplina Redes I (BCC/UFPR).</li>
      </ul>`,
  },
];

/** Cria a seção de conteúdo teórico com abas. */
export function createLearnSection(): HTMLElement {
  const panel = h('div', { class: 'learn-panel', role: 'tabpanel' });
  const buttons: HTMLButtonElement[] = [];
  const select = (id: string) => {
    const tab = TABS.find((t) => t.id === id)!;
    panel.innerHTML = tab.html; // conteúdo estático e confiável, definido acima
    for (const b of buttons) b.setAttribute('aria-selected', String(b.dataset.id === id));
  };
  for (const t of TABS) {
    const b = h('button', { type: 'button', role: 'tab', class: 'learn-tab', 'data-id': t.id, onclick: () => select(t.id) }, t.title);
    buttons.push(b);
  }
  select('camadas');
  return h(
    'section',
    { class: 'card learn', id: 'entenda' },
    h('h2', { class: 'card-title' }, 'Entenda os protocolos'),
    h('div', { class: 'learn-tabs', role: 'tablist' }, ...buttons),
    panel,
  );
}
