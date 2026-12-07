// Desenho do story (cartão, chamada e enquadramento da mídia).
// Portado do "Gerador de Stories 2" (o gerador que as funcionárias já usam).
// Este arquivo NÃO importa nada do Node: roda igual no servidor (@napi-rs/canvas)
// e na página da funcionária (canvas do navegador), para a prévia bater com o story final.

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

// Posição do cartão e da chamada na tela.
export const CARTAO = { margem: 48, base: 260, topoChamada: 260 };

// Medidas de cada formato antes da escala (`esc`, o "Tamanho do texto").
//   alto:  "Vertical" do Gerador de Stories 2 (420 px, tamanhos e preço empilhados; padrão)
//   largo: "Horizontal" do gerador (600 px, tamanhos à esquerda, preço à direita)
export const FORMATOS = {
  largo: {
    largura: 600, pad: 38, raio: 34, logo: 120, logoBorda: 28,
    tipo: 27, blocoTipo: 52, nome: 62, linhaNome: 65, linhasNome: 3,
    cor: 28, linhaCor: 42, espacoCor: 22, gapCores: 16,
    empilhado: false, rotulo: 22, tams: 40, preco: 88,
    gapCta: 22, cta: 70, raioCta: 18, fonteCta: 30,
  },
  alto: {
    largura: 420, pad: 38, raio: 34, logo: 120, logoBorda: 28,
    tipo: 27, blocoTipo: 52, nome: 62, linhaNome: 65, linhasNome: 4,
    cor: 28, linhaCor: 42, espacoCor: 22, gapCores: 16,
    empilhado: true, rotulo: 22, tams: 42, blocoTams: 78, gapPreco: 18, linhaSub: 30, preco: 92, blocoPreco: 92,
    gapCta: 22, cta: 70, raioCta: 18, fonteCta: 30,
  },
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

/** "R$ 120" para inteiro, "R$ 89,90" para decimal (igual ao gerador). */
export function formatarPreco(valor) {
  const n = lerPreco(valor);
  if (n == null) return '';
  const inteiro = Math.abs(n - Math.round(n)) < 0.005;
  return `R$ ${inteiro ? String(Math.round(n)) : n.toFixed(2).replace('.', ',')}`;
}

const limitar = (v, min, max, padrao) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
};
const texto = (v) => (v == null ? '' : String(v));
const ponto = (p) => (p && Number.isFinite(+p.x) && Number.isFinite(+p.y) ? { x: +p.x, y: +p.y } : null);

