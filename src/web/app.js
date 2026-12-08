// Página da funcionária: fila de fotos/vídeos (envio em lote) + gerador de story + Postar / Baixar.
// O desenho vem de /js/layout.js, o mesmo arquivo que o servidor usa para gerar o story final.
import { W, H, normalizarCartao, desenharStory } from '/js/layout.js';

const $ = (id) => document.getElementById(id);
const cv = $('cv');
const cx = cv.getContext('2d');
const vid = $('vid');

const TIPOS = ['Novidade', 'Promoção', 'Últimas peças', 'Lançamento'];
const PRESETS = [['Preto', '#1c1a17'], ['Branco', '#ffffff'], ['Bege', '#d9c4a3'], ['Marrom', '#7a4a2b'], ['Vinho', '#8c2f45'], ['Vermelho', '#c42b2b'], ['Rosa', '#e89bb0'], ['Laranja', '#e07a2e'], ['Amarelo', '#f1dc7e'], ['Verde', '#1d8a4a'], ['Azul', '#2a5ca8'], ['Lilás', '#a78bc9'], ['Cinza', '#a9adb3'], ['Estampado', '#c9a46a']];
// G1, G2 e G3 são plus size (vêm depois do XG).
const TAMS = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'G1', 'G2', 'G3', 'Único'];
const ACCS = [['Dourado', '#8a6420'], ['Preto', '#1c1a17'], ['Vinho', '#7d2638'], ['Verde', '#1d6b45']];
// Campos que passam de uma peça para a próxima (a funcionária não precisa repetir).
const FIXOS = ['tipo', 'pag', 'lado', 'formato', 'acc', 'esc', 'som'];
const STATUS = { na_fila: 'Na fila', processando: 'Publicando…', agendado: 'Agendado', publicado: 'Publicado', erro: 'Erro', cancelado: 'Cancelado' };

let LOJA = null;
let TZ = 'America/Maceio';
let LIMITES = { bytesPorArquivo: 300 * 1024 * 1024 };
let IA = { cores: false };
let DEF = null;
let S = null; // cartão em edição
let rascunhos = [];
let posts = [];
let atual = null; // rascunho selecionado
let midia = null; // { fonte, largura, altura, video }
let logo = null;
let iniciais = '';

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

async function api(metodo, url, corpo) {
  const r = await fetch(url, {
    method: metodo,
    headers: corpo ? { 'Content-Type': 'application/json' } : {},
    body: corpo ? JSON.stringify(corpo) : undefined,
    credentials: 'same-origin',
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/api/login') {
    mostrarLogin();
    throw new Error(j.erro || 'Entre com o PIN da loja.');
  }
  if (!r.ok) {
    const e = new Error(j.erro || 'Algo deu errado. Tente de novo.');
    e.status = r.status;
    throw e;
  }
  return j;
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

const slugDaUrl = new URLSearchParams(location.search).get('loja');
if (slugDaUrl) localStorage.setItem('loja-slug', slugDaUrl);

function mostrarLogin() {
  $('telaApp').hidden = true;
  $('telaLogin').hidden = false;
  $('pin').value = '';
  $('pin').focus();
}

$('formLogin').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginErro').textContent = '';
  try {
    await api('POST', '/api/login', { slug: localStorage.getItem('loja-slug') || '', pin: $('pin').value });
    await iniciar();
  } catch (err) {
    $('loginErro').textContent = err.message;
    $('pin').select();
  }
});

$('sair').onclick = async () => {
  await api('POST', '/api/logout').catch(() => {});
  location.reload();
};

// ---------------------------------------------------------------------------
// Estado do cartão
// ---------------------------------------------------------------------------

const lerFixos = () => {
  try {
    return JSON.parse(localStorage.getItem('stories-fixos') || '{}');
  } catch {
    return {};
  }
};
const guardarFixos = () => {
  try {
    localStorage.setItem('stories-fixos', JSON.stringify(Object.fromEntries(FIXOS.map((k) => [k, S[k]]))));
  } catch {
    /* modo privado */
  }
};

