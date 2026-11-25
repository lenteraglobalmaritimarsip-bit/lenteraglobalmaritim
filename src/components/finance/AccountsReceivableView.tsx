import React, { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Printer } from 'lucide-react';
import ExcelJS from 'exceljs';
import { AccountsReceivableEntry, BankAccount, ReceivableInvoiceOption, ReceivableInvoiceType, ReceivablePaymentType, ReceivableSubjectData } from '../../types';
import { createAccountsReceivableEntry, loadAccountsReceivableHistory, loadAccountsReceivableOptions, loadLatestUsdIdrRate } from '../../lib/api';
import { dataApi } from '../../lib/dataApi';
import { formatDateDisplay, todayISO } from '../../utils/date';
import { getPublicLogoUrl } from '../../utils/logo';
import { printHtmlDocument } from '../../utils/printHtmlInFrame';
import { DateInput } from '../shared/DateInput';
import { FormattedNumberInput } from '../shared/FormattedNumberInput';

interface AccountsReceivableViewProps {
  mode: 'INPUT' | 'HISTORY';
}

const formatAmount = (value: number, currency: 'IDR' | 'USD') => new Intl.NumberFormat(
  'en-US',
  { style: 'currency', currency, currencyDisplay: currency === 'IDR' ? 'narrowSymbol' : 'symbol', maximumFractionDigits: currency === 'IDR' ? 0 : 2 },
).format(value || 0);

const invoiceOptionKey = (option: ReceivableInvoiceOption) =>
  `${option.jobId}:${option.invoiceType}:${option.invoiceNo}`;
const MAX_RECEIVABLE_ATTACHMENT_SIZE = 1024 * 1024;
const escapeHtml = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const formatGroupedAmountInput = (value: string, maximumFractionDigits = 0) => {
  const ungrouped = value.replace(/,/g, '');
  const allowed = maximumFractionDigits > 0 ? ungrouped.replace(/[^\d.]/g, '') : ungrouped.replace(/\D/g, '');
  const decimalIndex = allowed.indexOf('.');
  const integerPart = decimalIndex >= 0 ? allowed.slice(0, decimalIndex) : allowed;
  const fractionPart = decimalIndex >= 0
    ? allowed.slice(decimalIndex + 1).replace(/\./g, '').slice(0, maximumFractionDigits)
    : '';
  const groupedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (maximumFractionDigits > 0 && decimalIndex >= 0) return `${groupedInteger || '0'}.${fractionPart}`;
  return groupedInteger;
};

interface ReceivableFormDraft {
  subjectData: ReceivableSubjectData;
  paymentType: ReceivablePaymentType;
  principalName: string;
  vesselName: string;
  selectedInvoiceKey: string;
  incomeDate: string;
  bankAccountId: string;
  remark: string;
  idrAmount: string;
  usdAmount: string;
  bankCharge?: string;
  usdIdrRateInput: string;
}

