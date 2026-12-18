import { Barcode, QrCode } from 'lucide-react';
import { chargeType } from '@/lib/charge-type.mjs';
import './charge-type.css';

export function ChargeTypeBadge({ value }: { value?: string | null }) {
  const { label, method } = chargeType(value);
  return (
    <span className="charge-type" data-method={method} title={`Tipo de cobrança: ${label}`}>
      {method === 'boleto' && <Barcode size={13} aria-hidden="true" />}
      {method === 'pix' && <QrCode size={12} aria-hidden="true" />}
      {label}
    </span>
  );
}
