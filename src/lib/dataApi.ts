import { AuditLog, DatabaseState, NewsItem, PaymentVoucher } from '../types';
import { apiAuth } from './api';

export type AppUserDataKey = 'voucher_draft' | 'finance_payment_draft' | 'finance_receivable_draft' | 'notification_reads';

const withStateRequestTimeout = async <T>(
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMessage: string,
): Promise<T> => {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 60_000);
  try {
    return await request(controller.signal);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(timeoutMessage);
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
};

export const dataApi = {
  async saveMasterData(input: {
    entity: 'user' | 'customer' | 'vessel' | 'zone' | 'fix_tariff' | 'expense' | 'vendor_partner' | 'bank_account' | 'cash_adjustment' | 'chart_account';
    action: 'CREATE' | 'UPDATE' | 'DELETE' | 'CREATE_BULK';
    revision: string;
    recordId?: string;
    record?: Record<string, unknown>;
    records?: Record<string, unknown>[];
  }): Promise<{ revision: string }> {
    const response = await fetch('/api/master_data.php', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': apiAuth.getCsrfToken(),
      },
      body: JSON.stringify(input),
    });
    const payload = await response.json().catch(() => ({})) as { error?: string; revision?: string };
    if (!response.ok) throw new Error(payload.error || `Master data save failed (${response.status})`);
    if (!payload.revision) throw new Error('Master data save response did not include a revision');
    return { revision: payload.revision };
  },
  async saveMasterPort(input: {
    action: 'CREATE' | 'UPDATE' | 'DELETE';
    revision: string;
    portId?: string;
    port?: Record<string, unknown>;
  }): Promise<{ revision: string; port?: Record<string, unknown> }> {
    const response = await fetch('/api/master_port.php', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': apiAuth.getCsrfToken(),
      },
      body: JSON.stringify(input),
    });
    const payload = await response.json().catch(() => ({})) as {
      error?: string;
      revision?: string;
      port?: Record<string, unknown>;
    };
    if (!response.ok) throw new Error(payload.error || `Port save failed (${response.status})`);
    if (!payload.revision) throw new Error('Port save response did not include a revision');
    return { revision: payload.revision, port: payload.port };
  },
  async loadNews(manage = false): Promise<NewsItem[]> {
    const response = await fetch(`/api/news.php${manage ? '?manage=1' : ''}`, {
      cache: 'no-store',
      credentials: 'include',
    });
    const payload = await response.json() as { items?: NewsItem[]; error?: string };
    if (!response.ok) throw new Error(payload.error || `News request failed (${response.status})`);
    if (!Array.isArray(payload.items)) throw new Error('News response is invalid');
    return payload.items;
  },
  async saveNews(item: Omit<NewsItem, 'createdAt' | 'updatedAt'>): Promise<void> {
    const response = await fetch('/api/news.php', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': apiAuth.getCsrfToken(),
      },
      body: JSON.stringify(item),
    });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(payload.error || `News save failed (${response.status})`);
  },
  async deleteNews(id: string): Promise<void> {
    const response = await fetch(`/api/news.php?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: { 'X-CSRF-Token': apiAuth.getCsrfToken() },
    });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(payload.error || `News deletion failed (${response.status})`);
  },
  async load(revision = ''): Promise<{ state: DatabaseState | null; initialized: boolean; revision: string; notModified?: boolean }> {
    return withStateRequestTimeout(async (signal) => {
      const response = await fetch('/api/state.php', {
        credentials: 'include',
        signal,
        headers: revision ? { 'X-App-Revision': revision } : undefined,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || `State request failed (${response.status})`);
      return payload as { state: DatabaseState | null; initialized: boolean; revision: string; notModified?: boolean };
    }, 'Memuat database XAMPP melewati batas 60 detik. Periksa koneksi/server lalu coba lagi.');
  },
  async save(state: DatabaseState, revision: string): Promise<{ revision: string; journalNumbers: Record<string, string> }> {
    return withStateRequestTimeout(async (signal) => {
      const response = await fetch('/api/state.php', {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': apiAuth.getCsrfToken(),
        },
        body: JSON.stringify({ state, revision }),
        signal,
      });
      const payload = await response.json().catch(() => ({})) as { error?: string; details?: string; revision?: string; journalNumbers?: Record<string, string> };
      if (!response.ok) throw new Error([payload.error, payload.details].filter(Boolean).join(': ') || `State save failed (${response.status})`);
      if (!payload.revision) throw new Error('State save response did not include a revision');
      return { revision: payload.revision, journalNumbers: payload.journalNumbers || {} };
    }, 'Penyimpanan database XAMPP melewati batas 60 detik. Periksa koneksi/server dan muat ulang data sebelum mencoba lagi; perubahan mungkin sudah tersimpan.');
  },
  async savePaymentVoucher(input: {
    action: 'CREATE' | 'UPDATE';
    id: string;
    revision: string;
    voucher: Partial<PaymentVoucher>;
  }): Promise<{
    revision: string;
    voucher: Partial<PaymentVoucher>;
    auditLog: AuditLog | null;
  }> {
    return withStateRequestTimeout(async (signal) => {
      const response = await fetch('/api/payment_voucher.php', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': apiAuth.getCsrfToken(),
        },
        body: JSON.stringify(input),
        signal,
      });
      const payload = await response.json().catch(() => ({})) as {
        error?: string;
        revision?: string;
        voucher?: Partial<PaymentVoucher>;
        auditLog?: AuditLog | null;
      };
      if (!response.ok) throw new Error(payload.error || `Payment Voucher save failed (${response.status})`);
      if (!payload.revision || !payload.voucher) throw new Error('Payment Voucher response is invalid');
      return {
        revision: payload.revision,
        voucher: payload.voucher,
        auditLog: payload.auditLog || null,
      };
    }, 'Penyimpanan Request Payment melewati batas 60 detik. Muat ulang dan periksa History sebelum mencoba lagi.');
  },
  async reviewPaymentVoucher(input: {
    voucherId: string;
    decision: 'APPROVED' | 'REJECTED';
    note: string;
  }): Promise<void> {
    return withStateRequestTimeout(async (signal) => {
      const response = await fetch('/api/payment_voucher_review.php', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': apiAuth.getCsrfToken(),
        },
        body: JSON.stringify(input),
        signal,
      });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error || `Voucher review failed (${response.status})`);
    }, 'Persetujuan voucher melewati batas 60 detik. Muat ulang halaman dan periksa status voucher sebelum mencoba lagi.');
  },
  async reviewJobApproval(input: {
    jobId: string;
    decision: 'APPROVED' | 'REJECTED';
    notes: string;
  }): Promise<{ revision: string; approvedBy: string; approvedAt: string }> {
    return withStateRequestTimeout(async (signal) => {
      const response = await fetch('/api/manager_approval.php', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': apiAuth.getCsrfToken(),
        },
        body: JSON.stringify(input),
        signal,
      });
      const payload = await response.json().catch(() => ({})) as {
        error?: string;
        details?: string;
        revision?: string;
        approvedBy?: string;
        approvedAt?: string;
      };
      if (!response.ok) {
        if (response.status === 401) {
          window.dispatchEvent(new CustomEvent('lgm:session-expired'));
        }
        throw new Error(
          [payload.error, payload.details].filter(Boolean).join(': ')
          || `Job approval failed (${response.status})`,
        );
      }
      if (!payload.revision) throw new Error('Job approval response did not include revision');
      return {
        revision: payload.revision,
        approvedBy: payload.approvedBy || '',
        approvedAt: payload.approvedAt || '',
      };
    }, 'Persetujuan Job melewati batas 60 detik. Muat ulang dan periksa status Job sebelum mencoba lagi.');
  },
  async reviewFdaApproval(input: {
    jobId: string;
    decision: 'APPROVED' | 'REJECTED';
    notes: string;
  }): Promise<{ revision: string; approvedBy: string; approvedAt: string }> {
    return withStateRequestTimeout(async (signal) => {
      const response = await fetch('/api/manager_approval.php', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': apiAuth.getCsrfToken(),
        },
        body: JSON.stringify({ ...input, document: 'FDA' }),
        signal,
      });
      const payload = await response.json().catch(() => ({})) as {
        error?: string;
        details?: string;
        revision?: string;
        approvedBy?: string;
        approvedAt?: string;
      };
      if (!response.ok) {
        if (response.status === 401) {
          window.dispatchEvent(new CustomEvent('lgm:session-expired'));
        }
        throw new Error(
          [payload.error, payload.details].filter(Boolean).join(': ')
          || `FDA approval failed (${response.status})`,
        );
      }
      if (!payload.revision) throw new Error('FDA approval response did not include revision');
      return {
        revision: payload.revision,
        approvedBy: payload.approvedBy || '',
        approvedAt: payload.approvedAt || '',
      };
    }, 'Persetujuan FDA melewati batas 60 detik. Muat ulang dan periksa status FDA sebelum mencoba lagi.');
  },
  async getUserData<T>(key: AppUserDataKey): Promise<T | null> {
    const response = await fetch(`/api/user_data.php?key=${encodeURIComponent(key)}`, { credentials: 'include' });
    const payload = await response.json() as { value: T | null; error?: string };
    if (!response.ok) throw new Error(payload.error || `User data request failed (${response.status})`);
    return payload.value;
  },
  async saveUserData<T>(key: AppUserDataKey, value: T): Promise<void> {
    const response = await fetch('/api/user_data.php', {
      method: 'PUT',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': apiAuth.getCsrfToken(),
      },
      body: JSON.stringify({ key, value }),
    });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(payload.error || `User data save failed (${response.status})`);
  },
  async deleteUserData(key: AppUserDataKey): Promise<void> {
    const response = await fetch(`/api/user_data.php?key=${encodeURIComponent(key)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: { 'X-CSRF-Token': apiAuth.getCsrfToken() },
    });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(payload.error || `User data deletion failed (${response.status})`);
  },
};
