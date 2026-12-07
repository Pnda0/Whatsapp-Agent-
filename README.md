# Stories automáticos para lojas

A funcionária da loja envia uma foto ou um vídeo pelo celular, preenche o cartão da peça (nome, cores, tamanhos, preço) e toca em **Postar agora** ou **Agendar**. O servidor monta o story 1080×1920 com o cartão e o logo da loja e publica no Instagram.

Primeiro cliente: Rose Confecções (Lagarto/SE). O sistema é multi-loja desde o início.

## Situação

| Etapa | O que entrega | Status |
|---|---|---|
| 1 | Esqueleto: Express, config, SQLite, cadastro de loja | ✅ |
| 2 | Render de foto (`card.js`, `image.js`, `npm run preview`) | ✅ |
| 3 | Render de vídeo (ffmpeg) | ✅ |
| 4 | Envio da mídia final ao Zernio + limpeza local após 48 h | ✅ |
| 5 | Conexão do Instagram (via Zernio) e publicação de story | ✅ (conexão pelo `npm run zernio`; pela página na etapa 7) |
| 6 | Fila, agendamento e limite diário | ✅ |
| 7 | Página da funcionária (PIN, envio, agendamento, status) | — |
| 8 | Deploy (Docker com ffmpeg, HTTPS) | — |

## Publicação: Zernio

