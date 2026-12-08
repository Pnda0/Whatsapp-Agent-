# Stories automáticos para lojas

As funcionárias da loja jogam as fotos e os vídeos do dia numa fila só (por exemplo, 20 fotos e 5 vídeos de uma vez). Depois abrem um por um, preenchem o cartão da peça (nome, cores, tamanhos, preço) e escolhem **Postar agora**, **Agendar…** ou **Baixar story**. O servidor monta o story 1080×1920 com o cartão e o logo da loja e publica no Instagram.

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
| 7 | Página da funcionária (PIN, fila de fotos, cartão, postar/agendar/baixar, status) | ✅ |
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

Os arquivos saem em `out/`. O desenho do cartão fica em [src/render/layout.js](src/render/layout.js), portado do Gerador de Stories 2. O mesmo arquivo roda na prévia do navegador (servido em `/js/layout.js`), para a prévia e o story final saírem iguais. Sem `assets/stores/<slug>/logo.png`, o logo vira as iniciais da loja.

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
| `HOST` | Endereço onde o servidor escuta. No PC de casa use `127.0.0.1` (só o Tailscale Funnel chega nele). Vazio = todas as interfaces |
| `PUBLIC_BASE_URL` | Endereço público em HTTPS do servidor (obrigatório em produção) |
| `TOKEN_ENCRYPTION_KEY` | Chave AES-256 (32 bytes) que cifra os tokens do Instagram no banco |
| `SESSION_SECRET` | Assina o cookie de sessão da página |
| `DATABASE_PATH` | Arquivo SQLite (padrão `./data/app.db`) |
| `TZ_LOJAS` | Fuso usado nos agendamentos (padrão `America/Maceio`). O banco guarda as datas em UTC. |
| `ZERNIO_API_KEY` | Chave da API do Zernio (etapa 5). `META_APP_ID`/`META_APP_SECRET` ficam reservadas para a Graph API direta |
| `ANTHROPIC_API_KEY` | Liga a leitura de cores da foto pela IA (Claude Haiku 5.5). Sem ela, o botão não aparece. `IA_CORES=0` desliga mesmo com a chave |
| `IA_LIMITE_DIARIO` | Máximo de leituras de cor por loja por dia (padrão 300), para um erro não virar gasto |

## Cores pela IA

Quando uma foto entra na fila, a página pede ao Claude Haiku 5.5 as cores da peça e preenche o campo **Cores disponíveis**. A IA só sugere: aparece o aviso "Cores sugeridas pela IA. Confira e corrija se precisar." O botão **✨ Ler cores da foto** lê de novo.

- **Leitura automática:** só acontece em peças ainda não preenchidas. Se a funcionária já escolheu cores, a IA não mexe.
- **Custo:** cerca de US$ 0,0003 por foto. A foto vai reduzida a 1024 px, uns 1.000 tokens. Cada leitura aparece no log com os tokens usados.
- **Chave:** crie uma em platform.claude.com, em *Settings → API keys*. Para testar neste PC sem chave, dá para usar `ant auth login` e `IA_CORES=1`.
- **Teste com fotos reais sem abrir a página:**

  ```bash
  npm run cores -- "C:otos da loja"        # uma pasta ou várias fotos
  ```

  Mostra as cores de cada foto e o custo total.

## Foto repetida

Se a mesma foto voltar para a fila, o cartão já vem preenchido igual ao do story anterior: nome, cores, tamanhos, preço e posição. Vale também para a foto reenviada pelo WhatsApp, menor ou recomprimida. A página avisa "Esta foto já foi postada antes" para a funcionária conferir preço e tamanhos.

Funciona sem IA e sem custo. Cada foto ganha uma impressão digital de 64 bits (dHash, em `posts.foto_hash`):
- mesma foto: 0 a 6 bits diferentes;
- fotos diferentes, mesmo da mesma arara: 18 bits ou mais;
- o limite é 8;
- imagens lisas, de uma cor só, nunca contam como repetidas.

Uma foto *nova* da mesma peça não é reconhecida: para isso seria preciso comparar com IA.

## Respostas automáticas no Direct

Quando uma cliente responde um story com uma pergunta simples ("tem G?", "tem vermelho?", "quanto?"), o robô responde sozinho com os dados do cartão daquele story:

