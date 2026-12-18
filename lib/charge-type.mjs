/**
 * Only canonicalize exact matches. The ERP may send other payment methods
 * or combinations whose spelling and meaning must survive the export.
 * @param {string | null | undefined} value
 * @returns {{label: string, method: 'boleto' | 'pix' | 'unknown' | 'other'}}
 */
export function chargeType(value) {
  const label = value?.trim() ?? '';
  switch (label.toLocaleLowerCase('pt-BR')) {
    case 'boleto': return { label: 'Boleto', method: 'boleto' };
    case 'pix': return { label: 'Pix', method: 'pix' };
    case '':
    case 'não informado':
    case 'nao informado': return { label: 'Não informado', method: 'unknown' };
    default: return { label, method: 'other' };
  }
}
