// Mensagens do Direct que o robô já analisou (uma linha por mensagem de cliente).
export function directRepo(db) {
  return {
    jaAnalisada(storeId, mensagemId) {
      return Boolean(db.prepare('SELECT 1 FROM direct_mensagens WHERE store_id = ? AND mensagem_id = ?').get(storeId, mensagemId));
    },

    /** Grava a decisão. Devolve o id, ou null se a mensagem já estava registrada. */
    registrar({ storeId, mensagemId, conversaId, postId = null, cliente = null, texto, decisao, motivo = null, resposta = null, recebidaEm }) {
      const info = db
        .prepare(
          `INSERT OR IGNORE INTO direct_mensagens
             (store_id, mensagem_id, conversa_id, post_id, cliente, texto, decisao, motivo, resposta, recebida_em)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(storeId, mensagemId, conversaId, postId, cliente, texto, decisao, motivo, resposta, recebidaEm);
      return info.changes ? info.lastInsertRowid : null;
    },

    mudarDecisao(id, decisao, motivo = null) {
      db.prepare('UPDATE direct_mensagens SET decisao = ?, motivo = COALESCE(?, motivo) WHERE id = ?').run(decisao, motivo, id);
    },

    /** Textos que o robô enviou (ou está enviando) nesta conversa desde `desdeIso`. */
    respostasEnviadas(storeId, conversaId, desdeIso) {
      return db
        .prepare(
          `SELECT resposta FROM direct_mensagens
           WHERE store_id = ? AND conversa_id = ? AND decisao IN ('enviando', 'respondida') AND criado_em >= ?`,
        )
        .pluck()
        .all(storeId, conversaId, desdeIso);
    },

    ultimas(storeId, limite = 20) {
      return db.prepare('SELECT * FROM direct_mensagens WHERE store_id = ? ORDER BY id DESC LIMIT ?').all(storeId, limite);
    },
  };
}
