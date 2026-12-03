-- Lojas (multi-tenant) e posts.
-- Datas em ISO 8601 UTC ("2026-12-03T13:00:00.000Z").

CREATE TABLE stores (
  id                  INTEGER PRIMARY KEY,
  slug                TEXT    NOT NULL UNIQUE,
  nome                TEXT    NOT NULL,
  ativo               INTEGER NOT NULL DEFAULT 1,
  pin_hash            TEXT    NOT NULL,
  logo_path           TEXT,
  cor_destaque_padrao TEXT    NOT NULL DEFAULT '#8a6420',
  pagamento_padrao    TEXT    NOT NULL DEFAULT 'Pix ou dinheiro',
  cta_padrao          TEXT    NOT NULL DEFAULT 'Manda cor + tamanho',

  -- Conexão com o Instagram. "publicador" diz qual integração a loja usa.
  publicador          TEXT    CHECK (publicador IN ('zernio', 'meta')),
  ig_user_id          TEXT,
  ig_username         TEXT,
  ig_account_type     TEXT,                -- BUSINESS | MEDIA_CREATOR | ...
  access_token        TEXT,                -- sempre cifrado (AES-256-GCM)
  token_expira_em     TEXT,
  zernio_profile_id   TEXT,
  zernio_account_id   TEXT,

  criado_em           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  atualizado_em       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE posts (
  id                INTEGER PRIMARY KEY,
  store_id          INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  tipo_midia        TEXT    NOT NULL CHECK (tipo_midia IN ('image', 'video')),
  arquivo_original  TEXT    NOT NULL,
  arquivo_final     TEXT,
  url_publica       TEXT,
  dados_cartao      TEXT    NOT NULL CHECK (json_valid(dados_cartao)),
  status            TEXT    NOT NULL DEFAULT 'rascunho'
                    CHECK (status IN ('rascunho', 'na_fila', 'processando', 'publicado', 'erro', 'cancelado')),
  agendado_para     TEXT,
  tentativas        INTEGER NOT NULL DEFAULT 0,
  proximo_retry_em  TEXT,
  ig_container_id   TEXT,
  ig_media_id       TEXT,
  provider_post_id  TEXT,                  -- id do post no Zernio, se for o caso
  erro_msg          TEXT,
  criado_em         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  atualizado_em     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  publicado_em      TEXT
);

CREATE INDEX idx_posts_store  ON posts (store_id, criado_em DESC);
CREATE INDEX idx_posts_fila   ON posts (status, agendado_para);
