-- Status "agendado": o story já foi renderizado e entregue ao Zernio com horário marcado.
-- SQLite não altera CHECK; recria a tabela.

CREATE TABLE posts_novo (
  id                INTEGER PRIMARY KEY,
  store_id          INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  tipo_midia        TEXT    NOT NULL CHECK (tipo_midia IN ('image', 'video')),
  arquivo_original  TEXT    NOT NULL,
  arquivo_final     TEXT,
  url_publica       TEXT,
  dados_cartao      TEXT    NOT NULL CHECK (json_valid(dados_cartao)),
  status            TEXT    NOT NULL DEFAULT 'rascunho'
                    CHECK (status IN ('rascunho', 'na_fila', 'processando', 'agendado', 'publicado', 'erro', 'cancelado')),
  agendado_para     TEXT,
  tentativas        INTEGER NOT NULL DEFAULT 0,
  proximo_retry_em  TEXT,
  ig_container_id   TEXT,
  ig_media_id       TEXT,
  provider_post_id  TEXT,
  erro_msg          TEXT,
  criado_em         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  atualizado_em     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  publicado_em      TEXT
);

INSERT INTO posts_novo SELECT * FROM posts;
DROP TABLE posts;
ALTER TABLE posts_novo RENAME TO posts;

CREATE INDEX idx_posts_store ON posts (store_id, criado_em DESC);
CREATE INDEX idx_posts_fila  ON posts (status, agendado_para);