/** Rascunho novo herda os campos fixos da última peça; já editado volta como estava. */
function estadoDe(dados) {
  const vazio = !dados || !Object.keys(dados).length;
  const base = { ...DEF, ...(vazio ? lerFixos() : dados) };
  base.cores = (base.cores || []).map((c) => ({ ...c }));
  base.tams = [...(base.tams || [])];
  return base;
}

// ---------------------------------------------------------------------------
// Formulário (igual ao gerador)
// ---------------------------------------------------------------------------

function chip(label, pressed, on, dot) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'chip';
  b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
  if (dot) {
    const d = document.createElement('span');
    d.className = 'dot';
    d.style.background = dot;
    b.append(d);
  }
  b.append(label);
  b.onclick = on;
  return b;
}

function renderUI() {
  $('tipos').replaceChildren(...TIPOS.map((t) => chip(t, S.tipo === t, () => { S.tipo = t; $('tipo').value = t; upd(); })));
  $('presets').replaceChildren(
    ...PRESETS.filter((p) => !S.cores.some((c) => c.n === p[0])).map((p) => chip(p[0], false, () => { S.cores.push({ n: p[0], c: p[1] }); upd(); }, p[1])),
    chip('+ Outra', false, () => {
      S.cores.push({ n: '', c: '#888888' });
      upd();
      const ins = $('cores').querySelectorAll('input[type=text]');
      ins[ins.length - 1]?.focus();
    }),
  );
  $('cores').replaceChildren(
    ...S.cores.map((c, i) => {
      const r = document.createElement('div');
      r.className = 'crow';
      const k = document.createElement('input');
      k.type = 'color';
      k.value = c.c;
      k.setAttribute('aria-label', 'Tom da cor');
      k.oninput = () => { c.c = k.value; sync(); };
      const t = document.createElement('input');
      t.type = 'text';
      t.value = c.n;
      t.maxLength = 14;
      t.placeholder = 'Nome da cor';
      t.setAttribute('aria-label', 'Nome da cor');
      t.oninput = () => { c.n = t.value; sync(); };
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'x';
      x.textContent = '×';
      x.setAttribute('aria-label', 'Remover ' + (c.n || 'cor'));
      x.onclick = () => { S.cores.splice(i, 1); upd(); };
      r.append(k, t, x);
      return r;
    }),
  );
  $('tams').replaceChildren(...TAMS.map((t) => chip(t, S.tams.includes(t), () => {
    S.tams = S.tams.includes(t) ? S.tams.filter((x) => x !== t) : TAMS.filter((x) => x === t || S.tams.includes(x));
    upd();
  })));
  $('formatos').replaceChildren(
    chip('Vertical', S.formato !== 'largo', () => { S.formato = 'alto'; upd(); }),
    chip('Horizontal', S.formato === 'largo', () => { S.formato = 'largo'; upd(); }),
  );
  $('lados').replaceChildren(
    chip('Esquerda', S.lado === 'esq' && !S.pos, () => { S.lado = 'esq'; S.pos = null; S.cpos = null; upd(); }),
    chip('Direita', S.lado === 'dir' && !S.pos, () => { S.lado = 'dir'; S.pos = null; S.cpos = null; upd(); }),
  );
  $('accs').replaceChildren(...ACCS.map((a) => chip(a[0], S.acc === a[1], () => { S.acc = a[1]; upd(); }, a[1])));
  for (const k of ['tipo', 'nome', 'preco', 'antigo', 'pag', 'chamada']) if (document.activeElement !== $(k)) $(k).value = S[k];
  for (const k of ['zoom', 'esc']) $(k).value = S[k];
  $('som').checked = S.som;
}

function sync() {
  guardarFixos();
  agendarSalvar();
  if (!(midia?.video && !vid.paused)) draw();
}
function upd() {
  renderUI();
  sync();
}

