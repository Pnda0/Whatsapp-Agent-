// Entende perguntas curtas de clientes sobre o story (tamanho, cor, preço) e monta a resposta
// SÓ com os dados do cartão. Regra principal: se sobrar qualquer palavra que não conhecemos,
// ou se o cartão não tiver a informação, não responde (devolve null) e fica para a equipe.
import { formatarPreco, lerPreco } from '../render/layout.js';

export const TAMANHOS = ['pp', 'p', 'm', 'g', 'gg', 'xg', 'g1', 'g2', 'g3', 'unico'];

// Palavras de cor (forma masculina/singular). Femininas viram masculinas em `baseDaCor`.
const PALAVRAS_COR = new Set(
  ('preto branco off white offwhite bege nude caramelo marrom vinho vermelho rosa pink lilas roxo azul marinho bebe ' +
    'jeans verde militar agua amarelo mostarda laranja terracota coral cinza dourado prata prateado estampado floral ' +
    'xadrez listrado poa animal print creme salmao fucsia bordo turquesa goiaba chumbo grafite cafe chocolate ' +
    'mescla oliva menta champagne areia petroleo royal claro escuro neon').split(' '),
);
const FEMININAS = { preta: 'preto', branca: 'branco', vermelha: 'vermelho', amarela: 'amarelo', roxa: 'roxo', dourada: 'dourado', prateada: 'prateado', estampada: 'estampado', listrada: 'listrado', clara: 'claro', escura: 'escuro', rosinha: 'rosa', rose: 'rosa' };

const PALAVRAS_PRECO = new Set('quanto quanta qto qnt quantos valor valores preco precos precinho custa'.split(' '));
const PALAVRAS_TAMANHO = new Set('tamanho tamanhos tam tamanhinho numeracao'.split(' '));
const PALAVRAS_LISTA_COR = new Set('cor cores corzinha outra outras'.split(' '));

// Palavras que podem aparecer em volta da pergunta sem mudar o sentido.
const NEUTRAS = new Set(
  ('tem temm teria tinha ainda ai voce voces vc vcs ce esse essa este esta isso desse dessa deste desta dele dela ' +
    'ele ela no na nos nas num numa em de do da dos das o a os as e ou so tbm tb tambem mais outro outros qual quais ' +
    'que q ta to sai saindo fica ficou por favor pf pfv pfvr oi oie ola opa bom boa dia tarde noite amiga amg amor ' +
    'moca linda lindo querida flor gata me informa informar diz dizer fala falar saber gostaria pra para mim pode ' +
    'poderia disponivel disponiveis ne hein kk kkk kkkk rs mesmo mesma msm peca pecas roupa modelo vestido vestidinho ' +
    'macacao blusa blusinha saia conjunto short shorts calca cropped body top regata camisa camiseta ' +
    'jardineira kimono').split(' '),
);

