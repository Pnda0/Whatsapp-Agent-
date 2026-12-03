// Desenho do story (cartão, chamada e enquadramento da mídia).
// Este arquivo NÃO importa nada do Node: roda igual no servidor (@napi-rs/canvas)
// e no navegador (CanvasRenderingContext2D), para a prévia bater com o story final.

export const W = 1080;
export const H = 1920;

export const CORES_DESTAQUE = {
  dourado: '#8a6420',
  preto: '#1c1a17',
  vinho: '#7d2638',
  verde: '#1d6b45',
};

const TINTA = '#1c1a17';
const SERIF = '"DM Serif Display"';
const SANS = 'Inter';

// Medidas do cartão (px no canvas 1080×1920).
export const CARTAO = {
  largura: 430,
  margemLateral: 48,
  base: 260, // distância da base do cartão ao fundo da tela
  raio: 26,
  pad: 28,
  logo: 88,
  logoDireita: 22,
};

// ---------------------------------------------------------------------------
// Dados
// ---------------------------------------------------------------------------

/** Aceita "120", "89,90", "89.90", "1.200,50", "R$ 99". Devolve número ou null. */
export function lerPreco(valor) {
  if (valor == null) return null;
  let s = String(valor).replace(/R\$|\s/gi, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // 1.200 = mil e duzentos
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** "R$ 120" para inteiro, "R$ 89,90" para decimal, com ponto de milhar. */
export function formatarPreco(valor) {
  const n = lerPreco(valor);
  if (n == null) return '';
  const inteiro = Math.abs(n - Math.round(n)) < 0.005;
  const texto = n.toLocaleString('pt-BR', {
    minimumFractionDigits: inteiro ? 0 : 2,
    maximumFractionDigits: inteiro ? 0 : 2,
  });
  return `R$ ${texto}`;
}

const limitar = (v, min, max, padrao) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
};

const texto = (v) => (v == null ? '' : String(v).trim());

function semAcento(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Normaliza o JSON do cartão e aplica os padrões da loja.
 * `cta` ausente usa o padrão; `cta: ""` esconde o botão.
 */
export function normalizarCartao(dados = {}, padroes = {}) {
  const acc = /^#[0-9a-f]{6}$/i.test(dados.acc || '') ? dados.acc : CORES_DESTAQUE[dados.acc] || padroes.acc || CORES_DESTAQUE.dourado;
  const cores = Array.isArray(dados.cores)
    ? dados.cores
        .map((c) => ({ n: texto(c?.n), c: /^#[0-9a-f]{3,8}$/i.test(c?.c || '') ? c.c : '#cccccc' }))
        .filter((c) => c.n)
    : [];
  const tams = Array.isArray(dados.tams) ? dados.tams.map(texto).filter(Boolean) : [];
  return {
    tipo: texto(dados.tipo),
    nome: texto(dados.nome),
    cores,
    tams,
    preco: lerPreco(dados.preco) == null ? '' : texto(dados.preco),
    antigo: lerPreco(dados.antigo) == null ? '' : texto(dados.antigo),
    pag: dados.pag === undefined ? texto(padroes.pag) : texto(dados.pag),
    chamada: texto(dados.chamada),
    cta: dados.cta === undefined ? texto(padroes.cta) : texto(dados.cta),
    lado: dados.lado === 'esq' ? 'esq' : 'dir',
    acc,
    zoom: limitar(dados.zoom, 1, 2.5, 1),
    px: limitar(dados.px, -1, 1, 0),
    py: limitar(dados.py, -1, 1, 0),
  };
}

export function ehPromocao(d) {
  return Boolean(d.antigo) || semAcento(d.tipo).startsWith('promo');
}

// ---------------------------------------------------------------------------
// Mídia em modo cover com zoom e deslocamento
// ---------------------------------------------------------------------------

/**
 * Onde desenhar uma mídia de `largura`×`altura` para cobrir o canvas.
 * px/py de -1 a 1 movem a mídia: positivo empurra para a direita/baixo
 * (mostra mais da esquerda/topo). Devolve {x, y, w, h} em px do canvas.
 */
export function enquadrar(largura, altura, { zoom = 1, px = 0, py = 0 } = {}) {
  const escala = Math.max(W / largura, H / altura) * zoom;
  const w = largura * escala;
  const h = altura * escala;
  const sobraX = w - W;
  const sobraY = h - H;
  return {
    x: (-sobraX / 2) * (1 - px),
    y: (-sobraY / 2) * (1 - py),
    w,
    h,
  };
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

// `larguraPrimeira` permite uma primeira linha mais curta (para não passar sob o logo).
function quebrarLinhas(ctx, txt, larguraMax, maxLinhas, larguraPrimeira = larguraMax) {
  const palavras = txt.split(/\s+/).filter(Boolean);
  const linhas = [];
  let atual = '';
  const cabe = (s) => ctx.measureText(s).width <= (linhas.length === 0 ? larguraPrimeira : larguraMax);

  for (let i = 0; i < palavras.length; i++) {
    let p = palavras[i];
    const tentativa = atual ? `${atual} ${p}` : p;
    if (cabe(tentativa)) {
      atual = tentativa;
      continue;
    }
    if (atual) linhas.push(atual);
    // Palavra maior que a linha: quebra por letra.
    while (!cabe(p)) {
      let k = p.length - 1;
      while (k > 1 && !cabe(p.slice(0, k))) k--;
      linhas.push(p.slice(0, k));
      p = p.slice(k);
    }
    atual = p;
  }
  if (atual) linhas.push(atual);

  if (linhas.length > maxLinhas) {
    const cortadas = linhas.slice(0, maxLinhas);
    let ultima = cortadas[maxLinhas - 1];
    while (ultima && !cabe(`${ultima}…`)) ultima = ultima.slice(0, -1).trimEnd();
    cortadas[maxLinhas - 1] = `${ultima}…`;
    return cortadas;
  }
  return linhas;
}

/** Maior tamanho de fonte (até `max`) para o texto caber em `largura`. */
function ajustarFonte(ctx, txt, { peso, familia, max, min, largura }) {
  let tam = max;
  ctx.font = `${peso} ${tam}px ${familia}`;
  while (tam > min && ctx.measureText(txt).width > largura) {
    tam -= 1;
    ctx.font = `${peso} ${tam}px ${familia}`;
  }
  return tam;
}

function retanguloArredondado(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}

function corClara(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.82;
}

// ---------------------------------------------------------------------------
// Cartão
// ---------------------------------------------------------------------------

// Espaçamentos verticais (ajustáveis num lugar só).
const ESP = {
  tipoLinha: 24,
  aposTipo: 8,
  nomeLinha: 46,
  aposNome: 16,
  corLinha: 30,
  corEntreLinhas: 6,
  corGap: 20,
  divisoria: 18, // espaço acima e abaixo da linha
  rotuloLinha: 20,
  tamLinha: 36,
  precoLinha: 46,
  aposDetalhes: 20,
  cta: 50,
};

/** Calcula posições de tudo sem desenhar. */
function medirCartao(ctx, d) {
  const { largura, pad, logo, logoDireita } = CARTAO;
  const interna = largura - pad * 2;
  const blocos = [];
  let y = pad;
  // Largura livre à esquerda do logo (o logo desce 44 px dentro do cartão).
  const limite = largura - logoDireita - logo - pad - 12;

  if (d.tipo) {
    ctx.font = `700 19px ${SANS}`;
    blocos.push({ tipo: 'tipo', y, texto: d.tipo.toUpperCase(), largura: limite });
    y += ESP.tipoLinha + ESP.aposTipo;
  }

  if (d.nome) {
    ctx.font = `400 44px ${SERIF}`;
    const linhas = quebrarLinhas(ctx, d.nome, interna, 3, d.tipo ? interna : limite);
    blocos.push({ tipo: 'nome', y, linhas });
    y += linhas.length * ESP.nomeLinha;
  }

  if (d.cores.length) {
    y += ESP.aposNome;
    ctx.font = `400 20px ${SANS}`;
    const itens = [];
    let x = 0;
    let linha = 0;
    for (const cor of d.cores) {
      const w = 20 + 8 + ctx.measureText(cor.n).width;
      if (x > 0 && x + w > interna) {
        x = 0;
        linha++;
      }
      itens.push({ ...cor, x, linha });
      x += w + ESP.corGap;
    }
    blocos.push({ tipo: 'cores', y, itens });
    y += (linha + 1) * ESP.corLinha + linha * ESP.corEntreLinhas;
  }

  const temTams = d.tams.length > 0;
  const temPreco = Boolean(d.preco);
  if (temTams || temPreco) {
    y += ESP.divisoria;
    blocos.push({ tipo: 'divisoria', y });
    y += 1 + ESP.divisoria;

    const alturaEsq = temTams ? ESP.rotuloLinha + 4 + ESP.tamLinha : 0;
    const alturaDir = temPreco ? ESP.rotuloLinha + 2 + ESP.precoLinha : 0;
    const altura = Math.max(alturaEsq, alturaDir);
    blocos.push({ tipo: 'detalhes', y, altura });
    y += altura;
  }

  if (d.cta) {
    y += ESP.aposDetalhes;
    blocos.push({ tipo: 'cta', y });
    y += ESP.cta;
  }

  y += pad;
  return { altura: Math.round(y), blocos, interna };
}

function desenharLogo(ctx, logo, cx, cy, d) {
  const r = CARTAO.logo / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.22)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r - 3, 0, Math.PI * 2);
  ctx.clip();
  if (logo) {
    const lw = logo.width;
    const lh = logo.height;
    const s = Math.max((r * 2) / lw, (r * 2) / lh);
    ctx.drawImage(logo, cx - (lw * s) / 2, cy - (lh * s) / 2, lw * s, lh * s);
  } else {
    // Sem logo: iniciais da loja na cor de destaque.
    ctx.fillStyle = d.acc;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = '#ffffff';
    ctx.font = `400 34px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.iniciais || '•', cx, cy + 2);
  }
  ctx.restore();
}

function desenharChamada(ctx, d) {
  const alt = 48;
  const padX = 22;
  const maxLarg = W - CARTAO.margemLateral * 2;
  const txt = d.chamada.toUpperCase();
  const tam = ajustarFonte(ctx, txt, { peso: 600, familia: SANS, max: 24, min: 16, largura: maxLarg - padX * 2 });
  ctx.font = `600 ${tam}px ${SANS}`;
  const larg = Math.min(maxLarg, ctx.measureText(txt).width + padX * 2);
  // Lado oposto ao cartão.
  const x = d.lado === 'dir' ? CARTAO.margemLateral : W - CARTAO.margemLateral - larg;
  const y = 260;
  ctx.save();
  ctx.fillStyle = TINTA;
  retanguloArredondado(ctx, x, y, larg, alt, alt / 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(txt, x + larg / 2, y + alt / 2 + 1);
  ctx.restore();
}

/**
 * Desenha a camada do cartão (transparente fora dele) em `ctx`, que deve ser 1080×1920.
 * `logo`: imagem já carregada (ou null). `d`: saída de normalizarCartao (+ iniciais opcional).
 */
export function desenharCartao(ctx, d, { logo = null } = {}) {
  const { largura, margemLateral, base, raio, pad, logo: logoTam, logoDireita } = CARTAO;
  const { altura, blocos, interna } = medirCartao(ctx, d);
  const x0 = d.lado === 'esq' ? margemLateral : W - margemLateral - largura;
  const y0 = H - base - altura;
  const promo = ehPromocao(d);

  if (d.chamada) desenharChamada(ctx, d);

  // Fundo
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.18)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  retanguloArredondado(ctx, x0, y0, largura, altura, raio);
  ctx.fill();
  ctx.restore();

  const cx = x0 + pad;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  for (const b of blocos) {
    const top = y0 + b.y;
    switch (b.tipo) {
      case 'tipo': {
        ctx.fillStyle = d.acc;
        const tam = ajustarFonte(ctx, b.texto, { peso: 700, familia: SANS, max: 19, min: 13, largura: b.largura });
        ctx.font = `700 ${tam}px ${SANS}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '1.5px';
        ctx.fillText(b.texto, cx, top + ESP.tipoLinha / 2);
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
        break;
      }
      case 'nome': {
        ctx.fillStyle = TINTA;
        ctx.font = `400 44px ${SERIF}`;
        b.linhas.forEach((l, i) => ctx.fillText(l, cx, top + i * ESP.nomeLinha + ESP.nomeLinha / 2));
        break;
      }
      case 'cores': {
        ctx.font = `400 20px ${SANS}`;
        for (const it of b.itens) {
          const meio = top + it.linha * (ESP.corLinha + ESP.corEntreLinhas) + ESP.corLinha / 2;
          ctx.beginPath();
          ctx.arc(cx + it.x + 10, meio, 10, 0, Math.PI * 2);
          ctx.fillStyle = it.c;
          ctx.fill();
          if (corClara(it.c)) {
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#cfc8bc';
            ctx.stroke();
          }
          ctx.fillStyle = '#3a362f';
          ctx.fillText(it.n, cx + it.x + 28, meio + 1);
        }
        break;
      }
      case 'divisoria': {
        ctx.fillStyle = '#e6dfd3';
        ctx.fillRect(cx, top, interna, 1);
        break;
      }
      case 'detalhes': {
        const direita = x0 + largura - pad;
        if (d.tams.length) {
          ctx.textAlign = 'left';
          ctx.fillStyle = '#5f5a52';
          ctx.font = `400 16px ${SANS}`;
          if ('letterSpacing' in ctx) ctx.letterSpacing = '1px';
          ctx.fillText('TAMANHOS', cx, top + ESP.rotuloLinha / 2);
          if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
          const tams = d.tams.join(' · ');
          const tam = ajustarFonte(ctx, tams, { peso: 700, familia: SANS, max: 28, min: 16, largura: interna * 0.58 });
          ctx.font = `700 ${tam}px ${SANS}`;
          ctx.fillStyle = TINTA;
          ctx.fillText(tams, cx, top + ESP.rotuloLinha + 4 + ESP.tamLinha / 2);
        }
        if (d.preco) {
          ctx.textAlign = 'right';
          const alturaDir = ESP.rotuloLinha + 2 + ESP.precoLinha;
          const topoDir = top + (b.altura - alturaDir); // alinha pela base
          ctx.font = `400 16px ${SANS}`;
          ctx.fillStyle = '#5f5a52';
          const linhaCima = d.antigo ? `de ${formatarPreco(d.antigo)}` : d.pag;
          if (linhaCima) {
            const ly = topoDir + ESP.rotuloLinha / 2;
            ctx.fillText(linhaCima, direita, ly);
            if (d.antigo) {
              const lw = ctx.measureText(linhaCima).width;
              ctx.fillRect(direita - lw, ly, lw, 1.5);
            }
          }
          const precoTxt = formatarPreco(d.preco);
          const larguraMax = d.tams.length ? interna * 0.42 - 8 : interna;
          const tam = ajustarFonte(ctx, precoTxt, { peso: 700, familia: SANS, max: 40, min: 24, largura: larguraMax });
          ctx.font = `700 ${tam}px ${SANS}`;
          ctx.fillStyle = promo ? d.acc : TINTA;
          ctx.fillText(precoTxt, direita, topoDir + ESP.rotuloLinha + 2 + ESP.precoLinha / 2);
          ctx.textAlign = 'left';
        }
        break;
      }
      case 'cta': {
        ctx.fillStyle = d.antigo ? TINTA : d.acc;
        retanguloArredondado(ctx, cx, top, interna, ESP.cta, 14);
        ctx.fill();
        const tam = ajustarFonte(ctx, d.cta, { peso: 600, familia: SANS, max: 21, min: 14, largura: interna - 32 });
        ctx.font = `600 ${tam}px ${SANS}`;
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(d.cta, cx + interna / 2, top + ESP.cta / 2 + 1);
        ctx.textAlign = 'left';
        break;
      }
    }
  }
  ctx.restore();

  // Logo: 22 px da borda direita do cartão, metade para fora (top −44).
  const lx = x0 + largura - logoDireita - logoTam / 2;
  const ly = y0;
  desenharLogo(ctx, logo, lx, ly, d);

  return { x: x0, y: y0, largura, altura };
}
