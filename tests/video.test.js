import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderizarVideo, gerarVideoTeste, argumentosFfmpeg, ErroVideo } from '../src/render/video.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'video-teste-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('corta o crop dentro do vídeo escalado', () => {
  const args = argumentosFfmpeg({
    entrada: 'a.mp4', cartaoPng: 'c.png', saida: 'o.mp4',
    info: { largura: 1920, altura: 1080, duracao: 90, audio: null },
    zoom: 1.5, px: 1, py: -1,
  });
  const filtro = args[args.indexOf('-filter_complex') + 1];
  const [, rw, rh, x, y] = filtro.match(/scale=(\d+):(\d+).*crop=1080:1920:(\d+):(\d+)/).map(Number);
  assert.ok(rw % 2 === 0 && rh % 2 === 0);
  assert.ok(x + 1080 <= rw && y + 1920 <= rh);
  assert.equal(args[args.indexOf('-t') + 1], '60'); // corta em 60 s
  assert.ok(args.includes('anullsrc=channel_layout=stereo:sample_rate=44100')); // sem áudio ganha trilha muda
});

test('vídeo deitado sem áudio vira MP4 1080×1920 válido', { timeout: 120_000 }, async () => {
  const entrada = await gerarVideoTeste(path.join(tmp, 'in.mp4'), { segundos: 4, audio: false });
  const saida = path.join(tmp, 'out.mp4');
  const info = await renderizarVideo(entrada, saida, { nome: 'Vestido', preco: '120' });
  assert.equal(info.largura, 1080);
  assert.equal(info.altura, 1920);
  assert.equal(info.codec, 'h264');
  assert.equal(info.audio, 'aac');
  assert.ok(Math.abs(info.duracao - 4) < 0.3);
});

test('recusa vídeo com menos de 3 s', { timeout: 60_000 }, async () => {
  const entrada = await gerarVideoTeste(path.join(tmp, 'curto.mp4'), { segundos: 1 });
  await assert.rejects(renderizarVideo(entrada, path.join(tmp, 'x.mp4'), { nome: 'X' }), ErroVideo);
});
