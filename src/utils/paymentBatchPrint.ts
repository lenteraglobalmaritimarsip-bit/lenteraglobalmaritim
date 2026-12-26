import { PaymentBatch, PaymentVoucher } from '../types';
import { formatDateDisplay } from './date';
import { getPublicLogoUrl } from './logo';
import { isAndroidApp } from '../lib/androidNative';
import { printHtmlDocument } from './printHtmlInFrame';
import { getPaymentVoucherPphLabel, getPaymentVoucherPphRate, getPaymentVoucherVatLabel, getPaymentVoucherVatRate } from './paymentVoucherTax';

const escapeHtml = (value: unknown) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const money = (amount: number, currency: PaymentBatch['currency']) => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency,
  maximumFractionDigits: currency === 'IDR' ? 0 : 2,
}).format(currency === 'IDR' ? Math.ceil(amount || 0) : (amount || 0));

export const getLatestApprovedPaymentBatchPrintCorrection = (batch: PaymentBatch) =>
  (batch.correctionRequests || [])
    .filter((correction) => correction.status === 'APPROVED' && Boolean(correction.correctedPrintDate))
    .reduce<NonNullable<PaymentBatch['correctionRequests']>[number] | null>(
      (latest, correction) => !latest || correction.requestedAt > latest.requestedAt ? correction : latest,
      null,
    );

export const getLatestApprovedPaymentBatchBankChargeCorrection = (batch: PaymentBatch) =>
  (batch.correctionRequests || [])
    .filter((correction) => correction.status === 'APPROVED' && correction.correctedBankCharge !== undefined)
    .reduce<NonNullable<PaymentBatch['correctionRequests']>[number] | null>(
      (latest, correction) => !latest || correction.requestedAt > latest.requestedAt ? correction : latest,
      null,
    );

