import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CreditCard, ExternalLink, Layers3, Printer } from 'lucide-react';
import { BankAccount, PaymentBatch, PaymentVoucher, User } from '../../types';
import { db } from '../../db/storage';
import { loadUsdIdrRateForDate } from '../../lib/api';
import { formatDateDisplay } from '../../utils/date';
import { printPaymentBatchReceipt } from '../../utils/paymentBatchPrint';

interface PaymentBatchViewProps {
  paymentVouchers: PaymentVoucher[];
  paymentBatches: PaymentBatch[];
  bankAccounts: BankAccount[];
  directorUsers: User[];
  branchName: string;
  canPayAcrossBranches: boolean;
}

const todayISO = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const money = (amount: number, currency: string) => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency,
  maximumFractionDigits: currency === 'IDR' ? 0 : 2,
}).format(amount || 0);

const normalize = (value: string | undefined) => (value || '').trim().toLocaleLowerCase();

const samePaymentGroup = (left: PaymentVoucher, right: PaymentVoucher) => {
  const sameVendor = left.vendorPartnerId && right.vendorPartnerId
    ? left.vendorPartnerId === right.vendorPartnerId
    : normalize(left.vendorName) === normalize(right.vendorName);
  return sameVendor
    && normalize(left.vendorName) === normalize(right.vendorName)
    && normalize(left.paidTo) === normalize(right.paidTo)
    && normalize(left.bankName) === normalize(right.bankName)
    && (left.accountNumber || '').replace(/\s+/g, '') === (right.accountNumber || '').replace(/\s+/g, '')
    && (left.currency || 'IDR') === (right.currency || 'IDR');
};

const paymentBatchPvReference = (batch: PaymentBatch) => batch.batchNumber.startsWith('PV')
  ? batch.batchNumber
  : batch.allocations.find((allocation) => allocation.voucherNumber.startsWith('PV'))?.voucherNumber || batch.batchNumber;

