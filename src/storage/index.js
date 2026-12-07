// Interface de armazenamento. Hoje: disco local (cópia de trabalho).
// A mídia pública para o Instagram é enviada pelo publicador (Zernio: presign).
// Para usar S3/Cloudinary no lugar do disco, crie outro módulo com os mesmos métodos.
import path from 'node:path';
import { config } from '../config/index.js';
import { criarArmazenamentoLocal } from './local.js';

let instancia;
export function armazenamento() {
  instancia ??= criarArmazenamentoLocal({ pasta: path.join(path.dirname(config().databasePath), 'media') });
  return instancia;
}
