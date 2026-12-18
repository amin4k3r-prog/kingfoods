import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chargeType } from '../lib/charge-type.mjs';

test('only exact Boleto and Pix values get the special labels', () => {
  assert.deepEqual(chargeType(' BOLETO '), { label: 'Boleto', method: 'boleto' });
  assert.deepEqual(chargeType('pIx'), { label: 'Pix', method: 'pix' });
  for (const label of ['DEPOSITO EM CONTA', 'Débito em conta', 'DINHEIRO', 'Boleto ou Pix', 'PIX Agendado', 'TED']) {
    assert.deepEqual(chargeType(label), { label, method: 'other' });
  }
});

test('a missing payment method is never inferred from other fields', () => {
  for (const value of [null, undefined, '  ', 'Não informado', 'NAO INFORMADO']) {
    assert.deepEqual(chargeType(value), { label: 'Não informado', method: 'unknown' });
  }
});
