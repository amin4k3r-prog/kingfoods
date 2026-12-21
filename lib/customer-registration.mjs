// Only the two display fields get temporary labels. A missing CPF/CNPJ stays empty.
const suffix = id => String(id).replaceAll('-', '').slice(0, 12).toUpperCase();
export const temporaryCode = id => 'TEMP-' + suffix(id);
export const temporaryName = id => 'Cliente sem nome · ' + suffix(id);
export const isTemporaryCode = code => /^TEMP-[0-9A-F]{12}$/i.test(String(code ?? ''));
export const isTemporaryName = (name, id) => name === temporaryName(id);

// A name alone is not a reliable identity for a provisional registration.
export const allowsNameMatch = customer =>
  !!customer.name && !isTemporaryName(customer.name, customer.id) &&
  (!isTemporaryCode(customer.customer_code) || !!customer.tax_id);