function semAcento(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Normaliza o JSON do cartão (formato do gerador) e aplica os padrões da loja.
 * Campos do gerador: tipo, nome, cores[{n,c}], tams[], preco, antigo, pag, chamada, cta,
 * lado (esq|dir), formato (alto|largo), acc, zoom (1–2,5), px/py (−1–1), esc (0,8–1,6), pos/cpos ({x,y} ou null), som.
 */
export function normalizarCartao(dados = {}, padroes = {}) {
  const acc = /^#[0-9a-f]{6}$/i.test(dados.acc || '') ? dados.acc : CORES_DESTAQUE[dados.acc] || padroes.acc || CORES_DESTAQUE.dourado;
  const cores = Array.isArray(dados.cores)
    ? dados.cores
        .map((c) => ({ n: texto(c?.n).slice(0, 20), c: /^#[0-9a-f]{6}$/i.test(c?.c || '') ? c.c : '#888888' }))
        .filter((c) => c.n.trim() || c.c)
    : [];
  return {
    tipo: texto(dados.tipo ?? 'Novidade').slice(0, 30),
    nome: texto(dados.nome).slice(0, 60),
    cores,
    tams: Array.isArray(dados.tams) ? dados.tams.map((t) => texto(t).trim()).filter(Boolean) : [],
    preco: texto(dados.preco).trim(),
    antigo: texto(dados.antigo).trim(),
    pag: dados.pag === undefined ? texto(padroes.pag ?? 'Pix ou dinheiro') : texto(dados.pag),
    chamada: texto(dados.chamada).slice(0, 40),
    cta: texto(dados.cta ?? padroes.cta ?? ''),
    lado: dados.lado === 'esq' ? 'esq' : 'dir',
    formato: dados.formato === 'largo' || dados.forma === 'horiz' ? 'largo' : 'alto', // forma: nome no gerador
    acc,
    zoom: limitar(dados.zoom, 1, 2.5, 1),
    px: limitar(dados.px, -1, 1, 0),
    py: limitar(dados.py, -1, 1, 0),
    esc: limitar(dados.esc, 0.8, 1.6, 1.2),
    pos: ponto(dados.pos),
    cpos: ponto(dados.cpos),
    som: dados.som !== false,
  };
}

export function ehPromocao(d) {
  return Boolean(lerPreco(d.antigo) != null && d.antigo) || semAcento(d.tipo || '').startsWith('promo');
}

// ---------------------------------------------------------------------------
// Mídia em modo cover com zoom e deslocamento (mesma conta do gerador)
// ---------------------------------------------------------------------------

/**
 * Onde desenhar uma mídia de `largura`×`altura` para cobrir o canvas.
 * px/py de −1 a 1: positivo mostra mais da direita/de baixo (a mídia anda para a esquerda/cima),
 * como ao arrastar no gerador. Devolve {x, y, w, h} em px do canvas.
 */
export function enquadrar(largura, altura, { zoom = 1, px = 0, py = 0 } = {}) {
  const escala = Math.max(W / largura, H / altura) * zoom;
  const w = largura * escala;
  const h = altura * escala;
  return { x: (W - w) / 2 - (px * (w - W)) / 2, y: (H - h) / 2 - (py * (h - H)) / 2, w, h };
}

// ---------------------------------------------------------------------------
// Ajudantes de desenho
// ---------------------------------------------------------------------------

function rr(ctx, x, y, w, h, r) {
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

function quebrar(ctx, txt, max) {
  const palavras = txt.split(/\s+/).filter(Boolean);
  const linhas = [];
  let linha = '';
  for (const p of palavras) {
    const t = linha ? `${linha} ${p}` : p;
    if (ctx.measureText(t).width > max && linha) {
      linhas.push(linha);
      linha = p;
    } else linha = t;
  }
  if (linha) linhas.push(linha);
  return linhas;
}

function luminancia(hex) {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000;
}

// ---------------------------------------------------------------------------
// Desenho
// ---------------------------------------------------------------------------

/**
 * Desenha a chamada e o cartão em `ctx` (1080×1920), sem fundo.
 * @param {object} d      saída de normalizarCartao
 * @param {object} opts   { logo: imagem carregada ou null, iniciais: texto se não houver logo,
 *                          placeholder: mostra "Nome da peça" quando vazio (prévia) }
 * @returns {{cartao:{x,y,w,h}, chamada:{x,y,w,h}|null}} áreas para arrastar na prévia
 */
export function desenharCartao(ctx, d, { logo = null, iniciais = '', placeholder = false } = {}) {
  const acc = d.acc;
  let chamada = null;

  // --- chamada do topo ---
  if (d.chamada.trim()) {
    const Z = d.esc;
    ctx.font = '600 34px Inter';
    const t = d.chamada.trim().toUpperCase();
    const tw = ctx.measureText(t).width;
    const pw = (tw + 60) * Z;
    const ph = 66 * Z;
    let px = d.lado === 'dir' ? CARTAO.margem : W - CARTAO.margem - pw;
    let py = CARTAO.topoChamada;
    if (d.cpos) {
      px = Math.max(0, Math.min(W - pw, d.cpos.x));
      py = Math.max(0, Math.min(H - ph, d.cpos.y));
    }
    chamada = { x: px, y: py, w: pw, h: ph };
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(Z, Z);
    rr(ctx, 0, 0, tw + 60, 66, 33);
    ctx.fillStyle = TINTA;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(t, 30, 34);
    ctx.restore();
    ctx.textBaseline = 'alphabetic';
  }

  // --- medidas do cartão ---
  const M = FORMATOS[d.formato] ?? FORMATOS.alto;
  const { largura: cw, pad, logo: LG } = M;
  const iw = cw - pad * 2;
  ctx.font = `${M.nome}px ${SERIF}`;
  const nome = d.nome.trim() || (placeholder ? 'Nome da peça' : '');
  const tl = quebrar(ctx, nome, iw).slice(0, M.linhasNome);

  ctx.font = `${M.cor}px Inter`;
  const bola = M.cor; // diâmetro da bolinha = tamanho da fonte
  const linhasCores = [];
  let linha = [];
  let lw = 0;
  for (const c of d.cores) {
    const w = bola + 10 + ctx.measureText(c.n.trim()).width;
    if (linha.length && lw + M.espacoCor + w > iw) {
      linhasCores.push(linha);
      linha = [];
      lw = 0;
    }
    linha.push([c, w]);
    lw += (linha.length > 1 ? M.espacoCor : 0) + w;
  }
  if (linha.length) linhasCores.push(linha);

  const preco = formatarPreco(d.preco) || (d.preco.trim() ? `R$ ${d.preco.trim()}` : '');
  const ant = formatarPreco(d.antigo);
  const sub = ant ? `de ${ant}` : d.pag.trim();
  const temMeio = d.tams.length || preco;
  // Largo: tamanhos à esquerda e preço à direita. Alto: um embaixo do outro.
  const alturaMeio = !temMeio
    ? 0
    : M.empilhado
      ? 20 + 1 + 20 + (d.tams.length ? M.blocoTams : 0) + (preco ? (d.tams.length ? M.gapPreco : 0) + (sub ? M.linhaSub : 0) + M.blocoPreco : 0)
      : 20 + 1 + 20 + 120;
  const h =
    pad + M.blocoTipo + tl.length * M.linhaNome +
    (linhasCores.length ? M.gapCores + linhasCores.length * M.linhaCor : 0) +
    alturaMeio +
    (d.cta.trim() ? M.gapCta + M.cta : 0) +
    pad;
  const Z = Math.min(d.esc, (W - 40) / cw);
  const RW = cw * Z;
  const RH = h * Z;
  let X = d.lado === 'dir' ? W - CARTAO.margem - RW : CARTAO.margem;
  let Y = H - CARTAO.base - RH;
  if (d.pos) {
    X = Math.max(0, Math.min(W - RW, d.pos.x));
    Y = Math.max((LG * Z) / 2 + 4, Math.min(H - RH, d.pos.y));
  }
  const cartao = { x: X, y: Y - (LG * Z) / 2, w: RW, h: RH + (LG * Z) / 2, topo: Y, altura: RH };

  ctx.save();
  ctx.translate(X, Y);
  ctx.scale(Z, Z);

  // fundo
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.18)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 10;
  rr(ctx, 0, 0, cw, h, M.raio);
  ctx.fillStyle = 'rgba(255,255,255,.95)';
  ctx.fill();
  ctx.restore();

  // logo (metade para fora do cartão)
  const lx = cw - M.logoBorda - LG;
  const ly = -LG / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.22)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 5;
  ctx.beginPath();
  ctx.arc(lx + LG / 2, ly + LG / 2, LG / 2 + 4, 0, 7);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(lx + LG / 2, ly + LG / 2, LG / 2, 0, 7);
  ctx.clip();
  if (logo) {
    ctx.drawImage(logo, lx, ly, LG, LG);
  } else {
    ctx.fillStyle = acc;
    ctx.fillRect(lx, ly, LG, LG);
    ctx.fillStyle = '#fff';
    ctx.font = `${Math.round(LG * 0.38)}px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(iniciais || '•', lx + LG / 2, ly + LG / 2 + 2);
  }
  ctx.restore();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  let cy = pad;

  // tipo
  ctx.fillStyle = acc;
  ctx.font = `700 ${M.tipo}px Inter`;
  ctx.fillText(d.tipo.trim().toUpperCase(), pad, cy + 5);
  cy += M.blocoTipo;

  // nome
  ctx.fillStyle = TINTA;
  ctx.font = `${M.nome}px ${SERIF}`;
  for (const l of tl) {
    ctx.fillText(l, pad, cy);
    cy += M.linhaNome;
  }

  // cores
  if (linhasCores.length) {
    cy += M.gapCores;
    ctx.font = `${M.cor}px Inter`;
    for (const r of linhasCores) {
      let ox = pad;
      for (const [c, w] of r) {
        ctx.beginPath();
        ctx.arc(ox + bola / 2, cy + M.linhaCor * 0.43, bola / 2, 0, 7);
        ctx.fillStyle = c.c;
        ctx.fill();
        if (luminancia(c.c) > 215) {
          ctx.strokeStyle = '#cfc8bc';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.fillStyle = '#3a362f';
        ctx.fillText(c.n.trim(), ox + bola + 10, cy + 4);
        ox += w + M.espacoCor;
      }
      cy += M.linhaCor;
    }
  }

  /** Maior fonte (de `max` para baixo) em que `t` cabe em `largura`. */
  const caber = (t, peso, max, min, largura) => {
    let fs = max;
    do {
      ctx.font = `${peso} ${fs}px Inter`;
      fs--;
    } while (ctx.measureText(t).width > largura && fs > min);
  };
  const riscar = (x, y, alinhadoDireita) => {
    const tw = ctx.measureText(sub).width;
    ctx.fillRect(alinhadoDireita ? x - tw : x, y, tw, 2);
  };

  // tamanhos e preço
  if (temMeio && M.empilhado) {
    cy += 20;
    ctx.fillStyle = '#e6dfd3';
    ctx.fillRect(pad, cy, iw, 2);
    cy += 21;
    if (d.tams.length) {
      ctx.fillStyle = '#5f5a52';
      ctx.font = `${M.rotulo}px Inter`;
      ctx.fillText('TAMANHOS', pad, cy + 2);
      caber(d.tams.join(' · '), 700, M.tams, 20, iw);
      ctx.fillStyle = TINTA;
      ctx.fillText(d.tams.join(' · '), pad, cy + 32);
      cy += M.blocoTams;
      if (preco) cy += M.gapPreco;
    }
    if (preco) {
      if (sub) {
        ctx.fillStyle = '#5f5a52';
        ctx.font = `${M.rotulo}px Inter`;
        ctx.fillText(sub, pad, cy + 2);
        if (ant) riscar(pad, cy + 14, false);
        cy += M.linhaSub;
      }
      caber(preco, 800, M.preco, 40, iw);
      ctx.fillStyle = ant ? acc : TINTA;
      ctx.fillText(preco, pad, cy);
      cy += M.blocoPreco;
    }
  } else if (temMeio) {
    cy += 20;
    ctx.fillStyle = '#e6dfd3';
    ctx.fillRect(pad, cy, iw, 2);
    cy += 21;
    ctx.font = `800 ${M.preco}px Inter`;
    const pW = preco ? ctx.measureText(preco).width : 0;
    if (d.tams.length) {
      ctx.fillStyle = '#5f5a52';
      ctx.font = `${M.rotulo}px Inter`;
      ctx.fillText('TAMANHOS', pad, cy + 52);
      caber(d.tams.join(' · '), 700, M.tams, 20, iw - pW - 28);
      ctx.fillStyle = TINTA;
      ctx.fillText(d.tams.join(' · '), pad, cy + 80);
    }
    if (preco) {
      ctx.textAlign = 'right';
      ctx.font = `${M.rotulo}px Inter`;
      ctx.fillStyle = '#5f5a52';
      ctx.fillText(sub, cw - pad, cy + 4);
      if (ant) riscar(cw - pad, cy + 16, true);
      ctx.font = `800 ${M.preco}px Inter`;
      ctx.fillStyle = ant ? acc : TINTA;
      ctx.fillText(preco, cw - pad, cy + 30);
      ctx.textAlign = 'left';
    }
    cy += 120;
  }

  // botão
  if (d.cta.trim()) {
    cy += M.gapCta;
    rr(ctx, pad, cy, iw, M.cta, M.raioCta);
    ctx.fillStyle = d.antigo.trim() ? TINTA : acc;
    ctx.fill();
    ctx.fillStyle = '#fff';
    caber(d.cta.trim(), 600, M.fonteCta, 16, iw - 32);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.cta.trim(), cw / 2, cy + M.cta / 2 + 1);
  }

  ctx.restore();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  return { cartao, chamada };
}

/**
 * Desenha o story completo (fundo + mídia + cartão). Usado na prévia do navegador.
 * @param {object} midia  { fonte: imagem/vídeo, largura, altura } ou null
 * @returns {{cartao, chamada, midia:{w,h}|null}}
 */
export function desenharStory(ctx, d, { midia = null, logo = null, iniciais = '', placeholder = true } = {}) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#e9e4dc';
  ctx.fillRect(0, 0, W, H);
  let mg = null;
  if (midia?.largura && midia?.altura) {
    const q = enquadrar(midia.largura, midia.altura, d);
    ctx.drawImage(midia.fonte, q.x, q.y, q.w, q.h);
    mg = { w: q.w, h: q.h };
  } else if (placeholder) {
    ctx.fillStyle = '#8a8378';
    ctx.font = '600 44px Inter';
    ctx.textAlign = 'center';
    ctx.fillText('Toque aqui para escolher', W / 2, 820);
    ctx.fillText('a foto ou o vídeo da peça', W / 2, 884);
    ctx.textAlign = 'left';
  }
  return { ...desenharCartao(ctx, d, { logo, iniciais, placeholder }), midia: mg };
}
