// Lê as cores da peça numa foto com o Claude Haiku (API da Anthropic).
// A IA só SUGERE: a página preenche as cores e a funcionária confere antes de postar,
// porque o robô do Direct responde as clientes com base nessas cores.
import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';

export const MODELO_CORES = 'claude-haiku-5-5';
export const MAX_CORES = 6;
const MAX_NOME = 14; // mesmo limite do campo "Nome da cor" na página

// Foto reduzida: ~1.000 tokens de imagem, o bastante para ver a cor e bem mais barato.
const LADO_MAX = 1024;

const INSTRUCOES = `Você ajuda uma loja de roupas brasileira a preencher o cartão de um story do Instagram.
A foto mostra uma peça à venda: sozinha, no cabide, num manequim ou vestida por alguém. Às vezes aparecem várias peças iguais em cores diferentes.

Liste as cores da peça à venda. Não liste as cores do fundo, da pele, do cabelo nem de acessórios que claramente não são o produto.
- Se aparecem várias peças iguais em cores diferentes, liste cada cor.
- Se algum texto na imagem diz que a peça também existe em outra cor (ex.: "tbm tem em vermelho"), inclua essa cor no fim da lista, com um tom típico dela.
- Peça de uma cor só com detalhes pequenos: liste só a cor principal.
- Estampa: use "Estampado", ou "Floral", "Xadrez", "Listrado", "Poá" ou "Animal print" quando for claro.
- Use nomes curtos que uma vendedora usaria, com a primeira letra maiúscula e no máximo ${MAX_NOME} caracteres. Exemplos: Preto, Branco, Off-white, Bege, Nude, Caramelo, Marrom, Vinho, Vermelho, Rosa, Rosa bebê, Pink, Lilás, Roxo, Azul, Azul marinho, Azul bebê, Jeans, Verde, Verde militar, Verde água, Amarelo, Mostarda, Laranja, Terracota, Coral, Cinza, Dourado, Prata.
- "hex" é o tom como aparece na foto, no formato #rrggbb (para a bolinha de cor do cartão).
- No máximo ${MAX_CORES} cores, da mais presente para a menos presente.
- Se não der para saber qual é a peça (foto sem roupa, escura demais), devolva a lista vazia.`;

const ESQUEMA = {
  type: 'object',
  properties: {
    cores: {
      type: 'array',
      items: {
        type: 'object',
        properties: { nome: { type: 'string' }, hex: { type: 'string' } },
        required: ['nome', 'hex'],
        additionalProperties: false,
      },
    },
  },
  required: ['cores'],
  additionalProperties: false,
};

export class ErroIA extends Error {
  constructor(mensagem, status = 502) {
    super(mensagem);
    this.name = 'ErroIA';
    this.status = status;
    this.publicMessage = mensagem;
  }
}

/** Limpa a resposta da IA para o formato do cartão: [{ n, c }], sem repetidas, no máximo 6. */
export function normalizarCores(lista) {
  const vistas = new Set();
  const saida = [];
  for (const item of Array.isArray(lista) ? lista : []) {
    let n = String(item?.nome ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOME).trim();
    if (!n) continue;
    n = n[0].toLocaleUpperCase('pt-BR') + n.slice(1);
    const chave = n.toLocaleLowerCase('pt-BR');
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    let c = String(item?.hex ?? '').trim().toLowerCase();
    if (/^#?[0-9a-f]{3}$/.test(c)) c = '#' + [...c.replace('#', '')].map((d) => d + d).join('');
    if (/^[0-9a-f]{6}$/.test(c)) c = '#' + c;
    if (!/^#[0-9a-f]{6}$/.test(c)) c = '#888888';
    saida.push({ n, c });
    if (saida.length >= MAX_CORES) break;
  }
  return saida;
}

/** Traduz os erros do SDK para mensagens em português para a página. */
function traduzirErro(e) {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    return new ErroIA('A chave da Anthropic é inválida. Confira ANTHROPIC_API_KEY no .env.', 503);
  }
  if (e instanceof Anthropic.RateLimitError) return new ErroIA('Muitas leituras de cor agora. Tente de novo em instantes.', 429);
  if (e instanceof Anthropic.BadRequestError) return new ErroIA('A IA não aceitou esta foto.', 422);
  if (e instanceof Anthropic.APIConnectionError) return new ErroIA('Sem conexão com a IA. Tente de novo.', 503);
  if (e instanceof Anthropic.APIError) return new ErroIA('A IA está indisponível agora. Tente de novo em instantes.', 503);
  return e;
}

/**
 * @param {object} opts
 * @param {object} [opts.cliente]  cliente da Anthropic (injetado nos testes)
 * @param {string} [opts.modelo]
 * @param {object} [opts.log]
 * @returns {{ lerCores(imagem: Buffer|string): Promise<{cores: {n:string,c:string}[], uso: object}> }}
 */
export function criarLeitorDeCores({ cliente, modelo = MODELO_CORES, log = { info() {}, warn() {} } } = {}) {
  // Sem argumentos o SDK usa ANTHROPIC_API_KEY (ou o login do `ant auth login`).
  const anthropic = cliente ?? new Anthropic({ timeout: 45_000 });

  return {
    async lerCores(imagem) {
      const jpg = await sharp(imagem, { failOn: 'none' })
        .rotate()
        .resize(LADO_MAX, LADO_MAX, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer();

      const inicio = Date.now();
      let resposta;
      try {
        resposta = await anthropic.messages.create({
          model: modelo,
          max_tokens: 4000,
          system: INSTRUCOES,
          output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpg.toString('base64') } },
                { type: 'text', text: 'Quais são as cores da peça desta foto?' },
              ],
            },
          ],
        });
      } catch (e) {
        log.warn('ia: falha ao ler cores', { erro: e.message, status: e.status });
        throw traduzirErro(e);
      }

      const uso = { entrada: resposta.usage?.input_tokens, saida: resposta.usage?.output_tokens, ms: Date.now() - inicio };
      if (resposta.stop_reason === 'refusal') {
        log.warn('ia: recusou a foto', uso);
        return { cores: [], uso };
      }
      if (resposta.stop_reason === 'max_tokens') {
        log.warn('ia: resposta cortada', uso);
        throw new ErroIA('A IA não terminou a leitura. Tente de novo.');
      }
      const texto = resposta.content.find((b) => b.type === 'text')?.text ?? '';
      let json;
      try {
        json = JSON.parse(texto);
      } catch {
        log.warn('ia: resposta sem JSON', uso);
        throw new ErroIA('A IA respondeu num formato inesperado. Tente de novo.');
      }
      const cores = normalizarCores(json.cores);
      log.info('ia: cores lidas', { ...uso, cores: cores.length });
      return { cores, uso };
    },
  };
}

/** Limite diário de leituras por loja (em memória), para um erro na página não virar gasto alto. */
export function criarLimiteIA({ porDia = 300, agora = () => new Date() } = {}) {
  const contas = new Map();
  return {
    usar(lojaId) {
      const dia = agora().toISOString().slice(0, 10);
      const chave = `${lojaId}:${dia}`;
      const n = (contas.get(chave) ?? 0) + 1;
      if (n > porDia) return false;
      contas.set(chave, n);
      if (contas.size > 1000) for (const k of contas.keys()) if (!k.endsWith(dia)) contas.delete(k);
      return true;
    },
  };
}
