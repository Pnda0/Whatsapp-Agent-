// Repositório de lojas. O token nunca sai daqui em texto puro, a não ser por getAccessToken.
import { cifrar, decifrar, hashPin, conferirPin } from '../../lib/crypto.js';

const AGORA = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const SLUG_VALIDO = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Colunas seguras para devolver (sem pin_hash e sem token).
const PUBLICAS = `id, slug, nome, ativo, logo_path, cor_destaque_padrao, pagamento_padrao, cta_padrao,
  publicador, ig_user_id, ig_username, ig_account_type, token_expira_em,
  zernio_profile_id, zernio_account_id, resposta_auto, criado_em, atualizado_em`;

export function storesRepo(db, { tokenKey }) {
  return {
    criar({ slug, nome, pin, logoPath = null, corDestaque, pagamento, cta }) {
      if (!SLUG_VALIDO.test(slug || '')) throw new Error('Slug inválido: use letras minúsculas, números e hífen (ex.: rose-confeccoes).');
      if (!nome?.trim()) throw new Error('Nome da loja é obrigatório.');
      if (!/^\d{4,8}$/.test(String(pin || ''))) throw new Error('PIN precisa ter de 4 a 8 dígitos.');
      if (this.porSlug(slug)) throw new Error(`Já existe uma loja com o slug "${slug}".`);

      const info = db
        .prepare(
          `INSERT INTO stores (slug, nome, pin_hash, logo_path, cor_destaque_padrao, pagamento_padrao, cta_padrao)
           VALUES (@slug, @nome, @pin_hash, @logo_path,
                   COALESCE(@cor, '#8a6420'), COALESCE(@pag, 'Pix ou dinheiro'), COALESCE(@cta, 'Manda cor + tamanho'))`,
        )
        .run({
          slug,
          nome: nome.trim(),
          pin_hash: hashPin(pin),
          logo_path: logoPath,
          cor: corDestaque || null,
          pag: pagamento || null,
          cta: cta || null,
        });
      return this.porId(info.lastInsertRowid);
    },

    porId(id) {
      return db.prepare(`SELECT ${PUBLICAS} FROM stores WHERE id = ?`).get(id) ?? null;
    },

    porSlug(slug) {
      return db.prepare(`SELECT ${PUBLICAS} FROM stores WHERE slug = ?`).get(slug) ?? null;
    },

    listar() {
      return db.prepare(`SELECT ${PUBLICAS} FROM stores ORDER BY nome`).all();
    },

    /** Confere slug + PIN. Devolve a loja ou null. */
    autenticar(slug, pin) {
      const row = db.prepare('SELECT id, pin_hash FROM stores WHERE slug = ? AND ativo = 1').get(slug);
      if (!row || !conferirPin(pin, row.pin_hash)) return null;
      return this.porId(row.id);
    },

    trocarPin(id, pin) {
      if (!/^\d{4,8}$/.test(String(pin || ''))) throw new Error('PIN precisa ter de 4 a 8 dígitos.');
      db.prepare(`UPDATE stores SET pin_hash = ?, atualizado_em = ${AGORA} WHERE id = ?`).run(hashPin(pin), id);
    },

    salvarConexaoInstagram(id, { publicador, igUserId, igUsername, igAccountType, accessToken, tokenExpiraEm, zernioProfileId, zernioAccountId }) {
      db.prepare(
        `UPDATE stores SET publicador = @publicador, ig_user_id = @ig_user_id, ig_username = @ig_username,
           ig_account_type = @ig_account_type, access_token = @access_token, token_expira_em = @token_expira_em,
           zernio_profile_id = @zernio_profile_id, zernio_account_id = @zernio_account_id, atualizado_em = ${AGORA}
         WHERE id = @id`,
      ).run({
        id,
        publicador,
        ig_user_id: igUserId ?? null,
        ig_username: igUsername ?? null,
        ig_account_type: igAccountType ?? null,
        access_token: accessToken ? cifrar(accessToken, tokenKey) : null,
        token_expira_em: tokenExpiraEm ?? null,
        zernio_profile_id: zernioProfileId ?? null,
        zernio_account_id: zernioAccountId ?? null,
      });
    },

    /** Respostas automáticas no Direct: desligado | ensaio | ligado. */
    mudarRespostaAuto(id, modo) {
      if (!['desligado', 'ensaio', 'ligado'].includes(modo)) throw new Error('Modo inválido: use desligado, ensaio ou ligado.');
      db.prepare(`UPDATE stores SET resposta_auto = ?, atualizado_em = ${AGORA} WHERE id = ?`).run(modo, id);
    },

    getAccessToken(id) {
      const row = db.prepare('SELECT access_token FROM stores WHERE id = ?').get(id);
      return row?.access_token ? decifrar(row.access_token, tokenKey) : null;
    },
  };
}
