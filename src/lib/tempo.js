// Datas: o banco guarda UTC (ISO); a loja pensa no fuso dela (America/Maceio).

/** Diferença (ms) entre o horário local do fuso e UTC num instante. */
function deslocamento(fuso, instante) {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: fuso, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
      .formatToParts(instante)
      .map((p) => [p.type, p.value]),
  );
  const comoUtc = Date.UTC(partes.year, partes.month - 1, partes.day, partes.hour, partes.minute, partes.second);
  return comoUtc - Math.floor(instante / 1000) * 1000;
}

/**
 * "2026-12-07T15:30" (ou "2026-12-07 15:30") no fuso da loja → ISO UTC.
 * Se já vier com Z ou offset, só normaliza.
 */
export function localParaUtc(texto, fuso = 'America/Maceio') {
  const s = String(texto || '').trim().replace(' ', 'T');
  if (!s) return null;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) throw new Error(`Data inválida: ${texto}`);
    return d.toISOString();
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) throw new Error(`Data inválida: ${texto} (use AAAA-MM-DD HH:MM)`);
  const [, a, mes, dia, h, min, seg = '0'] = m;
  const comoUtc = Date.UTC(+a, +mes - 1, +dia, +h, +min, +seg);
  // Duas passadas cobrem mudanças de horário de verão.
  let utc = comoUtc - deslocamento(fuso, comoUtc);
  utc = comoUtc - deslocamento(fuso, utc);
  return new Date(utc).toISOString();
}

/** ISO UTC → "07/12 15:30" no fuso da loja. */
export function formatarLocal(iso, fuso = 'America/Maceio') {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
