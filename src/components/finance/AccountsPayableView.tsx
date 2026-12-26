import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronRight, Eye, Printer, Receipt, Search, X } from 'lucide-react';
import { BankAccount, JobCall, PaymentVoucher, User } from '../../types';
import { db } from '../../db/storage';
import { dataApi } from '../../lib/dataApi';
import { apiAuth } from '../../lib/api';
import { printPaymentVoucher } from '../../utils/voucherPrint';
import { printHtmlDocument } from '../../utils/printHtmlInFrame';
import { androidNative, isAndroidApp } from '../../lib/androidNative';
import { formatDateDisplay } from '../../utils/date';
import { getPublicLogoUrl } from '../../utils/logo';
import { getPaymentVoucherPaymentEvents } from '../../utils/paymentVoucherHistory';
import { getPaymentVoucherPphLabel, getPaymentVoucherPphRate, getPaymentVoucherVatLabel, getPaymentVoucherVatRate } from '../../utils/paymentVoucherTax';
import { DateInput } from '../shared/DateInput';
import { FormattedNumberInput } from '../shared/FormattedNumberInput';

interface AccountsPayableViewProps {
  mode?: 'INPUT' | 'HISTORY';
  paymentVouchers: PaymentVoucher[];
  payer: string;
  bankAccounts?: BankAccount[];
  jobCalls: JobCall[];
  directorUsers: User[];
}

interface PaymentFormDraft {
  voucherId: string;
  paymentDate: string;
  manualSurcharge: string;
  otherExpenses: string;
  paymentDescription: string;
  selectedBankId: string;
  accountingSignerName: string;
}

interface AccountsPayableRow extends PaymentVoucher {
}

const money = (value: number, currency: PaymentVoucher['currency'] = 'IDR') =>
  new Intl.NumberFormat('en-US', {
    minimumFractionDigits: currency === 'IDR' ? 0 : 2,
    maximumFractionDigits: currency === 'IDR' ? 0 : 2,
  }).format(currency === 'IDR' ? Math.ceil(value || 0) : (value || 0));

const formatDate = (value: string) => formatDateDisplay(value);