A publicação passa pelo [Zernio](https://zernio.com), não direto pela Graph API da Meta:

- não precisa de conta de desenvolvedor nem de App Review na Meta (o Zernio usa o app aprovado dele);
- a mídia é enviada por upload, então o servidor não precisa servir os arquivos numa URL pública;
- o Zernio guarda o agendamento, e o story sai mesmo com o servidor desligado.

O código de publicação fica atrás de uma interface, para dar para ligar a Graph API direto depois.

**Limitação:** story publicado por API não tem figurinhas interativas (enquete, link etc.).

## Rodar localmente

Requisitos: Node.js 22 ou mais novo.

```bash
npm install
cp .env.example .env
npm run genkeys          # copie as duas linhas para o .env
npm run store:add        # cadastra a primeira loja
npm run dev              # http://localhost:3000
```

Confira se o servidor e o banco estão no ar:

```bash
curl http://localhost:3000/health
# {"ok":true,"lojas":1}
```

`npm test` roda os testes (cifragem, PIN, banco, fila e render).

### Prévia do story

```bash
npm run preview                                         # 4 variações com uma foto de teste
npm run preview -- --foto C:\fotos\vestido.jpg          # com uma foto sua
npm run preview -- --foto vestido.jpg --dados cartao.json
npm run preview -- --video teste                       # vídeo de teste (barras coloridas)
npm run preview -- --video C:\videos\peca.mp4            # com um vídeo seu
```

Os arquivos saem em `out/`. O desenho do cartão fica em [src/render/layout.js](src/render/layout.js), e o mesmo arquivo vai rodar na prévia do navegador, para a prévia e o story final saírem iguais. Sem `assets/stores/<slug>/logo.png`, o logo vira as iniciais da loja.

O deslocamento `px`/`py` (de −1 a 1) move a mídia: positivo empurra a foto para a direita/baixo.

### Cadastrar uma loja

Modo interativo: `npm run store:add`. Com flags:

```bash
npm run store:add -- --nome "Rose Confecções" --slug rose-confeccoes --pin 1234 \
  --logo ./logo-rose.png --cor dourado --pagamento "Pix ou dinheiro" --cta "Manda cor + tamanho"
```

- O **slug** identifica a loja no login (letras minúsculas, números e hífen).
- O **PIN** (4 a 8 dígitos) fica salvo só como hash scrypt.
- O **logo** é copiado para `assets/stores/<slug>/logo.png`. Essa pasta fica fora do git.
- **Cores de destaque:** `dourado` (#8a6420), `preto` (#1c1a17), `vinho` (#7d2638), `verde` (#1d6b45) ou qualquer `#hex`.

## Variáveis de ambiente

O modelo está em [.env.example](.env.example). O servidor não sobe se faltar algo e diz o que falta.

| Variável | Para quê |
|---|---|
| `PORT` | Porta HTTP (padrão 3000) |
| `PUBLIC_BASE_URL` | Endereço público em HTTPS do servidor (obrigatório em produção) |
| `TOKEN_ENCRYPTION_KEY` | Chave AES-256 (32 bytes) que cifra os tokens do Instagram no banco |
| `SESSION_SECRET` | Assina o cookie de sessão da página |
| `DATABASE_PATH` | Arquivo SQLite (padrão `./data/app.db`) |
| `TZ_LOJAS` | Fuso usado nos agendamentos (padrão `America/Maceio`). O banco guarda as datas em UTC. |
| `ZERNIO_API_KEY` | Chave da API do Zernio (etapa 5). `META_APP_ID`/`META_APP_SECRET` ficam reservadas para a Graph API direta |

## Estrutura

```
src/
  server.js            Express e rotas
  config/              carrega e valida o .env
  db/                  conexão, migrations (SQL) e repositórios
  render/              layout.js (desenho compartilhado), card.js (PNG do cartão), image.js (foto → JPG), video.js (vídeo → MP4)
  lib/                 cifragem (AES-256-GCM, scrypt) e logger que esconde segredos
  web/                 página da funcionária
scripts/               store:add, genkeys, preview
assets/fonts           DM Serif Display e Inter (.ttf, licença OFL)
assets/stores/<slug>   logo de cada loja (fora do git)
tests/                 node --test
```

## Segurança

- Nenhum segredo vai para o código ou para o git: `.env`, `data/` e os logos estão no `.gitignore`.
- O token do Instagram é guardado cifrado com AES-256-GCM. A chave fica só no `.env`.
- Os logs escondem tokens, chaves e PINs.
- Todas as consultas de posts filtram pelo `store_id` da sessão, para uma loja nunca ver os posts de outra.

## Vídeo

O ffmpeg e o ffprobe vêm pelos pacotes `ffmpeg-static` e `ffprobe-static`, sem instalar nada no Windows. Para usar outro binário (por exemplo, o do sistema no Docker), defina `FFMPEG_PATH` e `FFPROBE_PATH`.

O vídeo final sai em MP4 H.264 (yuv420p), AAC, 30 fps, 1080×1920, com `+faststart`. Antes de publicar, o arquivo é conferido contra os requisitos de story do Zernio/Instagram:

- duração de 3 a 60 s (acima de 60 s, o vídeo é cortado; abaixo de 3 s, é recusado);
- até 100 MB;
- vídeo sem áudio ganha uma trilha muda.

## Fila e agendamento

O worker roda junto com o servidor (`npm run dev`) e olha a fila a cada 5 s.

| Status | Significado |
|---|---|
| `na_fila` | Esperando o worker (ou a próxima tentativa, com o motivo em `erro_msg`) |
| `processando` | Gerando o story ou publicando agora |
| `agendado` | Story pronto e entregue ao Zernio com o horário. Sai mesmo com o servidor desligado. |
| `publicado` | No ar no Instagram |
| `erro` | Falhou; o motivo fica em `erro_msg`, em português |
| `cancelado` | Cancelado pela loja |

- **Agendados vão logo ao Zernio.** O story é renderizado e enviado assim que entra na fila, com o horário marcado (`scheduledFor`). Dá para cancelar até 1 minuto antes.
- **Erros temporários** (instabilidade, limite de requisições, sem internet) voltam para a fila e tentam de novo em 1, 5, 15 e 30 minutos. Na 5ª falha, viram `erro`.
- **Erros de conta** (Instagram desconectado, conta sem permissão, mídia recusada) viram `erro` na hora, sem repetir. Um post com erro não trava os outros.
- **Limite diário:** o Instagram aceita 100 posts por conta em 24 h. A fila para em `LIMITE_DIARIO_STORIES` (padrão 95) e tenta de novo 1 hora depois.
- **Servidor reiniciou no meio:** posts presos em `processando` por mais de 10 minutos voltam para a fila. A chave de idempotência evita story duplicado.
- **Limpeza:** os arquivos em `data/media/` são apagados 48 h depois que o post termina. Posts na fila ou agendados nunca têm os arquivos apagados.

Enquanto a página não fica pronta, dá para usar a fila pelo terminal:

```bash
npm run zernio -- vincular <slug-da-loja> <accountId>     # liga a loja à conta do Zernio (uma vez)
npm run post:add -- --loja <slug> --arquivo C:\fotos\peca.jpg
npm run post:add -- --loja <slug> --arquivo peca.mp4 --agendar "2026-12-07 18:30"
npm run post:list -- --loja <slug>
```

O horário de `--agendar` é o da loja (`TZ_LOJAS`, padrão `America/Maceio`).
