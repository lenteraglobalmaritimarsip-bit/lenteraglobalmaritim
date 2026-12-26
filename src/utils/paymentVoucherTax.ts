import { PaymentVoucherItem } from '../types';

export const PAYMENT_VOUCHER_VAT_RATE = 0.11;
export const PAYMENT_VOUCHER_VAT_RATES = [
  { value: 0, label: 'Tidak ada' },
  { value: PAYMENT_VOUCHER_VAT_RATE, label: '11%' },
  { value: 0.011, label: '1,1%' },
] as const;

export const getPaymentVoucherVatRate = (item: Pick<PaymentVoucherItem, 'vatApplied' | 'vatRate'>): number =>
  item.vatRate ?? (item.vatApplied ? PAYMENT_VOUCHER_VAT_RATE : 0);

export const getPaymentVoucherVatLabel = (rate: number): string =>
  PAYMENT_VOUCHER_VAT_RATES.find((option) => option.value === rate)?.label
  ?? `${(rate * 100).toLocaleString('id-ID')}%`;

export const getPaymentVoucherPphRate = (item: Pick<PaymentVoucherItem, 'pphRate' | 'pph23Applied' | 'pphManual'>): number =>
  item.pphManual ? 0 : item.pphRate ?? (item.pph23Applied ? 0.02 : 0);

export const getPaymentVoucherPphLabel = (rate: number, pphManual = false): string => {
  if (pphManual) return 'PPh Manual';
  if (rate === 0.02) return 'PPh 2%';
  if (rate === 0.025) return 'PPh 2,5%';
  if (rate === 0.1) return 'PPh 10%';
  return 'Tidak ada';
};
