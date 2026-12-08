Projeto: Stories automáticos no Instagram (Rose Confecções → produto para lojas locais)
Contexto

Sou desenvolvedor Node.js. Minha tia tem uma loja de roupas, a Rose Confecções (Lagarto/SE), e as funcionárias postam stories das peças todos os dias. Já existe um gerador de stories no navegador: a funcionária escolhe uma foto ou um vídeo, preenche um cartão com nome da peça, cores, tamanhos, preço e pagamento, e baixa o story pronto com o logo da loja.

Agora quero um backend que monte o story e publique sozinho no Instagram pela API oficial da Meta, com opção de agendar.

A Rose Confecções é o primeiro cliente, mas o sistema vai virar produto para outras lojas locais da cidade. Por isso a estrutura precisa aceitar várias lojas (multi-tenant) desde o começo, mesmo que no início só exista uma.

Siga o estilo do meu projeto promo-bot: Node.js modular, com uma pasta por responsabilidade, sem framework pesado.

Decisões tomadas (dezembro de 2026; valem por cima do resto deste arquivo)
- Publicação pelo Zernio (zernio.com), não direto pela Graph API da Meta. Motivo: dispensa conta de desenvolvedor e App Review na Meta, recebe a mídia por upload (presign), sem URL pública nossa, e agenda do lado dele (o story sai mesmo com o servidor desligado). O código de publicação fica atrás de uma interface (src/publish/) para dar para ligar a Graph API direto depois. Variável: ZERNIO_API_KEY.
- O que muda nas etapas: a etapa 4 envia a mídia final ao Zernio (a pasta local fica só como cache/prévia, com limpeza de 48 h); a etapa 5 conecta a conta pelo fluxo de connect do Zernio; na etapa 6 o worker renderiza e envia com scheduledFor, e acompanha o status.
- Servidor em casa, sem domínio por enquanto: HTTPS via Tailscale Funnel. Depois, domínio próprio com Cloudflare Tunnel.
- Primeiro teste em uma conta de Instagram de teste (Profissional → Empresa), depois a da Rose.
- Fuso dos agendamentos: America/Maceio. Datas em UTC no banco.
- O layout do cartão segue o Gerador de Stories 2 (artifact), não as medidas da especificação abaixo: cartão de 600 px escalado por "Tamanho do texto" (0,8 a 1,6), cartão e chamada arrastáveis (pos/cpos), opção "Som do vídeo", CTA vazio por padrão. Dois formatos, como no gerador: "alto" ("Vertical", 420 px, mesmas fontes, tamanhos e preço empilhados, nome em até 4 linhas; padrão) e "largo" ("Horizontal", 600 px). O mesmo código de desenho (src/render/layout.js) roda no servidor e na prévia do navegador.
- Fluxo da página: as funcionárias enviam várias fotos e vídeos de uma vez para uma fila da loja (posts com status rascunho); depois preenchem o cartão de um por um e escolhem Postar agora, Agendar ou Baixar story (o servidor gera o JPG/MP4 final).
- Cores da peça lidas da foto pelo Claude Haiku 5.5 (src/ia/cores.js, SDK @anthropic-ai/sdk, ANTHROPIC_API_KEY). A IA só sugere; a funcionária confere, porque as respostas automáticas do Direct usam essas cores. O custo (centavos por loja por mês) entra na mensalidade cobrada das lojas.
- Respostas automáticas no Direct (antes fora do escopo): o servidor consulta a caixa de entrada do Zernio a cada 30 s (polling, sem webhook) e responde perguntas de tamanho, cor e preço com os dados do cartão do story respondido (storyReply.storyId = posts.ig_media_id). Sem IA, por regras: se não entender, não responde. Para ao ver mensagem da equipe na conversa. Modo por loja: desligado (padrão), ensaio ou ligado (npm run direct).
- Foto repetida: cada mídia enviada ganha uma impressão digital (dHash de 64 bits, posts.foto_hash). Se bater com um post anterior da loja (até 8 bits de diferença) que tenha cartão preenchido, o rascunho já vem com o mesmo cartão (posts.copiado_de) e a página avisa para conferir.
- Estilo: ESM, Node 22+, Express 5, testes com node --test, nomes em português.