export const PaymentBatchView: React.FC<PaymentBatchViewProps> = ({
  paymentVouchers,
  paymentBatches,
  bankAccounts,
  directorUsers,
  branchName,
  canPayAcrossBranches,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [paymentDate, setPaymentDate] = useState(todayISO);
  const [requestPaymentDateFrom, setRequestPaymentDateFrom] = useState('');
  const [requestPaymentDateTo, setRequestPaymentDateTo] = useState('');
  const [vendorNameFilter, setVendorNameFilter] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [accountingSignerName, setAccountingSignerName] = useState('');
  const [bankCharge, setBankCharge] = useState('0');
  const [bankTransferReference, setBankTransferReference] = useState('');
  const [proof, setProof] = useState<{ name: string; dataUrl: string } | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bookingExchangeRate, setBookingExchangeRate] = useState<{ rate: number; date: string } | null>(null);
  const [bookingExchangeRateError, setBookingExchangeRateError] = useState('');
  const [isLoadingBookingExchangeRate, setIsLoadingBookingExchangeRate] = useState(false);

  const batchedVoucherIds = useMemo(
    () => new Set(paymentBatches.flatMap((batch) => batch.allocations.map((allocation) => allocation.voucherId))),
    [paymentBatches],
  );
  const candidates = useMemo(
    () => paymentVouchers
      .filter((voucher) => voucher.status === 'APPROVED' && !batchedVoucherIds.has(voucher.id))
      .sort((left, right) => String(left.requestedPaymentDate).localeCompare(String(right.requestedPaymentDate))),
    [paymentVouchers, batchedVoucherIds],
  );
  const filteredCandidates = useMemo(() => {
    const vendorQuery = normalize(vendorNameFilter);
    return candidates.filter((voucher) => {
      const requestedDate = String(voucher.requestedPaymentDate || '').slice(0, 10);
      return (!requestPaymentDateFrom || (Boolean(requestedDate) && requestedDate >= requestPaymentDateFrom))
        && (!requestPaymentDateTo || (Boolean(requestedDate) && requestedDate <= requestPaymentDateTo))
        && (!vendorQuery || normalize(voucher.vendorName).includes(vendorQuery));
    });
  }, [candidates, requestPaymentDateFrom, requestPaymentDateTo, vendorNameFilter]);
  const orderedBatches = useMemo(
    () => [...paymentBatches].sort((left, right) => String(right.paidAt).localeCompare(String(left.paidAt))),
    [paymentBatches],
  );
  const selected = useMemo(
    () => selectedIds
      .map((id) => candidates.find((voucher) => voucher.id === id))
      .filter((voucher): voucher is PaymentVoucher => !!voucher),
    [candidates, selectedIds],
  );
  const firstVoucher = selected[0];
  const currency = firstVoucher?.currency || 'IDR';
  const totalAmount = selected.reduce((sum, voucher) => sum + Number(voucher.totalPaidAmount || 0), 0);
  const bankChargeAmount = Number(bankCharge.replace(/,/g, '') || 0);
  const totalSourceDebit = totalAmount + bankChargeAmount;

  useEffect(() => {
    if (currency !== 'USD' || !paymentDate) {
      setBookingExchangeRate(null);
      setBookingExchangeRateError('');
      setIsLoadingBookingExchangeRate(false);
      return;
    }

    let cancelled = false;
    setBookingExchangeRate(null);
    setBookingExchangeRateError('');
    setIsLoadingBookingExchangeRate(true);
    void loadUsdIdrRateForDate(paymentDate)
      .then((result) => {
        if (!cancelled) setBookingExchangeRate(result);
      })
      .catch((rateError: unknown) => {
        if (!cancelled) {
          setBookingExchangeRateError(rateError instanceof Error ? rateError.message : 'Kurs USD/IDR historis gagal dimuat.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingBookingExchangeRate(false);
      });

    return () => { cancelled = true; };
  }, [currency, paymentDate]);

  const toggleVoucher = (voucher: PaymentVoucher) => {
    setError('');
    setMessage('');
    if (selectedIds.includes(voucher.id)) {
      setSelectedIds((ids) => ids.filter((id) => id !== voucher.id));
      return;
    }
    if (firstVoucher && !samePaymentGroup(firstVoucher, voucher)) {
      setError('Pilih voucher dengan vendor, rekening tujuan, dan mata uang yang sama.');
      return;
    }
    setSelectedIds((ids) => [...ids, voucher.id]);
  };

  const handleProofChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setProof(null);
    setError('');
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) {
      setError('Bukti transfer harus berupa JPG, PNG, atau PDF.');
      event.target.value = '';
      return;
    }
    if (file.size > 1024 * 1024) {
      setError('Ukuran bukti transfer maksimal 1 MB.');
      event.target.value = '';
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('File bukti tidak dapat dibaca.'));
        reader.onerror = () => reject(new Error('File bukti tidak dapat dibaca.'));
        reader.readAsDataURL(file);
      });
      setProof({ name: file.name, dataUrl });
    } catch (readError) {
      setError(readError instanceof Error ? readError.message : 'File bukti tidak dapat dibaca.');
    }
  };

  const handlePrintBatchReceipt = (batch: PaymentBatch) => {
    setError(printPaymentBatchReceipt(batch, paymentVouchers) || '');
  };

  const submitBatch = async () => {
    if (selected.length < 1 || selected.length !== selectedIds.length) {
      setError('Pilih sedikitnya satu voucher yang masih menunggu pembayaran.');
      return;
    }
    if (!bankAccountId || !bankAccounts.some((account) => account.id === bankAccountId)) {
      setError('Pilih rekening sumber pembayaran.');
      return;
    }
    if (!directorUsers.some((user) => user.name === accountingSignerName)) {
      setError('Pilih pejabat Direktur aktif pada field Mengetahui Pembukuan.');
      return;
    }
    if (!Number.isFinite(bankChargeAmount) || bankChargeAmount < 0) {
      setError('Bank Charge harus berupa angka nol atau lebih.');
      return;
    }
    if (!window.confirm(`Konfirmasi pembayaran ${money(totalAmount, currency)} untuk ${selected.length} voucher dan Bank Charge ${money(bankChargeAmount, currency)}? Total debit rekening sumber ${money(totalSourceDebit, currency)}.`)) return;

    setIsSubmitting(true);
    setError('');
    setMessage('');
    try {
      await db.refreshRemote();
      const batch = await db.createPaymentBatch({
        voucherIds: selected.map((voucher) => voucher.id),
        paymentDate,
        paidFromBankAccountId: bankAccountId,
        accountingSignerName,
        bankCharge: bankChargeAmount,
        bankTransferReference,
        ...(proof ? { paymentProofName: proof.name, paymentProofDataUrl: proof.dataUrl } : {}),
      });
      setSelectedIds([]);
      setBankCharge('0');
      setBankTransferReference('');
      setProof(null);
      setMessage(`Payment Batch mulai PV ${batch.batchNumber} berhasil dicatat untuk ${batch.allocations.length} voucher.`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Payment Batch gagal diproses.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-blue-50 p-3 text-blue-700"><Layers3 className="h-5 w-5" /></div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">Finance · Accounts Payable</div>
            <h1 className="mt-1 text-xl font-black text-slate-900">Payment Batch</h1>
            <p className="mt-1 text-sm text-slate-600">
              Pilih voucher yang sudah disetujui untuk dicatat sebagai satu transfer dengan satu nomor PV batch. Nomor request dan alokasi tiap voucher tetap ditampilkan.
            </p>
            {canPayAcrossBranches && <p className="mt-2 text-xs font-semibold text-blue-800">Finance JKT dapat memilih voucher dari seluruh branch.</p>}
          </div>
        </div>
      </section>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {message && <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">{message}</div>}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col justify-between gap-2 border-b border-slate-200 p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-bold text-slate-900">Voucher menunggu pembayaran</h2>
            <p className="mt-1 text-xs text-slate-500">Branch Finance: {branchName}. Pilih satu atau beberapa voucher dengan penerima dan mata uang yang sama.</p>
          </div>
          <span className="text-xs font-semibold text-slate-500">
            {filteredCandidates.length}{filteredCandidates.length !== candidates.length ? ` dari ${candidates.length}` : ''} voucher tersedia
          </span>
        </div>
        <div className="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-[minmax(160px,1fr)_minmax(160px,1fr)_minmax(220px,1.5fr)_auto] lg:items-end">
          <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
            <span>Request payment date · Dari</span>
            <input
              type="date"
              value={requestPaymentDateFrom}
              max={requestPaymentDateTo || undefined}
              onChange={(event) => setRequestPaymentDateFrom(event.target.value)}
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold normal-case text-slate-700"
            />
          </label>
          <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
            <span>Request payment date · Sampai</span>
            <input
              type="date"
              value={requestPaymentDateTo}
              min={requestPaymentDateFrom || undefined}
              onChange={(event) => setRequestPaymentDateTo(event.target.value)}
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold normal-case text-slate-700"
            />
          </label>
          <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
            <span>Vendor name</span>
            <input
              type="search"
              value={vendorNameFilter}
              onChange={(event) => setVendorNameFilter(event.target.value)}
              placeholder="Cari nama vendor"
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold normal-case text-slate-700 placeholder:font-normal placeholder:text-slate-400"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              setRequestPaymentDateFrom('');
              setRequestPaymentDateTo('');
              setVendorNameFilter('');
            }}
            className="h-10 rounded-lg border border-slate-200 bg-white px-4 text-xs font-bold text-slate-600 transition hover:bg-slate-50"
          >
            Reset
          </button>
        </div>
        {candidates.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Tidak ada voucher yang disetujui dan belum dibayar.</div>
        ) : filteredCandidates.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Tidak ada voucher yang sesuai dengan filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="p-3">Pilih</th><th className="p-3">Request / PV</th><th className="p-3">Branch · Job</th>
                  <th className="p-3">Vendor / Penerima</th><th className="p-3">Rekening tujuan</th><th className="p-3 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCandidates.map((voucher) => {
                  const checked = selectedIds.includes(voucher.id);
                  const incompatible = !!firstVoucher && !samePaymentGroup(firstVoucher, voucher);
                  return (
                    <tr key={voucher.id} className={checked ? 'bg-blue-50/60' : 'hover:bg-slate-50'}>
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={incompatible || isSubmitting}
                          onChange={() => toggleVoucher(voucher)}
                          aria-label={`Pilih voucher ${voucher.requestNumber}`}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                      </td>
                      <td className="p-3 font-mono font-semibold text-slate-800">{voucher.requestNumber}<div className="mt-1 text-[10px] text-slate-500">Nomor PV batch dibuat saat konfirmasi</div></td>
                      <td className="p-3 text-slate-700">{voucher.branchName || '-'}<div className="mt-1 text-[10px] text-slate-500">{[...new Set(voucher.items.map((item) => item.jobNumber).filter(Boolean))].join(', ') || 'Operasional'}</div></td>
                      <td className="p-3 text-slate-800">{voucher.vendorName}<div className="mt-1 text-[10px] text-slate-500">Kepada: {voucher.paidTo || '-'}</div></td>
                      <td className="p-3 text-slate-700">{voucher.bankName || '-'}<div className="mt-1 font-mono text-[10px]">{voucher.accountNumber || '-'}</div></td>
                      <td className="p-3 text-right font-mono font-bold text-slate-900">{money(Number(voucher.totalPaidAmount || 0), voucher.currency || 'IDR')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-slate-900">Rincian transfer</h2>
          {firstVoucher ? (
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between gap-3"><span className="text-slate-500">Vendor</span><strong className="text-right">{firstVoucher.vendorName}</strong></div>
              <div className="flex justify-between gap-3"><span className="text-slate-500">Tujuan</span><strong className="text-right">{firstVoucher.paidTo} · {firstVoucher.bankName} · {firstVoucher.accountNumber}</strong></div>
              <div className="flex justify-between gap-3"><span className="text-slate-500">Voucher terpilih</span><strong>{selected.length}</strong></div>
              <div className="flex justify-between gap-3 border-t border-slate-200 pt-3"><span className="font-bold text-slate-700">Transfer ke vendor</span><strong className="font-mono text-slate-900">{money(totalAmount, currency)}</strong></div>
              <div className="flex justify-between gap-3"><span className="text-slate-500">Bank Charge</span><strong className="font-mono text-slate-800">{money(bankChargeAmount, currency)}</strong></div>
              <div className="flex justify-between gap-3 border-t border-slate-200 pt-3"><span className="font-bold text-slate-700">Total debit rekening sumber</span><strong className="font-mono text-lg text-slate-900">{money(totalSourceDebit, currency)}</strong></div>
              <p className="text-[11px] text-slate-500">Bank Charge adalah biaya admin transfer dan tidak mengubah alokasi nominal masing-masing voucher.</p>
              <div className="space-y-1 border-t border-slate-100 pt-3">
                {selected.map((voucher) => (
                  <div key={voucher.id} className="flex justify-between gap-3 text-xs text-slate-600">
                    <span>{voucher.requestNumber} · {[...new Set(voucher.items.map((item) => item.jobNumber).filter(Boolean))].join(', ')}</span>
                    <span className="font-mono">{money(Number(voucher.totalPaidAmount || 0), currency)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : <p className="mt-4 text-sm text-slate-500">Checklist voucher untuk melihat total dan rincian transfer.</p>}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-slate-900">Konfirmasi pembayaran</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-600">Tanggal transfer
              <input type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800" />
            </label>
            <label className="text-xs font-semibold text-slate-600">Rekening sumber
              <select value={bankAccountId} onChange={(event) => setBankAccountId(event.target.value)} disabled={!firstVoucher} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800">
                <option value="">Pilih rekening...</option>
                {bankAccounts.map((account) => <option key={account.id} value={account.id}>{account.bankName} · {account.accountNumber} · {account.currency || '-'}</option>)}
              </select>
            </label>
            <div className="space-y-4">
              <label className="block text-xs font-semibold text-slate-600">Mengetahui Pembukuan
                <select value={accountingSignerName} onChange={(event) => setAccountingSignerName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800">
                  <option value="">Pilih Direktur...</option>
                  {directorUsers.map((user) => <option key={user.id} value={user.name}>{user.name}</option>)}
                </select>
                {directorUsers.length === 0 && <span className="mt-1 block text-[11px] text-rose-700">Tidak ada user Direktur aktif. Aktifkan akun Direktur sebelum memproses batch.</span>}
              </label>
              <label className="block text-xs font-semibold text-slate-600">Bank Charge ({currency})
                <input
                  type="number"
                  min="0"
                  step={currency === 'USD' ? '0.01' : '1'}
                  value={bankCharge}
                  onChange={(event) => setBankCharge(event.target.value)}
                  disabled={!firstVoucher}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 disabled:bg-slate-100"
                />
                <span className="mt-1 block text-[11px] font-normal text-slate-500">Ditambahkan ke debit rekening sumber, terpisah dari nominal voucher.</span>
              </label>
            </div>
            <label className="text-xs font-semibold text-slate-600">Referensi transfer (opsional)
              <input maxLength={150} value={bankTransferReference} onChange={(event) => setBankTransferReference(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800" />
              {currency === 'USD' && (
                <span className="mt-1 block rounded-lg bg-blue-50 px-3 py-2 text-[11px] font-normal text-blue-800">
                  {isLoadingBookingExchangeRate
                    ? 'Memuat kurs USD/IDR untuk tanggal pembukuan...'
                    : bookingExchangeRateError
                      ? <span role="alert">{bookingExchangeRateError}</span>
                      : bookingExchangeRate
                        ? <>
                            <span className="block">Kurs pembukuan ({bookingExchangeRate.date}): 1 USD = IDR {new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(bookingExchangeRate.rate)}</span>
                            <span className="mt-1 block font-semibold">Ekuivalen pembayaran {money(totalAmount, 'USD')} = {money(totalAmount * bookingExchangeRate.rate, 'IDR')}</span>
                          </>
                        : 'Kurs USD/IDR untuk tanggal pembukuan belum tersedia.'}
                </span>
              )}
            </label>
            <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Bukti transfer (JPG/PNG/PDF, maksimal 1 MB)
              <input type="file" accept="image/jpeg,image/png,application/pdf" onChange={(event) => { void handleProofChange(event); }} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-600" />
              {proof && <span className="mt-1 block text-[11px] text-emerald-700">{proof.name}</span>}
              {!proof && <span className="mt-1 block text-[11px] text-slate-500">Bukti bersifat opsional, sama seperti proses pembayaran yang ada.</span>}
            </label>
          </div>
          <button type="button" onClick={() => { void submitBatch(); }} disabled={isSubmitting || selected.length < 1 || selected.length !== selectedIds.length} className="mt-5 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">
            <CreditCard className="h-4 w-4" />{isSubmitting ? 'Memproses...' : 'Konfirmasi satu transfer'}
          </button>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 p-4">
          <h2 className="font-bold text-slate-900">Riwayat Payment Batch</h2>
          <p className="mt-1 text-xs text-slate-500">Setiap batch adalah satu transfer; rincian alokasi tetap tercatat per nomor PV dan Job.</p>
        </div>
        {orderedBatches.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">Belum ada Payment Batch.</div>
        ) : (
          <div className="divide-y divide-slate-100">
          {orderedBatches.map((batch) => (
              <details key={batch.id} className="p-4">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
                  <span className="flex items-center gap-2 font-mono font-bold text-slate-900"><CheckCircle2 className="h-4 w-4 text-emerald-600" />PV batch {paymentBatchPvReference(batch)}</span>
                  <span className="text-xs text-slate-500">{formatDateDisplay(batch.paymentDate)} · {batch.branchName}</span>
                  <span className="text-sm font-bold text-slate-900">{money(batch.totalAmount, batch.currency)}</span>
                </summary>
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => handlePrintBatchReceipt(batch)}
                    aria-label={`Cetak bukti pembayaran batch PV ${paymentBatchPvReference(batch)}`}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700"
                  >
                    <Printer className="h-3.5 w-3.5" /> Cetak Bukti Pembayaran Gabungan
                  </button>
                </div>
                <div className="mt-4 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
                  <div>Transfer ke vendor: <strong>{money(batch.totalAmount, batch.currency)}</strong></div>
                  <div>Bank Charge: <strong>{money(batch.bankCharge || 0, batch.currency)}</strong></div>
                  <div>Total debit rekening sumber: <strong>{money(batch.totalAmount + (batch.bankCharge || 0), batch.currency)}</strong></div>
                  <div>Vendor: <strong>{batch.vendorName}</strong></div>
                  <div>Tujuan: <strong>{batch.paidTo} · {batch.bankName} · {batch.accountNumber}</strong></div>
                  <div>Rekening sumber: <strong>{batch.sourceBankName} · {batch.sourceAccountNumber}</strong></div>
                  <div>Diproses oleh: <strong>{batch.paidBy}</strong>{batch.bankTransferReference ? ` · Ref: ${batch.bankTransferReference}` : ''}</div>
                  {batch.paymentProofDataUrl && (
                    <a href={batch.paymentProofDataUrl} download={batch.paymentProofName || `payment-${paymentBatchPvReference(batch)}-proof`} className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:text-blue-900">
                      <ExternalLink className="h-3.5 w-3.5" />Buka bukti transfer {batch.paymentProofName ? `(${batch.paymentProofName})` : ''}
                    </a>
                  )}
                </div>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left text-xs">
                    <thead className="text-[10px] uppercase text-slate-500"><tr><th className="py-2">Request Number</th><th className="py-2">Branch · Job</th><th className="py-2 text-right">Alokasi</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {batch.allocations.map((allocation) => (
                        <tr key={allocation.voucherId}>
                          <td className="py-2 font-mono">{allocation.requestNumber}{allocation.voucherNumber && <div className="text-[10px] text-slate-500">PV per voucher lama: {allocation.voucherNumber}</div>}</td>
                          <td className="py-2">{allocation.branchName} · {allocation.jobNumbers.join(', ') || 'Operasional'}</td>
                          <td className="py-2 text-right font-mono">{money(allocation.amount, batch.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
