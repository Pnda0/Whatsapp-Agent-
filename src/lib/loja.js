// Padrões de desenho de uma loja (usados no render do servidor).
import path from 'node:path';

export function padroesDaLoja(loja, raiz) {
  return {
    nome: loja.nome,
    logoPath: loja.logo_path ? path.resolve(raiz, loja.logo_path) : null,
    acc: loja.cor_destaque_padrao,
    pag: loja.pagamento_padrao,
    cta: loja.cta_padrao,
  };
}
