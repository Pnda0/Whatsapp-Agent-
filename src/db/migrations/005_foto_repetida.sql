-- Foto repetida: "impressão digital" da imagem (dHash de 64 bits, em hex) para reaproveitar o
-- cartão quando a mesma foto volta para a fila, e de qual post o cartão foi copiado.
ALTER TABLE posts ADD COLUMN foto_hash TEXT;
ALTER TABLE posts ADD COLUMN copiado_de INTEGER REFERENCES posts(id) ON DELETE SET NULL;