const todayIso = () => {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const formatDisplayDate = (value: string) => {
  return formatDateDisplay(value);
};

const MAX_PAYMENT_PROOF_SIZE = 1024 * 1024;
const escapeHtml = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const AccountsPayableView: React.FC<AccountsPayableViewProps> = ({ mode = 'INPUT', paymentVouchers, payer, bankAccounts = [], jobCalls, directorUsers }) => {
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [initialPaymentDraft, setInitialPaymentDraft] = useState<PaymentFormDraft | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const hydratedPaymentVoucherIdRef = useRef<string | null>(null);
  const paymentDraftSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const paymentDraftSaveTimeoutRef = useRef<number | null>(null);
  const [paymentFormVoucherId, setPaymentFormVoucherId] = useState<string | null>(null);
  const [rejectingVoucherId, setRejectingVoucherId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [isSubmittingRejection, setIsSubmittingRejection] = useState(false);
  const [paymentDate, setPaymentDate] = useState<string>(todayIso());
  const paymentDatePickerRef = useRef<HTMLInputElement | null>(null);
  const [manualSurcharge, setManualSurcharge] = useState('');
  const [otherExpenses, setOtherExpenses] = useState('');
  const [paymentDescription, setPaymentDescription] = useState('');
  const [selectedBankId, setSelectedBankId] = useState('');
  const [accountingSignerName, setAccountingSignerName] = useState('');
  const [paymentFormProof, setPaymentFormProof] = useState<{ name: string; dataUrl: string } | null>(null);
  const [isUploadingPaymentProof, setIsUploadingPaymentProof] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const invalidDateRange = Boolean(startDate && endDate && startDate > endDate);
  const [requestedPaymentDateFrom, setRequestedPaymentDateFrom] = useState('');
  const [requestedPaymentDateTo, setRequestedPaymentDateTo] = useState('');
  const [requestedPaymentDateFilter, setRequestedPaymentDateFilter] = useState({ from: '', to: '' });
  const invalidRequestedPaymentDateRange = Boolean(
    requestedPaymentDateFrom && requestedPaymentDateTo && requestedPaymentDateFrom > requestedPaymentDateTo,
  );

  const paymentFormVoucher = useMemo(
    () => paymentVouchers.find((voucher) => voucher.id === paymentFormVoucherId) || null,
    [paymentFormVoucherId, paymentVouchers],
  );
  const paymentCurrency = paymentFormVoucher?.currency || 'IDR';
  const compatibleBankAccounts = useMemo(
    () => bankAccounts.filter((account) => account.currency === paymentCurrency),
    [bankAccounts, paymentCurrency],
  );
  const bankAccountsById = useMemo(
    () => new Map(bankAccounts.map((account) => [account.id, account])),
    [bankAccounts],
  );
  const defaultPaymentDescription = (voucher: PaymentVoucher) => {
    const references = voucher.jobInfo === 'JOB_VESSEL'
      ? [...new Set(voucher.items.map((item) => {
          if (item.documentType && item.documentNumber) return `${item.documentType}: ${item.documentNumber}`;
          const fdaNo = jobCalls.find((job) => job.jobId === item.jobNumber)?.fda?.fdaNo;
          return fdaNo ? `FDA: ${fdaNo}` : '';
        }).filter(Boolean))]
      : [...new Set(voucher.items.map((item) => item.customerName.trim()).filter(Boolean))];
    const suffix = references.join(', ');
    return `Payment voucher ${voucher.requestNumber}${suffix ? ` | ${suffix}` : ''}`;
  };
  const isGeneratedPaymentDescription = (description: string, voucher: PaymentVoucher) => {
    const base = `Payment voucher ${voucher.requestNumber}`;
    const normalizedDescription = description.trim();
    return !normalizedDescription || normalizedDescription === base || normalizedDescription.startsWith(`${base} | `);
  };

  useEffect(() => {
    let cancelled = false;
    hydratedPaymentVoucherIdRef.current = null;
    setDraftLoaded(false);
    void dataApi.getUserData<PaymentFormDraft>('finance_payment_draft')
      .then((draft) => {
        if (cancelled || !draft || typeof draft.voucherId !== 'string') return;
        setInitialPaymentDraft(draft);
        setPaymentDate(draft.paymentDate || todayIso());
        setManualSurcharge(draft.manualSurcharge || '');
        setOtherExpenses(draft.otherExpenses || '');
        setPaymentDescription(draft.paymentDescription || '');
        setSelectedBankId(draft.selectedBankId || '');
        setAccountingSignerName(draft.accountingSignerName || '');
      })
      .catch((error) => console.error('Gagal memuat draft form pembayaran:', error))
      .finally(() => { if (!cancelled) setDraftLoaded(true); });
    return () => { cancelled = true; };
  }, [payer]);

  useEffect(() => {
    if (!paymentFormVoucherId) {
      hydratedPaymentVoucherIdRef.current = null;
      return;
    }
    if (!draftLoaded || !paymentFormVoucher || hydratedPaymentVoucherIdRef.current === paymentFormVoucherId) return;
    hydratedPaymentVoucherIdRef.current = paymentFormVoucherId;
    if (initialPaymentDraft?.voucherId === paymentFormVoucherId) {
      setPaymentDate(initialPaymentDraft.paymentDate);
      setManualSurcharge(initialPaymentDraft.manualSurcharge);
      setOtherExpenses(initialPaymentDraft.otherExpenses);
      setPaymentDescription(isGeneratedPaymentDescription(initialPaymentDraft.paymentDescription, paymentFormVoucher)
        ? defaultPaymentDescription(paymentFormVoucher)
        : initialPaymentDraft.paymentDescription);
      setSelectedBankId(initialPaymentDraft.selectedBankId);
      setAccountingSignerName(initialPaymentDraft.accountingSignerName || '');
      return;
    }
    setPaymentDate(todayIso());
    setManualSurcharge('');
    setOtherExpenses('');
    setPaymentDescription(defaultPaymentDescription(paymentFormVoucher));
    setSelectedBankId(compatibleBankAccounts[0]?.id || '');
    setAccountingSignerName('');
  }, [paymentFormVoucherId, paymentFormVoucher, draftLoaded, initialPaymentDraft, compatibleBankAccounts]);

  useEffect(() => {
    if (!paymentFormVoucherId || !draftLoaded || !paymentFormVoucher) return;
    setPaymentDescription((current) => isGeneratedPaymentDescription(current, paymentFormVoucher)
      ? defaultPaymentDescription(paymentFormVoucher)
      : current);
  }, [paymentFormVoucherId, paymentFormVoucher, draftLoaded, jobCalls]);

  useEffect(() => {
    if (!draftLoaded || !paymentFormVoucherId || paymentFormVoucher?.status !== 'APPROVED') return;
    const draft = { voucherId: paymentFormVoucherId, paymentDate, manualSurcharge, otherExpenses, paymentDescription, selectedBankId, accountingSignerName } satisfies PaymentFormDraft;
    const timeoutId = window.setTimeout(() => {
      paymentDraftSaveTimeoutRef.current = null;
      paymentDraftSaveQueueRef.current = paymentDraftSaveQueueRef.current
        .then(() => dataApi.saveUserData('finance_payment_draft', draft))
        .then(() => setInitialPaymentDraft(draft))
        .catch((error) => {
          console.error('Gagal menyimpan draft form pembayaran:', error);
        });
    }, 300);
    paymentDraftSaveTimeoutRef.current = timeoutId;
    return () => {
      window.clearTimeout(timeoutId);
      if (paymentDraftSaveTimeoutRef.current === timeoutId) paymentDraftSaveTimeoutRef.current = null;
    };
  }, [draftLoaded, paymentFormVoucherId, paymentFormVoucher, paymentDate, manualSurcharge, otherExpenses, paymentDescription, selectedBankId, accountingSignerName]);

  useEffect(() => {
    if (!draftLoaded || !paymentFormVoucherId || !paymentFormVoucher || paymentFormVoucher.status === 'APPROVED') return;
    if (initialPaymentDraft?.voucherId === paymentFormVoucherId) {
      void dataApi.deleteUserData('finance_payment_draft')
        .then(() => setInitialPaymentDraft(null))
        .catch((error) => console.error('Gagal menghapus draft form pembayaran:', error));
    }
    setPaymentFormVoucherId(null);
  }, [draftLoaded, paymentFormVoucherId, paymentFormVoucher, initialPaymentDraft]);

  const selectedBank = compatibleBankAccounts.find((account) => account.id === selectedBankId) || null;
  useEffect(() => {
    if (!paymentFormVoucherId || !paymentFormVoucher) return;
    if (selectedBank) return;
    setSelectedBankId(compatibleBankAccounts[0]?.id || '');
  }, [paymentFormVoucherId, paymentFormVoucher, selectedBank, compatibleBankAccounts]);
  const formatPaymentAmount = (amount: number) => `${money(amount, paymentCurrency)} ${paymentCurrency}`;
  const paymentRate = Number(paymentFormVoucher?.exchangeRateUSDToIDR);
  const formattedPaymentRate = paymentRate > 0
    ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(paymentRate)
    : 'kurs tidak tersedia pada data pengajuan';
  const paymentExchangeRateNote = paymentCurrency === 'USD'
    ? `Menggunakan kurs yang berlaku saat pengajuan: 1 USD = IDR ${formattedPaymentRate}${paymentFormVoucher?.exchangeRateDate ? ` (tanggal kurs: ${paymentFormVoucher.exchangeRateDate})` : ''}.`
    : '';

  const itemTotals = useMemo(() => {
    if (!paymentFormVoucher) {
      return { total: 0, pph23: 0, surcharge: 0, totalPayment: 0 };
    }

    const total = paymentFormVoucher.items.reduce((sum, item) => sum + Number(item.total || 0), 0);
    const pph23 = -(paymentFormVoucher.items.reduce((sum, item) => sum + Number(item.pph23Amount || 0), 0));
    const surcharge = Number(manualSurcharge || 0);
    const additionalExpenses = Number(otherExpenses || 0);
    const totalPayment = total + surcharge + additionalExpenses + pph23;

    return { total, pph23, surcharge, otherExpenses: additionalExpenses, totalPayment };
  }, [manualSurcharge, otherExpenses, paymentFormVoucher]);

  const voucherNumber = useMemo(() => {
    return paymentFormVoucher?.voucherNumber || db.getNextFinanceVoucherNumber(paymentDate, paymentFormVoucher?.branchName || db.getActorBranch());
  }, [paymentDate, paymentFormVoucher]);

  const handlePay = async (voucher: PaymentVoucher) => {
    if (!window.confirm(`Tandai voucher ${voucher.requestNumber} sebagai sudah dibayar?`)) return;
    setError('');
    try {
      await db.refreshRemote();
      await db.payPaymentVoucher(voucher.id, payer, todayIso());
    } catch (payError) {
      setError(payError instanceof Error ? payError.message : 'Gagal memproses pembayaran.');
    }
  };

  const submitVoucherRejection = async () => {
    const voucher = paymentVouchers.find((item) => item.id === rejectingVoucherId);
    const reason = rejectionReason.trim();
    if (!voucher) {
      setError('Payment Voucher tidak ditemukan. Muat ulang data sebelum mencoba kembali.');
      return;
    }
    if (!reason) {
      setError('Alasan penolakan wajib diisi.');
      return;
    }
    if (reason.length > 1000) {
      setError('Alasan penolakan maksimal 1000 karakter.');
      return;
    }

    setError('');
    setIsSubmittingRejection(true);
    try {
      await db.refreshRemote();
      await db.rejectApprovedPaymentVoucher(voucher.id, payer, reason);
      setRejectingVoucherId(null);
      setRejectionReason('');
      setMessage(`Request ${voucher.requestNumber} ditolak dan dikembalikan ke FDA untuk diperbaiki melalui Edit Payment.`);
    } catch (rejectionError) {
      setError(rejectionError instanceof Error ? rejectionError.message : 'Gagal mengembalikan payment request ke FDA.');
    } finally {
      setIsSubmittingRejection(false);
    }
  };

  const postPayment = async () => {
    if (!paymentFormVoucher || isUploadingPaymentProof) return;
    if (!selectedBank) {
      setError(`Pembayaran diblokir: pilih rekening dengan mata uang ${paymentCurrency}.`);
      return;
    }
    if (!directorUsers.some((user) => user.name === accountingSignerName)) {
      setError('Pilih nama Direktur pada field Mengetahui Pembukuan sebelum memproses pembayaran.');
      return;
    }
    if (!window.confirm(`Tandai voucher ${paymentFormVoucher.requestNumber} sebagai sudah dibayar?`)) return;
    setError('');
    setMessage('');
    try {
      await db.refreshRemote();
      await db.payPaymentVoucher(paymentFormVoucher.id, payer, paymentDate, {
        surcharge: itemTotals.surcharge,
        otherExpenses: itemTotals.otherExpenses,
        description: paymentDescription,
        totalAmount: itemTotals.totalPayment,
        paidFromBankAccountId: selectedBank.id,
        accountingSignerName,
        ...(paymentFormProof ? { paymentProofDataUrl: paymentFormProof.dataUrl } : {}),
      });
      setInitialPaymentDraft(null);
      setPaymentFormVoucherId(null);
      setMessage('Pembayaran berhasil diproses.');
      if (paymentDraftSaveTimeoutRef.current !== null) {
        window.clearTimeout(paymentDraftSaveTimeoutRef.current);
        paymentDraftSaveTimeoutRef.current = null;
      }
      await paymentDraftSaveQueueRef.current;
      try {
        await dataApi.deleteUserData('finance_payment_draft');
      } catch (draftCleanupError) {
        setError(`Pembayaran berhasil diposting, tetapi draft belum terhapus: ${draftCleanupError instanceof Error ? draftCleanupError.message : 'gagal menghapus draft.'}`);
      }
    } catch (payError) {
      setError(payError instanceof Error ? payError.message : 'Gagal memproses pembayaran.');
    }
  };

  const handlePaymentFormProofChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) {
      setPaymentFormProof(null);
      setError('Bukti pembayaran harus berupa file JPG, PNG, atau PDF.');
      input.value = '';
      return;
    }
    if (file.size > MAX_PAYMENT_PROOF_SIZE) {
      setPaymentFormProof(null);
      setError('Ukuran bukti pembayaran maksimal 1 MB.');
      input.value = '';
      return;
    }

    setError('');
    setIsUploadingPaymentProof(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('File bukti pembayaran tidak dapat dibaca.'));
        reader.onerror = () => reject(new Error('Gagal membaca file bukti pembayaran.'));
        reader.readAsDataURL(file);
      });
      setPaymentFormProof({ name: file.name, dataUrl });
    } catch (uploadError) {
      setPaymentFormProof(null);
      setError(uploadError instanceof Error ? uploadError.message : 'Gagal membaca file bukti pembayaran.');
      input.value = '';
    } finally {
      setIsUploadingPaymentProof(false);
    }
  };

  const handlePrintVoucher = (voucher: PaymentVoucher) => {
    const printError = printPaymentVoucher({
      ...voucher,
      checkerName: voucher.reviewedBy,
      signerName: voucher.status === 'PAID' ? voucher.accountingSignerName : voucher.reviewedBy,
      includeFinancePrintDetails: true,
      omitCustomerColumn: true,
    });
    setError(printError || '');
  };

  const openPaymentProof = (voucher: PaymentVoucher) => {
    const dataUrl = voucher.paymentProofDataUrl;
    if (!dataUrl) {
      setError(`Bukti pembayaran untuk voucher ${voucher.requestNumber} belum diunggah.`);
      return;
    }
    if (isAndroidApp()) {
      const match = /^data:(application\/pdf|image\/(?:png|jpeg|webp));base64,(.+)$/i.exec(dataUrl);
      if (!match) {
        setError('Format bukti pembayaran tidak didukung untuk dibuka di Android.');
        return;
      }
      const mimeType = match[1].toLowerCase();
      const fileExtension = mimeType === 'application/pdf' ? 'pdf' : mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      const fileName = `bukti-pembayaran-${voucher.requestNumber.replace(/[^a-zA-Z0-9_-]/g, '-')}.${fileExtension}`;
      void androidNative.openFile(fileName, mimeType, match[2]).catch((openError) => {
        console.error('Android payment proof open failed:', openError);
        setError(openError instanceof Error ? openError.message : 'Bukti pembayaran gagal dibuka.');
      });
      return;
    }
    const proofWindow = window.open('', '_blank');
    if (!proofWindow) {
      setError('Tab bukti pembayaran diblokir browser. Izinkan pop-up untuk melihat bukti.');
      return;
    }

    const escapeHtml = (value: string) => value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    const mimeType = dataUrl.slice(5, dataUrl.indexOf(';')).toLowerCase();
    const fileExtension = mimeType === 'application/pdf' ? 'pdf' : mimeType === 'image/png' ? 'png' : 'jpg';
    const fileName = `bukti-pembayaran-${voucher.requestNumber.replace(/[^a-zA-Z0-9_-]/g, '-')}.${fileExtension}`;
    const safeDataUrl = escapeHtml(dataUrl);
    const safeFileName = escapeHtml(fileName);
    proofWindow.document.open();
    proofWindow.document.write(`<!doctype html>
      <html lang="id">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Bukti Pembayaran ${escapeHtml(voucher.requestNumber)}</title>
          <style>
            *{box-sizing:border-box}body{margin:0;background:#0f172a;color:#f8fafc;font-family:Arial,sans-serif}
            header{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 20px;background:#fff;color:#0f172a;box-shadow:0 2px 12px #0003}
            h1{margin:0;font-size:16px}p{margin:5px 0 0;color:#64748b;font-size:12px}
            a{display:inline-block;padding:10px 15px;border-radius:8px;background:#059669;color:#fff;font-size:13px;font-weight:700;text-decoration:none}
            main{display:flex;justify-content:center;padding:24px}img{display:block;max-width:100%;max-height:calc(100vh - 110px);object-fit:contain}iframe{display:block;width:min(100%,1000px);height:calc(100vh - 110px);border:0;background:#fff}
          </style>
        </head>
        <body>
          <header>
            <div><h1>Bukti Pembayaran</h1><p>${escapeHtml(voucher.requestNumber)}</p></div>
            <a href="${safeDataUrl}" download="${safeFileName}">Download</a>
          </header>
          <main>${mimeType === 'application/pdf'
            ? `<iframe src="${safeDataUrl}" title="Bukti pembayaran ${escapeHtml(voucher.requestNumber)}"></iframe>`
            : `<img src="${safeDataUrl}" alt="Bukti pembayaran ${escapeHtml(voucher.requestNumber)}">`}</main>
        </body>
      </html>`);
    proofWindow.document.close();
  };

  const openRequestAttachment = (voucher: PaymentVoucher) => {
    const dataUrl = voucher.requestAttachmentDataUrl;
    if (!dataUrl) {
      setError(`Lampiran Request Payment untuk voucher ${voucher.requestNumber} belum diunggah.`);
      return;
    }
    const match = /^data:application\/pdf;base64,([A-Za-z0-9+/]+={0,2})$/i.exec(dataUrl);
    if (!match) {
      setError('Format lampiran Request Payment tidak valid.');
      return;
    }
    const safeRequestNumber = voucher.requestNumber.replace(/[^a-zA-Z0-9_-]/g, '-');
    const fileName = (voucher.requestAttachmentName || `request-payment-${safeRequestNumber}.pdf`).replace(/[\\/"<>:|?*]/g, '-');
    if (isAndroidApp()) {
      void androidNative.openFile(fileName, 'application/pdf', match[1]).catch((openError) => {
        console.error('Android request attachment open failed:', openError);
        setError(openError instanceof Error ? openError.message : 'Lampiran Request Payment gagal dibuka.');
      });
      return;
    }
    const attachmentWindow = window.open('', '_blank');
    if (!attachmentWindow) {
      setError('Tab lampiran diblokir browser. Izinkan pop-up untuk melihat dokumen.');
      return;
    }
    const safeDataUrl = escapeHtml(dataUrl);
    attachmentWindow.document.open();
    attachmentWindow.document.write(`<!doctype html>
      <html lang="id">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Lampiran Request Payment ${escapeHtml(voucher.requestNumber)}</title>
          <style>
            *{box-sizing:border-box}body{margin:0;background:#0f172a;color:#f8fafc;font-family:Arial,sans-serif}
            header{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 20px;background:#fff;color:#0f172a;box-shadow:0 2px 12px #0003}
            h1{margin:0;font-size:16px}p{margin:5px 0 0;color:#64748b;font-size:12px}
            a{display:inline-block;padding:10px 15px;border-radius:8px;background:#059669;color:#fff;font-size:13px;font-weight:700;text-decoration:none}
            main{display:flex;justify-content:center;padding:24px}iframe{display:block;width:min(100%,1000px);height:calc(100vh - 110px);border:0;background:#fff}
          </style>
        </head>
        <body>
          <header>
            <div><h1>Lampiran Request Payment</h1><p>${escapeHtml(voucher.requestNumber)} · ${escapeHtml(fileName)}</p></div>
            <a href="${safeDataUrl}" download="${escapeHtml(fileName)}">Download</a>
          </header>
          <main><iframe src="${safeDataUrl}" title="Lampiran Request Payment ${escapeHtml(voucher.requestNumber)}"></iframe></main>
        </body>
      </html>`);
    attachmentWindow.document.close();
  };

  const openPaymentDatePicker = () => {
    paymentDatePickerRef.current?.showPicker?.();
    paymentDatePickerRef.current?.click();
  };

  const handleOpenInvoiceView = (voucherOverride?: PaymentVoucher, autoPrint = true) => {
    const printVoucher = voucherOverride || paymentFormVoucher;
    if (!printVoucher) return;
    const matchingDraft = initialPaymentDraft;
    const useCurrentForm = !voucherOverride || voucherOverride.id === paymentFormVoucher?.id;
    const printDate = useCurrentForm
      ? paymentDate
      : matchingDraft?.voucherId === printVoucher.id
        ? matchingDraft.paymentDate
        : printVoucher.paidAt?.slice(0, 10) || todayIso();
    const isPaid = printVoucher.status === 'PAID';
    const hasMatchingDraft = matchingDraft?.voucherId === printVoucher.id;
    const surcharge = isPaid
      ? Number(printVoucher.paymentSurcharge || 0)
      : useCurrentForm
        ? Number(manualSurcharge || 0)
        : hasMatchingDraft
          ? Number(matchingDraft.manualSurcharge || 0)
          : Number(printVoucher.paymentSurcharge || 0);
    const additionalExpenses = isPaid
      ? Number(printVoucher.paymentOtherExpenses || 0)
      : useCurrentForm
        ? Number(otherExpenses || 0)
        : hasMatchingDraft
          ? Number(matchingDraft.otherExpenses || 0)
          : Number(printVoucher.paymentOtherExpenses || 0);
    const description = isPaid
      ? printVoucher.paymentDescription || defaultPaymentDescription(printVoucher)
      : useCurrentForm
        ? paymentDescription || defaultPaymentDescription(printVoucher)
        : hasMatchingDraft
          ? matchingDraft.paymentDescription || defaultPaymentDescription(printVoucher)
          : printVoucher.paymentDescription || defaultPaymentDescription(printVoucher);
    const printAccountingSignerName = isPaid
      ? printVoucher.accountingSignerName || ''
      : useCurrentForm
        ? accountingSignerName
        : matchingDraft?.voucherId === printVoucher.id
          ? matchingDraft.accountingSignerName || ''
          : '';
    const printBankId = useCurrentForm
      ? selectedBankId
      : matchingDraft?.voucherId === printVoucher.id
        ? matchingDraft.selectedBankId
        : '';
    const senderBank = bankAccounts.find((account) => account.id === printBankId) || bankAccounts[0] || null;
    const printCurrency = printVoucher.currency || 'IDR';
    const printRate = Number(printVoucher.exchangeRateUSDToIDR);
    const formattedPrintRate = printRate > 0
      ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(printRate)
      : 'kurs tidak tersedia pada data pengajuan';
    const printExchangeRateNote = printCurrency === 'USD'
      ? `Menggunakan kurs yang berlaku saat pengajuan: 1 USD = IDR ${formattedPrintRate}${printVoucher.exchangeRateDate ? ` (tanggal kurs: ${printVoucher.exchangeRateDate})` : ''}.`
      : '';
    const formatPrintAmount = (amount: number) => `${money(amount, printCurrency)} ${printCurrency}`;
    const totals = {
      total: printVoucher.items.reduce((sum, item) => sum + Number(item.total || 0), 0),
      pph23: -printVoucher.items.reduce((sum, item) => sum + Number(item.pph23Amount || 0), 0),
      surcharge,
      otherExpenses: additionalExpenses,
      totalPayment: isPaid && printVoucher.paymentTotalAmount !== undefined
        ? Number(printVoucher.paymentTotalAmount)
        : printVoucher.items.reduce((sum, item) => sum + Number(item.total || 0), 0)
          + surcharge + additionalExpenses
          - printVoucher.items.reduce((sum, item) => sum + Number(item.pph23Amount || 0), 0),
    };
    const pphRateTotals = [0.02, 0.025, 0.1].map((rate) => ({
      rate,
      amount: printVoucher.items.reduce(
        (sum, item) => sum + (getPaymentVoucherPphRate(item) === rate ? Number(item.pph23Amount || 0) : 0),
        0,
      ),
    })).filter((entry) => entry.amount > 0);
    const manualPphTotal = printVoucher.items.reduce(
      (sum, item) => sum + (item.pphManual ? Number(item.pph23Amount || 0) : 0),
      0,
    );
    const printVoucherNumber = printVoucher.voucherNumber || printVoucher.paymentBatchNumber || db.getNextFinanceVoucherNumber(printDate, printVoucher.branchName || db.getActorBranch());
    const printWindow = isAndroidApp() ? null : window.open('', '_blank', 'width=1100,height=800');
    if (!isAndroidApp() && !printWindow) {
      setError('Popup diblokir; buka kembali dan lanjutkan dengan form ini.');
      return;
    }

    const escapeHtml = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const items = printVoucher.items.map((item, index) => `
      <tr>
        <td class="center">${index + 1}</td>
        <td>${escapeHtml(item.jobNumber)}</td>
        ${printVoucher.jobInfo === 'JOB_VESSEL' ? `<td>${escapeHtml(item.customerName)}</td>` : ''}
        <td>${escapeHtml(item.itemService)}</td>
        <td class="amount">${formatPrintAmount(item.amount)}</td>
        <td class="amount">${escapeHtml(getPaymentVoucherVatLabel(getPaymentVoucherVatRate(item)))}<br />${formatPrintAmount(item.vatAmount)}</td>
        <td class="amount">${formatPrintAmount(item.total)}</td>
        <td class="amount">${getPaymentVoucherPphRate(item) || item.pphManual ? `${escapeHtml(getPaymentVoucherPphLabel(getPaymentVoucherPphRate(item), item.pphManual))}<br />` : ''}${formatPrintAmount(item.pph23Amount)}</td>
        <td class="amount">${formatPrintAmount(item.paidAmount)}</td>
      </tr>
    `).join('');
    const printedAt = formatDateDisplay(new Date(), true);
    const body = `
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Payment Voucher ${escapeHtml(printVoucher.requestNumber)}</title>
          <style>
            @page { size: A4 portrait; margin: 10mm; }
            * { box-sizing: border-box; }
            body { font-family: Arial, sans-serif; margin: 0; color: #172033; font-size: 11px; }
            .header { display: flex; align-items: center; justify-content: space-between; border-bottom: 2px solid #315db2; padding-bottom: 12px; }
            .brand { display: flex; align-items: center; gap: 12px; }
            .logo { width: 68px; height: 54px; object-fit: contain; }
            .company { color: #3562a8; font-size: 18px; font-weight: 700; }
            .tagline { color: #64748b; font-size: 10px; margin-top: 4px; }
            .doc-type { color: #315db2; font-size: 10px; font-weight: 700; letter-spacing: 1px; text-align: right; }
            h1 { color: #172033; font-size: 20px; margin: 20px 0 4px; text-align: center; }
            .subtitle { color: #64748b; font-size: 10px; margin-bottom: 18px; text-align: center; }
            .meta { border-collapse: collapse; width: 100%; }
            .meta td { padding: 5px 7px; vertical-align: top; }
            .meta .label { color: #64748b; font-size: 9px; font-weight: 700; text-transform: uppercase; width: 17%; }
            .meta .value { font-weight: 600; width: 33%; }
            .description { background: #f1f5f9; border-left: 3px solid #315db2; margin-top: 12px; padding: 9px 11px; }
            .section-title { color: #315db2; font-size: 11px; font-weight: 700; letter-spacing: .5px; margin: 18px 0 7px; text-transform: uppercase; }
            table.items { border-collapse: collapse; margin-top: 8px; table-layout: fixed; width: 100%; }
            .items th, .items td { border: 1px solid #cbd5e1; padding: 3px 2px; overflow-wrap: anywhere; }
            .items th { background: #e8ecf2; color: #334155; font-size: 8.5px; text-align: center; text-transform: uppercase; }
            .items td { font-size: 8.5px; }
            .pph { color: #dc2626; font-weight: 700; }
            .items th:nth-child(1), .items td:nth-child(1) { width: 3%; }
            .items th:nth-child(2), .items td:nth-child(2) { width: 8%; }
            .items th:nth-child(3), .items td:nth-child(3) { width: 12%; }
            .items th:nth-child(4), .items td:nth-child(4) { width: 15%; }
            .items th:nth-child(5), .items td:nth-child(5) { width: 8%; }
            .items th:nth-child(n+6), .items td:nth-child(n+6) { width: 8%; }
            .center { text-align: center; }.amount { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
            .muted { color: #64748b; font-size: 8px; }
            .lower { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); gap: 10px; margin-top: 15px; align-items: start; }
            .bank { background: #f8fafc; border: 1px solid #cbd5e1; min-width: 0; padding: 5px 6px; }
            .bank-title { align-items: center; color: #315db2; display: flex; font-size: 8.5px; font-weight: 700; gap: 5px; margin-bottom: 5px; text-transform: uppercase; }
            .bank-icon { color: #315db2; flex: 0 0 15px; height: 15px; width: 15px; }
            .bank-line { display: grid; font-size: 8.5px; gap: 2px; grid-template-columns: 68px 4px minmax(0, 1fr); line-height: 1.3; margin: 2px 0; overflow-wrap: anywhere; }
            .bank-line b { color: #64748b; font-size: 8.5px; }
            .bank-line i { font-style: normal; text-align: center; }
            .bank-line span { min-width: 0; }
            .totals { border-collapse: collapse; margin-left: auto; min-width: 72%; table-layout: auto; width: auto; }
            .totals td { border-bottom: 1px solid #e2e8f0; font-size: 8.5px; line-height: 1.25; padding: 3px 4px; }
            .totals td:first-child { padding-right: 8px; white-space: nowrap; }
            .totals td:last-child { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
            .totals .grand td { background: #fff; border: 0; color: #000; font-size: 8.5px; font-weight: 700; padding: 5px 4px; }
            .signatures { border-collapse: collapse; margin-top: 24px; page-break-inside: avoid; table-layout: fixed; width: 100%; }
            .signatures th, .signatures td { border: 1px solid #94a3b8; text-align: center; width: 50%; }
            .signatures th { background: #f1f5f9; color: #334155; font-size: 9px; height: 26px; padding: 6px; text-transform: uppercase; }
            .signatures .name td { font-size: 9px; font-weight: 600; height: 100px; padding: 72px 6px 6px; vertical-align: bottom; }
            .watermark { bottom: 5mm; color: #94a3b8; font-size: 8px; left: 0; position: fixed; right: 0; text-align: center; }
            body.paid::before { content: "PAID"; color: rgba(5, 150, 105, .16); font-size: 116px; font-weight: 900; letter-spacing: 12px; left: 50%; pointer-events: none; position: fixed; top: 45%; transform: translate(-50%, -50%) rotate(-28deg); z-index: 0; }
            body.paid > *:not(.watermark) { position: relative; z-index: 1; }
            body.paid > .watermark { z-index: 2; }
            @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
          </style>
        </head>
        <body class="${isPaid ? 'paid' : ''}">
          <header class="header">
            <div class="brand"><img class="logo" src="${getPublicLogoUrl()}" alt="Logo PT Lentera Global Maritim" /><div><div class="company">PT Lentera Global Maritim</div><div class="tagline">Seamless Agent, Global Reach</div></div></div>
            <div class="doc-type">FINANCE<br />ACCOUNTS PAYABLE</div>
          </header>
          <h1>PAYMENT VOUCHER</h1>
          <div class="subtitle">Payment authorization document</div>
          <table class="meta"><tbody>
            <tr><td class="label">Voucher Number</td><td class="value">${escapeHtml(printVoucherNumber)}</td><td class="label">Request Number</td><td class="value">${escapeHtml(printVoucher.requestNumber)}</td></tr>
            <tr><td class="label">Payment Date</td><td class="value">${escapeHtml(formatDisplayDate(printDate))}</td><td class="label">Vendor</td><td class="value">${escapeHtml(printVoucher.vendorName)}</td></tr>
            <tr><td class="label">Paid To</td><td class="value">${escapeHtml(printVoucher.paidTo || '-')}</td><td class="label">Bank (Paid To Account)</td><td class="value">${escapeHtml(printVoucher.bankName || '-')}</td></tr>
            <tr><td class="label">Request By</td><td class="value">${escapeHtml(printVoucher.requestBy || payer)}</td><td class="label">A/C Number (Paid To Account)</td><td class="value">${escapeHtml(printVoucher.accountNumber || '-')}</td></tr>
            <tr><td class="label">Currency</td><td class="value">${escapeHtml(printCurrency)}</td><td class="label">${printCurrency === 'USD' ? 'Kurs saat pengajuan' : ''}</td><td class="value">${printCurrency === 'USD' ? `1 USD = IDR ${escapeHtml(formattedPrintRate)} · ${escapeHtml(printVoucher.exchangeRateDate || '-')}` : ''}</td></tr>
          </tbody></table>
          ${printExchangeRateNote ? `<div class="description"><b>Catatan kurs:</b> ${escapeHtml(printExchangeRateNote)}</div>` : ''}
          <div class="description"><b>Description:</b> ${escapeHtml(description)}</div>
          <div class="section-title">Rincian Pembayaran</div>
          <table class="items"><thead><tr><th>No</th><th>JOB Number</th>${printVoucher.jobInfo === 'JOB_VESSEL' ? '<th>Vessel Name</th>' : ''}<th>Item Service</th><th>Amount (${escapeHtml(printCurrency)})</th><th>VAT (${escapeHtml(printCurrency)})</th><th>Total (${escapeHtml(printCurrency)})</th><th>Potongan PPh (${escapeHtml(printCurrency)})</th><th>Paid Amount (${escapeHtml(printCurrency)})</th></tr></thead><tbody>${items}</tbody></table>
          <div class="lower">
            <section class="bank"><div class="bank-title"><svg class="bank-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 9 9-6 9 6"/><path d="M4 10h16M5 10v9m4-9v9m6-9v9m4-9v9M3 21h18M2 19h20"/></svg><span>Remitting Bank</span></div>
              <div class="bank-line"><b>Bank</b><i>:</i><span>${escapeHtml(senderBank?.bankName || '-')}</span></div>
              <div class="bank-line"><b>Nama Rekening</b><i>:</i><span>${escapeHtml(senderBank?.accountName || '-')}</span></div>
              <div class="bank-line"><b>No. Rekening</b><i>:</i><span>${escapeHtml(senderBank?.accountNumber || '-')}</span></div>
              <div class="bank-line"><b>Cabang</b><i>:</i><span>${escapeHtml(senderBank?.branch || '-')}</span></div>
            </section>
            <table class="totals"><tbody>
              <tr><td>Total (${escapeHtml(printCurrency)})</td><td>${formatPrintAmount(totals.total)}</td></tr>
              <tr><td>Surcharge (${escapeHtml(printCurrency)})</td><td>${formatPrintAmount(totals.surcharge)}</td></tr>
              <tr><td>Other Expenses (${escapeHtml(printCurrency)})</td><td>${formatPrintAmount(totals.otherExpenses)}</td></tr>
              ${pphRateTotals.map(({ rate, amount }) => `<tr class="pph"><td>${escapeHtml(getPaymentVoucherPphLabel(rate))} (${escapeHtml(printCurrency)})</td><td>-${formatPrintAmount(amount)}</td></tr>`).join('')}
              ${manualPphTotal > 0 ? `<tr class="pph"><td>${escapeHtml(getPaymentVoucherPphLabel(0, true))} (${escapeHtml(printCurrency)})</td><td>-${formatPrintAmount(manualPphTotal)}</td></tr>` : ''}
              <tr class="grand"><td>Total Payment (${escapeHtml(printCurrency)})</td><td>${formatPrintAmount(totals.totalPayment)}</td></tr>
            </tbody></table>
          </div>
          <table class="signatures"><thead><tr><th>Checker</th><th>Signer</th></tr></thead><tbody>
            <tr class="name"><td>${escapeHtml(payer || '-')}</td><td>${escapeHtml(printAccountingSignerName || '-')}</td></tr>
          </tbody></table>
          <div class="watermark">Dokumen asli dicetak dari sistem resmi PT Lentera Global Maritim. ${escapeHtml(printedAt)}</div>
        </body>
      </html>
    `;
    if (isAndroidApp()) {
      printHtmlDocument(body, `Payment Voucher ${printVoucher.requestNumber}`);
    } else if (printWindow) {
      printWindow.document.write(body);
      printWindow.document.close();
      if (autoPrint) printWindow.onload = () => { printWindow.focus(); printWindow.print(); };
    }
  };

  const vouchers = useMemo<AccountsPayableRow[]>(() => {
    const query = searchQuery.trim().toLowerCase();
    const rows = mode === 'INPUT'
      ? paymentVouchers
        .filter((voucher) => voucher.status === 'APPROVED')
        .map((voucher) => ({ ...voucher }))
      : (invalidDateRange ? [] : paymentVouchers
          .filter((voucher) => voucher.status !== 'REJECTED')
          .flatMap((voucher) => getPaymentVoucherPaymentEvents(voucher)));
    return rows
      .filter((voucher) => {
        if (mode === 'INPUT' && (requestedPaymentDateFilter.from || requestedPaymentDateFilter.to)) {
          const requestedPaymentDate = String(voucher.requestedPaymentDate || '').slice(0, 10);
          return Boolean(requestedPaymentDate)
            && (!requestedPaymentDateFilter.from || requestedPaymentDate >= requestedPaymentDateFilter.from)
            && (!requestedPaymentDateFilter.to || requestedPaymentDate <= requestedPaymentDateFilter.to);
        }
        if (mode !== 'HISTORY' || (!startDate && !endDate)) return true;
        const paidDate = String(voucher.paidAt || '').slice(0, 10);
        return Boolean(paidDate) && (!startDate || paidDate >= startDate) && (!endDate || paidDate <= endDate);
      })
      .sort((a, b) => (b.paidAt || b.createdAt || '').localeCompare(a.paidAt || a.createdAt || ''))
      .filter((voucher) => !query || [
        voucher.requestNumber,
        voucher.vendorName,
        voucher.paidTo,
        voucher.requestBy,
        voucher.bankName,
        voucher.accountNumber,
        ...voucher.items.flatMap((item) => [item.jobNumber, item.customerName, item.itemService]),
      ].join(' ').toLowerCase().includes(query));
  }, [paymentVouchers, searchQuery, mode, startDate, endDate, invalidDateRange, requestedPaymentDateFilter]);
  const pageSize = 10;
  const pageCount = Math.max(1, Math.ceil(vouchers.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageGroupStart = Math.floor((currentPage - 1) / 10) * 10 + 1;
  const pageGroupEnd = Math.min(pageGroupStart + 9, pageCount);
  const paginatedVouchers = vouchers.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const totalOutstanding = vouchers.reduce((sum, voucher) => sum + (voucher.totalPaidAmount || 0), 0);
  const getVoucherFdaNumbers = (voucher: PaymentVoucher) => {
    if (voucher.jobInfo !== 'JOB_VESSEL') return [];
    return [...new Set(voucher.items
      .map((item) => jobCalls.find((job) => job.jobId === item.jobNumber)?.fda?.fdaNo)
      .filter((fdaNo): fdaNo is string => !!fdaNo))];
  };

  return (
    <div className="space-y-5">
      {paymentFormVoucher && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-500">Payment Voucher</div>
              <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-900">INVOICE VOUCHER</h2>
            </div>
            <button
              type="button"
              onClick={() => setPaymentFormVoucherId(null)}
              className="rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-[11px] font-bold text-slate-700 transition hover:bg-slate-200"
            >
              Kembali
            </button>
          </div>

          <div className="space-y-5">
            <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
              <div><span className="font-bold">Mata uang pengajuan:</span> {paymentCurrency}. Semua nominal di rincian dan total menggunakan {paymentCurrency}.</div>
              {paymentExchangeRateNote && <div className="mt-1">{paymentExchangeRateNote}</div>}
            </div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Request by</div>
                <div className="mt-2 text-sm font-semibold text-slate-800">{paymentFormVoucher.requestBy || payer}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Overdue date</div>
                <div className="mt-2 text-sm font-semibold text-slate-800">{formatDate(paymentFormVoucher.requestDate)}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Requested Payment Date</div>
                <div className="mt-2 text-sm font-semibold text-slate-800">{formatDate(paymentFormVoucher.requestedPaymentDate)}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Checking by</div>
                <div className="mt-2 text-sm font-semibold text-slate-800">{paymentFormVoucher.reviewedBy || '-'}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Voucher Number</div>
                <div className="mt-2 font-mono text-sm font-bold text-slate-900">{voucherNumber}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Request Number</div>
                <div className="mt-2 font-mono text-sm font-bold text-slate-900">{paymentFormVoucher.requestNumber}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Vendor</div>
                <div className="mt-2 text-sm font-semibold text-slate-800">{paymentFormVoucher.vendorName}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Paid To</div>
                <div className="mt-2 text-sm font-semibold text-slate-800">{paymentFormVoucher.paidTo || '-'}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Bank (Paid To Account)</div>
                <div className="mt-2 text-sm font-semibold text-slate-800">{paymentFormVoucher.bankName || '-'}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">A/C Number (Paid To Account)</div>
                <div className="mt-2 font-mono text-sm font-semibold text-slate-800">{paymentFormVoucher.accountNumber || '-'}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Payment Date</div>
                <div className="relative mt-2">
                  <input
                    type="text"
                    readOnly
                    value={formatDisplayDate(paymentDate)}
                    onClick={openPaymentDatePicker}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 pr-10 text-sm text-slate-800 outline-none transition focus:border-violet-400"
                  />
                  <button
                    type="button"
                    onClick={openPaymentDatePicker}
                    aria-label="Pilih tanggal pembayaran"
                    title="Pilih tanggal pembayaran"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 hover:bg-slate-100"
                  >
                    <CalendarDays className="h-4 w-4" />
                  </button>
                  <input
                    ref={paymentDatePickerRef}
                    type="date"
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value || todayIso())}
                    aria-label="Pilih tanggal pembayaran"
                    className="pointer-events-none absolute h-px w-px opacity-0"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead className="bg-slate-800 text-white">
                    <tr>
                      <th className="p-3">No</th>
                      <th className="p-3">Job Number</th>
                      {paymentFormVoucher.jobInfo === 'JOB_VESSEL' && <th className="p-3">FDA / FPDA Number</th>}
                      <th className="p-3">Customer</th>
                      <th className="p-3">Item</th>
                      <th className="p-3 text-right">Amount ({paymentCurrency})</th>
                      <th className="p-3 text-right">VAT ({paymentCurrency})</th>
                      <th className="p-3 text-right">Total ({paymentCurrency})</th>
                      <th className="p-3">Potongan PPh ({paymentCurrency})</th>
                      <th className="p-3 text-right">Paid ({paymentCurrency})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {paymentFormVoucher.items.map((item, index) => (
                      <tr key={item.id} className="bg-white hover:bg-slate-50">
                        <td className="p-3 font-mono text-slate-500">{index + 1}</td>
                        <td className="p-3 text-slate-800">{item.jobNumber}</td>
                        {paymentFormVoucher.jobInfo === 'JOB_VESSEL' && (
                          <td className="p-3 font-mono text-slate-800">
                            {item.documentType && item.documentNumber
                              ? `${item.documentType}: ${item.documentNumber}`
                              : jobCalls.find((job) => job.jobId === item.jobNumber)?.fda?.fdaNo || '-'}
                          </td>
                        )}
                        <td className="p-3 text-slate-800">{item.customerName}</td>
                        <td className="p-3 text-slate-800">{item.itemService}</td>
                        <td className="p-3 text-right font-mono text-slate-700">{formatPaymentAmount(item.amount)}</td>
                        <td className="p-3 text-right font-mono text-slate-700">{formatPaymentAmount(item.vatAmount)}</td>
                        <td className="p-3 text-right font-mono text-slate-700">{formatPaymentAmount(item.total)}</td>
                        <td className="p-3 text-right font-mono text-slate-700">
                          {(getPaymentVoucherPphRate(item) > 0 || item.pphManual) && <span className="block text-[10px] text-rose-600">{getPaymentVoucherPphLabel(getPaymentVoucherPphRate(item), item.pphManual)}</span>}
                          {formatPaymentAmount(item.pph23Amount)}
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-slate-900">{formatPaymentAmount(item.paidAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid gap-3 border-t border-slate-200 bg-slate-50 p-4 md:grid-cols-2">
                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  Manual surcharge ({paymentCurrency})
                  <FormattedNumberInput
                    placeholder="Masukkan nominal"
                    value={manualSurcharge}
                    onValueChange={setManualSurcharge}
                    emptyOnZero
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-400"
                  />
                </label>

                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  Other Expenses ({paymentCurrency})
                  <FormattedNumberInput
                    placeholder="Masukkan nominal"
                    value={otherExpenses}
                    onValueChange={setOtherExpenses}
                    emptyOnZero
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-400"
                  />
                </label>

                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  Description
                  <input
                    value={paymentDescription}
                    onChange={(e) => setPaymentDescription(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-400"
                  />
                </label>

                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  Mengetahui Pembukuan
                  <select
                    required
                    value={accountingSignerName}
                    onChange={(event) => setAccountingSignerName(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-400"
                  >
                    <option value="">Pilih Direktur...</option>
                    {directorUsers.map((user) => <option key={user.id} value={user.name}>{user.name}</option>)}
                  </select>
                  {directorUsers.length === 0 && <span className="mt-1 block normal-case text-rose-700">Tidak ada user Direktur aktif. Aktifkan akun Direktur sebelum memproses pembayaran.</span>}
                </label>

                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  Bukti Pembayaran (JPG/PNG/PDF, maks. 1 MB)
                  <input
                    type="file"
                    accept="image/jpeg,image/png,application/pdf"
                    onChange={(event) => { void handlePaymentFormProofChange(event); }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold"
                  />
                  {paymentFormProof && <span className="mt-1 block truncate text-[10px] normal-case text-emerald-700">{paymentFormProof.name}</span>}
                </label>
              </div>

              <div className="border-t border-slate-200 bg-white p-4">
                <div className="ml-auto max-w-sm space-y-2 text-sm text-slate-700">
                  <div className="flex items-center justify-between"><span>Total ({paymentCurrency})</span><span className="font-mono font-semibold">{formatPaymentAmount(itemTotals.total)}</span></div>
                  <div className="flex items-center justify-between"><span>Surcharge ({paymentCurrency})</span><span className="font-mono font-semibold">{formatPaymentAmount(itemTotals.surcharge)}</span></div>
                  <div className="flex items-center justify-between"><span>Other Expenses ({paymentCurrency})</span><span className="font-mono font-semibold">{formatPaymentAmount(itemTotals.otherExpenses)}</span></div>
                  {[0.02, 0.025, 0.1].map((rate) => {
                    const amount = paymentFormVoucher.items.reduce(
                      (sum, item) => sum + (getPaymentVoucherPphRate(item) === rate ? Number(item.pph23Amount || 0) : 0),
                      0,
                    );
                    return amount > 0 ? (
                      <div key={rate} className="flex items-center justify-between text-rose-600">
                        <span>{getPaymentVoucherPphLabel(rate)} ({paymentCurrency})</span>
                        <span className="font-mono font-semibold">{formatPaymentAmount(-amount)}</span>
                      </div>
                    ) : null;
                  })}
                  {(() => {
                    const amount = paymentFormVoucher.items.reduce(
                      (sum, item) => sum + (item.pphManual ? Number(item.pph23Amount || 0) : 0),
                      0,
                    );
                    return amount > 0 ? (
                      <div className="flex items-center justify-between text-rose-600">
                        <span>{getPaymentVoucherPphLabel(0, true)} ({paymentCurrency})</span>
                        <span className="font-mono font-semibold">{formatPaymentAmount(-amount)}</span>
                      </div>
                    ) : null;
                  })()}
                  <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-base font-black text-slate-900"><span>Total Payment ({paymentCurrency})</span><span className="font-mono">{formatPaymentAmount(itemTotals.totalPayment)}</span></div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="mb-4 text-[11px] font-bold uppercase tracking-[0.2em] text-slate-500">Pilih Rekening Pembayaran</div>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  Options Used
                  <select
                    value={selectedBankId}
                    onChange={(e) => setSelectedBankId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-violet-400"
                  >
                    <option value="">Pilih Rekening...</option>
                    {bankAccounts.map((account) => (
                      <option key={account.id} value={account.id} disabled={account.currency !== paymentCurrency}>
                        {account.bankName} · {account.accountNumber} · {account.currency || 'Mata uang belum diatur'}
                      </option>
                    ))}
                  </select>
                  {compatibleBankAccounts.length === 0 && (
                    <span className="mt-1 block normal-case text-rose-700">
                      Tidak ada rekening {paymentCurrency} yang tersedia. Atur mata uang rekening di Master Bank Account sebelum membayar.
                    </span>
                  )}
                  {selectedBank && <span className="mt-1 block normal-case text-emerald-700">Rekening sesuai mata uang voucher {paymentCurrency}.</span>}
                </label>

                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  Payment Method
                  <input value="Bank Transfer" readOnly className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800" />
                </label>

                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  Bank
                  <input value={selectedBank?.bankName || ''} readOnly className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800" />
                </label>

                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  A/C Name
                  <input value={selectedBank?.accountName || ''} readOnly className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800" />
                </label>

                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  A/C Number
                  <input value={selectedBank?.accountNumber || ''} readOnly className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-mono text-slate-800" />
                </label>

                <label className="block text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  Branch
                  <input value={selectedBank?.branch || ''} readOnly className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800" />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
              <button type="button" title="Cetak Payment Voucher" aria-label={`Cetak Payment Voucher ${paymentFormVoucher.requestNumber}`} onClick={() => handleOpenInvoiceView()} className="rounded-xl border border-slate-300 bg-white p-2.5 text-slate-700 transition hover:bg-slate-100">
                <Printer size={18} />
              </button>
              <button
                type="button"
                onClick={() => { void postPayment(); }}
                disabled={isUploadingPaymentProof || !selectedBank}
                className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isUploadingPaymentProof ? 'Memuat bukti...' : 'Konfirmasi Proses'}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Finance</div>
            <h1 className="mt-1 text-xl font-black text-slate-900 lg:text-2xl">{mode === 'INPUT' ? 'Input Payable' : 'View Payable'}</h1>
            <p className="text-xs text-slate-500">{mode === 'INPUT' ? 'Pengajuan pembayaran vendor yang sudah disetujui Manager dan menunggu pembayaran.' : 'Daftar voucher vendor yang sudah dibayar.'}</p>
          </div>
          <div className="grid grid-cols-2 gap-3 text-right">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-500">Jumlah Pengajuan</div>
              <div className="font-mono text-lg font-black text-slate-900">{vouchers.length}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-500">Total Paid Amount</div>
              <div className="font-mono text-lg font-black text-slate-900">{money(totalOutstanding)}</div>
            </div>
          </div>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">{error}</div>}
      {message && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700">{message}</div>}
      {rejectingVoucherId && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-labelledby="payment-rejection-title">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="payment-rejection-title" className="text-base font-black text-slate-900">Tolak Request Payment</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Request {paymentVouchers.find((voucher) => voucher.id === rejectingVoucherId)?.requestNumber || '-'} akan dikembalikan ke FDA untuk diperbaiki di Request Payment → Edit Payment.
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setRejectingVoucherId(null); setRejectionReason(''); setError(''); }}
                disabled={isSubmittingRejection}
                aria-label="Tutup dialog penolakan"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <label className="mt-4 block text-xs font-bold text-slate-700" htmlFor="payment-rejection-reason">
              Alasan penolakan <span className="text-rose-600">(wajib)</span>
            </label>
            <textarea
              id="payment-rejection-reason"
              value={rejectionReason}
              onChange={(event) => setRejectionReason(event.target.value)}
              maxLength={1000}
              rows={4}
              autoFocus
              placeholder="Jelaskan bagian yang perlu diperbaiki..."
              className="mt-1 w-full resize-y rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-800 outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
            />
            <div className="mt-1 text-right text-[10px] text-slate-400">{rejectionReason.length}/1000</div>
            {error && <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setRejectingVoucherId(null); setRejectionReason(''); setError(''); }}
                disabled={isSubmittingRejection}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => { void submitVoucherRejection(); }}
                disabled={isSubmittingRejection || !rejectionReason.trim()}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmittingRejection ? 'Mengirim...' : 'Kirim Penolakan'}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="relative w-full max-w-md">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
              setExpandedId(null);
            }}
            placeholder="Cari nomor request, vendor, JOB, customer..."
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-xs text-slate-700 placeholder-slate-400 focus:border-slate-400 focus:outline-none"
          />
        </div>
        {mode === 'INPUT' && (
          <div className="ml-auto flex flex-wrap items-end gap-3">
            <div className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
              <span>Requested Payment Date · Dari</span>
              <DateInput
                value={requestedPaymentDateFrom}
                max={requestedPaymentDateTo || undefined}
                onChange={setRequestedPaymentDateFrom}
                ariaLabel="tanggal awal requested payment date"
                inputClassName="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs font-semibold normal-case text-slate-700"
              />
            </div>
            <div className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
              <span>Requested Payment Date · Sampai</span>
              <DateInput
                value={requestedPaymentDateTo}
                min={requestedPaymentDateFrom || undefined}
                onChange={setRequestedPaymentDateTo}
                ariaLabel="tanggal akhir requested payment date"
                inputClassName="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs font-semibold normal-case text-slate-700"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setRequestedPaymentDateFilter({ from: requestedPaymentDateFrom, to: requestedPaymentDateTo });
                setPage(1);
                setExpandedId(null);
              }}
              disabled={invalidRequestedPaymentDateRange}
              className="h-10 rounded-lg bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Filter Tanggal
            </button>
            <button
              type="button"
              onClick={() => {
                setRequestedPaymentDateFrom('');
                setRequestedPaymentDateTo('');
                setRequestedPaymentDateFilter({ from: '', to: '' });
                setPage(1);
                setExpandedId(null);
              }}
              className="h-10 rounded-lg border border-slate-200 bg-white px-4 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              Reset
            </button>
          </div>
        )}
        {mode === 'HISTORY' && (
          <div className="ml-auto flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">START
              <DateInput value={startDate} max={endDate || undefined} onChange={(value) => { setStartDate(value); setPage(1); setExpandedId(null); }} ariaLabel="tanggal awal" inputClassName="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs font-semibold normal-case text-slate-700" />
            </label>
            <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">END
              <DateInput value={endDate} min={startDate || undefined} onChange={(value) => { setEndDate(value); setPage(1); setExpandedId(null); }} ariaLabel="tanggal akhir" inputClassName="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs font-semibold normal-case text-slate-700" />
            </label>
          </div>
        )}
        {mode === 'INPUT' && invalidRequestedPaymentDateRange && <p role="alert" className="w-full text-xs font-semibold text-rose-600">Tanggal awal harus sebelum atau sama dengan tanggal akhir.</p>}
        {mode === 'HISTORY' && invalidDateRange && <p role="alert" className="w-full text-xs font-semibold text-rose-600">START harus sebelum atau sama dengan END.</p>}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className={`w-full text-left text-xs ${mode === 'INPUT' ? 'min-w-[1760px]' : 'min-w-[1940px]'}`}>
            <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="w-10 p-3.5" />
                <th className="p-3.5">No</th>
                {mode === 'HISTORY' && <th className="p-3.5">Date Paid</th>}
                <th className="p-3.5">Voucher Number</th>
                <th className="whitespace-nowrap p-3.5">Request Number</th>
                <th className="whitespace-nowrap p-3.5">Request Date</th>
                <th className="whitespace-nowrap p-3.5">Requested Payment Date</th>
                {mode === 'HISTORY' && <th className="whitespace-nowrap p-3.5">Bank Remittance</th>}
                <th className="p-3.5">Info JOB</th>
                <th className="p-3.5">FDA Number</th>
                <th className="p-3.5">Vendor Name</th>
                <th className="p-3.5">Paid To</th>
                <th className="p-3.5">Bank / A/c Number</th>
                <th className="p-3.5">Request By</th>
                <th className="p-3.5 text-right">Paid Amount</th>
                <th className="p-3.5">Approv By</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedVouchers.map((voucher, index) => {
                const expanded = expandedId === voucher.id;
                const fdaNumbers = getVoucherFdaNumbers(voucher);
                const remittanceAccount = voucher.paidFromBankAccountId
                  ? bankAccountsById.get(voucher.paidFromBankAccountId)
                  : undefined;
                return (
                  <React.Fragment key={voucher.id}>
                    <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setExpandedId(expanded ? null : voucher.id)}>
                      <td className="p-3.5 text-slate-500">{expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                      <td className="p-3.5 font-mono text-slate-500">{(currentPage - 1) * pageSize + index + 1}</td>
                      {mode === 'HISTORY' && <td className="p-3.5 text-slate-700">{voucher.paidAt ? formatDate(voucher.paidAt) : '-'}</td>}
                      <td className="p-3.5 font-mono text-slate-700">{voucher.voucherNumber || '-'}</td>
                      <td className="whitespace-nowrap p-3.5 font-mono font-bold text-slate-900">
                        {voucher.requestNumber}
                        {voucher.paymentBatchNumber && <div className="mt-1 text-[10px] font-semibold text-blue-700">Referensi batch: {voucher.paymentBatchNumber}</div>}
                      </td>
                      <td className="whitespace-nowrap p-3.5 text-slate-700">{formatDate(voucher.requestDate)}</td>
                      <td className="whitespace-nowrap p-3.5 text-slate-700">{formatDate(voucher.requestedPaymentDate)}</td>
                      {mode === 'HISTORY' && (
                        <td className="p-3.5 text-slate-700">
                          <div>{remittanceAccount?.bankName || '-'}</div>
                          <div className="font-mono text-[11px] text-slate-500">{remittanceAccount?.accountNumber || '-'}</div>
                          {remittanceAccount && <div className="text-[11px] text-slate-500">{remittanceAccount.accountName}</div>}
                        </td>
                      )}
                      <td className="p-3.5">
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                          {voucher.jobInfo === 'JOB_VESSEL' ? 'JOB Vessel' : 'Operasional'}
                        </span>
                      </td>
                      <td className="p-3.5 font-mono text-[11px] text-slate-700">
                        {fdaNumbers.length
                          ? fdaNumbers.map((fdaNo) => <div key={fdaNo}>{fdaNo}</div>)
                          : '-'}
                      </td>
                      <td className="p-3.5 font-bold text-slate-900">{voucher.vendorName}</td>
                      <td className="p-3.5 text-slate-700">{voucher.paidTo || '-'}</td>
                      <td className="p-3.5 text-slate-700">
                        <div>{voucher.bankName || '-'}</div>
                        <div className="font-mono text-[11px] text-slate-500">{voucher.accountNumber || '-'}</div>
                      </td>
                      <td className="p-3.5 text-slate-700">{voucher.requestBy}</td>
                      <td className="p-3.5 text-right font-mono font-black text-slate-900">{money(voucher.totalPaidAmount)}</td>
                      <td className="p-3.5 text-slate-700">{voucher.reviewedBy || '-'}</td>
                      <td className="p-3.5">
                        {voucher.status === 'PAID' ? (
                          <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Dibayar</span>
                        ) : (
                          <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">Menunggu Pembayaran</span>
                        )}
                      </td>
                      <td className="p-3.5 text-center" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-2">
                          {mode === 'INPUT' && voucher.status === 'APPROVED' && (
                            <>
                              <button
                                type="button"
                                onClick={() => { setRejectingVoucherId(voucher.id); setRejectionReason(''); setError(''); }}
                                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-rose-700"
                              >
                                <X size={13} /> Tolak
                              </button>
                            </>
                          )}
                          {voucher.requestAttachmentDataUrl && (
                            <button
                              type="button"
                              title="Lihat lampiran Request Payment"
                              aria-label={`Lihat lampiran Request Payment ${voucher.requestNumber}`}
                              onClick={() => openRequestAttachment(voucher)}
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                            >
                              <Eye size={16} />
                            </button>
                          )}
                          {voucher.status === 'PAID' && (
                            <>
                              <button
                                type="button"
                                title={voucher.paymentProofDataUrl ? 'Lihat bukti transfer' : 'Bukti pembayaran belum diunggah'}
                                aria-label={`Lihat bukti transfer ${voucher.requestNumber}`}
                                onClick={() => openPaymentProof(voucher)}
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                              >
                                <Receipt size={16} />
                              </button>
                            </>
                          )}
                          <button type="button" title="Lihat Request Payment" aria-label={`Lihat Request Payment ${voucher.requestNumber}`} onClick={() => handlePrintVoucher(voucher)} className="rounded-lg p-1.5 text-slate-500 hover:bg-blue-50 hover:text-blue-700">
                            <Printer size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bg-slate-50/60">
                        <td />
                        <td colSpan={mode === 'HISTORY' ? 17 : 15} className="p-3.5">
                        <table className="w-full text-left text-[11px]">
                            <thead className="text-[10px] uppercase text-slate-500">
                              <tr>
                                <th className="p-2">No</th>
                                <th className="p-2">JOB Number</th>
                                {voucher.jobInfo === 'JOB_VESSEL' && <th className="p-2">FDA Number</th>}
                                <th className="p-2">Customer</th>
                                <th className="p-2">Item Service</th>
                                <th className="p-2 text-right">Amount</th>
                                <th className="p-2 text-right">Vat</th>
                                <th className="p-2 text-right">Total</th>
                                <th className="p-2 text-right">Potongan PPh</th>
                                <th className="p-2 text-right">Paid Amount</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {voucher.items.map((item, itemIndex) => (
                                <tr key={item.id}>
                                  <td className="p-2 font-mono text-slate-500">{itemIndex + 1}</td>
                                  <td className="p-2">{item.jobNumber}</td>
                                  {voucher.jobInfo === 'JOB_VESSEL' && (
                                    <td className="p-2 font-mono">
                                      {jobCalls.find((job) => job.jobId === item.jobNumber)?.fda?.fdaNo || '-'}
                                    </td>
                                  )}
                                  <td className="p-2">{item.customerName}</td>
                                  <td className="p-2">{item.itemService}</td>
                                  <td className="p-2 text-right font-mono">{money(item.amount, voucher.currency)}</td>
                                  <td className="p-2 text-right font-mono">{money(item.vatAmount, voucher.currency)}</td>
                                  <td className="p-2 text-right font-mono">{money(item.total, voucher.currency)}</td>
                                  <td className="p-2 text-right font-mono">{(getPaymentVoucherPphRate(item) > 0 || item.pphManual) && <span className="block text-[9px] text-rose-600">{getPaymentVoucherPphLabel(getPaymentVoucherPphRate(item), item.pphManual)}</span>}{money(item.pph23Amount, voucher.currency)}</td>
                                  <td className="p-2 text-right font-mono font-bold">{money(item.paidAmount, voucher.currency)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {vouchers.length === 0 && (
                <tr><td colSpan={mode === 'HISTORY' ? 17 : 16} className="p-6 text-center text-slate-400">Belum ada data pengajuan pembayaran.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-center gap-1">
        <button
          type="button"
          onClick={() => {
            setPage((value) => Math.max(1, value - 1));
            setExpandedId(null);
          }}
          disabled={currentPage === 1}
          className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Back
        </button>
        {Array.from({ length: pageGroupEnd - pageGroupStart + 1 }, (_, index) => pageGroupStart + index).map((pageNumber) => (
            <button
              key={pageNumber}
              type="button"
              onClick={() => {
                setPage(pageNumber);
                setExpandedId(null);
              }}
              aria-current={currentPage === pageNumber ? 'page' : undefined}
              className={`rounded border px-3 py-1.5 text-xs ${
                currentPage === pageNumber
                  ? 'border-emerald-500 bg-emerald-500/10 font-semibold text-emerald-300'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {pageNumber}
            </button>
          ))}
        <button
          type="button"
          onClick={() => {
            setPage((value) => Math.min(pageCount, value + 1));
            setExpandedId(null);
          }}
          disabled={currentPage === pageCount}
          className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </div>
  );
};
