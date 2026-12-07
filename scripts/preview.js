// Gera stories de exemplo em out/ para comparar com o layout.
//   npm run preview
//   npm run preview -- --foto C:\fotos\vestido.jpg --loja rose-confeccoes --dados cartao.json
//   npm run preview -- --video teste              (vídeo de barras coloridas)
//   npm run preview -- --video C:\videos\peca.mp4
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createCanvas } from '@napi-rs/canvas';
import { renderizarFoto } from '../src/render/image.js';
import { renderizarCartao } from '../src/render/card.js';
import { renderizarVideo, gerarVideoTeste } from '../src/render/video.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'out');

const { values: args } = parseArgs({
  options: {
    foto: { type: 'string' },
    loja: { type: 'string', default: 'rose-confeccoes' },
    nome: { type: 'string', default: 'Rose Confecções' },
    dados: { type: 'string' },
    video: { type: 'string' },
  },
});

const EXEMPLO = {
  tipo: 'Novidade',
  nome: 'Vestido midi com bojo',
  cores: [
    { n: 'Amarelo', c: '#f1dc7e' },
    { n: 'Verde', c: '#1d8a4a' },
  ],
  tams: ['M', 'G'],
  preco: '120',
  antigo: '',
  pag: 'Pix ou dinheiro',
  chamada: 'Vestido do Réveillon?',
  cta: 'Manda cor + tamanho',
  lado: 'dir',
  acc: '#8a6420',
  zoom: 1,
  px: 0,
  py: 0,
};

// Variações para conferir os blocos que somem e o lado esquerdo.
const VARIACOES = {
  '1-exemplo': {},
  '2-promocao-esq': {
    tipo: 'Promoção',
    nome: 'Conjunto alfaiataria linho com calça pantalona e cinto',
    cores: [
      { n: 'Off-white', c: '#f6f1e7' },
      { n: 'Preto', c: '#111111' },
      { n: 'Terracota', c: '#b5562e' },
      { n: 'Azul marinho', c: '#1d2a4a' },
    ],
    tams: ['P', 'M', 'G', 'GG', 'XG'],
    preco: '189,90',
    antigo: '249.90',
    chamada: '',
    lado: 'esq',
    acc: '#7d2638',
  },
  '3-minimo': { tipo: 'Chegou', nome: 'Blusa de tricô', cores: [], tams: [], preco: '', cta: '', chamada: '', acc: '#1d6b45' },
  '4-so-preco': { tipo: '', nome: 'Saia plissada', cores: [], tams: [], preco: '79.9', pag: '3x sem juros', acc: '#1c1a17' },
};

/** Foto falsa (gradiente + formas) quando não passam --foto. */
async function fotoFalsa() {
  const w = 1500;
  const h = 2000;
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#d9c7a7');
  g.addColorStop(1, '#6f5a43');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  for (let i = 0; i < 12; i++) {
    ctx.beginPath();
    ctx.arc((i * 337) % w, (i * 521) % h, 80 + (i % 4) * 60, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.font = '120px sans-serif';
  ctx.fillText('FOTO DE TESTE', 120, h / 2);
  return c.encode('jpeg', 90);
}

const loja = {
  nome: args.nome,
  logoPath: path.join(ROOT, 'assets', 'stores', args.loja, 'logo.png'),
  acc: '#8a6420',
  pag: 'Pix ou dinheiro',
  cta: 'Manda cor + tamanho',
};

fs.mkdirSync(OUT, { recursive: true });
const foto = args.foto ? fs.readFileSync(args.foto) : await fotoFalsa();
const base = args.dados ? JSON.parse(fs.readFileSync(args.dados, 'utf8')) : EXEMPLO;
const variacoes = args.dados ? { '1-dados': {} } : VARIACOES;

if (!fs.existsSync(loja.logoPath)) console.log(`(sem logo em ${path.relative(ROOT, loja.logoPath)}: usando as iniciais)`);

for (const [nome, extra] of Object.entries(variacoes)) {
  const dados = { ...base, ...extra };
  const inicio = Date.now();
  const jpg = await renderizarFoto(foto, dados, loja);
  fs.writeFileSync(path.join(OUT, `preview-${nome}.jpg`), jpg);
  console.log(`out/preview-${nome}.jpg  ${(jpg.length / 1024).toFixed(0)} KB  ${Date.now() - inicio} ms`);
}

if (args.video) {
  const entrada = args.video === 'teste' ? await gerarVideoTeste(path.join(OUT, 'video-teste-original.mp4'), { segundos: 6 }) : args.video;
  const inicio = Date.now();
  const info = await renderizarVideo(entrada, path.join(OUT, 'preview-video.mp4'), base, loja);
  console.log(
    `out/preview-video.mp4  ${(info.bytes / 1048576).toFixed(1)} MB  ${info.duracao.toFixed(1)} s  ${Date.now() - inicio} ms${info.cortado ? '  (cortado em 60 s)' : ''}`,
  );
}

const { png } = await renderizarCartao(base, loja);
fs.writeFileSync(path.join(OUT, 'cartao.png'), png);
console.log('out/cartao.png (só a camada do cartão, transparente)');