for (const k of ['tipo', 'nome', 'preco', 'antigo', 'pag', 'chamada']) {
  $(k).addEventListener('input', (e) => {
    S[k] = e.target.value;
    if (k === 'tipo') renderUI();
    sync();
  });
}
for (const k of ['zoom', 'esc']) $(k).addEventListener('input', (e) => { S[k] = +e.target.value; sync(); });
$('posReset').onclick = () => { S.pos = null; S.cpos = null; upd(); };
$('som').addEventListener('change', (e) => { S.som = e.target.checked; sync(); });
$('reset').onclick = () => { S = { ...DEF, lado: S.lado, formato: S.formato, acc: S.acc, pag: S.pag, cta: S.cta, cores: [], tams: [] }; upd(); };
$('form').addEventListener('submit', (e) => e.preventDefault());

// ---------------------------------------------------------------------------
// Cores pela IA: só sugestão. Lê sozinho quando a peça ainda não foi preenchida
// e a funcionária confere (o robô do Direct responde com base nessas cores).
// ---------------------------------------------------------------------------

const ROTULO_LER = '✨ Ler cores da foto';
const coresTentadas = new Set();
let leituraCores = 0;

function notaIa(texto = '', erro = false) {
  $('notaIa').textContent = texto;
  $('notaIa').classList.toggle('erro', erro);
  $('notaIa').hidden = !texto;
}

async function lerCoresDaFoto({ auto = false } = {}) {
  if (!IA.cores || !atual) return;
  const id = atual.id;
  coresTentadas.add(id);
  const minha = ++leituraCores;
  const btn = $('lerCores');
  btn.disabled = true;
  btn.textContent = 'Lendo as cores…';
  try {
    const { cores } = await api('POST', `/api/posts/${id}/cores`);
    if (atual?.id !== id || minha !== leituraCores) return;
    if (auto && S.cores.length) return; // a funcionária escolheu enquanto a IA lia
    if (!cores.length) return notaIa('Não identifiquei as cores desta foto. Escolha abaixo.');
    S.cores = cores.map((c) => ({ ...c }));
    upd();
    notaIa('Cores sugeridas pela IA. Confira e corrija se precisar.');
  } catch (err) {
    if (atual?.id === id && !auto) notaIa(err.message, true);
  } finally {
    if (minha === leituraCores) {
      btn.disabled = false;
      btn.textContent = ROTULO_LER;
    }
  }
}
$('lerCores').onclick = () => lerCoresDaFoto();

// Salvamento automático do cartão do rascunho (outra funcionária pode continuar de outro celular).
let timerSalvar = 0;
function agendarSalvar() {
  if (!atual) return;
  clearTimeout(timerSalvar);
  const id = atual.id;
  timerSalvar = setTimeout(() => salvarAgora(id), 800);
}
async function salvarAgora(id = atual?.id) {
  clearTimeout(timerSalvar);
  if (!id || !atual || atual.id !== id) return;
  atual.dados = JSON.parse(JSON.stringify(S));
  await api('PATCH', `/api/posts/${id}`, { dados: S }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Desenho (mesmo código do servidor)
// ---------------------------------------------------------------------------

let CR = null;
let CH = null;
let MG = null;
function draw() {
  const d = normalizarCartao(S, { acc: LOJA.acc, pag: LOJA.pag, cta: '' });
  const largura = midia ? (midia.video ? vid.videoWidth : midia.largura) : 0;
  const altura = midia ? (midia.video ? vid.videoHeight : midia.altura) : 0;
  const r = desenharStory(cx, d, {
    midia: largura && altura ? { fonte: midia.fonte, largura, altura } : null,
    logo,
    iniciais,
    placeholder: true,
  });
  CR = r.cartao;
  CH = r.chamada;
  MG = r.midia;
}

let raf = 0;
const loop = () => {
  draw();
  if (midia?.video && !vid.paused) raf = requestAnimationFrame(loop);
};

// Arrastar cartão, chamada e mídia (igual ao gerador).
let drag = null;
const pt = (e) => {
  const r = cv.getBoundingClientRect();
  return { x: ((e.clientX - r.left) * W) / r.width, y: ((e.clientY - r.top) * H) / r.height };
};
const hit = (R, p) => R && p.x >= R.x && p.x <= R.x + R.w && p.y >= R.y && p.y <= R.y + R.h;
cv.addEventListener('pointerdown', (e) => {
  const p = pt(e);
  const kind = hit(CH, p) ? 'ch' : hit(CR, p) ? 'card' : MG ? 'media' : 'tap';
  drag = {
    kind, sx: p.x, sy: p.y, moved: false,
    ox: kind === 'ch' ? CH.x : kind === 'card' ? CR.x : S.px,
    oy: kind === 'ch' ? CH.y : kind === 'card' ? CR.topo : S.py,
  };
  cv.setPointerCapture(e.pointerId);
});
cv.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const p = pt(e);
  const dx = p.x - drag.sx;
  const dy = p.y - drag.sy;
  if (Math.abs(dx) + Math.abs(dy) > 12) drag.moved = true;
  if (!drag.moved) return;
  if (drag.kind === 'card') S.pos = { x: drag.ox + dx, y: drag.oy + dy };
  else if (drag.kind === 'ch') S.cpos = { x: drag.ox + dx, y: drag.oy + dy };
  else if (drag.kind === 'media' && MG) {
    const sx = (MG.w - W) / 2;
    const sy = (MG.h - H) / 2;
    if (sx > 1) S.px = Math.max(-1, Math.min(1, drag.ox - dx / sx));
    if (sy > 1) S.py = Math.max(-1, Math.min(1, drag.oy - dy / sy));
  }
  if (!(midia?.video && !vid.paused)) draw();
});
const endDrag = () => {
  if (!drag) return;
  if (!drag.moved && drag.kind === 'tap' && !atual) $('arquivos').click();
  if (drag.moved) {
    renderUI();
    sync();
  }
  drag = null;
};
cv.addEventListener('pointerup', endDrag);
cv.addEventListener('pointercancel', endDrag);