export const printPaymentBatchReceipt = (batch: PaymentBatch, paymentVouchers: PaymentVoucher[]): string | null => {
  const paymentVouchersById = new Map(paymentVouchers.map((voucher) => [voucher.id, voucher]));
  let itemNumber = 0;
  const itemRows = batch.allocations.flatMap((allocation) => {
    const voucher = paymentVouchersById.get(allocation.voucherId);
    if (!voucher) {
      itemNumber += 1;
      return [`<tr>
        <td class="center">${itemNumber}</td>
        <td>${escapeHtml(allocation.requestNumber)}</td>
        <td>${escapeHtml(allocation.jobNumbers.join(', ') || 'Operasional')}</td>
        <td>-</td>
        <td colspan="5">Rincian item voucher tidak tersedia.</td>
        <td class="amount">${money(allocation.amount, batch.currency)}</td>
      </tr>`];
    }

    const isVessel = voucher.jobInfo === 'JOB_VESSEL';
    return voucher.items.map((item) => {
      itemNumber += 1;
      const pphRate = getPaymentVoucherPphRate(item);
      const vatRate = getPaymentVoucherVatRate(item);
      const documentNumber = item.documentType && item.documentNumber
        ? `${item.documentType}: ${item.documentNumber}`
        : '-';
      return `<tr>
        <td class="center">${itemNumber}</td>
        <td>${escapeHtml(allocation.requestNumber)}</td>
        <td>${escapeHtml(item.jobNumber)}</td>
        <td>${isVessel ? escapeHtml(documentNumber) : '-'}</td>
        <td>${escapeHtml(item.itemService)}</td>
        <td class="amount">${money(item.amount, batch.currency)}</td>
        <td class="amount">${escapeHtml(getPaymentVoucherVatLabel(vatRate))}<br />${money(item.vatAmount, batch.currency)}</td>
        <td class="amount">${money(item.total, batch.currency)}</td>
        <td class="amount">${pphRate || item.pphManual ? `${escapeHtml(getPaymentVoucherPphLabel(pphRate, item.pphManual))}<br />` : ''}${money(item.pph23Amount, batch.currency)}</td>
        <td class="amount strong">${money(item.paidAmount, batch.currency)}</td>
      </tr>`;
    });
  }).join('');
  const printedAt = formatDateDisplay(new Date(), true);
  const batchReference = batch.batchNumber.startsWith('PV')
    ? batch.batchNumber
    : batch.allocations.find((allocation) => allocation.voucherNumber.startsWith('PV'))?.voucherNumber || batch.batchNumber;
  const printCorrection = getLatestApprovedPaymentBatchPrintCorrection(batch);
  const bankChargeCorrection = getLatestApprovedPaymentBatchBankChargeCorrection(batch);
  const printedPaymentDate = printCorrection?.correctedPrintDate || batch.paymentDate;
  const correctionApprovalNames = [...new Set([...(printCorrection?.decisions || []), ...(bankChargeCorrection?.decisions || [])]
    .filter((decision) => decision.decision === 'APPROVED')
    .map((decision) => decision.name)
  )].join(', ');
  const title = `Payment Voucher - ${batchReference}`;
  const html = `<!doctype html>
    <html lang="id">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${escapeHtml(title)}</title>
        <style>
          @page { size: A4 portrait; margin: 12mm; }
          * { box-sizing: border-box; }
          body { color: #172033; font: 10px Arial, sans-serif; margin: 0; }
          .watermark { color: rgba(22, 101, 52, .13); font-size: 92px; font-style: italic; font-weight: 800; left: 50%; letter-spacing: 8px; pointer-events: none; position: fixed; top: 50%; transform: translate(-50%, -50%) rotate(-24deg); white-space: nowrap; z-index: 0; }
          .document-content { position: relative; z-index: 1; }
          .header { align-items: center; border-bottom: 2px solid #315db2; display: flex; justify-content: space-between; padding-bottom: 10px; }
          .brand { align-items: center; display: flex; gap: 12px; }
          .logo { height: 48px; object-fit: contain; width: 62px; }
          .company { color: #3562a8; font-size: 16px; font-weight: 700; }
          .tagline { color: #64748b; font-size: 9px; margin-top: 3px; }
          .doc-type { color: #315db2; font-size: 9px; font-weight: 700; letter-spacing: 1px; text-align: right; }
          h1 { font-size: 18px; margin: 18px 0 4px; text-align: center; }
          .subtitle { color: #64748b; margin-bottom: 14px; text-align: center; }
          .meta { border-collapse: collapse; width: 100%; }
          .meta td { padding: 5px 6px; vertical-align: top; }
          .meta .label { color: #64748b; font-size: 8px; font-weight: 700; text-transform: uppercase; width: 20%; }
          .meta .value { font-weight: 600; width: 30%; overflow-wrap: anywhere; }
          h2 { color: #315db2; font-size: 10px; letter-spacing: .5px; margin: 18px 0 7px; text-transform: uppercase; }
          .amount { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
          .center { text-align: center; }
          table.items { border-collapse: collapse; table-layout: fixed; width: 100%; }
          .items th, .items td { border: 1px solid #cbd5e1; overflow-wrap: anywhere; padding: 4px; vertical-align: top; }
          .items th { background: #e8ecf2; font-size: 7px; text-align: center; text-transform: uppercase; }
          .items td { font-size: 8px; }
          .items th:first-child, .items td:first-child { width: 4%; }
          .items th:nth-child(2), .items td:nth-child(2) { width: 15%; }
          .strong { font-weight: 700; }
          .summary { border-collapse: collapse; margin: 12px 0 0 auto; width: 58%; }
          .summary td { border-bottom: 1px solid #e2e8f0; padding: 5px 6px; }
          .summary td:last-child { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
          .summary .grand td { background: #eef3f9; border: 0; font-size: 11px; font-weight: 700; }
          .note { color: #64748b; font-size: 8px; margin-top: 8px; }
          .signatures { border-collapse: collapse; margin-top: 24px; page-break-inside: avoid; table-layout: fixed; width: 100%; }
          .signatures th, .signatures td { border: 1px solid #94a3b8; text-align: center; width: 50%; }
          .signatures th { background: #f1f5f9; font-size: 8px; padding: 6px; text-transform: uppercase; }
          .signatures .name td { font-size: 9px; font-weight: 600; height: 72px; padding: 48px 6px 6px; vertical-align: bottom; }
          .footer { color: #64748b; font-size: 7px; margin-top: 12px; text-align: center; }
          @media print {
            body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            thead { display: table-header-group; }
            tr { break-inside: avoid; }
          }
        </style>
      </head>
      <body>
        <div class="watermark" aria-hidden="true">PAID</div>
        <div class="document-content">
        <header class="header">
          <div class="brand">
            <img class="logo" src="${escapeHtml(getPublicLogoUrl())}" alt="Logo PT Lentera Global Maritim" />
            <div><div class="company">PT Lentera Global Maritim</div><div class="tagline">Seamless Agent, Global Reach</div></div>
          </div>
          <div class="doc-type">FINANCE<br />ACCOUNTS PAYABLE</div>
        </header>
        <h1>PAYMENT VOUCHER</h1>
        <div class="subtitle">Payment Batch · ${escapeHtml(batchReference)}</div>
        <table class="meta"><tbody>
          <tr><td class="label">${printCorrection ? 'Tanggal Transfer (Koreksi Cetak)' : 'Tanggal Pembukuan'}</td><td class="value">${escapeHtml(formatDateDisplay(printedPaymentDate))}</td><td class="label">Vendor</td><td class="value">${escapeHtml(batch.vendorName)}</td></tr>
          <tr><td class="label">Branch Finance</td><td class="value">${escapeHtml(batch.branchName)}</td><td class="label">Dibayarkan Kepada</td><td class="value">${escapeHtml(batch.paidTo)}</td></tr>
          <tr><td class="label">Mata Uang</td><td class="value">${escapeHtml(batch.currency)}</td><td class="label">Bank Tujuan</td><td class="value">${escapeHtml(batch.bankName)}</td></tr>
          <tr><td class="label">Referensi Transfer</td><td class="value">${escapeHtml(batch.bankTransferReference || '-')}</td><td class="label">Rekening Tujuan</td><td class="value">${escapeHtml(batch.accountNumber)}</td></tr>
          <tr><td class="label">Rekening Sumber</td><td class="value" colspan="3">${escapeHtml([batch.sourceBankName, batch.sourceAccountName, batch.sourceAccountNumber].filter(Boolean).join(' · ') || '-')}</td></tr>
          ${printCorrection || bankChargeCorrection ? `<tr><td class="label">Disetujui Oleh</td><td class="value" colspan="3">${escapeHtml(correctionApprovalNames || '-')}</td></tr>` : ''}
        </tbody></table>
        <h2>Rincian Item Pembayaran</h2>
        <table class="items">
          <thead><tr><th>No</th><th>Request Number</th><th>Job Number</th><th>FDA / FPDA Number</th><th>Item Service</th><th>Amount (${escapeHtml(batch.currency)})</th><th>VAT (${escapeHtml(batch.currency)})</th><th>Total (${escapeHtml(batch.currency)})</th><th>Potongan PPh (${escapeHtml(batch.currency)})</th><th>Paid Amount (${escapeHtml(batch.currency)})</th></tr></thead>
          <tbody>${itemRows}</tbody>
        </table>
        <table class="summary"><tbody>
          <tr><td>Transfer ke vendor</td><td>${money(batch.totalAmount, batch.currency)}</td></tr>
          <tr><td>Bank Charge</td><td>${money(batch.bankCharge || 0, batch.currency)}</td></tr>
          <tr class="grand"><td>Total debit rekening sumber</td><td>${money(batch.totalAmount + (batch.bankCharge || 0), batch.currency)}</td></tr>
        </tbody></table>
        <p class="note">Bank Charge merupakan biaya administrasi transfer dan tidak mengubah alokasi nominal masing-masing voucher.${batch.paymentProofName ? ` Bukti transfer terlampir: ${escapeHtml(batch.paymentProofName)}.` : ''}${printCorrection ? ` Tanggal transaksi pembukuan tetap ${escapeHtml(formatDateDisplay(batch.paymentDate))}; koreksi tanggal hanya berlaku untuk dokumen cetak. Alasan: ${escapeHtml(printCorrection.reason)}.` : ''}${bankChargeCorrection ? ` Bank Charge pada batch dan sumber Accounting telah dikoreksi melalui approval menjadi ${escapeHtml(money(batch.bankCharge, batch.currency))}. Alasan: ${escapeHtml(bankChargeCorrection.reason)}.` : ''}</p>
        <table class="signatures"><thead><tr><th>Dibayar Oleh</th><th>Mengetahui Pembukuan</th></tr></thead><tbody>
          <tr class="name"><td>${escapeHtml(batch.paidBy || '-')}</td><td>${escapeHtml(batch.accountingSignerName || '-')}</td></tr>
        </tbody></table>
        <div class="footer">Dokumen gabungan dicetak dari sistem PT Lentera Global Maritim · ${escapeHtml(printedAt)}</div>
        </div>
      </body>
    </html>`;

  if (isAndroidApp()) {
    printHtmlDocument(html, title);
    return null;
  }
  const printWindow = window.open('', '_blank', 'width=1100,height=800');
  if (!printWindow) return 'Pop-up diblokir browser. Izinkan pop-up untuk mencetak bukti Payment Batch.';
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.onload = () => { printWindow.focus(); printWindow.print(); };
  return null;
};
