-- Respostas automáticas no Direct.
-- resposta_auto: desligado (padrão) | ensaio (só registra o que responderia) | ligado (envia).
ALTER TABLE stores ADD COLUMN resposta_auto TEXT NOT NULL DEFAULT 'desligado'
  CHECK (resposta_auto IN ('desligado', 'ensaio', 'ligado'));

-- Cada mensagem de cliente que o robô analisou, com a decisão (para nunca responder duas vezes
-- e para a equipe ver o que ele fez).
CREATE TABLE direct_mensagens (
  id           INTEGER PRIMARY KEY,
  store_id     INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  mensagem_id  TEXT    NOT NULL,
  conversa_id  TEXT    NOT NULL,
  post_id      INTEGER REFERENCES posts(id) ON DELETE SET NULL,
  cliente      TEXT,
  texto        TEXT    NOT NULL,
  decisao      TEXT    NOT NULL CHECK (decisao IN ('enviando', 'respondida', 'ensaio', 'sem_resposta', 'erro')),
  motivo       TEXT,
  resposta     TEXT,
  recebida_em  TEXT    NOT NULL,
  criado_em    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (store_id, mensagem_id)
);
CREATE INDEX idx_direct_conversa ON direct_mensagens (store_id, conversa_id, criado_em);
