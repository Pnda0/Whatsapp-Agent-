// Repositório de posts. Toda leitura/escrita da página passa pelo store_id da sessão.
const AGORA = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

function desserializar(row) {
  if (!row) return null;
  return { ...row, dados_cartao: JSON.parse(row.dados_cartao) };
}

const CAMPOS_EDITAVEIS = [
  'arquivo_final', 'url_publica', 'ig_container_id', 'ig_media_id', 'provider_post_id',
  'erro_msg', 'tentativas', 'proximo_retry_em', 'publicado_em',
];

export function postsRepo(db) {
  return {
    criar({ storeId, tipoMidia, arquivoOriginal, dadosCartao, status = 'na_fila', agendadoPara = null }) {
      const info = db
        .prepare(
          `INSERT INTO posts (store_id, tipo_midia, arquivo_original, dados_cartao, status, agendado_para)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(storeId, tipoMidia, arquivoOriginal, JSON.stringify(dadosCartao), status, agendadoPara);
      return this.porId(storeId, info.lastInsertRowid);
    },

    porId(storeId, id) {
      return desserializar(db.prepare('SELECT * FROM posts WHERE id = ? AND store_id = ?').get(id, storeId));
    },

    /** Só para o worker (sem filtro de loja). */
    /** Story publicado desta loja pelo id do Instagram (o mesmo que chega nas respostas do Direct). */
    porIgMediaId(storeId, igMediaId) {
      return desserializar(
        db.prepare("SELECT * FROM posts WHERE store_id = ? AND ig_media_id = ? AND status = 'publicado'").get(storeId, String(igMediaId)),
      );
    },

    salvarFotoHash(id, hash) {
      db.prepare('UPDATE posts SET foto_hash = ? WHERE id = ?').run(hash, id);
    },

    /** Posts da loja com impressão digital, mais novos primeiro (para achar foto repetida). */
    comFotoHash(storeId, excetoId, limite = 500) {
      return db
        .prepare('SELECT * FROM posts WHERE store_id = ? AND id != ? AND foto_hash IS NOT NULL ORDER BY id DESC LIMIT ?')
        .all(storeId, excetoId, limite)
        .map(desserializar);
    },

    /** Posts antigos ainda sem impressão digital (para calcular uma vez). */
    semFotoHash(storeId, limite = 50) {
      return db.prepare('SELECT * FROM posts WHERE store_id = ? AND foto_hash IS NULL ORDER BY id DESC LIMIT ?').all(storeId, limite).map(desserializar);
    },

    marcarCopiado(id, deId) {
      db.prepare('UPDATE posts SET copiado_de = ? WHERE id = ?').run(deId, id);
    },

    porIdInterno(id) {
      return desserializar(db.prepare('SELECT * FROM posts WHERE id = ?').get(id));
    },

    /** Posts enviados para publicar (sem os rascunhos), mais novos primeiro. */
    listarDaLoja(storeId, { limite = 30 } = {}) {
      return db
        .prepare("SELECT * FROM posts WHERE store_id = ? AND status != 'rascunho' ORDER BY criado_em DESC, id DESC LIMIT ?")
        .all(storeId, limite)
        .map(desserializar);
    },

    /** Fotos e vídeos enviados em lote que ainda esperam o cartão, na ordem de envio. */
    rascunhos(storeId) {
      return db
        .prepare("SELECT * FROM posts WHERE store_id = ? AND status = 'rascunho' ORDER BY id")
        .all(storeId)
        .map(desserializar);
    },

    /** Salva o cartão de um rascunho (salvamento automático da página). */
    salvarCartao(storeId, id, dadosCartao) {
      return (
        db
          .prepare(
            `UPDATE posts SET dados_cartao = ?, atualizado_em = ${AGORA}
             WHERE id = ? AND store_id = ? AND status = 'rascunho'`,
          )
          .run(JSON.stringify(dadosCartao), id, storeId).changes === 1
      );
    },

    marcarBaixado(storeId, id) {
      db.prepare(`UPDATE posts SET baixado_em = ${AGORA} WHERE id = ? AND store_id = ?`).run(id, storeId);
    },

    /** Rascunho → na_fila, com o cartão final e o horário (ou null = agora). */
    enfileirar(storeId, id, dadosCartao, agendadoPara = null) {
      return (
        db
          .prepare(
            `UPDATE posts SET status = 'na_fila', dados_cartao = ?, agendado_para = ?, atualizado_em = ${AGORA}
             WHERE id = ? AND store_id = ? AND status = 'rascunho'`,
          )
          .run(JSON.stringify(dadosCartao), agendadoPara, id, storeId).changes === 1
      );
    },

    /** Apaga um rascunho. Devolve a linha apagada (para remover os arquivos) ou null. */
    excluirRascunho(storeId, id) {
      const post = this.porId(storeId, id);
      if (!post || post.status !== 'rascunho') return null;
      db.prepare("DELETE FROM posts WHERE id = ? AND store_id = ? AND status = 'rascunho'").run(id, storeId);
      return post;
    },

    /**
     * Posts para renderizar e entregar ao publicador. Agendados também entram logo:
     * vão para o Zernio com horário marcado, e o story sai mesmo com o servidor desligado.
     */
    prontosParaProcessar(agoraIso, limite = 5) {
      return db
        .prepare(
          `SELECT * FROM posts
           WHERE status = 'na_fila'
             AND (proximo_retry_em IS NULL OR proximo_retry_em <= @agora)
           ORDER BY COALESCE(agendado_para, criado_em), id
           LIMIT @limite`,
        )
        .all({ agora: agoraIso, limite })
        .map(desserializar);
    },

    /** Posts entregues ao publicador cujo resultado ainda precisamos buscar. */
    paraSincronizar(agoraIso, limite = 10) {
      return db
        .prepare(
          `SELECT * FROM posts
           WHERE provider_post_id IS NOT NULL
             AND (status = 'processando' OR (status = 'agendado' AND agendado_para <= @agora))
             AND (proximo_retry_em IS NULL OR proximo_retry_em <= @agora)
           ORDER BY atualizado_em
           LIMIT @limite`,
        )
        .all({ agora: agoraIso, limite })
        .map(desserializar);
    },

    /** Volta para a fila posts que ficaram "processando" sem chegar ao publicador (servidor reiniciou no meio). */
    destravar(antesDeIso) {
      return db
        .prepare(
          `UPDATE posts SET status = 'na_fila', atualizado_em = ${AGORA}
           WHERE status = 'processando' AND provider_post_id IS NULL AND atualizado_em < ?`,
        )
        .run(antesDeIso).changes;
    },

    /** Quantos stories a loja tem publicados/marcados nas 24 h antes de `alvoIso`. */
    contarNaJanela(storeId, alvoIso, excetoId = 0) {
      return db
        .prepare(
          `SELECT COUNT(*) FROM posts
           WHERE store_id = @storeId AND id != @excetoId
             AND status IN ('publicado', 'agendado', 'processando')
             AND provider_post_id IS NOT NULL
             AND COALESCE(publicado_em, agendado_para, atualizado_em)
                 BETWEEN strftime('%Y-%m-%dT%H:%M:%fZ', @alvo, '-24 hours') AND @alvo`,
        )
        .pluck()
        .get({ storeId, alvo: alvoIso, excetoId });
    },

    /** Muda o status só se o post ainda estiver no status esperado (evita dois workers pegarem o mesmo). */
    mudarStatus(id, de, para, campos = {}) {
      const sets = Object.keys(campos).filter((k) => CAMPOS_EDITAVEIS.includes(k));
      const deLista = Array.isArray(de) ? de : [de];
      const sql = `UPDATE posts SET status = @para, atualizado_em = ${AGORA}${sets.map((k) => `, ${k} = @${k}`).join('')}
                   WHERE id = @id AND status IN (${deLista.map((_, i) => `@de${i}`).join(', ')})`;
      const params = { id, para, ...Object.fromEntries(deLista.map((s, i) => [`de${i}`, s])), ...Object.fromEntries(sets.map((k) => [k, campos[k]])) };
      return db.prepare(sql).run(params).changes === 1;
    },

    /** Arquivos que a limpeza não pode apagar (posts ainda em andamento ou recentes). */
    arquivosProtegidos(desdeIso) {
      const rows = db
        .prepare(
          `SELECT arquivo_original, arquivo_final FROM posts
           WHERE status IN ('rascunho', 'na_fila', 'processando', 'agendado') OR atualizado_em >= ?`,
        )
        .all(desdeIso);
      // O original leva junto a miniatura e a prévia (<original>.thumb.jpg / .prev.jpg).
      return new Set(
        rows
          .flatMap((r) => [r.arquivo_original, `${r.arquivo_original}.thumb.jpg`, `${r.arquivo_original}.prev.jpg`, r.arquivo_final])
          .filter(Boolean),
      );
    },
  };
}
