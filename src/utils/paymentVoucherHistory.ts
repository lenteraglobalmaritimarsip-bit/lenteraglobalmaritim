import { PaymentVoucher, PaymentVoucherPaymentRecord } from '../types';

export interface PaymentVoucherPaymentEvent extends PaymentVoucher {
  paymentEventKey: string;
}

const currentPaymentRecord = (voucher: PaymentVoucher): PaymentVoucherPaymentRecord | null => {
  if (voucher.status !== 'PAID' || !voucher.paidAt) return null;
  return {
    voucherNumber: voucher.voucherNumber || '',
    journalNumber: voucher.journalNumber,
    paidBy: voucher.paidBy || '',
    accountingSignerName: voucher.accountingSignerName,
    paidAt: voucher.paidAt,
    paidFromBankAccountId: voucher.paidFromBankAccountId,
    bankName: voucher.bankName,
    accountNumber: voucher.accountNumber,
    paymentSurcharge: voucher.paymentSurcharge,
    paymentSurchargeCoaId: voucher.paymentSurchargeCoaId,
    paymentOtherExpenses: voucher.paymentOtherExpenses,
    paymentOtherExpensesCoaId: voucher.paymentOtherExpensesCoaId,
    paymentDescription: voucher.paymentDescription,
    paymentTotalAmount: voucher.paymentTotalAmount,
    paymentProofDataUrl: voucher.paymentProofDataUrl,
    paymentJournalLines: voucher.paymentJournalLines,
    paymentBatchId: voucher.paymentBatchId,
    paymentBatchNumber: voucher.paymentBatchNumber,
    bankTransferReference: voucher.bankTransferReference,
  };
};

export const getPaymentVoucherPaymentEvents = (voucher: PaymentVoucher): PaymentVoucherPaymentEvent[] => {
  const history = (voucher.paymentHistory || []).map((payment, index) => {
    const isLatestBatch = Boolean(payment.paymentBatchId && payment.paymentBatchId === voucher.paymentBatchId);
    const paymentBatchNumber = payment.paymentBatchNumber || (isLatestBatch ? voucher.paymentBatchNumber : '');
    return {
      ...voucher,
      ...payment,
      paymentBatchNumber: paymentBatchNumber?.startsWith('PV')
        ? paymentBatchNumber
        : isLatestBatch && voucher.paymentBatchNumber?.startsWith('PV')
          ? voucher.paymentBatchNumber
          : paymentBatchNumber,
      id: `${voucher.id}:payment:${index}`,
      status: 'PAID' as const,
      paymentEventKey: `${voucher.id}:payment:${index}`,
    };
  });
  const currentPayment = currentPaymentRecord(voucher);
  if (!currentPayment) return history;
  const currentPaidAt = Date.parse(currentPayment.paidAt);
  if (history.some((payment) =>
    payment.voucherNumber === currentPayment.voucherNumber && Date.parse(payment.paidAt) === currentPaidAt
  )) return history;
  return [
    ...history,
    {
      ...voucher,
      ...currentPayment,
      paymentEventKey: `${voucher.id}:payment:current`,
    },
  ];
};
