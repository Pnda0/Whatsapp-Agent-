// Repositório de posts. Toda leitura/escrita da página passa pelo store_id da sessão.
const AGORA = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

function desserializar(row) {
  if (!row) return null;
  return { ...row, dados_cartao: JSON.parse(row.dados_cartao) };
}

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

    listarDaLoja(storeId, { limite = 30 } = {}) {
      return db
        .prepare('SELECT * FROM posts WHERE store_id = ? ORDER BY criado_em DESC LIMIT ?')
        .all(storeId, limite)
        .map(desserializar);
    },

    /** Posts prontos para o worker: na fila, sem agendamento ou com horário vencido, e fora da espera de retry. */
    prontosParaProcessar(agoraIso, limite = 5) {
      return db
        .prepare(
          `SELECT * FROM posts
           WHERE status = 'na_fila'
             AND (agendado_para IS NULL OR agendado_para <= @agora)
             AND (proximo_retry_em IS NULL OR proximo_retry_em <= @agora)
           ORDER BY COALESCE(agendado_para, criado_em)
           LIMIT @limite`,
        )
        .all({ agora: agoraIso, limite })
        .map(desserializar);
    },

    /** Muda o status só se o post ainda estiver no status esperado (evita dois workers pegarem o mesmo). */
    mudarStatus(id, de, para, campos = {}) {
      const permitidos = ['arquivo_final', 'url_publica', 'ig_container_id', 'ig_media_id', 'provider_post_id', 'erro_msg', 'tentativas', 'proximo_retry_em', 'publicado_em'];
      const sets = Object.keys(campos).filter((k) => permitidos.includes(k));
      const sql = `UPDATE posts SET status = @para, atualizado_em = ${AGORA}${sets.map((k) => `, ${k} = @${k}`).join('')}
                   WHERE id = @id AND status = @de`;
      return db.prepare(sql).run({ id, de, para, ...Object.fromEntries(sets.map((k) => [k, campos[k]])) }).changes === 1;
    },

    cancelar(storeId, id) {
      return (
        db
          .prepare(`UPDATE posts SET status = 'cancelado', atualizado_em = ${AGORA} WHERE id = ? AND store_id = ? AND status = 'na_fila'`)
          .run(id, storeId).changes === 1
      );
    },
  };
}