// ---------------------------------------------------------------------------
// Mídia do rascunho selecionado
// ---------------------------------------------------------------------------

function carregarImagem(url) {
  return new Promise((ok, falha) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = falha;
    im.src = url;
  });
}

let carga = 0;
async function carregarMidia(post) {
  const minha = ++carga;
  cancelAnimationFrame(raf);
  vid.pause();
  midia = null;
  $('playBtn').hidden = true;
  $('somBox').hidden = post?.tipo !== 'video';
  draw();
  if (!post) return;
  setStatus('Carregando…');
  const base = `/api/posts/${post.id}/midia`;

  if (post.tipo === 'video') {
    try {
      await new Promise((ok, falha) => {
        vid.onloadeddata = ok;
        vid.onerror = falha;
        vid.src = `${base}/original`;
        vid.muted = true;
        vid.loop = true;
      });
      if (minha !== carga) return;
      midia = { fonte: vid, video: true };
      $('playBtn').hidden = false;
      $('playBtn').textContent = 'Pausar vídeo';
      vid.play().then(loop).catch(() => draw());
      setStatus('');
      return;
    } catch {
      // O navegador não toca este formato (ex.: HEVC no Android): mostra um quadro parado.
      if (minha !== carga) return;
      setStatus('Este aparelho não toca o vídeo aqui; a prévia mostra um quadro. O story sai com o vídeo inteiro.');
    }
  }
  try {
    const im = await carregarImagem(`${base}/prev`);
    if (minha !== carga) return;
    midia = { fonte: im, largura: im.naturalWidth, altura: im.naturalHeight, video: false };
    if (post.tipo !== 'video') setStatus('');
  } catch {
    if (minha === carga) setStatus('Não consegui abrir este arquivo.', true);
  }
  draw();
}

$('playBtn').onclick = () => {
  if (vid.paused) {
    vid.play();
    loop();
    $('playBtn').textContent = 'Pausar vídeo';
  } else {
    vid.pause();
    $('playBtn').textContent = 'Tocar vídeo';
  }
};

// ---------------------------------------------------------------------------
// Fila de fotos (rascunhos)
// ---------------------------------------------------------------------------

