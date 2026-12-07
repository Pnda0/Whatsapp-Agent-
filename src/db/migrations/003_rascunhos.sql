-- Fila de fotos/vídeos enviados em lote (rascunhos) e marca de "story baixado".
ALTER TABLE posts ADD COLUMN baixado_em TEXT;
CREATE INDEX IF NOT EXISTS idx_posts_rascunhos ON posts (store_id, status, id);
