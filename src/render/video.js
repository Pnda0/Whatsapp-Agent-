// Vídeo + cartão → MP4 1080×1920 (H.264 yuv420p, AAC, 30 fps, até 60 s, faststart).
// Requisitos de story (Zernio/Instagram): MP4/MOV, até 100 MB, 3 a 60 s, 9:16, H.264, 30 fps.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { W, H, enquadrar, normalizarCartao } from './layout.js';
import { renderizarCartao } from './card.js';
import { nomeAleatorio } from '../lib/crypto.js';

const require = createRequire(import.meta.url);

export const LIMITES_VIDEO = { duracaoMin: 3, duracaoMax: 60, bytesMax: 100 * 1024 * 1024 };

/** FFMPEG_PATH/FFPROBE_PATH > pacotes *-static > comando no PATH (ex.: Docker). */
function binario(env, pacote, nome) {
  if (process.env[env]) return process.env[env];
  try {
    const mod = require(pacote);
    const p = typeof mod === 'string' ? mod : mod.path;
    if (p && fs.existsSync(p)) return p;
  } catch {
    /* pacote não instalado */
  }
  return nome;
}
const FFMPEG = binario('FFMPEG_PATH', 'ffmpeg-static', 'ffmpeg');
const FFPROBE = binario('FFPROBE_PATH', 'ffprobe-static', 'ffprobe');

export class ErroVideo extends Error {}

function rodar(bin, args, { timeoutMs = 5 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err = (err + d).slice(-8000)));
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(new ErroVideo(`Não consegui rodar ${path.basename(bin)}: ${e.message}`));
    });
    p.on('close', (code, sinal) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new ErroVideo(sinal ? 'O processamento do vídeo demorou demais.' : `ffmpeg falhou (código ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`));
    });
  });
}

