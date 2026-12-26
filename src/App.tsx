import React, { lazy, Suspense, useState, useEffect } from 'react';
import { db } from './db/storage';
import { DatabaseState, UserRole, ActiveTab, JobCall, PaymentVoucher, User } from './types';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { AuthAccount } from './auth';
import { LoginView } from './components/auth/LoginView';
import { apiAuth } from './lib/api';
import { androidNative, isAndroidApp } from './lib/androidNative';
import { getBranchByValue } from './branches';
import { mutationLoadingEnd, mutationLoadingStart } from './lib/loading';

const ActiveVesselCallsView = lazy(() => import('./components/vessel/ActiveVesselCallsView').then((module) => ({ default: module.ActiveVesselCallsView })));
const AdminMasterDataView = lazy(() => import('./components/admin/AdminMasterDataView').then((module) => ({ default: module.AdminMasterDataView })));
const AdminDashboardView = lazy(() => import('./components/admin/AdminDashboardView').then((module) => ({ default: module.AdminDashboardView })));
const AdminNewsView = lazy(() => import('./components/admin/AdminNewsView').then((module) => ({ default: module.AdminNewsView })));
const SalesDashboardView = lazy(() => import('./components/sales/SalesDashboardView').then((module) => ({ default: module.SalesDashboardView })));
const InquiriesView = lazy(() => import('./components/sales/InquiriesView').then((module) => ({ default: module.InquiriesView })));
const QuotesListView = lazy(() => import('./components/sales/QuotesListView').then((module) => ({ default: module.QuotesListView })));
const QuotesEPDAView = lazy(() => import('./components/sales/QuotesEPDAView').then((module) => ({ default: module.QuotesEPDAView })));
const CrewPDAView = lazy(() => import('./components/sales/CrewPDAView').then((module) => ({ default: module.CrewPDAView })));
const JobsEntryView = lazy(() => import('./components/sales/JobsEntryView').then((module) => ({ default: module.JobsEntryView })));
const ManagerOpsView = lazy(() => import('./components/manager/ManagerOpsView').then((module) => ({ default: module.ManagerOpsView })));
const ManagementVesselView = lazy(() => import('./components/manager/ManagementVesselView').then((module) => ({ default: module.ManagementVesselView })));
const JobInvoiceMonitoringView = lazy(() => import('./components/manager/JobInvoiceMonitoringView').then((module) => ({ default: module.JobInvoiceMonitoringView })));
const FDAView = lazy(() => import('./components/fda/FDAView').then((module) => ({ default: module.FDAView })));
const PaymentVoucherView = lazy(() => import('./components/fda/PaymentVoucherView').then((module) => ({ default: module.PaymentVoucherView })));
const VoucherApprovalView = lazy(() => import('./components/manager/VoucherApprovalView').then((module) => ({ default: module.VoucherApprovalView })));
const PaymentBatchCorrectionApprovalView = lazy(() => import('./components/manager/PaymentBatchCorrectionApprovalView').then((module) => ({ default: module.PaymentBatchCorrectionApprovalView })));
const VoucherHistoryView = lazy(() => import('./components/fda/VoucherHistoryView').then((module) => ({ default: module.VoucherHistoryView })));
const EditVoucherView = lazy(() => import('./components/fda/EditVoucherView').then((module) => ({ default: module.EditVoucherView })));
const FinanceView = lazy(() => import('./components/finance/FinanceView').then((module) => ({ default: module.FinanceView })));
const AccountsReceivableView = lazy(() => import('./components/finance/AccountsReceivableView').then((module) => ({ default: module.AccountsReceivableView })));
const AccountsPayableView = lazy(() => import('./components/finance/AccountsPayableView').then((module) => ({ default: module.AccountsPayableView })));
const PaymentBatchView = lazy(() => import('./components/finance/PaymentBatchView').then((module) => ({ default: module.PaymentBatchView })));
const FinancialHistoryView = lazy(() => import('./components/finance/FinancialHistoryView').then((module) => ({ default: module.FinancialHistoryView })));
const FinanceRecapView = lazy(() => import('./components/finance/FinanceRecapView').then((module) => ({ default: module.FinanceRecapView })));
const CashBalanceView = lazy(() => import('./components/finance/CashBalanceView').then((module) => ({ default: module.CashBalanceView })));
const AccountingWorkspace = lazy(() => import('./components/accounting/AccountingWorkspace').then((module) => ({ default: module.AccountingWorkspace })));
const AccountingAssetsView = lazy(() => import('./components/accounting/AccountingAssetsView').then((module) => ({ default: module.AccountingAssetsView })));
const AccountingPostedJournalReport = lazy(() => import('./components/accounting/AccountingPostedJournalReport').then((module) => ({ default: module.AccountingPostedJournalReport })));
const AccountingFinanceHistory = lazy(() => import('./components/accounting/AccountingFinanceHistory').then((module) => ({ default: module.AccountingFinanceHistory })));
const AccountingBalanceSheetView = lazy(() => import('./components/accounting/AccountingFinancialReports').then((module) => ({ default: module.AccountingBalanceSheetView })));
const AccountingProfitDetailView = lazy(() => import('./components/accounting/AccountingFinancialReports').then((module) => ({ default: module.AccountingProfitDetailView })));
const AccountingProfitLossView = lazy(() => import('./components/accounting/AccountingFinancialReports').then((module) => ({ default: module.AccountingProfitLossView })));
const AccountingDashboard = lazy(() => import('./components/accounting/AccountingDashboard').then((module) => ({ default: module.AccountingDashboard })));
const DirectorActivityLogView = lazy(() => import('./components/director/DirectorActivityLogView').then((module) => ({ default: module.DirectorActivityLogView })));

const syncCurrentUserFromMaster = (account: AuthAccount | null): AuthAccount | null => {
  if (!account) return null;
  if (apiAuth.enabled) return {
    ...account,
    branch: account.branch || '',
    branchId: account.branchId || getBranchByValue(account.branch)?.id,
  };

  const dbUser = db.getState().users.find((user) => user.id === account.id || user.username === account.username || user.name === account.name);

  if (!dbUser) return account;

  const merged: AuthAccount = {
    ...account,
    ...(dbUser || {}),
    username: dbUser.username || account.username,
    branch: dbUser.branch || account.branch || 'Head Office',
    branchId: dbUser.branchId || getBranchByValue(dbUser.branch || account.branch)?.id,
    role: dbUser.role || account.role || 'ADMIN',
    department: dbUser.department || account.department,
    position: dbUser.position || account.position,
    status: dbUser.status || account.status,
  };

  return merged;
};