export const AccountsReceivableView: React.FC<AccountsReceivableViewProps> = ({ mode }) => {
  const [invoiceOptions, setInvoiceOptions] = useState<ReceivableInvoiceOption[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [entries, setEntries] = useState<AccountsReceivableEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isDraftLoaded, setIsDraftLoaded] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [subjectData, setSubjectData] = useState<ReceivableSubjectData>('PRINCIPAL');
  const [paymentType, setPaymentType] = useState<ReceivablePaymentType>('INVOICE');
  const [principalName, setPrincipalName] = useState('');
  const [vesselName, setVesselName] = useState('');
  const [selectedInvoiceKey, setSelectedInvoiceKey] = useState('');
  const [incomeDate, setIncomeDate] = useState(todayISO());
  const [bankAccountId, setBankAccountId] = useState('');
  const [remark, setRemark] = useState('');
  const [idrAmount, setIdrAmount] = useState('0');
  const [usdAmount, setUsdAmount] = useState('0');
  const [bankCharge, setBankCharge] = useState('0');
  const [latestUsdIdrRate, setLatestUsdIdrRate] = useState<number | null>(null);
  const [usdIdrRateInput, setUsdIdrRateInput] = useState('');
  const [rateUpdatedAt, setRateUpdatedAt] = useState('');
  const [isLoadingRate, setIsLoadingRate] = useState(false);
  const [rateError, setRateError] = useState('');
  const [attachment, setAttachment] = useState<{ name: string; dataUrl: string } | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [expandedEntryId, setExpandedEntryId] = useState<string | null>(null);

  const refreshUsdIdrRate = async () => {
    setIsLoadingRate(true);
    setRateError('');
    try {
      const result = await loadLatestUsdIdrRate();
      setLatestUsdIdrRate(result.rate);
      setUsdIdrRateInput(String(result.rate));
      setRateUpdatedAt(result.updatedAt);
    } catch (rateLoadError) {
      setRateError(rateLoadError instanceof Error ? rateLoadError.message : 'Kurs terbaru gagal dimuat.');
    } finally {
      setIsLoadingRate(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError('');
    setIsDraftLoaded(mode !== 'INPUT');
    const request = mode === 'INPUT'
      ? Promise.allSettled([
          loadAccountsReceivableOptions(),
          dataApi.getUserData<ReceivableFormDraft>('finance_receivable_draft'),
        ]).then(([optionsResult, draftResult]) => {
          if (cancelled) return;
          const loadErrors: string[] = [];
          if (optionsResult.status === 'fulfilled') {
            setInvoiceOptions(optionsResult.value.invoiceOptions);
            setBankAccounts(optionsResult.value.bankAccounts);
          } else {
            loadErrors.push(optionsResult.reason instanceof Error ? optionsResult.reason.message : 'Pilihan bank dan invoice gagal dimuat.');
          }
          if (draftResult.status === 'fulfilled') {
            const draft = draftResult.value;
            if (draft) {
              setSubjectData(draft.subjectData || 'PRINCIPAL');
              setPaymentType(draft.paymentType || 'INVOICE');
              setPrincipalName(draft.principalName || '');
              setVesselName(draft.vesselName || '');
              setSelectedInvoiceKey(draft.selectedInvoiceKey || '');
              setIncomeDate(draft.incomeDate || todayISO());
              setBankAccountId(draft.bankAccountId || '');
              setRemark(draft.remark || '');
              setIdrAmount(draft.idrAmount || '0');
              setUsdAmount(draft.usdAmount || '0');
              setBankCharge(draft.bankCharge || '0');
              setUsdIdrRateInput(draft.usdIdrRateInput || '');
              setMessage('Draft receivable dimuat. Lampirkan kembali foto bukti kas sebelum posting.');
            }
          } else {
            loadErrors.push(`Draft receivable tidak dapat dimuat: ${draftResult.reason instanceof Error ? draftResult.reason.message : 'terjadi kesalahan.'}`);
          }
          setError(loadErrors.join(' '));
          setIsDraftLoaded(true);
        })
      : loadAccountsReceivableHistory().then((history) => {
          if (!cancelled) setEntries(history);
        });
    void request
      .catch((loadError: unknown) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Accounts Receivable gagal dimuat.');
      })
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [mode]);

  useEffect(() => {
    if (mode === 'INPUT' && subjectData === 'OPERATIONAL') void refreshUsdIdrRate();
  }, [mode, subjectData]);

  const principals = useMemo(
    () => [...new Set<string>(invoiceOptions.map((option) => option.principalName))].sort((first, second) => first.localeCompare(second)),
    [invoiceOptions],
  );
  const vessels = useMemo(
    () => [...new Set<string>(invoiceOptions.filter((option) => option.principalName === principalName).map((option) => option.vesselName))]
      .sort((first, second) => first.localeCompare(second)),
    [invoiceOptions, principalName],
  );
  const filteredInvoices = useMemo(
    () => invoiceOptions.filter((option) => option.principalName === principalName && option.vesselName === vesselName),
    [invoiceOptions, principalName, vesselName],
  );
  const selectedInvoice = filteredInvoices.find((option) => invoiceOptionKey(option) === selectedInvoiceKey) || null;
  const effectivePaymentType = subjectData === 'PRINCIPAL' && selectedInvoice?.invoiceType === 'FPDA'
    ? 'ADVANCE_PAYMENT'
    : subjectData === 'PRINCIPAL' && selectedInvoice?.invoiceType === 'FDA'
      ? selectedInvoice.fdaApproved ? 'INVOICE' : 'ADVANCE_PAYMENT'
      : paymentType;
  const selectedBank = bankAccounts.find((account) => account.id === bankAccountId) || null;
  const isInvoiceRateLocked = subjectData === 'PRINCIPAL';
  const effectiveUsdIdrRate = subjectData === 'PRINCIPAL'
    ? Number(selectedInvoice?.exchangeRate) || 0
    : Number(usdIdrRateInput) || latestUsdIdrRate || 0;
  const usdEquivalentIDR = (Number(usdAmount.replace(/,/g, '')) || 0) * effectiveUsdIdrRate;
  const invalidDateRange = Boolean(startDate && endDate && startDate > endDate);
  const filteredEntries = useMemo(
    () => invalidDateRange ? [] : entries.filter((entry) =>
      (!startDate || entry.incomeDate >= startDate) && (!endDate || entry.incomeDate <= endDate),
    ),
    [entries, startDate, endDate, invalidDateRange],
  );

  const handleDownloadHistory = async () => {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('History Receivable');
    worksheet.addRow(['No', 'No. Penerimaan', 'Date Income', 'Subject Data', 'Principal', 'Vessel', 'Invoice Type', 'Invoice No', 'Remark', 'Bank', 'A/C Name', 'A/C Number', 'IDR Amount', 'USD Amount', 'Bank Charge', 'Photo Bukti Kas', 'Created By']);
    filteredEntries.forEach((entry, index) => worksheet.addRow([
      index + 1, entry.receiptNumber || '-', entry.incomeDate, entry.subjectData === 'OPERATIONAL' ? 'Operasional' : 'Principal',
      entry.subjectData === 'OPERATIONAL' ? '-' : entry.principalName || '-',
      entry.subjectData === 'OPERATIONAL' ? '-' : entry.vesselName || '-',
      entry.subjectData === 'OPERATIONAL' ? '-' : entry.invoiceType || '-',
      entry.subjectData === 'OPERATIONAL' ? '-' : entry.invoiceNo || '-',
      entry.remark, entry.bankName, entry.accountName, entry.accountNumber,
      entry.idrAmount, entry.usdAmount,
      entry.bankCharge ? formatAmount(entry.bankCharge, entry.bankChargeCurrency || 'IDR') : '-',
      entry.attachmentName, entry.createdBy,
    ]));
    worksheet.getRow(1).font = { bold: true };
    [9, 15].forEach((column) => { worksheet.getColumn(column).width = 32; });
    [13, 14].forEach((column) => { worksheet.getColumn(column).numFmt = '#,##0.00'; });
    worksheet.columns.forEach((column) => { if (!column.width) column.width = 18; });
    const buffer = await workbook.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `history-receivable-${startDate || 'awal'}-${endDate || 'akhir'}.xlsx`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintHistory = () => {
    const formatPrintAmount = (value: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value || 0);
    const totalIDR = filteredEntries.reduce((total, entry) => total + entry.idrAmount, 0);
    const totalUSD = filteredEntries.reduce((total, entry) => total + entry.usdAmount, 0);
    const rows = filteredEntries.map((entry) => {
      const principalEntry = entry.subjectData === 'PRINCIPAL';
      const invoice = principalEntry ? `${entry.invoiceType || ''} · ${entry.invoiceNo || '-'}` : '-';
      const bankCharge = entry.bankCharge
        ? formatAmount(entry.bankCharge, entry.bankChargeCurrency || 'IDR')
        : '-';
      return `<tr><td>${escapeHtml(formatDateDisplay(entry.incomeDate))}</td><td>${principalEntry ? 'Principal' : 'Operasional'}</td><td>${escapeHtml(principalEntry ? entry.principalName || '-' : '-')}</td><td>${escapeHtml(principalEntry ? entry.vesselName || '-' : '-')}</td><td>${escapeHtml(invoice)}</td><td>${escapeHtml(entry.remark)}</td><td>${escapeHtml(entry.bankName)}</td><td>${escapeHtml(`${entry.accountName} · ${entry.accountNumber}`)}</td><td class="amount">${escapeHtml(formatPrintAmount(entry.idrAmount))}</td><td class="amount">${escapeHtml(formatPrintAmount(entry.usdAmount))}</td><td class="amount">${escapeHtml(bankCharge)}</td></tr>`;
    }).join('');
    const range = startDate || endDate
      ? `${startDate ? formatDateDisplay(startDate) : 'Awal'} - ${endDate ? formatDateDisplay(endDate) : 'Akhir'}`
      : 'Semua Tanggal';
    const now = new Date();
    const printedOn = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const fileDateRange = `${startDate || 'awal'}-${endDate || 'akhir'}`;
    const printTitle = `Incoming Funds Transfers ${fileDateRange} - Dicetak ${printedOn}`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(printTitle)}</title><style>@page{size:A4 landscape;margin:10mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#1f2937;margin:0}.report-header{align-items:center;border-bottom:2px solid #158060;display:flex;gap:18px;justify-content:center;margin-bottom:14px;padding:0 0 12px;text-align:center}.report-logo{height:70px;object-fit:contain;width:90px}.report-heading h1{font-size:18px;margin:0 0 5px}.report-heading h2{font-size:13px;letter-spacing:.08em;margin:0 0 5px}.report-heading p{font-size:10px;color:#475569;margin:0}p.count{font-size:9px;color:#64748b;margin:0 0 10px}table{width:100%;border-collapse:collapse;font-size:7px}th{background:#eef3f9;text-align:left;padding:5px;border:1px solid #d5deea}th.amount,td.amount{text-align:right;white-space:nowrap}td{padding:5px;border:1px solid #dfe6ef;vertical-align:top;overflow-wrap:anywhere}tr:nth-child(even){background:#fafcff}tfoot td{background:#eef3f9;font-weight:700}@media print{thead{display:table-header-group}tr{break-inside:avoid}}</style></head><body><header class="report-header"><img class="report-logo" src="${getPublicLogoUrl()}" alt="Logo PT. Lentera Global Maritim"><div class="report-heading"><h1>PT. LENTERA GLOBAL MARITIM</h1><h2>INCOMING FUNDS TRANFERS</h2><p>Bulan Laporan: ${escapeHtml(range)}</p></div></header><p class="count">${filteredEntries.length} data</p><table><thead><tr><th>Date Income</th><th>Subject Data</th><th>Principal</th><th>Vessel</th><th>Invoice</th><th>Remark</th><th>Bank</th><th>A/C Account</th><th class="amount">IDR Amount</th><th class="amount">USD Amount</th><th class="amount">Bank Charge</th></tr></thead><tbody>${rows || '<tr><td colspan="11">Tidak ada data pada periode ini.</td></tr>'}</tbody><tfoot><tr><td colspan="8" style="text-align:right">TOTAL</td><td class="amount">${escapeHtml(formatPrintAmount(totalIDR))}</td><td class="amount">${escapeHtml(formatPrintAmount(totalUSD))}</td><td class="amount">-</td></tr></tfoot></table><script>window.onload=()=>{window.print();window.onafterprint=()=>window.close()}</script></body></html>`;
    printHtmlDocument(html, printTitle);
  };

  const resetForm = () => {
    setSubjectData('PRINCIPAL');
    setPrincipalName('');
    setVesselName('');
    setSelectedInvoiceKey('');
    setIncomeDate(todayISO());
    setBankAccountId('');
    setRemark('');
    setIdrAmount('0');
    setUsdAmount('0');
    setBankCharge('0');
    setAttachment(null);
    if (attachmentInputRef.current) attachmentInputRef.current.value = '';
  };

  const handleAttachmentChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setAttachment(null);
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) {
      setError('Bukti kas harus berupa file JPG, PNG, atau PDF.');
      event.target.value = '';
      return;
    }
    if (file.size > MAX_RECEIVABLE_ATTACHMENT_SIZE) {
      setError('Ukuran file bukti kas maksimal 1 MB.');
      event.target.value = '';
      return;
    }

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('Photo bukti kas tidak dapat dibaca.'));
        reader.onerror = () => reject(new Error('Gagal membaca photo bukti kas.'));
        reader.readAsDataURL(file);
      });
      setAttachment({ name: file.name, dataUrl });
      setError('');
    } catch (fileError) {
      setError(fileError instanceof Error ? fileError.message : 'Gagal membaca photo bukti kas.');
      event.target.value = '';
    }
  };

  const saveDraft = async () => {
    if (!isDraftLoaded) return;
    const draft: ReceivableFormDraft = {
      subjectData,
      paymentType,
      principalName,
      vesselName,
      selectedInvoiceKey,
      incomeDate,
      bankAccountId,
      remark,
      idrAmount,
      usdAmount,
      bankCharge,
      usdIdrRateInput,
    };
    setError('');
    setMessage('');
    try {
      await dataApi.saveUserData('finance_receivable_draft', draft);
      setMessage('Draft Receivable berhasil disimpan. Foto bukti kas harus dipilih kembali sebelum posting.');
    } catch (draftError) {
      setError(draftError instanceof Error ? draftError.message : 'Draft Receivable gagal disimpan.');
    }
  };

  const postReceivable = async () => {
    if (isSaving) return;
    setError('');
    setMessage('');
    const parsedIdr = Number(idrAmount.replace(/,/g, '') || 0);
    const parsedUsd = Number(usdAmount.replace(/,/g, '') || 0);
    const parsedBankCharge = Number(bankCharge.replace(/,/g, '') || 0);
    if ((subjectData === 'PRINCIPAL' && !selectedInvoice) || !selectedBank || !incomeDate || !remark.trim() || !attachment
      || !Number.isFinite(parsedIdr) || parsedIdr < 0
      || !Number.isFinite(parsedUsd) || parsedUsd < 0
      || !Number.isFinite(parsedBankCharge) || parsedBankCharge < 0
      || (parsedUsd > 0 && (!Number.isFinite(effectiveUsdIdrRate) || effectiveUsdIdrRate <= 0))
      || (parsedIdr <= 0 && parsedUsd <= 0)) {
      setError('Lengkapi tanggal, rekening, photo bukti kas, remark, kurs valid untuk pemasukan USD, dan isi salah satu amount IDR/USD dengan nilai di atas nol. Untuk Principal, pilih Principal, Vessel, dan Invoice.');
      return;
    }
    setIsSaving(true);
    try {
      const receiptNumber = await createAccountsReceivableEntry({
        subjectData,
        paymentType: effectivePaymentType,
        ...(subjectData === 'PRINCIPAL' && selectedInvoice ? {
          jobId: selectedInvoice.jobId,
          invoiceType: selectedInvoice.invoiceType,
          invoiceNo: selectedInvoice.invoiceNo,
        } : {}),
        incomeDate,
        bankAccountId: selectedBank.id,
        remark: remark.trim(),
        idrAmount: parsedIdr,
        usdAmount: parsedUsd,
        bankCharge: parsedBankCharge,
        exchangeRateUSDToIDR: effectiveUsdIdrRate,
        attachmentName: attachment.name,
        attachmentDataUrl: attachment.dataUrl,
      });
      resetForm();
      setMessage(`Penerimaan ${receiptNumber} berhasil disimpan.`);
      try {
        await dataApi.deleteUserData('finance_receivable_draft');
      } catch (draftCleanupError) {
        setError(`Penerimaan berhasil disimpan, tetapi draft belum terhapus: ${draftCleanupError instanceof Error ? draftCleanupError.message : 'gagal menghapus draft.'}`);
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Penerimaan gagal disimpan.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void postReceivable();
  };

  return (
    <div className="space-y-4">
      <header className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <div className="text-[10px] font-bold uppercase tracking-widest text-emerald-700">Finance · Accounts Receivable</div>
        <h1 className="mt-1 text-xl font-black text-slate-900">{mode === 'INPUT' ? 'Input Receivable' : 'History Receivable'}</h1>
      </header>

      {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">{error}</div>}
      {message && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700">{message}</div>}
      {isLoading ? (
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">Memuat data...</div>
      ) : mode === 'INPUT' ? (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-2 xl:grid-cols-3">
          <label className="text-xs font-semibold text-slate-600">Date Income *
            <DateInput required value={incomeDate} onChange={setIncomeDate} ariaLabel="date income" inputClassName="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900" />
          </label>
          <label className="text-xs font-semibold text-slate-600">Subject Data *
            <select required value={subjectData} onChange={(event) => {
              const nextSubjectData = event.target.value as ReceivableSubjectData;
              setSubjectData(nextSubjectData);
              if (nextSubjectData === 'OPERATIONAL') {
                setPrincipalName('');
                setVesselName('');
                setSelectedInvoiceKey('');
              }
            }} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900">
              <option value="OPERATIONAL">Operasional</option>
              <option value="PRINCIPAL">Principal</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Tujuan Penerimaan *
            {subjectData === 'PRINCIPAL' && selectedInvoice?.invoiceType === 'FPDA' ? (
              <div className="mt-1 flex h-10 items-center rounded-md border border-slate-300 bg-slate-50 px-3 text-sm font-bold text-slate-800">
                Advance Payment FPDA
              </div>
            ) : subjectData === 'PRINCIPAL' && selectedInvoice?.invoiceType === 'FDA' ? (
              <div className="mt-1 flex h-10 items-center rounded-md border border-slate-300 bg-slate-50 px-3 text-sm font-bold text-slate-800">
                {effectivePaymentType === 'ADVANCE_PAYMENT' ? 'Advance Payment (FDA belum disetujui)' : 'Pembayaran / Pelunasan Invoice (FDA disetujui)'}
              </div>
            ) : (
              <select required value={paymentType} onChange={(event) => setPaymentType(event.target.value as ReceivablePaymentType)} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900">
                <option value="ADVANCE_PAYMENT">Advance Payment</option>
                <option value="INVOICE">Pembayaran / Pelunasan Invoice</option>
              </select>
            )}
          </label>
          <label className="text-xs font-semibold text-slate-600">Principal {subjectData === 'PRINCIPAL' ? '*' : ''}
            <select required={subjectData === 'PRINCIPAL'} disabled={subjectData === 'OPERATIONAL'} value={principalName} onChange={(event) => { setPrincipalName(event.target.value); setVesselName(''); setSelectedInvoiceKey(''); }} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:bg-slate-100">
              <option value="">Pilih Principal</option>
              {principals.map((principal) => <option key={principal} value={principal}>{principal}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Vessel {subjectData === 'PRINCIPAL' ? '*' : ''}
            <select required={subjectData === 'PRINCIPAL'} disabled={subjectData === 'OPERATIONAL' || !principalName} value={vesselName} onChange={(event) => { setVesselName(event.target.value); setSelectedInvoiceKey(''); }} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:bg-slate-100">
              <option value="">Pilih Vessel</option>
              {vessels.map((vessel) => <option key={vessel} value={vessel}>{vessel}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Invoice {subjectData === 'PRINCIPAL' ? '*' : ''}
            <select required={subjectData === 'PRINCIPAL'} disabled={subjectData === 'OPERATIONAL' || !vesselName} value={selectedInvoiceKey} onChange={(event) => setSelectedInvoiceKey(event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:bg-slate-100">
              <option value="">Pilih FDA / FPDA</option>
              {filteredInvoices.map((option) => <option key={invoiceOptionKey(option)} value={invoiceOptionKey(option)}>{option.invoiceType} · {option.invoiceNo} · {option.jobId}</option>)}
            </select>
            {selectedInvoice && <span className="mt-1 block text-[11px] font-semibold text-slate-500">Kurs invoice terkunci: USD 1 = IDR {new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(selectedInvoice.exchangeRate)}</span>}
          </label>
          <label className="text-xs font-semibold text-slate-600">Bank *
            <select required value={bankAccountId} onChange={(event) => setBankAccountId(event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900">
              <option value="">Pilih Bank</option>
              {bankAccounts.map((account) => <option key={account.id} value={account.id}>{account.bankName}{account.branch ? ` · ${account.branch}` : ''}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">A/C Account
            <input readOnly value={selectedBank ? `${selectedBank.accountName} · ${selectedBank.accountNumber}` : ''} placeholder="Otomatis dari pilihan Bank" className="mt-1 h-10 w-full rounded-md border border-slate-200 bg-slate-50 px-3 text-sm text-slate-600" />
          </label>
          <label className="text-xs font-semibold text-slate-600">IDR Amount
            <input type="text" inputMode="numeric" value={idrAmount} onChange={(event) => setIdrAmount(formatGroupedAmountInput(event.target.value))} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900" />
          </label>
          <label className="text-xs font-semibold text-slate-600">USD Amount
            <input type="text" inputMode="decimal" value={usdAmount} onChange={(event) => setUsdAmount(formatGroupedAmountInput(event.target.value, 2))} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900" />
          </label>
          <label className="text-xs font-semibold text-slate-600">Bank Charge {selectedBank ? `(${selectedBank.currency || 'IDR'})` : ''}
            <input
              type="text"
              inputMode={selectedBank?.currency === 'USD' ? 'decimal' : 'numeric'}
              value={bankCharge}
              onChange={(event) => setBankCharge(formatGroupedAmountInput(event.target.value, selectedBank?.currency === 'USD' ? 2 : 0))}
              disabled={!selectedBank}
              className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:bg-slate-100"
            />
            <span className="mt-1 block text-[10px] font-normal text-slate-500">
              Untuk Principal, ditambahkan ke nilai invoice/advance; IDR/USD Amount tetap dana aktual yang masuk ke rekening.
            </span>
          </label>
          <div className="text-xs font-semibold text-slate-600">
            <label htmlFor="receivable-usd-idr-rate">{isInvoiceRateLocked ? 'Kurs FDA/FPDA USD/IDR' : 'Kurs Harian USD/IDR'}</label>
            <div className="mt-1 flex gap-2">
              <FormattedNumberInput id="receivable-usd-idr-rate" min="1" maximumFractionDigits={4} value={isInvoiceRateLocked ? (selectedInvoice ? String(selectedInvoice.exchangeRate) : '') : usdIdrRateInput} onValueChange={setUsdIdrRateInput} disabled={isInvoiceRateLocked} placeholder={isInvoiceRateLocked ? 'Pilih invoice FDA/FPDA' : ''} className="h-10 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500" />
              {!isInvoiceRateLocked && <button type="button" onClick={() => void refreshUsdIdrRate()} disabled={isLoadingRate} title="Muat kurs terbaru" aria-label="Muat kurs USD/IDR terbaru" className="h-10 rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{isLoadingRate ? 'Memuat...' : 'Refresh'}</button>}
            </div>
            <span className="mt-1 block text-[10px] font-normal text-slate-500">{isInvoiceRateLocked ? (selectedInvoice ? 'Mengacu pada kurs saat invoice diterbitkan' : 'Pilih invoice FDA/FPDA terlebih dahulu') : rateUpdatedAt ? `Diperbarui: ${rateUpdatedAt}` : latestUsdIdrRate ? 'Kurs harian siap' : 'Kurs harian belum tersedia'}</span>
            {rateError && <span role="alert" className="mt-1 block text-[10px] text-rose-600">{rateError}</span>}
            {Number(usdAmount.replace(/,/g, '')) > 0 && effectiveUsdIdrRate > 0 && <span className="mt-1 block text-[10px] font-bold text-emerald-700">USD {new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(usdAmount.replace(/,/g, '')))} ≈ IDR {new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(usdEquivalentIDR)}</span>}
          </div>
          <label className="text-xs font-semibold text-slate-600">Photo Bukti Kas *
            <input ref={attachmentInputRef} type="file" required accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" onChange={(event) => void handleAttachmentChange(event)} className="mt-1 block w-full text-sm text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-2 file:text-xs file:font-semibold" />
            <span className="mt-1 block text-[11px] font-normal text-slate-500">Format JPG, PNG, atau PDF · Maksimal 1 MB</span>
            {attachment && <span className="mt-1 block truncate text-[11px] text-slate-500">{attachment.name}</span>}
          </label>
          <label className="text-xs font-semibold text-slate-600 md:col-span-2 xl:col-span-3">Remark *
            <textarea required rows={3} value={remark} onChange={(event) => setRemark(event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
          </label>
          <div className="flex justify-end md:col-span-2 xl:col-span-3">
            <button type="submit" disabled={isSaving} className="rounded-md bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">
              {isSaving ? 'Menyimpan...' : 'Simpan Penerimaan'}
            </button>
          </div>
        </form>
      ) : (
        <>
        <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">START
              <DateInput value={startDate} max={endDate || undefined} onChange={setStartDate} ariaLabel="tanggal awal" inputClassName="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs font-semibold normal-case text-slate-700" />
            </label>
            <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">END
              <DateInput value={endDate} min={startDate || undefined} onChange={setEndDate} ariaLabel="tanggal akhir" inputClassName="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs font-semibold normal-case text-slate-700" />
            </label>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => void handleDownloadHistory()} disabled={!filteredEntries.length || invalidDateRange} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"><Download size={14} /> Download Excel</button>
            <button type="button" onClick={handlePrintHistory} disabled={invalidDateRange} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Printer size={14} /> Cetak / PDF</button>
          </div>
          {invalidDateRange && <p role="alert" className="w-full text-xs font-semibold text-rose-600">START harus sebelum atau sama dengan END.</p>}
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[1400px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase text-slate-500">
              <tr>
                <th className="p-3">No. Penerimaan</th><th className="p-3">Date Income</th><th className="p-3">Subject Data</th><th className="p-3">Principal</th><th className="p-3">Vessel</th><th className="p-3">Invoice</th><th className="p-3">Remark</th><th className="p-3">Bank</th><th className="p-3">A/C Account</th><th className="p-3 text-right">IDR Amount</th><th className="p-3 text-right">USD Amount</th><th className="p-3 text-right">Bank Charge</th><th className="p-3">Photo Bukti Kas</th><th className="p-3"><span className="sr-only">Rincian</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredEntries.length === 0 ? <tr><td colSpan={14} className="p-8 text-center text-slate-500">Belum ada data receivable pada periode ini.</td></tr> : filteredEntries.map((entry) => (
                <React.Fragment key={entry.id}>
                <tr className="hover:bg-slate-50">
                  <td className="p-3 whitespace-nowrap font-mono font-semibold text-emerald-800">{entry.receiptNumber || '-'}</td>
                  <td className="p-3 text-slate-700">{formatDateDisplay(entry.incomeDate)}</td>
                  <td className="p-3 text-slate-700">{entry.subjectData === 'OPERATIONAL' ? 'Operasional' : 'Principal'}</td>
                  <td className="p-3 font-semibold text-slate-900">{entry.subjectData === 'OPERATIONAL' ? '-' : entry.principalName || '-'}</td>
                  <td className="p-3 text-slate-700">{entry.subjectData === 'OPERATIONAL' ? '-' : entry.vesselName || '-'}</td>
                  <td className="p-3 font-mono text-slate-700">{entry.subjectData === 'OPERATIONAL' ? '-' : `${entry.invoiceType || ''} · ${entry.invoiceNo || '-'}`}</td>
                  <td className="max-w-[280px] p-3 text-slate-700">{entry.remark}</td>
                  <td className="p-3 text-slate-700">{entry.bankName}</td>
                  <td className="p-3 font-mono text-slate-700">{entry.accountName} · {entry.accountNumber}</td>
                  <td className="p-3 text-right font-mono text-slate-900">{entry.idrAmount > 0 ? formatAmount(entry.idrAmount, 'IDR') : '-'}</td>
                  <td className="p-3 text-right font-mono text-slate-900">{entry.usdAmount > 0 ? formatAmount(entry.usdAmount, 'USD') : '-'}</td>
                  <td className="p-3 text-right font-mono text-slate-900">{entry.bankCharge ? formatAmount(entry.bankCharge, entry.bankChargeCurrency || 'IDR') : '-'}</td>
                  <td className="p-3"><a href={`/api/receivables.php?action=attachment&id=${encodeURIComponent(entry.id)}`} download={entry.attachmentName} className="font-semibold text-emerald-700 hover:underline">Lihat Foto</a></td>
                  <td className="p-3 text-right">
                    <button type="button" onClick={() => setExpandedEntryId((current) => current === entry.id ? null : entry.id)} aria-expanded={expandedEntryId === entry.id} aria-label={`${expandedEntryId === entry.id ? 'Tutup' : 'Buka'} rincian penerimaan ${entry.receiptNumber || entry.id}`} title="Rincian transaksi" className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50">
                      {expandedEntryId === entry.id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>
                  </td>
                </tr>
                {expandedEntryId === entry.id && (
                  <tr className="bg-slate-50">
                    <td colSpan={14} className="px-4 py-4">
                      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <div><div className="text-[10px] font-bold uppercase text-slate-500">No. Penerimaan / Jurnal</div><div className="mt-1 font-mono text-xs font-semibold text-slate-800">{entry.receiptNumber || '-'} / {entry.journalNumber || 'Belum dijurnal'}</div></div>
                        <div><div className="text-[10px] font-bold uppercase text-slate-500">Subject / Tujuan</div><div className="mt-1 text-xs text-slate-800">{entry.subjectData === 'OPERATIONAL' ? 'Operasional' : 'Principal'} · {entry.paymentType === 'ADVANCE_PAYMENT' ? 'Advance Payment' : 'Invoice'}</div></div>
                        <div><div className="text-[10px] font-bold uppercase text-slate-500">Principal / Vessel</div><div className="mt-1 text-xs text-slate-800">{entry.principalName || '-'} / {entry.vesselName || '-'}</div></div>
                        <div><div className="text-[10px] font-bold uppercase text-slate-500">Invoice</div><div className="mt-1 text-xs text-slate-800">{entry.invoiceType || '-'} · {entry.invoiceNo || '-'}</div></div>
                        <div><div className="text-[10px] font-bold uppercase text-slate-500">Rekening</div><div className="mt-1 text-xs text-slate-800">{entry.bankName} · {entry.accountName} · {entry.accountNumber}</div></div>
                        <div><div className="text-[10px] font-bold uppercase text-slate-500">Dana masuk</div><div className="mt-1 text-xs text-slate-800">{formatAmount(entry.idrAmount, 'IDR')} · {formatAmount(entry.usdAmount, 'USD')}</div></div>
                        <div><div className="text-[10px] font-bold uppercase text-slate-500">Bank Charge</div><div className="mt-1 text-xs text-slate-800">{entry.bankCharge ? formatAmount(entry.bankCharge, entry.bankChargeCurrency || 'IDR') : '-'}</div></div>
                        <div><div className="text-[10px] font-bold uppercase text-slate-500">Kurs USD/IDR</div><div className="mt-1 text-xs text-slate-800">{entry.exchangeRateUSDToIDR > 0 ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(entry.exchangeRateUSDToIDR) : '-'}</div></div>
                        <div className="sm:col-span-2 xl:col-span-4"><div className="text-[10px] font-bold uppercase text-slate-500">Remark</div><div className="mt-1 whitespace-pre-wrap text-xs text-slate-800">{entry.remark || '-'}</div></div>
                        <div className="sm:col-span-2 xl:col-span-4"><div className="text-[10px] font-bold uppercase text-slate-500">Dibuat oleh</div><div className="mt-1 text-xs text-slate-800">{entry.createdBy || '-'} · {entry.createdAt || '-'}</div></div>
                      </div>
                    </td>
                  </tr>
                )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
};