Objetivo do MVP
A funcionária abre uma página web no celular, envia foto ou vídeo, preenche o cartão e escolhe "Postar agora" ou "Agendar" (data e hora).
O servidor gera o story final em 1080×1920, com o cartão desenhado por cima da mídia.
O servidor publica na conta do Instagram da loja como STORY, usando a Instagram Graph API.
A página mostra o status de cada post: na fila, processando, publicado ou erro (com o motivo).
Stack sugerida
Node.js 20+, Express
@napi-rs/canvas para desenhar o cartão (PNG transparente 1080×1920 por cima da mídia)
sharp para compor foto + cartão e gerar o JPG final
ffmpeg (via fluent-ffmpeg ou child_process) para pôr o cartão sobre o vídeo e gerar MP4 H.264 + AAC
SQLite (better-sqlite3) para lojas, posts e fila
node-cron ou um worker com setInterval para processar a fila e os agendamentos
Armazenamento público da mídia final: a API da Meta baixa a mídia por URL, então o arquivo precisa estar num endereço HTTPS público. Começar com uma pasta /public/media servida pelo próprio Express (com nome aleatório e expiração) e deixar a interface pronta para trocar por Cloudinary ou S3.
.env para segredos (nunca no código nem no git)
Estrutura de pastas sugerida
src/
  server.js              # Express, rotas
  config/                # carregar .env, validar variáveis
  db/                    # schema SQLite, migrations, repositórios
  render/
    card.js              # desenha o cartão (canvas) → PNG transparente
    image.js             # foto + cartão → JPG 1080x1920
    video.js             # vídeo + cartão → MP4 1080x1920 (ffmpeg)
  instagram/
    client.js            # chamadas à Graph API
    publish.js           # fluxo container → status → publish
    tokens.js            # guardar/renovar token de longa duração
  queue/
    worker.js            # processa posts pendentes e agendados
  storage/
    local.js             # salva em /public/media e devolve URL pública
    index.js             # interface (trocar por cloudinary/s3 depois)
  web/                   # página da funcionária (HTML + JS simples)
assets/
  fonts/                 # DM Serif Display, Inter (arquivos .ttf)
  stores/<slug>/logo.png # logo de cada loja
Banco de dados (mínimo)
stores: id, slug, nome, ig_user_id, access_token (criptografado), token_expira_em, logo_path, cor_destaque_padrao, pagamento_padrao, cta_padrao, pin_acesso (hash)
posts: id, store_id, tipo_midia (image|video), arquivo_original, arquivo_final, url_publica, dados_cartao (JSON), status (rascunho|na_fila|processando|publicado|erro), agendado_para, ig_container_id, ig_media_id, erro_msg, criado_em, publicado_em
Layout do cartão (tem que bater com o gerador que já existe)

Tela: 1080×1920 px. A mídia preenche tudo em modo cover, com zoom e deslocamento X/Y vindos do formulário (zoom de 1 a 2,5; offset de -1 a 1).

Cartão:

Largura 430 px, a 48 px da borda esquerda ou direita (campo lado). A base fica a 260 px do fundo da tela (zona segura da caixa de mensagem).
Fundo branco com 95% de opacidade, raio 26, sombra suave (blur 28, offset Y 8, preto 18%). Padding de 28.
Logo: círculo de 88 px no canto superior direito do cartão, a 22 px da borda direita e metade para fora do cartão (top −44), com borda branca de 3 px e sombra.
Conteúdo, de cima para baixo:
Tipo (ex.: NOVIDADE, PROMOÇÃO), em maiúsculas, Inter 700 de 19 px, na cor de destaque
Nome da peça: DM Serif Display 44 px, altura de linha 46, quebra automática, no máximo 3 linhas, cor #1c1a17
Cores: bolinha de 20 px + nome em Inter 20 px #3a362f, com quebra de linha. Bolinha clara ganha contorno #cfc8bc.
Linha divisória de 1 px #e6dfd3
Linha com dois lados:
Esquerda: rótulo "TAMANHOS" (Inter 16 #5f5a52) e embaixo os tamanhos juntados por " · " (Inter 700 de 28 px; diminuir a fonte se passar de ~58% da largura)
Direita: em cima, "de R$ X" riscado se houver preço antigo, senão a forma de pagamento (Inter 16); embaixo, o preço em Inter 700 de 40 px (na cor de destaque se for promoção)
Botão (CTA): altura 50, raio 14, cor de destaque (preto #1c1a17 quando há preço antigo), texto branco Inter 600 de 21 px centralizado (encolher se não couber). Padrão: "Manda cor + tamanho".
Cada bloco vazio (sem cores, sem tamanho/preço, sem CTA) some, e o cartão encolhe junto.

Chamada do topo (opcional): pílula preta a 260 px do topo, no lado oposto ao cartão, texto em maiúsculas Inter 600 de 24 px branco, altura 48.

Cores de destaque: Dourado #8a6420, Preto #1c1a17, Vinho #7d2638, Verde #1d6b45.

Formatação de preço: "R$ 120" para inteiro e "R$ 89,90" para decimal; aceitar "89,90" ou "89.90" na entrada.

Payload do cartão (JSON):

json
{
  "tipo": "Novidade",
  "nome": "Vestido midi com bojo",
  "cores": [{"n": "Amarelo", "c": "#f1dc7e"}, {"n": "Verde", "c": "#1d8a4a"}],
  "tams": ["M", "G"],
  "preco": "120",
  "antigo": "",
  "pag": "Pix ou dinheiro",
  "chamada": "Vestido do Réveillon?",
  "cta": "Manda cor + tamanho",
  "lado": "dir",
  "acc": "#8a6420",
  "zoom": 1, "px": 0, "py": 0
}
Renderização
Foto: card.js gera o PNG transparente do cartão. O sharp redimensiona a foto em cover (respeitando zoom e offset), compõe o cartão por cima e salva JPG com qualidade ~90, sRGB.
Vídeo: mesmo PNG do cartão. O ffmpeg faz scale/crop para 1080×1920 (cover + zoom + offset), aplica o overlay e gera MP4 H.264, yuv420p, AAC, 30 fps, até 60 s, com -movflags +faststart. Cortar acima de 60 s. Conferir os requisitos de vídeo de stories na documentação da Meta (codec, bitrate, duração, tamanho máximo) e validar antes de publicar.
Fontes carregadas dos .ttf em assets/fonts com GlobalFonts.registerFromPath.
Criar um script npm run preview que gera um story de exemplo em out/ para eu comparar com o gerador do navegador.
Publicação no Instagram

Usar a Instagram API com Instagram Login (graph.instagram.com) ou com Facebook Login (graph.facebook.com). Escolha uma, explique o porquê no README e conferir a documentação atual antes de implementar. As referências estão no fim deste arquivo.

Fluxo:

POST /{ig-user-id}/media com media_type=STORIES e image_url ou video_url (a URL pública do arquivo final) → recebe o container_id.
Vídeo: consultar GET /{container_id}?fields=status_code a cada ~5 s até FINISHED. Tratar ERROR e EXPIRED (o container expira em 24 h).
POST /{ig-user-id}/media_publish com creation_id={container_id} → guardar o ig_media_id.
Antes de publicar, checar GET /{ig-user-id}/content_publishing_limit para não estourar o limite diário de publicações da API.

Regras importantes:

Só contas Comerciais (Business) publicam stories pela API. Contas de Criador não. Validar isso ao conectar a loja e mostrar um erro claro.
Story publicado pela API não tem figurinhas interativas (enquete, link etc.). Isso vai no README como limitação.
Token: trocar pelo token de longa duração e renovar automaticamente antes de expirar (job diário). Guardar criptografado (AES com chave no .env).
Retry com backoff para erros temporários (5xx, rate limit). Erros de permissão ou de conta não entram em retry: viram status erro com a mensagem.
Logar cada chamada à API (sem o token).
Rotas (MVP)
GET / → página da funcionária (formulário + prévia + lista dos últimos posts)
POST /api/login → PIN da loja → cookie de sessão simples (httpOnly)
POST /api/posts → multipart: arquivo + JSON do cartão + publicar_agora ou agendado_para → cria o post
GET /api/posts → lista os posts da loja com status
POST /api/posts/:id/retry → tenta de novo um post com erro
DELETE /api/posts/:id → cancela um agendado
GET /api/preview → recebe o JSON do cartão + arquivo e devolve a imagem renderizada (opcional; a prévia pode continuar no navegador)

Página da funcionária: reaproveitar a lógica do gerador que já existe (prévia em canvas no navegador), mas o botão principal vira "Postar agora", com um seletor "Agendar para…" ao lado. Mobile first, em português, botões de pelo menos 44 px.

Variáveis de ambiente
PORT=3000
PUBLIC_BASE_URL=https://meu-dominio.com     # URL pública onde a Meta baixa a mídia
META_APP_ID=
META_APP_SECRET=
TOKEN_ENCRYPTION_KEY=                       # 32 bytes
SESSION_SECRET=
DATABASE_PATH=./data/app.db

Criar um .env.example e um script npm run store:add para cadastrar uma loja (slug, nome, PIN, logo) e um fluxo simples para conectar a conta do Instagram dela (OAuth) e salvar ig_user_id + token.

Etapas (fazer em ordem, um commit por etapa)
Esqueleto: Express, config, SQLite, cadastro de loja, .env.example, README.
Render de foto: card.js + image.js + npm run preview. Conferir visualmente com o layout acima.
Render de vídeo com ffmpeg.
Storage local com URL pública + limpeza de arquivos com mais de 48 h.
Instagram: conexão da conta (OAuth), token de longa duração, renovação, publicação de story de foto, depois de vídeo (com polling).
Fila e agendamento (worker) + checagem do limite diário.
Página da funcionária com login por PIN, envio, agendamento e lista de status.
Deploy: Dockerfile com ffmpeg, instruções para Railway/Render e HTTPS.
Critérios de aceite
Envio uma foto pelo celular, toco em "Postar agora" e em até 1 minuto o story aparece na conta da loja, igual à prévia.
Mesmo teste com um vídeo de 15 s.
Um post agendado para daqui a 10 minutos sai no horário.
Se o token estiver inválido ou a conta não for Business, a página mostra um erro em português, sem travar a fila.
Nenhum segredo no repositório, e o token fica criptografado no banco.
O README explica do zero como criar o app na Meta, conectar a loja e subir o servidor.
Fora do escopo agora (deixar preparado)
Posts no feed e Reels (mesma API, outro media_type)
Painel admin para várias lojas
Respostas automáticas no Direct
Cobrança e planos
Referências (conferir sempre a versão atual)
Content Publishing: https://developers.facebook.com/docs/instagram-platform/content-publishing
IG User Media (criar container, limitações de stories): https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
Limite de publicação: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit
Anúncio de stories na API: https://developers.facebook.com/blog/post/2023/05/16/introducing-stories-publishing-to-the-content-publishing-api-on-instagram/

Antes de começar, me faça as perguntas que achar necessárias (hospedagem, domínio, se a conta já é Business) e proponha o plano da etapa 1.