const getDefaultTabForRole = (role: UserRole): ActiveTab => {
  switch (role) {
    case 'FINANCE':
      return 'FINANCE_DASHBOARD';
    case 'ACCOUNTING':
      return 'ACCOUNTING_DASHBOARD';
    case 'DIRECTOR':
      return 'DIRECTOR_DASHBOARD';
    case 'ADMIN':
    case 'SALES':
    case 'MANAGER_OPS':
    case 'FDA':
    default:
      return 'DASHBOARD';
  }
};

let resetJobsPromise: Promise<void> | null = null;
let authRestorePromise: Promise<AuthAccount | null> | null = null;

const branchKey = (branch?: string) => (branch || '').trim().toLocaleLowerCase();

export default function App() {
  const [data, setData] = useState<DatabaseState>(db.getState());
  const [currentRole, setCurrentRole] = useState<UserRole>('ADMIN');
  const [authReady, setAuthReady] = useState(!apiAuth.enabled);
  const [databaseReady, setDatabaseReady] = useState(false);
  const [databaseError, setDatabaseError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthAccount | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('DASHBOARD');
  const [viewSessionKey, setViewSessionKey] = useState(0);
  const [selectedJobId, setSelectedJobId] = useState<string>(
    data.jobCalls[0]?.jobId || ''
  );
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loginToast, setLoginToast] = useState<string | null>(null);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [mutationLoading, setMutationLoading] = useState(false);

  useEffect(() => {
    let activeMutations = 0;
    let hideTimer = 0;

    const handleStart = () => {
      window.clearTimeout(hideTimer);
      activeMutations += 1;
      setMutationLoading(true);
    };
    const handleEnd = () => {
      activeMutations = Math.max(0, activeMutations - 1);
      if (activeMutations === 0) {
        hideTimer = window.setTimeout(() => setMutationLoading(false), 180);
      }
    };

    window.addEventListener('lgm:mutation-loading-start', handleStart);
    window.addEventListener('lgm:mutation-loading-end', handleEnd);

    const originalFetch = window.fetch.bind(window);
    const trackedFetch: typeof window.fetch = async (input, init) => {
      const method = String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        return originalFetch(input, init);
      }
      mutationLoadingStart();
      try {
        return await originalFetch(input, init);
      } finally {
        mutationLoadingEnd();
      }
    };
    window.fetch = trackedFetch;

    return () => {
      window.fetch = originalFetch;
      window.clearTimeout(hideTimer);
      window.removeEventListener('lgm:mutation-loading-start', handleStart);
      window.removeEventListener('lgm:mutation-loading-end', handleEnd);
    };
  }, []);

  useEffect(() => { const fn = () => setShowProfileModal(true); window.addEventListener('lgm:open-profile', fn); return () => window.removeEventListener('lgm:open-profile', fn); }, []);

  useEffect(() => {
    if (!isAndroidApp()) return;
    const pendingDownloads = new WeakSet<HTMLAnchorElement>();
    const originalAnchorClick = HTMLAnchorElement.prototype.click;
    const saveGeneratedFile = (link: HTMLAnchorElement): boolean => {
      const href = link.href;
      if (!link.hasAttribute('download') || (!href.startsWith('blob:') && !href.startsWith('data:'))) return false;
      if (pendingDownloads.has(link)) return true;
      pendingDownloads.add(link);
      void fetch(href)
        .then((response) => {
          if (!response.ok) throw new Error(`File gagal dimuat (HTTP ${response.status}).`);
          return response.blob();
        })
        .then(async (blob) => {
          const reader = new FileReader();
          const contentBase64 = await new Promise<string>((resolve, reject) => {
            reader.onload = () => {
              const result = String(reader.result || '');
              const separator = result.indexOf(',');
              if (separator < 0) reject(new Error('File hasil unduhan tidak valid.'));
              else resolve(result.slice(separator + 1));
            };
            reader.onerror = () => reject(new Error('File hasil unduhan gagal dibaca.'));
            reader.readAsDataURL(blob);
          });
          await androidNative.downloadBase64(
            link.download || 'unduhan',
            blob.type || 'application/octet-stream',
            contentBase64,
          );
        })
        .catch((downloadError) => {
          console.error('Android file download failed:', downloadError);
          setSaveToast(downloadError instanceof Error ? downloadError.message : 'Unduhan gagal disimpan.');
          window.setTimeout(() => setSaveToast(null), 8000);
        })
        .finally(() => pendingDownloads.delete(link));
      return true;
    };
    const patchedAnchorClick = function (this: HTMLAnchorElement) {
      if (saveGeneratedFile(this)) return;
      originalAnchorClick.call(this);
    };
    HTMLAnchorElement.prototype.click = patchedAnchorClick;

    const handleNativeFileAction = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>('a[href]');
      if (!link) return;
      if (saveGeneratedFile(link)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const href = link.href;
      let isSameOriginPdf = false;
      try {
        const url = new URL(href, window.location.href);
        isSameOriginPdf = url.origin === window.location.origin
          && /\.pdf$/i.test(url.pathname)
          && link.target === '_blank';
      } catch {
        return;
      }
      if (!isSameOriginPdf) return;
      event.preventDefault();
      event.stopPropagation();
      void fetch(href, { credentials: 'same-origin' })
        .then((response) => {
          if (!response.ok) throw new Error(`File gagal dimuat (HTTP ${response.status}).`);
          return response.blob();
        })
        .then(async (blob) => {
          const reader = new FileReader();
          const contentBase64 = await new Promise<string>((resolve, reject) => {
            reader.onload = () => {
              const result = String(reader.result || '');
              const separator = result.indexOf(',');
              if (separator < 0) reject(new Error('File hasil unduhan tidak valid.'));
              else resolve(result.slice(separator + 1));
            };
            reader.onerror = () => reject(new Error('File hasil unduhan gagal dibaca.'));
            reader.readAsDataURL(blob);
          });
          const pathFileName = new URL(href, window.location.href).pathname.split('/').pop() || 'unduhan.pdf';
          const fileName = link.download || decodeURIComponent(pathFileName);
          await androidNative.openPdf(fileName, contentBase64);
        })
        .catch((downloadError) => {
          console.error('Android file action failed:', downloadError);
          setSaveToast(downloadError instanceof Error ? downloadError.message : 'Unduhan gagal disimpan.');
          window.setTimeout(() => setSaveToast(null), 8000);
        });
    };
    document.addEventListener('click', handleNativeFileAction, true);
    return () => {
      document.removeEventListener('click', handleNativeFileAction, true);
      if (HTMLAnchorElement.prototype.click === patchedAnchorClick) {
        HTMLAnchorElement.prototype.click = originalAnchorClick;
      }
    };
  }, []);

  useEffect(() => {
    const closeMobileNav = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileNavOpen(false);
    };
    document.addEventListener('keydown', closeMobileNav);
    return () => document.removeEventListener('keydown', closeMobileNav);
  }, []);

  useEffect(() => {
    if (!databaseReady || !loginToast) return;
    const timeout = window.setTimeout(() => setLoginToast(null), 2600);
    return () => window.clearTimeout(timeout);
  }, [databaseReady, loginToast]);

  useEffect(() => {
    const stopEnterNavigation = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable = !!target && (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target.isContentEditable
      );
      const isEnter = event.key === 'Enter' || event.key === 'NumpadEnter';

      if (isEnter && isEditable) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    document.addEventListener('keydown', stopEnterNavigation, true);
    document.addEventListener('keypress', stopEnterNavigation, true);
    return () => {
      document.removeEventListener('keydown', stopEnterNavigation, true);
      document.removeEventListener('keypress', stopEnterNavigation, true);
    };
  }, []);

  const notifySaved = (returnToTab?: ActiveTab) => {
    if (returnToTab) setActiveTab(returnToTab);
    setSaveToast('Perubahan data berhasil disimpan');
    window.setTimeout(() => setSaveToast(null), 2600);
  };

  const handleLogin = (account: AuthAccount) => {
    const freshAccount = syncCurrentUserFromMaster(account);
    if (!freshAccount) return;
    setCurrentUser(freshAccount);
    setCurrentRole(freshAccount.role);
    setViewSessionKey((key) => key + 1);
    db.setActor({ id: freshAccount.id, name: freshAccount.name, role: freshAccount.role, branch: freshAccount.branch, branchId: freshAccount.branchId });
    db.setRole(freshAccount.role);
    setLoginToast(`Selamat datang, ${freshAccount.name}!`);
    setActiveTab(getDefaultTabForRole(freshAccount.role));
  };

  const handleProfile = () => {
    window.dispatchEvent(new CustomEvent('lgm:open-profile'));
  };

  const handleChangePassword = async (oldPassword: string, newPassword: string) => {
    if (!currentUser) return;
    await apiAuth.changePassword(oldPassword, newPassword);
  };

  const handleLogout = async () => {
    if (apiAuth.enabled) {
      try {
        await apiAuth.logout();
      } catch (error) {
        console.error('API logout failed:', error);
      }
    }
    setCurrentUser(null);
    setLoginToast(null);
  };

  useEffect(() => {
    if (!apiAuth.enabled) return;
    let cancelled = false;
    authRestorePromise ??= apiAuth.restoreSession();
    void authRestorePromise
      .then((account) => {
        if (cancelled) return;
        if (account) {
          const freshAccount = syncCurrentUserFromMaster(account);
          setCurrentUser(freshAccount);
          setCurrentRole(freshAccount.role);
          db.setActor({ id: freshAccount.id, name: freshAccount.name, role: freshAccount.role, branch: freshAccount.branch, branchId: freshAccount.branchId });
          setActiveTab(getDefaultTabForRole(freshAccount.role));
        }
      })
      .catch((error) => console.error('API session restore failed:', error))
      .finally(() => { if (!cancelled) setAuthReady(true); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!apiAuth.enabled || !currentUser) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void db.refreshRemote().catch((error) => console.error('API refresh failed:', error));
    };
    const intervalId = window.setInterval(refresh, 120_000);
    return () => window.clearInterval(intervalId);
  }, [currentUser]);

  useEffect(() => {
    const handleApiSaveError = (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      setSaveToast(`Database gagal menyimpan perubahan: ${message}`);
      window.setTimeout(() => setSaveToast(null), 15000);
    };
    window.addEventListener('lgm:api-save-error', handleApiSaveError);
    return () => window.removeEventListener('lgm:api-save-error', handleApiSaveError);
  }, []);

  useEffect(() => {
    const handleSessionExpired = () => {
      setCurrentUser(null);
      setCurrentRole('ADMIN');
      setActiveTab('DASHBOARD');
      setViewSessionKey((key) => key + 1);
    };
    window.addEventListener('lgm:session-expired', handleSessionExpired);
    return () => window.removeEventListener('lgm:session-expired', handleSessionExpired);
  }, []);

  // Subscribe to reactive database changes
  useEffect(() => {
    if (apiAuth.enabled && !currentUser) {
      setDatabaseReady(false);
      return;
    }
    setDatabaseReady(false);
    setDatabaseError(null);
    if (currentUser) db.setActor({ id: currentUser.id, name: currentUser.name, role: currentUser.role, branch: currentUser.branch, branchId: currentUser.branchId });
    let unsubscribe = () => {};
    void (async () => {
      try {
        const resetJobs = new URLSearchParams(window.location.search).get('resetJobs') === '1';
        if (resetJobs && currentUser?.role === 'ADMIN' && !resetJobsPromise) {
          window.history.replaceState({}, document.title, window.location.pathname);
          resetJobsPromise = (async () => {
            await db.hydrate();
            await db.clearAllJobs();
          })();
        }
        await resetJobsPromise;
        await db.hydrate();
        setData({ ...db.getState() });
        setDatabaseReady(true);
        setDatabaseError(null);
      } catch (error) {
        console.error('Local database hydrate failed:', error);
        setDatabaseReady(false);
        if (apiAuth.enabled) {
          const message = error instanceof Error ? error.message : 'Database initialization failed';
          setDatabaseError(message);
          setSaveToast(`Database gagal memuat/menyimpan data: ${message}`);
          window.setTimeout(() => setSaveToast(null), 10000);
        }
      }
    })();
    unsubscribe = db.subscribe((newState) => {
      setData({ ...newState });
    });
    return () => unsubscribe();
  }, [currentUser]);

  // When changing role, adapt active tab to sensible default for that role
  const handleRoleChange = (newRole: UserRole) => {
    setCurrentRole(newRole);
    const matchingUser = db.getState().users.find((user) => user.role === newRole);
    if (matchingUser) {
      const refreshed = syncCurrentUserFromMaster({ ...matchingUser, username: matchingUser.username || '' });
      setCurrentUser(refreshed);
      if (refreshed) db.setActor({ id: refreshed.id, name: refreshed.name, role: refreshed.role, branch: refreshed.branch, branchId: refreshed.branchId });
    }
    setActiveTab(getDefaultTabForRole(newRole));
  };

  const currentBranchKey = branchKey(currentUser?.branch);
  const currentBranchId = currentUser?.branchId || data.branches.find((branch) => branchKey(branch.code) === currentBranchKey)?.id;
  const isJktFinanceBypass = currentUser?.role === 'FINANCE' && (
    currentBranchKey === 'jkt'
    || branchKey(data.branches.find((branch) => branch.id === currentBranchId)?.code) === 'jkt'
  );
  const jobBranch = (job: JobCall) => job.inquiry?.createdByBranch
    || data.users.find((user) => user.id === job.inquiry?.createdByUserId)?.branch
    || '';
  const branchJobCalls = data.jobCalls.filter((job) =>
    currentBranchId && job.inquiry?.createdByBranchId
      ? job.inquiry.createdByBranchId === currentBranchId
      : branchKey(jobBranch(job)) === currentBranchKey,
  );
  const roleVisibleJobCalls = currentUser?.role === 'SALES'
    ? branchJobCalls
    : currentUser?.role === 'FDA'
      ? branchJobCalls.filter((job) => job.managerApproval?.status === 'APPROVED')
      : currentUser?.role === 'MANAGER_OPS'
        ? branchJobCalls
        : currentUser?.role === 'FINANCE'
          ? (isJktFinanceBypass ? data.jobCalls : branchJobCalls)
          : data.jobCalls;
  const vendorPaymentJobCalls = currentUser?.role === 'FINANCE' ? branchJobCalls : roleVisibleJobCalls;
  const branchPaymentVouchers = (data.paymentVouchers || []).filter((voucher) => {
    const voucherBranch = voucher.branchName || data.users.find((user) => user.id === voucher.requestByUserId)?.branch;
    return currentBranchId && voucher.branchId
      ? voucher.branchId === currentBranchId
      : branchKey(voucherBranch) === currentBranchKey;
  });
  const financeBatchVouchers = isJktFinanceBypass ? (data.paymentVouchers || []) : branchPaymentVouchers;
  const financePaymentBatches = (data.paymentBatches || []).filter((batch) =>
    (currentBranchId && batch.branchId
      ? batch.branchId === currentBranchId
      : branchKey(batch.branchName) === currentBranchKey)
    || batch.allocations.some((allocation) => currentBranchId && allocation.branchId
      ? allocation.branchId === currentBranchId
      : branchKey(allocation.branchName) === currentBranchKey),
  );
  const financeVoucherApprovers = data.users.filter((user: User) =>
    user.status === 'ACTIVE' && (
      user.role === 'DIRECTOR' ||
      (user.role === 'MANAGER_OPS' && (
        currentBranchId && user.branchId
          ? user.branchId === currentBranchId
          : branchKey(user.branch) === currentBranchKey
      ))
    ),
  );
  const activeDirectorUsers = data.users.filter((user) => user.role === 'DIRECTOR' && user.status === 'ACTIVE');
  const branchBankAccounts = (data.bankAccounts || []).filter((account) => {
    return currentBranchId && account.branchId
      ? account.branchId === currentBranchId
      : branchKey(account.branchName) === currentBranchKey;
  });

  const currentJob: JobCall =
    roleVisibleJobCalls.find((j) => j.jobId === selectedJobId) ||
    roleVisibleJobCalls[0] ||
    ({} as JobCall);
  const currentUserPaymentVouchers = (data.paymentVouchers || []).filter((voucher: PaymentVoucher) =>
    voucher.requestByUserId
      ? voucher.requestByUserId === currentUser?.id
      : voucher.requestBy.trim().toLocaleLowerCase() === currentUser?.name.trim().toLocaleLowerCase(),
  );

  if (!authReady) return <div className="lgm-splash"><div className="lgm-splash-inner"><div className="lgm-spinner" /><span>Memeriksa sesi...</span></div></div>;
  if (!currentUser) return <LoginView onLogin={handleLogin} />;
  if (!databaseReady) return <div className="lgm-splash"><div className="lgm-splash-inner">{!databaseError && <div className="lgm-spinner" />}{databaseError ? <div role="alert" className="lgm-splash-error">Database MariaDB/Hostinger gagal dimuat: {databaseError}</div> : <span>Memuat database aplikasi...</span>}</div></div>;

  return (
    <div className="maritim-app flex flex-col font-sans">
      {mutationLoading && (
        <div
          role="status"
          aria-live="polite"
          aria-label="Memproses data"
          className="pointer-events-none fixed left-1/2 top-1/2 z-[100] -translate-x-1/2 -translate-y-1/2"
        >
          <div className="flex min-w-[210px] items-center gap-3 rounded-2xl border border-slate-200/80 bg-white/90 px-5 py-4 text-sm font-bold text-slate-700 shadow-xl backdrop-blur-md">
            <span className="lgm-spinner h-5 w-5 shrink-0" />
            <span>Memproses data...</span>
          </div>
        </div>
      )}
      {loginToast && (
        <div role="status" className="fixed right-5 top-5 z-50 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 shadow-lg shadow-emerald-900/10">
          {loginToast}
        </div>
      )}

      {saveToast && (
        <div role="status" className="fixed right-5 top-20 z-50 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-700 shadow-lg shadow-blue-900/10">
          {saveToast}
        </div>
      )}

      {/* Top Main Navigation Header */}
      <Header
        currentRole={currentRole}
        selectedJobId={currentRole === 'FDA' ? currentJob.jobId || '' : selectedJobId}
        onJobSelect={setSelectedJobId}
        jobCalls={roleVisibleJobCalls}
        paymentVouchers={branchPaymentVouchers}
        currentUser={currentUser}
        onLogout={handleLogout}
        onProfile={handleProfile}
        onChangePassword={handleChangePassword}
        onNavigate={setActiveTab}
        onMenuToggle={() => setMobileNavOpen((isOpen) => !isOpen)}
      />

      {/* Main Workspace Layout */}
      <div className="maritim-layout">
        {/* Role-adaptive Sidebar */}
        {mobileNavOpen && (
          <button
            type="button"
            className="maritim-mobile-nav-overlay"
            aria-label="Tutup menu navigasi"
            onClick={() => setMobileNavOpen(false)}
          />
        )}
        <Sidebar
          currentRole={currentRole}
          activeTab={activeTab}
          onSelectTab={(tab) => {
            setActiveTab(tab);
            setMobileNavOpen(false);
          }}
          selectedJobId={selectedJobId}
          mobileOpen={mobileNavOpen}
        />

        {/* Content Area */}
        <main className="maritim-main">
          <div
            className={`maritim-content${currentRole === 'MANAGER_OPS' || currentRole === 'DIRECTOR' ? ' manager-director-workspace' : ''}${currentRole === 'FINANCE' ? ' finance-workspace' : ''}${currentRole === 'FDA' ? ' fda-workspace' : ''}`}
            key={viewSessionKey}
          >
            <Suspense fallback={<div className="lgm-splash-inner"><div className="lgm-spinner" /><span>Memuat modul...</span></div>}>
            {/* 1. ADMIN DASHBOARD */}
            {currentRole === 'ADMIN' && activeTab === 'DASHBOARD' && (
              <AdminDashboardView data={data} onNavigate={setActiveTab} />
            )}

            {currentRole === 'ADMIN' && activeTab === 'NEWS' && (
              <AdminNewsView onSaved={() => notifySaved('NEWS')} />
            )}

            {/* 1. ADMIN MASTER DATA VIEWS */}
            {currentRole === 'ADMIN' && (activeTab === 'USERS' ||
              activeTab === 'CUSTOMERS' ||
              activeTab === 'VESSELS' ||
              activeTab === 'PORTS' ||
              activeTab === 'FIX_TARIFF' ||
              activeTab === 'EXPENSES_ITEM' ||
              activeTab === 'VENDOR_PARTNERS' ||
              activeTab === 'BANK_ACCOUNT' ||
              activeTab === 'CHART_OF_ACCOUNTS' ||
              activeTab === 'CASH_BALANCE_ADJUSTMENTS') && (
              <AdminMasterDataView
                initialTab={activeTab}
                branches={data.branches}
                users={data.users}
                customers={data.customers}
                vessels={data.vessels}
                ports={data.ports}
                zones={data.zones}
                fixTariffs={data.fixTariffs}
                expensesItems={data.expensesItems}
                vendorPartners={data.vendorPartners || []}
                bankAccounts={data.bankAccounts || []}
                cashBalanceAdjustments={data.cashBalanceAdjustments || []}
                onDataSaved={() => {
                  const latest = db.getState();
                  setData({
                    ...latest,
                    users: [...latest.users],
                    customers: [...latest.customers],
                    vessels: [...latest.vessels],
                    ports: [...latest.ports],
                    zones: [...latest.zones],
                    fixTariffs: [...latest.fixTariffs],
                    expensesItems: [...latest.expensesItems],
                    vendorPartners: [...(latest.vendorPartners || [])],
                    bankAccounts: [...(latest.bankAccounts || [])],
                    cashBalanceAdjustments: [...(latest.cashBalanceAdjustments || [])],
                  });
                  notifySaved(activeTab);
                }}
              />
            )}

            {/* 2. SALES / OPERATOR VIEWS */}
            {currentRole === 'SALES' && activeTab === 'DASHBOARD' && (
              <SalesDashboardView
                jobCalls={roleVisibleJobCalls}
                onNavigate={setActiveTab}
                onSelectJob={setSelectedJobId}
              />
            )}

            {currentRole === 'SALES' && activeTab === 'INQUIRIES' && (
              <InquiriesView
                jobCalls={roleVisibleJobCalls}
                vessels={data.vessels}
                ports={data.ports}
                customers={data.customers}
                users={data.users}
                currentUser={currentUser}
                onSelectJob={setSelectedJobId}
                onNavigateToQuotes={() => setActiveTab('QUOTES_EPDA_DETAIL')}
                onOpenPDA={() => setActiveTab('PDA_CREW_DETAIL')}
                onDataSaved={notifySaved}
              />
            )}

            {currentRole === 'SALES' && activeTab === 'QUOTES_EPDA' && (
              <QuotesListView
                jobCalls={roleVisibleJobCalls}
                vessels={data.vessels}
                onSelectJob={setSelectedJobId}
                onOpenEPDA={() => setActiveTab('QUOTES_EPDA_DETAIL')}
                onOpenPDA={() => setActiveTab('PDA_CREW_DETAIL')}
                enablePagination
                showStatusColumn
                showEtdColumn
                showPdaButton
                pdaReferenceSource="EPDA"
              />
            )}

            {currentRole === 'SALES' && activeTab === 'QUOTES_EPDA_DETAIL' && (
              <QuotesEPDAView
                job={currentJob}
                vessels={data.vessels}
                onSelectJob={setSelectedJobId}
                allJobs={roleVisibleJobCalls}
                users={data.users}
                customers={data.customers}
                fixTariffs={data.fixTariffs}
                expensesItems={data.expensesItems}
                onDataSaved={notifySaved}
              />
            )}

            {currentRole === 'SALES' && activeTab === 'PDA_CREW_DETAIL' && (
              <CrewPDAView
                job={currentJob}
                vessels={data.vessels}
                users={data.users}
                customers={data.customers}
                onBack={() => setActiveTab('QUOTES_EPDA')}
              />
            )}

            {currentRole === 'SALES' && activeTab === 'JOBS_ENTRY' && (
              <JobsEntryView
                jobCalls={roleVisibleJobCalls}
                onSelectJob={setSelectedJobId}
                onNavigate={setActiveTab}
              />
            )}

            {currentRole === 'FDA' && activeTab === 'FDA_INQUIRIES' && (
              <InquiriesView
                jobCalls={roleVisibleJobCalls}
                vessels={data.vessels}
                ports={data.ports}
                customers={data.customers}
                users={data.users}
                currentUser={currentUser}
                onSelectJob={setSelectedJobId}
                onNavigateToQuotes={() => setActiveTab('FDA_AMOUNT')}
                onOpenFPDA={() => setActiveTab('FDA_PDA_DETAIL')}
                onDataSaved={notifySaved}
                showFdaStatusColumn
              />
            )}

            {currentRole === 'FDA' && activeTab === 'FDA_QUOTES_EPDA' && (
              <QuotesListView
                jobCalls={roleVisibleJobCalls}
                vessels={data.vessels}
                onSelectJob={setSelectedJobId}
                onOpenEPDA={() => setActiveTab('FDA_AMOUNT')}
                onOpenPDA={() => setActiveTab('FDA_PDA_DETAIL')}
                title="Created FDA"
                description="Pembuatan Final Disbursement Account."
                moduleLabel="FDA Operator"
                actionLabel="Buat FDA"
                enablePagination
                showStatusColumn
                statusColumnType="fda"
                showPdaButton
                pdaActionLabel="Buat FPDA"
                pdaReferenceSource="FDA"
              />
            )}

            {currentRole === 'FDA' && activeTab === 'FDA_PDA_DETAIL' && roleVisibleJobCalls.length > 0 && (
              <CrewPDAView
                job={currentJob}
                vessels={data.vessels}
                users={data.users}
                customers={data.customers}
                pdaType="FDA"
                onBack={() => setActiveTab('FDA_QUOTES_EPDA')}
              />
            )}

            {currentRole === 'FDA' && activeTab === 'FDA_CREATE_VOUCHER' && (
              <PaymentVoucherView
                jobCalls={roleVisibleJobCalls}
                vendorPartners={data.vendorPartners || []}
                requestBy={currentUser?.name || ''}
                requestByUserId={currentUser?.id}
                jobVesselOnly
              />
            )}

            {currentRole === 'FDA' && activeTab === 'FDA_EDIT_VOUCHER' && (
              <EditVoucherView
                jobCalls={roleVisibleJobCalls}
                vendorPartners={data.vendorPartners || []}
                paymentVouchers={currentUserPaymentVouchers}
                requestBy={currentUser?.name || ''}
              />
            )}

            {currentRole === 'FDA' && activeTab === 'FDA_PAYMENT_HISTORY' && (
              <VoucherHistoryView
                paymentVouchers={currentUserPaymentVouchers}
                jobCalls={roleVisibleJobCalls}
                showVesselColumn
              />
            )}

            {currentRole === 'FDA' && activeTab === 'FDA_JOB_INVOICE_MONITORING' && (
              <JobInvoiceMonitoringView jobCalls={roleVisibleJobCalls} audience="FDA" />
            )}

            {currentRole === 'MANAGER_OPS' && activeTab === 'MANAGER_VOUCHER_APPROVAL' && (
              <VoucherApprovalView
                paymentVouchers={branchPaymentVouchers}
                reviewer={currentUser?.name || ''}
                reviewerUserId={currentUser?.id || ''}
                reviewerRole="MANAGER_OPS"
              />
            )}

            {currentRole === 'MANAGER_OPS' && activeTab === 'PAYMENT_BATCH_CORRECTION_APPROVAL' && (
              <PaymentBatchCorrectionApprovalView
                paymentBatches={data.paymentBatches || []}
                reviewerUserId={currentUser?.id || ''}
                reviewerRole="MANAGER_OPS"
              />
            )}

            {currentRole === 'MANAGER_OPS' && activeTab === 'MANAGEMENT_VESSEL' && (
              <ManagementVesselView
                jobCalls={data.jobCalls}
                users={data.users}
                paymentVouchers={data.paymentVouchers || []}
              />
            )}

            {currentRole === 'MANAGER_OPS' && activeTab === 'MANAGER_JOB_INVOICE_MONITORING' && (
              <JobInvoiceMonitoringView jobCalls={data.jobCalls} audience="MANAGER_OPS" />
            )}

            {/* 3. MANAGER OPS VIEWS */}
            {currentRole === 'MANAGER_OPS' &&
              (activeTab === 'DASHBOARD' ||
                activeTab === 'QUOTES_VIEW' ||
                activeTab === 'APPROVAL') && (
                <ManagerOpsView
                  initialTab={
                    activeTab === 'DASHBOARD'
                      ? 'DASHBOARD'
                      : activeTab === 'QUOTES_VIEW'
                      ? 'QUOTES_VIEW'
                      : 'APPROVAL'
                  }
                  jobCalls={roleVisibleJobCalls}
                  approverName={currentUser.name}
                  vessels={data.vessels}
                  users={data.users}
                  customers={data.customers}
                  fixTariffs={data.fixTariffs}
                  expensesItems={data.expensesItems}
                  onSelectJob={setSelectedJobId}
                  onNavigate={setActiveTab}
                />
              )}

            {/* 4. FDA VIEWS */}
            {currentRole === 'FDA' && roleVisibleJobCalls.length > 0 &&
              (activeTab === 'DASHBOARD' ||
                activeTab === 'FDA_JOB_ID' ||
                activeTab === 'FDA_AMOUNT' ||
                activeTab === 'CREW_CHANGE' ||
                activeTab === 'QUOTES_VIEW' ||
                activeTab === 'APPROVAL') && (
                <FDAView
                  initialTab={
                    activeTab === 'DASHBOARD'
                      ? 'DASHBOARD'
                      : activeTab === 'FDA_JOB_ID'
                      ? 'JOB_ID'
                      : activeTab === 'FDA_AMOUNT'
                      ? 'FDA_AMOUNT'
                      : activeTab === 'CREW_CHANGE'
                      ? 'CREW_CHANGE'
                      : activeTab === 'QUOTES_VIEW'
                      ? 'QUOTES_VIEW'
                      : 'APPROVAL'
                  }
                  jobCalls={roleVisibleJobCalls}
                  vessels={data.vessels}
                  users={data.users}
                  customers={data.customers}
                  activeJob={currentJob}
                  activeUserBranch={currentUser?.branch}
                  onSelectJob={setSelectedJobId}
                  fixTariffs={data.fixTariffs}
                  expensesItems={data.expensesItems}
                  onNavigate={setActiveTab}
                />
              )}

            {currentRole === 'FDA' && roleVisibleJobCalls.length === 0 && activeTab !== 'FDA_JOB_INVOICE_MONITORING' && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm font-semibold text-slate-600">
                Belum ada Job/Vessel Call yang disetujui Manager Ops. Job akan muncul di menu FDA setelah approval.
              </div>
            )}

            {currentRole === 'ACCOUNTING' && (
              <div className="accounting-role-content">
                {activeTab === 'ACCOUNTING_DASHBOARD' && <AccountingDashboard onNavigate={setActiveTab} />}
                {activeTab === 'ACCOUNTING_WORKSPACE' && <AccountingWorkspace paymentBatches={data.paymentBatches || []} paymentVouchers={data.paymentVouchers || []} />}
                {activeTab === 'ACCOUNTING_ASSETS' && <AccountingAssetsView />}
                {activeTab === 'ACCOUNTING_POSTED_JOURNAL_REPORT' && <AccountingPostedJournalReport />}
                {activeTab === 'ACCOUNTING_FINANCE_HISTORY' && (
                  <AccountingFinanceHistory
                    branches={data.branches.filter((branch) => branch.isActive)}
                    jobCalls={data.jobCalls}
                    paymentVouchers={data.paymentVouchers || []}
                    bankAccounts={data.bankAccounts || []}
                  />
                )}
                {activeTab === 'ACCOUNTING_BALANCE_SHEET' && <AccountingBalanceSheetView />}
                {activeTab === 'ACCOUNTING_PROFIT_LOSS' && <AccountingProfitLossView />}
                {activeTab === 'ACCOUNTING_PROFIT_DETAIL' && <AccountingProfitDetailView />}
              </div>
            )}

            {currentRole === 'DIRECTOR' && activeTab === 'DIRECTOR_DASHBOARD' && (
              <AccountingDashboard audience="DIRECTOR" onNavigate={(tab) => {
                const directorTabs: Partial<Record<ActiveTab, ActiveTab>> = {
                  ACCOUNTING_PROFIT_LOSS: 'DIRECTOR_PROFIT_LOSS',
                  ACCOUNTING_BALANCE_SHEET: 'DIRECTOR_BALANCE_SHEET',
                  ACCOUNTING_ASSETS: 'DIRECTOR_ASSETS',
                };
                setActiveTab(directorTabs[tab] || 'DIRECTOR_DASHBOARD');
              }} />
            )}

            {currentRole === 'DIRECTOR' && activeTab === 'DIRECTOR_ASSETS' && (
              <AccountingAssetsView readOnly />
            )}

            {currentRole === 'DIRECTOR' && activeTab === 'DIRECTOR_BALANCE_SHEET' && <AccountingBalanceSheetView />}

            {currentRole === 'DIRECTOR' && activeTab === 'DIRECTOR_PROFIT_LOSS' && <AccountingProfitLossView />}

            {currentRole === 'DIRECTOR' && activeTab === 'DIRECTOR_PROFIT_DETAIL' && <AccountingProfitDetailView />}

            {currentRole === 'DIRECTOR' && activeTab === 'DIRECTOR_VOUCHER_APPROVAL' && (
              <VoucherApprovalView
                paymentVouchers={data.paymentVouchers || []}
                reviewer={currentUser?.name || ''}
                reviewerUserId={currentUser?.id || ''}
                reviewerRole="DIRECTOR"
              />
            )}

            {currentRole === 'DIRECTOR' && activeTab === 'PAYMENT_BATCH_CORRECTION_APPROVAL' && (
              <PaymentBatchCorrectionApprovalView
                paymentBatches={data.paymentBatches || []}
                reviewerUserId={currentUser?.id || ''}
                reviewerRole="DIRECTOR"
              />
            )}

            {currentRole === 'DIRECTOR' && activeTab === 'DIRECTOR_JOB_INVOICE_MONITORING' && (
              <JobInvoiceMonitoringView jobCalls={data.jobCalls} audience="DIRECTOR" />
            )}

            {currentRole === 'DIRECTOR' && activeTab === 'DIRECTOR_VESSEL_CALLS' && (
              <ActiveVesselCallsView
                key={viewSessionKey}
                jobCalls={data.jobCalls}
                vessels={data.vessels}
                users={data.users}
                customers={data.customers}
                onSelectJob={setSelectedJobId}
              />
            )}

            {currentRole === 'DIRECTOR' && activeTab === 'DIRECTOR_ACTIVITY_LOG' && (
              <DirectorActivityLogView auditLogs={data.auditLogs} users={data.users} />
            )}

            {/* 5. FINANCE VIEWS */}
            {currentRole === 'FINANCE' && activeTab === 'FINANCE_PAYMENT_BATCH' && (
              <PaymentBatchView
                paymentVouchers={financeBatchVouchers}
                paymentBatches={financePaymentBatches}
                bankAccounts={branchBankAccounts}
                directorUsers={activeDirectorUsers}
                branchName={currentUser?.branch || ''}
                canPayAcrossBranches={isJktFinanceBypass}
              />
            )}

            {currentRole === 'FINANCE' && (activeTab === 'FINANCE_ACCOUNTS_PAYABLE' || activeTab === 'FINANCE_ACCOUNTS_PAYABLE_INPUT') && (
              <AccountsPayableView
                mode="INPUT"
                paymentVouchers={branchPaymentVouchers}
                payer={currentUser?.name || ''}
                bankAccounts={branchBankAccounts}
                jobCalls={vendorPaymentJobCalls}
                directorUsers={activeDirectorUsers}
              />
            )}

            {currentRole === 'FINANCE' && activeTab === 'FINANCE_ACCOUNTS_PAYABLE_HISTORY' && (
              <AccountsPayableView
                mode="HISTORY"
                paymentVouchers={branchPaymentVouchers}
                payer={currentUser?.name || ''}
                bankAccounts={branchBankAccounts}
                jobCalls={vendorPaymentJobCalls}
                directorUsers={activeDirectorUsers}
              />
            )}

            {currentRole === 'FINANCE' && activeTab === 'FINANCE_CREATE_VOUCHER' && (
              <PaymentVoucherView
                jobCalls={vendorPaymentJobCalls}
                vendorPartners={data.vendorPartners || []}
                requestBy={currentUser?.name || ''}
                requestByUserId={currentUser?.id}
                approverUsers={financeVoucherApprovers}
                onDataSaved={() => notifySaved('FINANCE_CREATE_VOUCHER')}
                operationalOnly
              />
            )}

            {currentRole === 'FINANCE' && activeTab === 'FINANCE_EDIT_VOUCHER' && (
              <EditVoucherView
                jobCalls={vendorPaymentJobCalls}
                vendorPartners={data.vendorPartners || []}
                paymentVouchers={currentUserPaymentVouchers}
                requestBy={currentUser?.name || ''}
              />
            )}

            {currentRole === 'FINANCE' && activeTab === 'FINANCE_PAYMENT_HISTORY' && (
              <VoucherHistoryView paymentVouchers={currentUserPaymentVouchers} />
            )}

            {currentRole === 'FINANCE' && activeTab === 'FINANCE_RECAP' && (
              <FinanceRecapView
                paymentVouchers={financeBatchVouchers}
                paymentBatches={financePaymentBatches}
                jobCalls={roleVisibleJobCalls}
                bankAccounts={branchBankAccounts}
                branchName={currentUser.branch}
              />
            )}

            {currentRole === 'FINANCE' && activeTab === 'FINANCE_CASH_BALANCE' && (
              <CashBalanceView
                bankAccounts={branchBankAccounts}
                paymentVouchers={branchPaymentVouchers}
                paymentBatches={financePaymentBatches}
                cashBalanceAdjustments={data.cashBalanceAdjustments || []}
                branchName={currentUser.branch}
              />
            )}

            {currentRole === 'FINANCE' && activeTab === 'FINANCE_HISTORY_REPORT' && (
              <FinancialHistoryView paymentVouchers={branchPaymentVouchers} paymentBatches={financePaymentBatches} jobCalls={roleVisibleJobCalls} bankAccounts={branchBankAccounts} />
            )}

            {currentRole === 'FINANCE' && activeTab === 'FINANCE_RECEIVABLE_INPUT' && (
              <AccountsReceivableView mode="INPUT" />
            )}

            {currentRole === 'FINANCE' && activeTab === 'FINANCE_RECEIVABLE_HISTORY' && (
              <AccountsReceivableView mode="HISTORY" />
            )}

            {currentRole === 'FINANCE' && (activeTab === 'FINANCE_DASHBOARD' ||
              activeTab === 'JOB_INVOICE_OPEN' ||
              activeTab === 'AP' ||
              activeTab === 'AR' ||
              activeTab === 'PRINCIPAL_INVOICE' ||
              activeTab === 'CLOSING') && (
              <FinanceView
                initialTab={
                  activeTab === 'FINANCE_DASHBOARD'
                    ? 'DASHBOARD'
                    : activeTab === 'JOB_INVOICE_OPEN'
                    ? 'JOB_INVOICE_OPEN'
                    : activeTab === 'PRINCIPAL_INVOICE'
                    ? 'INVOICES'
                    : activeTab === 'AP'
                    ? 'AP'
                    : activeTab === 'AR'
                    ? 'AR'
                    : 'REPORTS'
                }
                jobCalls={roleVisibleJobCalls}
                vessels={data.vessels}
                fixTariffs={data.fixTariffs}
                expensesItems={data.expensesItems}
                bankAccounts={branchBankAccounts}
                activeJob={currentJob}
                onSelectJob={setSelectedJobId}
                onNavigate={setActiveTab}
              />
            )}

            {/* 6. ACTIVE VESSEL CALLS */}
            {activeTab === 'ACTIVE_VESSEL_CALLS' && (
              <ActiveVesselCallsView
                key={viewSessionKey}
                jobCalls={currentRole === 'FDA' ? data.jobCalls : roleVisibleJobCalls}
                vessels={data.vessels}
                users={data.users}
                customers={data.customers}
                onSelectJob={setSelectedJobId}
                onOpenJob={(jobId) => { setSelectedJobId(jobId); }}
              />
            )}
            </Suspense>
          </div>
        </main>
      </div>

      {showProfileModal && currentUser && (
        <div className="maritim-modal-overlay" onMouseDown={(e)=>{if(e.target===e.currentTarget)setShowProfileModal(false)}}>
          <div className="maritim-small-modal">
            <div className="maritim-modal-head"><div><b>Profil Pengguna</b><small>Data user aktif pada portal</small></div><button onClick={()=>setShowProfileModal(false)}>×</button></div>
            <div className="maritim-modal-body">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div><span className="text-slate-400 block mb-1">User</span><b>{currentUser.username}</b></div>
                <div><span className="text-slate-400 block mb-1">Nama Pemegang User</span><b>{currentUser.name}</b></div>
                <div><span className="text-slate-400 block mb-1">Role</span><b>{currentUser.role}</b></div>
                <div><span className="text-slate-400 block mb-1">Jabatan</span><b>{currentUser.position || currentUser.department || '-'}</b></div>
                <div className="col-span-2"><span className="text-slate-400 block mb-1">Email</span><b>{currentUser.email}</b></div>
                <div><span className="text-slate-400 block mb-1">Status</span><b className="text-emerald-600">{currentUser.status}</b></div>
              </div>
            </div>
            <div className="maritim-modal-actions"><button onClick={()=>setShowProfileModal(false)}>Tutup</button></div>
          </div>
        </div>
      )}

    </div>
  );
}
