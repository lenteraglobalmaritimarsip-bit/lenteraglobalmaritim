import React, { useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import { PaymentBatch, UserRole } from '../../types';
import { db } from '../../db/storage';
import { formatDateDisplay } from '../../utils/date';
import { getLatestApprovedPaymentBatchPrintCorrection } from '../../utils/paymentBatchPrint';

interface PaymentBatchCorrectionApprovalViewProps {
  paymentBatches: PaymentBatch[];
  reviewerUserId: string;
  reviewerRole: Extract<UserRole, 'MANAGER_OPS' | 'DIRECTOR'>;
}

export const PaymentBatchCorrectionApprovalView: React.FC<PaymentBatchCorrectionApprovalViewProps> = ({
  paymentBatches,
  reviewerUserId,
  reviewerRole,
}) => {
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [processingId, setProcessingId] = useState<string | null>(null);

  const requests = useMemo(
    () => paymentBatches.flatMap((batch) => (batch.correctionRequests || [])
      .filter((correction) => correction.status === 'PENDING'
        && correction.requiredApprovers.some((approver) =>
          approver.userId === reviewerUserId && approver.role === reviewerRole,
        ))
      .map((correction) => ({ batch, correction })))
      .sort((left, right) => right.correction.requestedAt.localeCompare(left.correction.requestedAt)),
    [paymentBatches, reviewerRole, reviewerUserId],
  );
  const pendingRequests = requests.filter(({ correction }) => correction.status === 'PENDING'
    && !correction.decisions.some((decision) => decision.userId === reviewerUserId));

  const review = async (batchId: string, correctionId: string, decision: 'APPROVED' | 'REJECTED') => {
    setError('');
    setProcessingId(correctionId);
    try {
      await db.reviewPaymentBatchCorrection(batchId, correctionId, decision, note);
      setRejectingId(null);
      setNote('');
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : 'Keputusan koreksi gagal disimpan.');
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
          {reviewerRole === 'DIRECTOR' ? 'Director Office' : 'Operations Manager'}
        </div>
        <h1 className="mt-1 text-xl font-black text-slate-900">Approval Error Correction</h1>
        <p className="mt-2 text-sm text-slate-600">
          Tinjau koreksi tanggal cetak dan/atau Bank Charge Payment Batch. Approval hanya dapat diberikan oleh Direktur yang dipilih Finance sebagai pejabat pembukuan batch tersebut. Perubahan Bank Charge memperbarui batch yang sama; voucher tetap PAID dan tidak dibuat pembayaran baru.
        </p>
        <div className="mt-3 text-xs font-semibold text-slate-500">Menunggu persetujuan Anda: {pendingRequests.length}</div>
      </section>

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      {requests.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Tidak ada permintaan koreksi yang menunggu keputusan.</div>
      ) : (
        <div className="space-y-4">
          {requests.map(({ batch, correction }) => {
            const myDecision = correction.decisions.find((decision) => decision.userId === reviewerUserId);
            const isPendingForMe = correction.status === 'PENDING' && !myDecision;
            const isRejecting = rejectingId === correction.id;
            const previousPrintDate = getLatestApprovedPaymentBatchPrintCorrection(batch)?.correctedPrintDate || batch.paymentDate;
            return (
              <article key={`${batch.id}-${correction.id}`} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                  <div>
                    <div className="font-mono text-sm font-black text-slate-900">{batch.batchNumber}</div>
                    <div className="mt-1 text-xs text-slate-500">{batch.branchName} · {batch.vendorName} · {formatDateDisplay(batch.paymentDate)}</div>
                  </div>
                  <span className={`w-fit rounded-full px-3 py-1 text-[10px] font-bold ${correction.status === 'PENDING' ? 'bg-amber-50 text-amber-800' : correction.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
                    {correction.status === 'PENDING' ? `Menunggu approval (${correction.decisions.length}/${correction.requiredApprovers.length})` : correction.status === 'APPROVED' ? 'Disetujui seluruh pejabat' : 'Ditolak'}
                  </span>
                </div>

                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  {correction.correctedPrintDate && <div><dt className="text-xs text-slate-500">Tanggal dokumen cetak</dt><dd className="mt-1 font-bold text-slate-900">{formatDateDisplay(correction.correctedPrintDate)}{correction.status === 'PENDING' && <span className="font-normal text-slate-500"> (saat ini {formatDateDisplay(previousPrintDate)})</span>}</dd></div>}
                  {correction.correctedBankCharge !== undefined && <div><dt className="text-xs text-slate-500">Bank Charge ({batch.currency})</dt><dd className="mt-1 font-bold text-slate-900">{new Intl.NumberFormat('en-US', { style: 'currency', currency: batch.currency, maximumFractionDigits: batch.currency === 'IDR' ? 0 : 2 }).format(correction.correctedBankCharge)} <span className="font-normal text-slate-500">(saat ini {new Intl.NumberFormat('en-US', { style: 'currency', currency: batch.currency, maximumFractionDigits: batch.currency === 'IDR' ? 0 : 2 }).format(batch.bankCharge || 0)})</span></dd></div>}
                  <div><dt className="text-xs text-slate-500">Nominal batch</dt><dd className="mt-1 font-bold text-slate-900">{new Intl.NumberFormat('en-US', { style: 'currency', currency: batch.currency, maximumFractionDigits: batch.currency === 'IDR' ? 0 : 2 }).format(batch.totalAmount)}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Alasan koreksi</dt><dd className="mt-1 whitespace-pre-wrap text-slate-800">{correction.reason}</dd></div>
                  <div><dt className="text-xs text-slate-500">Diajukan oleh</dt><dd className="mt-1 text-slate-800">{correction.requestedBy} · {formatDateDisplay(correction.requestedAt, true)}</dd></div>
                  <div><dt className="text-xs text-slate-500">Request dalam batch</dt><dd className="mt-1 text-slate-800">{batch.allocations.map((allocation) => allocation.requestNumber).join(', ')}</dd></div>
                </dl>

                <div className="mt-4 border-t border-slate-100 pt-3">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Pejabat pembukuan yang dipilih Finance</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {correction.requiredApprovers.map((approver) => {
                      const decision = correction.decisions.find((entry) => entry.userId === approver.userId);
                      return (
                        <span key={approver.userId} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${decision?.decision === 'APPROVED' ? 'bg-emerald-50 text-emerald-800' : decision?.decision === 'REJECTED' ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-600'}`}>
                          {approver.name}: {decision ? decision.decision === 'APPROVED' ? 'Disetujui' : `Ditolak${decision.note ? ` — ${decision.note}` : ''}` : 'Menunggu'}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {myDecision && <p className="mt-3 text-xs text-slate-600">Keputusan Anda: <strong>{myDecision.decision === 'APPROVED' ? 'Disetujui' : 'Ditolak'}</strong>{myDecision.note ? ` · ${myDecision.note}` : ''}</p>}

                {isPendingForMe && (
                  <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
                    {isRejecting && (
                      <input
                        autoFocus
                        maxLength={1000}
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        placeholder="Alasan penolakan (wajib)"
                        className="min-w-0 flex-1 rounded-lg border border-rose-200 px-3 py-2 text-xs sm:max-w-sm"
                      />
                    )}
                    {!isRejecting && (
                      <button
                        type="button"
                        disabled={processingId === correction.id}
                        onClick={() => { void review(batch.id, correction.id, 'APPROVED'); }}
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />Setujui
                      </button>
                    )}
                    {isRejecting ? (
                      <>
                        <button
                          type="button"
                          disabled={processingId === correction.id || !note.trim()}
                          onClick={() => { void review(batch.id, correction.id, 'REJECTED'); }}
                          className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                        >Kirim penolakan</button>
                        <button type="button" onClick={() => { setRejectingId(null); setNote(''); }} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">Batal</button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={processingId === correction.id}
                        onClick={() => { setRejectingId(correction.id); setNote(''); setError(''); }}
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" />Tolak
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