| Cliente | Robô |
|---|---|
| tem G? | Tem sim! Essa peça tem no G 😊 |
| tem GG? | No GG não tem 😕 Essa peça veio em P, M e G. |
| tem vermelho? | Em vermelho não tem 😕 Essa peça veio em Amarelo, Verde água e Rosa bebê. |
| quanto? | De R$ 158 por R$ 150 (Pix ou dinheiro). |

O Zernio informa a qual story a mensagem responde (`storyReply.storyId`), e esse é o mesmo ID guardado ao publicar (`posts.ig_media_id`). Por isso o robô sabe de qual peça a cliente está falando, mesmo com vários stories no ar. O servidor consulta a caixa de entrada a cada 30 segundos, sem webhook, então não precisa de endereço público.

**Na dúvida, ele não responde:**
- não responde se a mensagem tiver qualquer palavra que ele não conhece ("tem G? entrega em Aracaju?");
- não responde se o cartão não tiver a informação, por exemplo um story sem tamanhos;
- não responde se a cor pedida for parecida mas não igual (azul bebê × azul marinho).

**Outros limites:**
- Fica quieto na conversa assim que alguém da loja escreve.
- Responde no máximo 3 vezes por conversa.
- Ignora mensagens com mais de 1 hora.
- Nunca responde duas vezes a mesma mensagem.

**Comandos:**

```bash
npm run direct -- modo rose-confeccoes ensaio    # registra o que responderia, sem enviar
npm run direct -- modo rose-confeccoes ligado    # envia de verdade
npm run direct -- modo rose-confeccoes desligado
npm run direct -- rodar rose-confeccoes          # roda uma vez agora e mostra as decisões
npm run direct -- historico rose-confeccoes      # o que o robô fez e por quê
npm run direct -- testar 6 "tem vermelho?"       # o que responderia para o post 6
```

Toda loja começa **desligada**.

## Servidor em casa (Tailscale Funnel)

O servidor roda num PC de casa que fica ligado. O [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) dá a ele um endereço HTTPS fixo e grátis (`https://<nome-do-pc>.<sua-rede>.ts.net`), sem domínio e sem abrir porta no roteador. É por esse endereço que as funcionárias abrem a página no celular, de qualquer lugar.

Os agendamentos ficam no Zernio, então os posts agendados saem mesmo com o PC desligado. A página e as respostas automáticas no Direct param.

Faça tudo isto **no PC de casa** (Windows):

1. **Instale** o Node.js 22 (LTS) e o Git. Clone o repositório e rode `npm install`.
2. **Leve os dados** deste PC por pendrive ou cópia local, nunca pelo git nem por chat:
   - `.env`
   - `data/app.db`
   - `assets/stores/`

   O banco só abre com a mesma `TOKEN_ENCRYPTION_KEY`, por isso o `.env` vai junto.

   Se preferir começar do zero, rode `npm run genkeys`, `npm run store:add` e `npm run zernio -- vincular <slug> <accountId>`.
3. **Deixe um servidor só.** Depois de copiar, desligue o servidor deste PC. Se o mesmo banco rodar em dois lugares, os dois workers publicam a mesma fila.
4. **Instale o Tailscale** (tailscale.com/download) e entre com a sua conta.
   - No painel (login.tailscale.com/admin/machines), renomeie o PC para algo como `stories`. O nome aparece no endereço.
   - Em *DNS*, troque o nome da rede por um "fun name", se quiser um endereço mais bonito.
5. **Ligue o Funnel** num terminal:

   ```powershell
   tailscale funnel --bg 3000
   ```

   Na primeira vez ele mostra um link para liberar HTTPS e Funnel na sua rede. Abra, aprove e rode de novo. A configuração fica salva e volta sozinha depois de reiniciar. Para ver o endereço, rode `tailscale funnel status`. Para desligar, rode `tailscale funnel reset`.
6. **Ajuste o `.env`:**

   ```ini
   NODE_ENV=production
   HOST=127.0.0.1
   PUBLIC_BASE_URL=https://stories.<sua-rede>.ts.net
   ```

7. **Faça o servidor subir com o Windows.** Abra o PowerShell como administrador e troque o caminho pelo da pasta do projeto. O log fica em `data\servidor.log`.

   ```powershell
   schtasks /create /tn "Stories" /sc onstart /ru SYSTEM /rl HIGHEST /tr "C:\caminho\do\projeto\scripts\iniciar-servidor.cmd"
   schtasks /run /tn "Stories"
   ```