export function semAcento(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** "Tem no G?? 😍" → ["tem", "no", "g"] */
export function palavras(texto) {
  return semAcento(texto)
    .replace(/off[\s-]+white/g, 'offwhite')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// Palavras que só qualificam a cor ("azul bebê", "verde água"): não contam para dizer que duas cores se parecem.
const MODIFICADORES = new Set('bebe claro escuro agua marinho militar royal neon print off white'.split(' '));

const baseDaCor = (p) => FEMININAS[p] ?? p;
// Para escrever a resposta com acento ("azul bebê", não "azul bebe").
const COM_ACENTO = { bebe: 'bebê', lilas: 'lilás', agua: 'água', salmao: 'salmão', fucsia: 'fúcsia', bordo: 'bordô', poa: 'poá', cafe: 'café', petroleo: 'petróleo', offwhite: 'off-white' };
const escreverCor = (tokens) => tokens.map((t) => COM_ACENTO[t] ?? t).join(' ');
const ehCor = (p) => PALAVRAS_COR.has(baseDaCor(p));
const tokensDaCor = (nome) => palavras(nome).map(baseDaCor);

/**
 * O que a cliente perguntou.
 * @returns {{ entendeu: boolean, motivo?: string, tamanhos: string[], listarTamanhos: boolean,
 *            cores: string[][], listarCores: boolean, preco: boolean }}
 */
export function entenderPergunta(texto, cartao = {}) {
  const ps = palavras(texto);
  const extras = new Set([...palavras(cartao.nome), ...palavras(cartao.tipo)]);
  const r = { entendeu: false, tamanhos: [], listarTamanhos: false, cores: [], listarCores: false, preco: false };
  if (!ps.length) return { ...r, motivo: 'mensagem vazia' };

  let corAtual = null;
  for (const p of ps) {
    if (ehCor(p)) {
      if (!corAtual) r.cores.push((corAtual = []));
      corAtual.push(baseDaCor(p));
      continue;
    }
    corAtual = null;
    if (TAMANHOS.includes(p)) r.tamanhos.includes(p) || r.tamanhos.push(p);
    else if (PALAVRAS_TAMANHO.has(p)) r.listarTamanhos = true;
    else if (PALAVRAS_PRECO.has(p)) r.preco = true;
    else if (PALAVRAS_LISTA_COR.has(p)) r.listarCores = r.listarCores || p !== 'outra' || ps.includes('cor') || ps.includes('cores');
    else if (!NEUTRAS.has(p) && !extras.has(p)) return { ...r, motivo: `palavra desconhecida: "${p}"` };
  }
  // "outra" sozinho ("tem outra?") é vago demais.
  if (r.listarCores && !ps.some((p) => p.startsWith('cor'))) r.listarCores = ps.includes('outras');
  if (r.tamanhos.length) r.listarTamanhos = false;
  if (r.cores.length) r.listarCores = false;
  const algo = r.tamanhos.length || r.listarTamanhos || r.cores.length || r.listarCores || r.preco;
  return algo ? { ...r, entendeu: true } : { ...r, motivo: 'não é pergunta de tamanho, cor ou preço' };
}

const juntar = (lista) => (lista.length < 2 ? lista.join('') : `${lista.slice(0, -1).join(', ')} e ${lista.at(-1)}`);
const rotuloTam = (t) => (t === 'unico' ? 'tamanho único' : t.toUpperCase());

/**
 * Monta a resposta com os dados do cartão.
 * @returns {{ texto: string|null, motivo?: string }}  texto null = não responder
 */
export function montarResposta(pergunta, cartao) {
  if (!pergunta.entendeu) return { texto: null, motivo: pergunta.motivo };
  const tams = (cartao.tams ?? []).map((t) => semAcento(t).replace(/\s+/g, ''));
  const rotulosTams = (cartao.tams ?? []).map((t) => (semAcento(t) === 'unico' ? 'tamanho único' : t));
  const cores = (cartao.cores ?? []).map((c) => c.n).filter((n) => n && n.trim());
  const partes = [];

  if (pergunta.tamanhos.length || pergunta.listarTamanhos) {
    if (!tams.length) return { texto: null, motivo: 'cartão sem tamanhos' };
    if (pergunta.listarTamanhos) {
      partes.push(tams.length === 1 && tams[0] === 'unico' ? 'Essa peça é tamanho único.' : `Essa peça tem nos tamanhos ${juntar(rotulosTams)}.`);
    } else {
      const tem = pergunta.tamanhos.filter((t) => tams.includes(t));
      const falta = pergunta.tamanhos.filter((t) => !tams.includes(t));
      if (!falta.length) partes.push(`Tem sim! Essa peça tem no ${juntar(tem.map(rotuloTam))} 😊`);
      else if (!tem.length) partes.push(`No ${juntar(falta.map(rotuloTam))} não tem 😕 Essa peça veio em ${juntar(rotulosTams)}.`);
      else partes.push(`Tem no ${juntar(tem.map(rotuloTam))}. No ${juntar(falta.map(rotuloTam))} não tem; essa veio em ${juntar(rotulosTams)}.`);
    }
  }

  if (pergunta.cores.length || pergunta.listarCores) {
    if (!cores.length) return { texto: null, motivo: 'cartão sem cores' };
    if (pergunta.listarCores) {
      partes.push(`Essa peça veio em ${juntar(cores)}.`);
    } else {
      const doCartao = cores.map((n) => ({ n, t: tokensDaCor(n) }));
      const achadas = [];
      const faltando = [];
      for (const pedida of pergunta.cores) {
        const exata = doCartao.filter((c) => pedida.every((t) => c.t.includes(t)));
        if (exata.length) achadas.push(...exata.map((c) => c.n).filter((n) => !achadas.includes(n)));
        else if (doCartao.some((c) => c.t.some((t) => !MODIFICADORES.has(t) && pedida.includes(t)))) return { texto: null, motivo: `cor parecida, mas não igual: "${pedida.join(' ')}"` };
        else faltando.push(escreverCor(pedida));
      }
      if (!faltando.length) partes.push(`Tem sim, em ${juntar(achadas)}! Essa peça veio em ${juntar(cores)}.`);
      else if (!achadas.length) partes.push(`Em ${juntar(faltando)} não tem 😕 Essa peça veio em ${juntar(cores)}.`);
      else partes.push(`Tem em ${juntar(achadas)}. Em ${juntar(faltando)} não tem; essa veio em ${juntar(cores)}.`);
    }
  }

  if (pergunta.preco) {
    const preco = formatarPreco(cartao.preco);
    if (!preco) return { texto: null, motivo: 'cartão sem preço' };
    const antigo = lerPreco(cartao.antigo) != null && cartao.antigo ? formatarPreco(cartao.antigo) : '';
    const pag = String(cartao.pag ?? '').trim();
    partes.push(`${antigo ? `De ${antigo} por ${preco}` : `Está ${preco}`}${pag ? ` (${pag})` : ''}.`);
  }

  return { texto: partes.join(' ') };
}

/** Atalho: texto da cliente + cartão → resposta ou null. */
export function responder(texto, cartao) {
  return montarResposta(entenderPergunta(texto, cartao), cartao);
}