function renderFila() {
  $('qtdFila').textContent = rascunhos.length ? `(${rascunhos.length})` : '';
  $('filaVazia').hidden = rascunhos.length > 0;
  $('trilho').replaceChildren(
    ...rascunhos.map((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'item';
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', atual?.id === p.id ? 'true' : 'false');
      b.setAttribute('aria-label', `${p.tipo === 'video' ? 'Vídeo' : 'Foto'} ${i + 1}${p.dados?.nome ? ': ' + p.dados.nome : ''}`);
      const im = document.createElement('img');
      im.alt = '';
      im.loading = 'lazy';
      im.src = `/api/posts/${p.id}/midia/thumb`;
      im.onerror = () => im.remove();
      b.append(im);
      if (p.tipo === 'video') {
        const s = document.createElement('span');
        s.className = 'selo';
        s.textContent = '▶ vídeo';
        b.append(s);
      }
      if (p.baixado_em) {
        const f = document.createElement('span');
        f.className = 'feito';
        f.textContent = '✓';
        f.title = 'Story já baixado';
        b.append(f);
      }
      b.onclick = () => selecionar(p.id);
      return b;
    }),
  );
  const temAtual = Boolean(atual);
  $('acoes').hidden = !temAtual;
  $('form').classList.toggle('desligado', !temAtual);
  document.querySelector('.adj').classList.toggle('desligado', !temAtual);
}

async function selecionar(id) {
  if (atual && atual.id !== id) await salvarAgora(atual.id);
  atual = rascunhos.find((p) => p.id === id) ?? null;
  const naoPreenchido = atual && (!atual.dados || !Object.keys(atual.dados).length);
  S = estadoDe(atual?.dados);
  notaIa();
  $('notaCopia').hidden = !atual?.copiado_de;
  if (naoPreenchido && !coresTentadas.has(atual.id)) lerCoresDaFoto({ auto: true });
  $('out').replaceChildren();
  $('agenda').hidden = true;
  $('agendarBtn').setAttribute('aria-expanded', 'false');
  renderUI();
  renderFila();
  document.querySelector(`.item[aria-selected=true]`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  await carregarMidia(atual);
}

/** Depois de postar/descartar: vai para o próximo da fila. */
async function tirarDaFila(id) {
  const i = rascunhos.findIndex((p) => p.id === id);
  if (i < 0) return;
  rascunhos.splice(i, 1);
  const prox = rascunhos[i] ?? rascunhos[i - 1] ?? null;
  atual = null;
  await selecionar(prox?.id ?? -1);
}

async function atualizarFila() {
  const { rascunhos: lista } = await api('GET', '/api/rascunhos');
  // Mantém o cartão que está sendo editado aqui; o resto vem do servidor.
  rascunhos = lista.map((p) => (atual && p.id === atual.id ? { ...p, dados: atual.dados } : p));
  if (atual && !rascunhos.some((p) => p.id === atual.id)) {
    atual = null;
    await selecionar(rascunhos[0]?.id ?? -1);
  } else if (!atual && rascunhos.length) {
    await selecionar(rascunhos[0].id);
  } else renderFila();
}

// Envio em lote: um arquivo por requisição (mais estável no 4G), com progresso.
function enviarArquivo(arquivo, aoProgredir) {
  return new Promise((ok, falha) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/midias');
    x.upload.onprogress = (e) => e.lengthComputable && aoProgredir(e.loaded / e.total);
    x.onload = () => {
      let j = {};
      try {
        j = JSON.parse(x.responseText);
      } catch {
        /* resposta vazia */
      }
      if (x.status === 401) {
        mostrarLogin();
        return falha(new Error('Entre com o PIN de novo.'));
      }
      if (j.criados?.length) return ok(j.criados);
      falha(new Error(j.erros?.[0]?.erro || j.erro || 'Não consegui enviar.'));
    };
    x.onerror = () => falha(new Error('Sem conexão.'));
    const fd = new FormData();
    fd.append('arquivos', arquivo, arquivo.name);
    x.send(fd);
  });
}