8. **Impeça o PC de dormir:** Configurações → Sistema → Energia → Suspender: *Nunca*.
9. **Teste pelo celular no 4G** (fora do Wi-Fi de casa):
   - abra o endereço e entre com o PIN;
   - a página tem que abrir com o cadeado de HTTPS.

## Estrutura

```
src/
  server.js            Express e rotas
  config/              carrega e valida o .env
  db/                  conexão, migrations (SQL) e repositórios
  render/              layout.js (desenho compartilhado), card.js (PNG do cartão), image.js (foto → JPG), video.js (vídeo → MP4)
  lib/                 cifragem (AES-256-GCM, scrypt) e logger que esconde segredos
  ia/                  cores da peça lidas da foto (Claude Haiku)
  direct/              robô de respostas do Direct (entender.js: pergunta → resposta; robo.js: regras e envio)
  http/                sessão por PIN (cookie assinado) e rotas /api da página
  web/                 página da funcionária (index.html, app.js, app.css)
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
- A sessão é um cookie `HttpOnly`, `SameSite=Lax` (e `Secure` atrás de HTTPS), assinado com `SESSION_SECRET`. Cinco PINs errados bloqueiam o IP por 15 minutos.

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

Também dá para usar a fila pelo terminal:

```bash
npm run zernio -- vincular <slug-da-loja> <accountId>     # liga a loja à conta do Zernio (uma vez)
npm run post:add -- --loja <slug> --arquivo C:\fotos\peca.jpg
npm run post:add -- --loja <slug> --arquivo peca.mp4 --agendar "2026-12-07 18:30"
npm run post:list -- --loja <slug>
```

O horário de `--agendar` é o da loja (`TZ_LOJAS`, padrão `America/Maceio`).

## Página da funcionária

Abra `http://<servidor>/?loja=<slug>` no celular (o link guarda a loja; se só existir uma loja, basta abrir `/`). Entre com o PIN.

1. **Fotos para fazer:** toque em **+ Adicionar fotos e vídeos** e escolha várias de uma vez. Cada arquivo sobe separado, com progresso, e entra na fila (até 300 MB por arquivo). A fila é da loja: o que uma funcionária envia aparece para as outras.
2. Toque numa miniatura e preencha o cartão. A prévia é o mesmo desenho do gerador: dá para arrastar o cartão, a chamada e a foto, e ajustar o tamanho do texto e o zoom. O cartão se salva sozinho.
3. Escolha:
   - **Postar agora** ou **Agendar…** (dia e hora no fuso da loja): o story vai para a fila de publicação e aparece em **Últimos posts** com o status.
   - **Baixar story**: o servidor gera o JPG ou o MP4 final (o mesmo que seria publicado). No celular, o botão **Salvar** abre o compartilhar, com a opção de salvar na galeria. A miniatura ganha um ✓, e dá para tirar o item da fila.
4. Ao postar, a página passa para a próxima foto da fila. Tipo, pagamento, lado e cor de destaque passam de uma peça para a próxima.

Se a loja ainda não tem Instagram conectado, a página mostra só **Baixar story**.

Rotas usadas pela página (todas exigem a sessão, menos o login):

| Rota | Para quê |
|---|---|
| `POST /api/login` | `{slug?, pin}` → cookie de sessão |
| `POST /api/midias` | multipart `arquivos` → rascunhos na fila de fotos |
| `GET /api/rascunhos` | fila de fotos |
| `PATCH /api/posts/:id` | salva o cartão de um rascunho |
| `GET /api/posts/:id/midia/thumb|prev|original` | miniatura, prévia leve, original |
| `POST /api/posts/:id/baixar` | gera e devolve o JPG/MP4 final |
| `POST /api/posts/:id/publicar` | `{dados, agendado_para?}` → fila de publicação |
| `POST /api/posts` | envio direto: multipart `arquivo` + `dados` + `publicar_agora` ou `agendado_para` |
| `GET /api/posts` | últimos posts com status |
| `POST /api/posts/:id/retry` | tenta de novo um post com erro |
| `DELETE /api/posts/:id` | tira um rascunho da fila ou cancela um agendado |