/** Lê duração, tamanho, rotação e áudio de um vídeo. */
export async function sondarVideo(arquivo) {
  let json;
  try {
    json = JSON.parse(await rodar(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', arquivo], { timeoutMs: 30_000 }));
  } catch (e) {
    throw new ErroVideo(`Não consegui ler o vídeo. O arquivo pode estar corrompido ou num formato não suportado. (${e.message})`);
  }
  const v = json.streams?.find((s) => s.codec_type === 'video');
  if (!v) throw new ErroVideo('O arquivo não tem imagem de vídeo.');
  const a = json.streams?.find((s) => s.codec_type === 'audio');
  const rot = Number(v.tags?.rotate ?? v.side_data_list?.find((s) => s.rotation != null)?.rotation ?? 0);
  const deitado = Math.abs(rot) % 180 === 90;
  const [num, den] = String(v.avg_frame_rate || v.r_frame_rate || '0/1').split('/').map(Number);
  return {
    duracao: Number(json.format?.duration ?? v.duration ?? 0),
    largura: deitado ? v.height : v.width,
    altura: deitado ? v.width : v.height,
    codec: v.codec_name,
    pixFmt: v.pix_fmt,
    fps: den ? num / den : 0,
    audio: a ? a.codec_name : null,
    bytes: Number(json.format?.size ?? fs.statSync(arquivo).size),
  };
}

const par = (n) => Math.ceil(n / 2) * 2;

/**
 * Monta os argumentos do ffmpeg. Separado para dar para testar sem rodar.
 * @param {object} p { entrada, cartaoPng, saida, info (sondarVideo), zoom, px, py }
 */
export function argumentosFfmpeg({ entrada, cartaoPng, saida, info, zoom, px, py }) {
  const q = enquadrar(info.largura, info.altura, { zoom, px, py });
  const rw = Math.max(W, par(q.w));
  const rh = Math.max(H, par(q.h));
  const x = Math.min(rw - W, Math.max(0, Math.round(-q.x)));
  const y = Math.min(rh - H, Math.max(0, Math.round(-q.y)));

  const args = ['-hide_banner', '-y', '-i', entrada, '-i', cartaoPng];
  if (!info.audio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  const filtro = [
    `[0:v]scale=${rw}:${rh}:flags=lanczos,crop=${W}:${H}:${x}:${y},setsar=1,fps=30[bg]`,
    `[bg][1:v]overlay=0:0:format=auto,format=yuv420p[v]`,
  ].join(';');
  args.push(
    '-filter_complex', filtro,
    '-map', '[v]',
    '-map', info.audio ? '0:a:0' : '2:a:0',
    '-t', String(Math.min(info.duracao, LIMITES_VIDEO.duracaoMax)),
    '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-crf', '21',
    '-maxrate', '8M', '-bufsize', '16M', '-g', '60', '-r', '30', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
    '-movflags', '+faststart',
    '-shortest',
    saida,
  );
  return args;
}

/** Confere o MP4 final contra os requisitos de story. Lança ErroVideo com o motivo. */
export async function validarVideoFinal(arquivo) {
  const i = await sondarVideo(arquivo);
  const problemas = [];
  if (i.codec !== 'h264') problemas.push(`codec ${i.codec}`);
  if (i.pixFmt !== 'yuv420p') problemas.push(`pixel ${i.pixFmt}`);
  if (i.largura !== W || i.altura !== H) problemas.push(`tamanho ${i.largura}×${i.altura}`);
  if (i.duracao < LIMITES_VIDEO.duracaoMin - 0.05 || i.duracao > LIMITES_VIDEO.duracaoMax + 0.5) problemas.push(`duração ${i.duracao.toFixed(1)} s`);
  if (i.bytes > LIMITES_VIDEO.bytesMax) problemas.push(`arquivo de ${(i.bytes / 1048576).toFixed(0)} MB`);
  if (i.audio !== 'aac') problemas.push(`áudio ${i.audio}`);
  if (problemas.length) throw new ErroVideo(`O vídeo final não atende aos requisitos do story: ${problemas.join(', ')}.`);
  return i;
}

/**
 * @param {string} entrada  caminho do vídeo original
 * @param {string} saida    caminho do MP4 final
 * @param {object} dados    JSON do cartão
 * @param {object} loja     padrões da loja (ver renderizarCartao)
 */
export async function renderizarVideo(entrada, saida, dados, loja = {}) {
  const info = await sondarVideo(entrada);
  if (info.duracao < LIMITES_VIDEO.duracaoMin) {
    throw new ErroVideo(`O vídeo tem ${info.duracao.toFixed(1)} s. O Instagram pede pelo menos ${LIMITES_VIDEO.duracaoMin} s.`);
  }
  const d = normalizarCartao(dados, loja);
  const { png } = await renderizarCartao(dados, loja);
  const tmp = path.join(os.tmpdir(), `cartao-${nomeAleatorio(8)}.png`);
  fs.writeFileSync(tmp, png);
  try {
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    // "Som do vídeo" desmarcado: troca o áudio original por uma trilha muda.
    const infoAudio = d.som ? info : { ...info, audio: null };
    await rodar(FFMPEG, argumentosFfmpeg({ entrada, cartaoPng: tmp, saida, info: infoAudio, zoom: d.zoom, px: d.px, py: d.py }));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  const final = await validarVideoFinal(saida);
  return { ...final, cortado: info.duracao > LIMITES_VIDEO.duracaoMax };
}

/** Um quadro do vídeo (JPG em memória), para miniatura. */
export function extrairQuadro(arquivo, segundo = 0.5) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-ss', String(segundo), '-i', arquivo, '-frames:v', '1', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], { windowsHide: true });
    const partes = [];
    p.stdout.on('data', (d) => partes.push(d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 && partes.length ? resolve(Buffer.concat(partes)) : reject(new ErroVideo('Não consegui ler um quadro do vídeo.'))));
  });
}

/** Gera um vídeo de teste (barras coloridas + tom). Usado no preview e nos testes. */
export async function gerarVideoTeste(saida, { segundos = 5, largura = 1280, altura = 720, audio = true } = {}) {
  const args = ['-hide_banner', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${largura}x${altura}:rate=30:duration=${segundos}`];
  if (audio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:duration=${segundos}`);
  args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
  if (audio) args.push('-c:a', 'aac');
  args.push(saida);
  await rodar(FFMPEG, args);
  return saida;
}
