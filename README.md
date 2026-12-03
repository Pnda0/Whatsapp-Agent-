# Stories automáticos para lojas

A funcionária da loja envia uma foto ou um vídeo pelo celular, preenche o cartão da peça (nome, cores, tamanhos, preço) e toca em **Postar agora** ou **Agendar**. O servidor monta o story 1080×1920 com o cartão e o logo da loja e publica no Instagram.

Primeiro cliente: Rose Confecções (Lagarto/SE). O sistema é multi-loja desde o início.

## Situação

| Etapa | O que entrega | Status |
|---|---|---|
| 1 | Esqueleto: Express, config, SQLite, cadastro de loja | ✅ |
| 2 | Render de foto (`card.js`, `image.js`, `npm run preview`) | — |
| 3 | Render de vídeo (ffmpeg) | — |
| 4 | Armazenamento da mídia final + limpeza após 48 h | — |
| 5 | Conexão com o Instagram e publicação de story | — |
| 6 | Fila, agendamento e limite diário | — |
| 7 | Página da funcionária (PIN, envio, agendamento, status) | — |
| 8 | Deploy (Docker com ffmpeg, HTTPS) | — |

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

`npm test` roda os testes (cifragem, PIN, banco e fila).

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
| `ZERNIO_API_KEY` / `META_APP_ID` / `META_APP_SECRET` | Publicação no Instagram (etapa 5) |

## Estrutura

```
src/
  server.js            Express e rotas
  config/              carrega e valida o .env
  db/                  conexão, migrations (SQL) e repositórios
  lib/                 cifragem (AES-256-GCM, scrypt) e logger que esconde segredos
  web/                 página da funcionária
scripts/               store:add, genkeys
assets/fonts           DM Serif Display e Inter (.ttf)
assets/stores/<slug>   logo de cada loja (fora do git)
tests/                 node --test
```

## Segurança

- Nenhum segredo vai para o código ou para o git: `.env`, `data/` e os logos estão no `.gitignore`.
- O token do Instagram é guardado cifrado com AES-256-GCM. A chave fica só no `.env`.
- Os logs escondem tokens, chaves e PINs.
- Todas as consultas de posts filtram pelo `store_id` da sessão, para uma loja nunca ver os posts de outra.