$('arquivos').addEventListener('change', async (e) => {
  const lista = [...e.target.files];
  e.target.value = '';
  if (!lista.length) return;
  const erros = [];
  $('envio').hidden = false;
  $('envioErros').replaceChildren();
  let copiados = 0;
  for (const [i, f] of lista.entries()) {
    const rotulo = `Enviando ${i + 1} de ${lista.length}`;
    $('envioTxt').textContent = rotulo + '…';
    $('envioBarra').style.width = `${(i / lista.length) * 100}%`;
    if (f.size > LIMITES.bytesPorArquivo) {
      erros.push(`${f.name}: arquivo grande demais (máximo ${Math.round(LIMITES.bytesPorArquivo / 1048576)} MB).`);
      continue;
    }
    try {
      const criados = await enviarArquivo(f, (p) => {
        $('envioTxt').textContent = `${rotulo} (${Math.round(p * 100)}%)…`;
        $('envioBarra').style.width = `${((i + p) / lista.length) * 100}%`;
      });
      rascunhos.push(...criados);
      copiados += criados.filter((p) => p.copiado_de).length;
      if (!atual) await selecionar(criados[0].id);
      else renderFila();
    } catch (err) {
      erros.push(`${f.name}: ${err.message}`);
    }
  }
  $('envio').hidden = true;
  $('envioErros').replaceChildren(...erros.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  const ok = lista.length - erros.length;
  const repetidas = copiados ? ` ${copiados === 1 ? '1 foto já tinha sido postada: o cartão veio preenchido' : `${copiados} fotos já tinham sido postadas: os cartões vieram preenchidos`}.` : '';
  if (ok) toast(`${ok} ${ok === 1 ? 'arquivo entrou' : 'arquivos entraram'} na fila.${repetidas}`);
});

// ---------------------------------------------------------------------------
// Postar / Agendar / Baixar / Tirar da fila
// ---------------------------------------------------------------------------

const setStatus = (t, erro = false) => {
  $('status').textContent = t;
  $('status').classList.toggle('erro', erro);
};

function ocupado(sim) {
  for (const id of ['postarBtn', 'agendarBtn', 'baixarBtn', 'confirmarAgenda', 'descartarBtn']) $(id).disabled = sim;
}

async function postar(agendadoPara = null) {
  if (!atual) return;
  const id = atual.id;
  clearTimeout(timerSalvar);
  ocupado(true);
  setStatus(agendadoPara ? 'Agendando…' : 'Enviando…');
  try {
    const { post } = await api('POST', `/api/posts/${id}/publicar`, { dados: S, agendado_para: agendadoPara });
    posts.unshift(post);
    renderPosts();
    setStatus('');
    toast(agendadoPara ? `Agendado para ${dataCurta(post.agendado_para)}.` : 'Enviado! O story aparece no Instagram em instantes.');
    await tirarDaFila(id);
    vigiarPosts();
  } catch (err) {
    setStatus(err.message, true);
  } finally {
    ocupado(false);
  }
}

$('postarBtn').onclick = () => postar(null);

function valorPadraoAgenda() {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
$('agendarBtn').onclick = () => {
  const abrir = $('agenda').hidden;
  $('agenda').hidden = !abrir;
  $('agendarBtn').setAttribute('aria-expanded', String(abrir));
  if (abrir) {
    if (!$('quando').value) $('quando').value = valorPadraoAgenda();
    $('quando').focus();
  }
};
$('confirmarAgenda').onclick = () => {
  if (!$('quando').value) return setStatus('Escolha o dia e a hora.', true);
  postar($('quando').value);
};

function nomeArquivo(ext) {
  const base = (S.nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `story-${base || 'peca'}.${ext}`;
}

/** Celular: compartilhar → "Salvar imagem/vídeo". Computador: download normal. */
async function salvarArquivo(blob, nome) {
  const arquivo = new File([blob], nome, { type: blob.type });
  if (navigator.canShare?.({ files: [arquivo] })) {
    try {
      await navigator.share({ files: [arquivo] });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return true;
}

$('baixarBtn').onclick = async () => {
  if (!atual) return;
  const id = atual.id;
  const ehVideo = atual.tipo === 'video';
  ocupado(true);
  $('out').replaceChildren();
  setStatus(ehVideo ? 'Gerando o vídeo… pode levar até 1 minuto.' : 'Gerando o story…');
  try {
    const r = await fetch(`/api/posts/${id}/baixar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dados: S }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.erro || 'Não consegui gerar o story.');
    }
    const blob = await r.blob();
    const nome = nomeArquivo(ehVideo ? 'mp4' : 'jpg');
    const p = rascunhos.find((x) => x.id === id);
    if (p) p.baixado_em = new Date().toISOString();
    renderFila();

    // Mostra o resultado com um botão de salvar (o compartilhar precisa de um toque novo).
    const url = URL.createObjectURL(blob);
    const el = document.createElement(ehVideo ? 'video' : 'img');
    el.src = url;
    if (ehVideo) Object.assign(el, { controls: true, playsInline: true });
    else el.alt = 'Story pronto';
    const salvar = document.createElement('button');
    salvar.type = 'button';
    salvar.className = 'btn main';
    salvar.textContent = ehVideo ? 'Salvar vídeo no celular' : 'Salvar imagem no celular';
    salvar.onclick = () => salvarArquivo(blob, nome);
    $('out').replaceChildren(salvar, el);
    setStatus('Story pronto.');
    if (!matchMedia('(pointer:coarse)').matches) await salvarArquivo(blob, nome);
    if (atual?.id === id) toast('Story gerado. Já postou por fora?', 'Tirar da fila', () => descartar(id, false));
  } catch (err) {
    setStatus(err.message, true);
  } finally {
    ocupado(false);
  }
};

async function descartar(id, perguntar = true) {
  if (perguntar && !confirm('Tirar esta foto da fila? Ela será apagada daqui.')) return;
  clearTimeout(timerSalvar);
  try {
    await api('DELETE', `/api/posts/${id}`);
    await tirarDaFila(id);
  } catch (err) {
    setStatus(err.message, true);
  }
}
$('descartarBtn').onclick = () => atual && descartar(atual.id);

// ---------------------------------------------------------------------------
// Últimos posts
// ---------------------------------------------------------------------------

const dataCurta = (iso) =>
  iso ? new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(',', '') : '';

function textoStatus(p) {
  if (p.status === 'agendado' || (p.status === 'na_fila' && p.agendado_para)) return `Agendado para ${dataCurta(p.agendado_para)}`;
  if (p.status === 'publicado') return `Publicado ${dataCurta(p.publicado_em)}`;
  return STATUS[p.status] || p.status;
}

function renderPosts() {
  $('postsVazio').hidden = posts.length > 0;
  $('listaPosts').replaceChildren(
    ...posts.map((p) => {
      const li = document.createElement('li');
      li.className = 'post';
      const im = document.createElement('img');
      im.alt = '';
      im.loading = 'lazy';
      im.src = `/api/posts/${p.id}/midia/thumb`;
      im.onerror = () => { im.style.visibility = 'hidden'; };
      const info = document.createElement('div');
      const nome = document.createElement('b');
      nome.textContent = p.dados?.nome || (p.tipo === 'video' ? 'Vídeo' : 'Foto');
      const st = document.createElement('span');
      st.className = `st ${p.status}`;
      st.textContent = textoStatus(p);
      info.append(nome, st);
      if (p.status === 'erro' && p.erro) {
        const m = document.createElement('p');
        m.className = 'msg';
        m.textContent = p.erro;
        info.append(m);
      }
      const bts = document.createElement('div');
      bts.className = 'bts';
      if (p.status === 'erro') bts.append(botaoPost('Tentar de novo', () => acaoPost('POST', `/api/posts/${p.id}/retry`)));
      if (p.status === 'na_fila' || p.status === 'agendado') {
        bts.append(botaoPost('Cancelar', () => confirm('Cancelar este story?') && acaoPost('DELETE', `/api/posts/${p.id}`)));
      }
      if (bts.childElementCount) info.append(bts);
      li.append(im, info);
      return li;
    }),
  );
}

function botaoPost(texto, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn sm';
  b.textContent = texto;
  b.onclick = fn;
  return b;
}

async function acaoPost(metodo, url) {
  try {
    const { post } = await api(metodo, url);
    posts = posts.map((p) => (p.id === post.id ? post : p));
    renderPosts();
    vigiarPosts();
  } catch (err) {
    toast(err.message);
  }
}

async function atualizarPosts() {
  ({ posts } = await api('GET', '/api/posts'));
  renderPosts();
}

// Acompanha o status enquanto houver post andando.
let timerPosts = 0;
function vigiarPosts() {
  clearTimeout(timerPosts);
  const andando = posts.some((p) => ['na_fila', 'processando'].includes(p.status) || (p.status === 'agendado' && Date.parse(p.agendado_para) < Date.now() + 120_000));
  timerPosts = setTimeout(async () => {
    if (document.visibilityState === 'visible') await atualizarPosts().catch(() => {});
    vigiarPosts();
  }, andando ? 8_000 : 60_000);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && LOJA) {
    atualizarFila().catch(() => {});
    atualizarPosts().catch(() => {});
  } else if (atual) salvarAgora();
});

// ---------------------------------------------------------------------------
// Aviso flutuante
// ---------------------------------------------------------------------------

let timerToast = 0;
function toast(texto, rotuloAcao, acao) {
  $('toastTxt').textContent = texto;
  $('toastAcao').hidden = !rotuloAcao;
  if (rotuloAcao) {
    $('toastAcao').textContent = rotuloAcao;
    $('toastAcao').onclick = () => { $('toast').hidden = true; acao(); };
  }
  $('toast').hidden = false;
  clearTimeout(timerToast);
  timerToast = setTimeout(() => { $('toast').hidden = true; }, rotuloAcao ? 8_000 : 4_000);
}

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------

function iniciaisDe(nome = '') {
  const palavras = nome.split(/\s+/).filter((p) => p.length > 2 || /^[A-ZÀ-Ú]/.test(p));
  return palavras.slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '•';
}

async function iniciar() {
  const me = await api('GET', '/api/me');
  LOJA = me.loja;
  TZ = me.timezone;
  LIMITES = me.limites;
  IA = me.ia ?? IA;
  $('lerCores').hidden = !IA.cores;
  DEF = { tipo: 'Novidade', nome: '', cores: [], tams: [], preco: '', antigo: '', pag: LOJA.pag || 'Pix ou dinheiro', chamada: '', cta: '', lado: 'dir', formato: 'alto', acc: LOJA.acc || '#8a6420', zoom: 1, px: 0, py: 0, som: true, esc: 1.2, pos: null, cpos: null };
  S = estadoDe(null);
  iniciais = iniciaisDe(LOJA.nome);
  localStorage.setItem('loja-slug', LOJA.slug);

  document.title = `Stories · ${LOJA.nome}`;
  $('nomeLoja').textContent = LOJA.nome;
  $('igLoja').textContent = LOJA.conectado ? (LOJA.instagram ? `Posta em @${LOJA.instagram}` : 'Instagram conectado') : 'Instagram ainda não conectado: use "Baixar story".';
  $('postarBtn').hidden = !LOJA.conectado;
  $('agendarBtn').hidden = !LOJA.conectado;
  if (LOJA.temLogo) {
    logo = await carregarImagem('/api/loja/logo').catch(() => null);
    if (logo) {
      $('logoTop').src = logo.src;
      $('logoTop').hidden = false;
    }
  }

  $('telaLogin').hidden = true;
  $('telaApp').hidden = false;
  await Promise.all([document.fonts.load('62px "DM Serif Display"'), document.fonts.load('700 27px Inter'), document.fonts.load('800 88px Inter')]).catch(() => {});
  renderUI();
  draw();
  await Promise.all([atualizarFila(), atualizarPosts()]);
  renderFila();
  vigiarPosts();
}

iniciar().catch((e) => {
  if ($('telaLogin').hidden) {
    mostrarLogin();
    if (!/PIN/.test(e.message)) $('loginErro').textContent = e.message;
  }
});
