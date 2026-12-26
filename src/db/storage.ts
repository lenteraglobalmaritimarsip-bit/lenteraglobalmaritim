import {
  User,
  Customer,
  Vessel,
  Port,
  Zone,
  FixTariff,
  ExpensesItem,
  VendorPartner,
  BankAccount,
  ChartOfAccount,
  CashBalanceAdjustment,
  PaymentBatch,
  PaymentBatchAllocation,
  PaymentBatchCorrectionDecision,
  PaymentBatchCorrection,
  PaymentVoucher,
  PaymentVoucherPaymentRecord,
  JobCall,
  Currency,
  UserRole,
  AuditLog,
  Branch,
} from '../types';
import {
  INITIAL_USERS,
  INITIAL_CUSTOMERS,
  INITIAL_VESSELS,
  INITIAL_PORTS,
  INITIAL_ZONES,
  INITIAL_FIX_TARIFFS,
  INITIAL_EXPENSES_ITEMS,
  INITIAL_JOB_CALLS,
} from './initialData';
import { apiAuth } from '../lib/api';
import { dataApi } from '../lib/dataApi';
import { getBranchByValue, INITIAL_BRANCHES } from '../branches';

import { todayISO } from '../utils/date';
import { convertPrincipalReceiptAmount, getPrincipalReceiptSummary, syncPrincipalInvoiceSettlement } from '../utils/principalInvoice';

export interface DatabaseState {
  branches: Branch[];
  users: User[];
  customers: Customer[];
  vessels: Vessel[];
  ports: Port[];
  zones: Zone[];
  fixTariffs: FixTariff[];
  expensesItems: ExpensesItem[];
  vendorPartners: VendorPartner[];
  bankAccounts: BankAccount[];
  chartOfAccounts: ChartOfAccount[];
  cashBalanceAdjustments: CashBalanceAdjustment[];
  paymentVouchers: PaymentVoucher[];
  paymentBatches: PaymentBatch[];
  jobCalls: JobCall[];
  reservedJobIds?: string[];
  currentRole: UserRole;
  selectedJobId: string;
  auditLogs: AuditLog[];
}

const LOCAL_INITIAL_JOB_CALLS: JobCall[] = [];
const DEMO_JOB_IDS = new Set(['VC-2026-0095', 'VC-2026-0098', 'VC-2026-0099']);

const withoutRemovedJobCalls = (jobCalls: JobCall[]): JobCall[] =>
  jobCalls.filter((job) => !DEMO_JOB_IDS.has(job.jobId));

const toLocalDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const migrateJobData = (jobCalls: JobCall[]): { jobCalls: JobCall[]; migrated: boolean } => {
  let migrated = false;
  const usedFdaNumbers = new Set(
    jobCalls
      .map((job) => job.fda?.fdaNo)
      .filter((number): number is string => !!number && /^\d+\/FDA-LGM-[A-Z0-9]+\/\d{2}\/\d{4}$/.test(number)),
  );
  const normalizedJobCalls = jobCalls.map((job) => {
    const inquiry = job.inquiry as (Omit<JobCall['inquiry'], 'quantityUnit'> & { quantity?: number; quantityUnit?: 'MT' | 'TON' | 'MATRIX_TON' }) | undefined;
    let normalizedJob = job;

    if (inquiry) {
      const hasLegacyQuantity = Object.prototype.hasOwnProperty.call(inquiry, 'quantity');
      const hasLegacyUnit = inquiry.quantityUnit === 'MATRIX_TON';
      if (hasLegacyQuantity || hasLegacyUnit) {
        const { quantity, ...currentInquiry } = inquiry;
        normalizedJob = {
          ...normalizedJob,
          inquiry: {
            ...currentInquiry,
            cargoQuantity: currentInquiry.cargoQuantity ?? quantity,
            quantityUnit: currentInquiry.quantityUnit === 'MATRIX_TON' ? 'MT' : currentInquiry.quantityUnit,
          },
        };
        migrated = true;
      }
    }

    const legacyFdaNumber = /^FDA-VC-(\d{4})-(\d{4})$/.exec(job.fda?.fdaNo || '');
    if (legacyFdaNumber) {
      const fdaDate = /^\d{4}-\d{2}-\d{2}$/.test(job.fda.date)
        ? job.fda.date
        : `${legacyFdaNumber[1]}-01-01`;
      const [year, month] = fdaDate.split('-');
      const branchCode = branchCodeFor(job.inquiry?.createdByBranch || 'JKT');
      let sequence = Number(legacyFdaNumber[2]);
      let fdaNo = `${String(sequence).padStart(4, '0')}/FDA-LGM-${branchCode}/${month}/${year}`;
      while (usedFdaNumbers.has(fdaNo)) {
        sequence += 1;
        fdaNo = `${String(sequence).padStart(4, '0')}/FDA-LGM-${branchCode}/${month}/${year}`;
      }
      usedFdaNumbers.add(fdaNo);
      normalizedJob = {
        ...normalizedJob,
        fda: { ...normalizedJob.fda, fdaNo },
      };
      migrated = true;
    }

    const settledJob = syncPrincipalInvoiceSettlement(normalizedJob);
    if (settledJob !== normalizedJob) migrated = true;
    return settledJob;
  });
  return { jobCalls: normalizedJobCalls, migrated };
};

const normalizeBranchName = (branch?: string): string => (branch || '').trim().toLowerCase();
const sameBranch = (left?: string, right?: string): boolean => normalizeBranchName(left) === normalizeBranchName(right);
const normalizeBranchCode = (branch: string): string => branch.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'JKT';
const branchCodeFor = (branch: string, branches: Branch[] = INITIAL_BRANCHES): string =>
  getBranchByValue(branch, branches)?.code || normalizeBranchCode(branch);
const nextFixTariffSequence = (tariffs: FixTariff[]): number => tariffs.reduce((highest, tariff) => {
  const match = /^TAR-(\d+)$/i.exec(tariff.id);
  return match ? Math.max(highest, Number(match[1])) : highest;
}, 0) + 1;
const nextMasterSequence = (records: Array<{ id: string }>, prefix: string): number => records.reduce((highest, record) => {
  const match = new RegExp(`^${prefix}-(\\d+)$`, 'i').exec(record.id);
  return match ? Math.max(highest, Number(match[1])) : highest;
}, 0) + 1;

const nextFormNumber = (jobCalls: JobCall[], type: 'EPDA' | 'FDA', branch: string, date: string): string => {
  const [year, month] = date.split('-');
  const branchCode = branchCodeFor(branch);
  const documentType = type;
  const prefix = `${documentType}-LGM-${branchCode}`;
  const maxSequence = jobCalls.reduce((max, job) => {
    const number = type === 'EPDA' ? job.quotation?.epda?.quoteNo : job.fda?.fdaNo;
    const match = number?.match(/^(\d+)\/(EPDA|FDA)-LGM-([A-Z0-9]+)\/(\d{2})\/(\d{4})$/);
    if (!match || match[2] !== type || match[3] !== branchCode || match[5] !== year) return max;
    return Math.max(max, Number(match[1]));
  }, 0);

  return `${String(maxSequence + 1).padStart(4, '0')}/${prefix}/${month}/${year}`;
};

const jobNumberSequence = (jobId: string, branchCode: string, year: number): number => {
  const match = /^VC-([A-Z0-9]+)-(\d{4})-(\d+)$/i.exec(jobId);
  if (match && match[1].toUpperCase() === branchCode && Number(match[2]) === year) return Number(match[3]);
  const legacyMatch = /^VC-(\d{4})-(\d+)$/i.exec(jobId);
  return branchCode === 'JKT' && legacyMatch && Number(legacyMatch[1]) === year
    ? Number(legacyMatch[2])
    : 0;
};

export const isJobClosed = (job?: Partial<JobCall> | null): boolean => {
  if (!job) return false;
  return !!(job.closing?.isClosed || job.currentStage === 'CLOSED' || job.status === 'CLOSED');
};

export const getCurrentBranchName = (): string => {
  return db.getActorBranch();
};

class DatabaseService {
  private state: DatabaseState;
  private listeners: Array<(state: DatabaseState) => void> = [];
  private apiSaveQueue: Promise<void> = Promise.resolve();
  private apiRefreshPromise: Promise<void> | null = null;
  private apiHydratePromise: Promise<void> | null = null;
  private apiSyncError: unknown = null;
  private apiRevision = '';
  private apiStateWriteFailureNeedsReload = false;
  private apiPaymentVoucherWritePending = false;
  private stateVersion = 0;
  private actor: { id?: string; name: string; role: UserRole; branch?: string; branchId?: string } = { name: 'System', role: 'ADMIN' };

  constructor() {
    this.state = this.getDefaultState();
  }

  private getDefaultState(): DatabaseState {
    return {
      branches: INITIAL_BRANCHES,
      users: INITIAL_USERS,
      customers: INITIAL_CUSTOMERS,
      vessels: INITIAL_VESSELS,
      ports: INITIAL_PORTS,
      zones: INITIAL_ZONES,
      fixTariffs: INITIAL_FIX_TARIFFS,
      expensesItems: INITIAL_EXPENSES_ITEMS,
      vendorPartners: [],
      bankAccounts: [],
      chartOfAccounts: [],
      cashBalanceAdjustments: [],
      paymentVouchers: [],
      paymentBatches: [],
      jobCalls: withoutRemovedJobCalls(LOCAL_INITIAL_JOB_CALLS),
      currentRole: 'ADMIN',
      selectedJobId: LOCAL_INITIAL_JOB_CALLS[0]?.jobId || '',
      auditLogs: [],
    };
  }

  public hydrate(): Promise<void> {
    if (this.apiHydratePromise) return this.apiHydratePromise;
    this.apiHydratePromise = this.hydrateRemote().finally(() => {
      this.apiHydratePromise = null;
    });
    return this.apiHydratePromise;
  }

  private async hydrateRemote(): Promise<void> {
    if (!apiAuth.enabled) throw new Error('API XAMPP harus diaktifkan untuk memuat database.');
    const remote = await dataApi.load();
    this.apiStateWriteFailureNeedsReload = false;
    this.apiSyncError = null;
    this.apiRevision = remote.revision;
    if (!remote.state) throw new Error('State database tidak dikembalikan oleh server.');
    if (!remote.initialized && this.actor.role === 'ADMIN') {
      const defaults = this.getDefaultState();
      this.state = {
        ...defaults,
        ...remote.state,
        branches: remote.state.branches?.length ? remote.state.branches : INITIAL_BRANCHES,
        users: remote.state.users,
        jobCalls: remote.state.jobCalls,
        auditLogs: remote.state.auditLogs,
        paymentBatches: remote.state.paymentBatches || [],
        currentRole: this.actor.role,
      };
      this.apiRevision = (await dataApi.save(this.state, this.apiRevision)).revision;
    } else {
      const migration = migrateJobData(remote.state.jobCalls);
      this.state = {
        ...remote.state,
        branches: remote.state.branches?.length ? remote.state.branches : INITIAL_BRANCHES,
        paymentBatches: remote.state.paymentBatches || [],
        jobCalls: migration.jobCalls,
        currentRole: this.actor.role,
      };
      if (migration.migrated) {
        this.apiRevision = (await dataApi.save(this.state, this.apiRevision)).revision;
      }
    }
    this.notify();
  }

  public refreshRemote(): Promise<void> {
    if (!apiAuth.enabled) return Promise.resolve();
    if (this.apiRefreshPromise) return this.apiRefreshPromise;
    this.apiRefreshPromise = this.refreshRemoteOnce().finally(() => {
      this.apiRefreshPromise = null;
    });
    return this.apiRefreshPromise;
  }

  private async refreshRemoteOnce(): Promise<void> {
    await this.apiSaveQueue;
    const version = this.stateVersion;
    const remote = await dataApi.load(this.apiRevision);
    if (remote.notModified) return;
    if (!remote.state) throw new Error('State database tidak dikembalikan oleh server.');
    if (version !== this.stateVersion) return;
    if (remote.revision === this.apiRevision) {
      if (JSON.stringify(remote.state.auditLogs) !== JSON.stringify(this.state.auditLogs)) {
        this.state = { ...this.state, auditLogs: remote.state.auditLogs };
        this.notify();
      }
      return;
    }
    const migration = migrateJobData(remote.state.jobCalls);
    this.state = {
      ...remote.state,
      branches: remote.state.branches?.length ? remote.state.branches : INITIAL_BRANCHES,
      paymentBatches: remote.state.paymentBatches || [],
      jobCalls: migration.jobCalls,
      currentRole: this.actor.role,
    };
    this.apiRevision = remote.revision;
    if (migration.migrated) {
      this.apiRevision = (await dataApi.save(this.state, this.apiRevision)).revision;
    }
    this.notify();
  }

  private audit(action: string, entity: string, description: string, entityId?: string): void {
    const entry: AuditLog = {
      id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      actorId: this.actor.id,
      actorName: this.actor.name,
      role: this.actor.role,
      action, entity, entityId, description,
    };
    const logs = [entry, ...this.state.auditLogs];
    const permanentJobNumberLogs = logs.filter((log) => log.entity === 'VESSEL_CALL' && log.action === 'DELETE');
    const recentLogs = logs
      .filter((log) => log.entity !== 'VESSEL_CALL' || log.action !== 'DELETE')
      .slice(0, Math.max(0, 1000 - permanentJobNumberLogs.length));
    this.state.auditLogs = [...permanentJobNumberLogs, ...recentLogs];
  }

  public setActor(actor: { id?: string; name: string; role: UserRole; branch?: string; branchId?: string }): void {
    this.actor = actor;
  }

  public getActorBranch(): string {
    return this.actor.branch?.trim() || 'Head Office';
  }

  public getActorBranchId(): string {
    return this.actor.branchId || getBranchByValue(this.actor.branch, this.state.branches)?.id || '';
  }

  private assertUniquePortCode(code: string, excludedPortId?: string): string {
    const normalizedCode = code.trim().toUpperCase();
    if (this.state.ports.some((port) => port.id !== excludedPortId && port.code.trim().toUpperCase() === normalizedCode)) {
      throw new Error(`Kode Port / UN/LOCODE "${normalizedCode}" sudah terdaftar.`);
    }
    return normalizedCode;
  }

  private saveToStorage(notify = true): boolean {
    this.stateVersion += 1;
    if (!apiAuth.enabled) {
      this.apiSyncError = new Error('API XAMPP harus diaktifkan untuk menyimpan database.');
      if (notify) this.notify();
      return false;
    }
    const snapshot = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const queuedDuringPaymentVoucherWrite = this.apiPaymentVoucherWritePending;
    this.apiSaveQueue = this.apiSaveQueue
      .then(async () => {
        if (this.apiStateWriteFailureNeedsReload) {
          throw new Error('Sinkronisasi database sebelumnya gagal. Muat ulang halaman sebelum menyimpan perubahan lain.');
        }
        if (!this.apiRevision) throw new Error('Revisi database XAMPP tidak tersedia.');
        const stateToSave = queuedDuringPaymentVoucherWrite
          ? JSON.parse(JSON.stringify(this.state)) as DatabaseState
          : snapshot;
        const result = await dataApi.save(stateToSave, this.apiRevision);
        this.apiRevision = result.revision;
        let journalNumbersChanged = false;
        if (Object.keys(result.journalNumbers).length > 0) {
          this.state.paymentVouchers = this.state.paymentVouchers.map((voucher) => {
            const journalNumber = result.journalNumbers[voucher.id];
            if (!journalNumber || voucher.journalNumber === journalNumber) return voucher;
            journalNumbersChanged = true;
            return { ...voucher, journalNumber };
          });
        }
        this.apiSyncError = null;
        if (journalNumbersChanged) this.notify();
      })
      .catch((error: unknown) => {
        this.apiSyncError = error;
        this.apiStateWriteFailureNeedsReload = true;
        window.dispatchEvent(new CustomEvent('lgm:api-save-error', {
          detail: error instanceof Error ? error.message : String(error),
        }));
      });
    if (notify) this.notify();
    return true;
  }

  private async persistMasterMutation(previousState: DatabaseState): Promise<void> {
    if (!this.saveToStorage(false)) {
      const error = this.apiSyncError instanceof Error
        ? this.apiSyncError
        : new Error(String(this.apiSyncError));
      this.state = previousState;
      this.notify();
      throw error;
    }
    await this.apiSaveQueue;
    if (this.apiSyncError) {
      const error = this.apiSyncError instanceof Error
        ? this.apiSyncError
        : new Error(String(this.apiSyncError));
      this.state = previousState;
      this.notify();
      throw error;
    }
    this.notify();
  }

  private async persistMasterEntityMutation(
    previousState: DatabaseState,
    input: Omit<Parameters<typeof dataApi.saveMasterData>[0], 'revision'>,
  ): Promise<void> {
    if (!apiAuth.enabled) {
      this.state = previousState;
      this.notify();
      throw new Error('API XAMPP harus diaktifkan untuk menyimpan master data.');
    }
    if (!this.apiRevision) throw new Error('Revisi database XAMPP tidak tersedia.');
    try {
      const result = await dataApi.saveMasterData({ ...input, revision: this.apiRevision });
      this.apiRevision = result.revision;
      this.notify();
    } catch (error) {
      this.state = previousState;
      this.notify();
      throw error;
    }
  }

  private async persistPaymentVoucherMutation(
    previousVouchers: PaymentVoucher[],
    previousAuditLogs: DatabaseState['auditLogs'],
  ): Promise<void> {
    if (!this.saveToStorage(false)) {
      this.state.paymentVouchers = previousVouchers;
      this.state.auditLogs = previousAuditLogs;
      this.notify();
      throw new Error('Perubahan voucher gagal disimpan ke database XAMPP.');
    }

    if (apiAuth.enabled) {
      await this.apiSaveQueue;
      if (this.apiSyncError) {
        const message = this.apiSyncError instanceof Error
          ? this.apiSyncError.message
          : String(this.apiSyncError);
        this.state.paymentVouchers = previousVouchers;
        this.state.auditLogs = previousAuditLogs;
        this.stateVersion += 1;
        this.notify();
        throw new Error(`Perubahan voucher gagal disimpan ke database: ${message}`);
      }
    }

    this.notify();
  }

  private async savePaymentVoucherDirect(
    action: 'CREATE' | 'UPDATE',
    id: string,
    voucher: Partial<PaymentVoucher>,
    applyResult: (result: Awaited<ReturnType<typeof dataApi.savePaymentVoucher>>) => void,
  ): Promise<Awaited<ReturnType<typeof dataApi.savePaymentVoucher>>> {
    const operation = this.apiSaveQueue.then(async () => {
      if (!this.apiRevision) throw new Error('Revisi database XAMPP tidak tersedia.');
      const result = await dataApi.savePaymentVoucher({
        action,
        id,
        revision: this.apiRevision,
        voucher,
      });
      this.apiRevision = result.revision;
      if (!this.apiStateWriteFailureNeedsReload) this.apiSyncError = null;
      applyResult(result);
      return result;
    });
    this.apiSaveQueue = operation.then(
      () => undefined,
      (error: unknown) => {
        this.apiSyncError = error;
        window.dispatchEvent(new CustomEvent('lgm:api-save-error', {
          detail: error instanceof Error ? error.message : String(error),
        }));
      },
    );
    return operation;
  }

  private async persistPaymentBatchMutation(
    previousVouchers: PaymentVoucher[],
    previousBatches: PaymentBatch[],
    previousAuditLogs: DatabaseState['auditLogs'],
  ): Promise<void> {
    if (!this.saveToStorage(false)) {
      this.state.paymentVouchers = previousVouchers;
      this.state.paymentBatches = previousBatches;
      this.state.auditLogs = previousAuditLogs;
      this.notify();
      throw new Error('Payment Batch gagal disimpan ke database XAMPP.');
    }

    if (apiAuth.enabled) {
      await this.apiSaveQueue;
      if (this.apiSyncError) {
        const message = this.apiSyncError instanceof Error
          ? this.apiSyncError.message
          : String(this.apiSyncError);
        this.state.paymentVouchers = previousVouchers;
        this.state.paymentBatches = previousBatches;
        this.state.auditLogs = previousAuditLogs;
        this.stateVersion += 1;
        this.notify();
        throw new Error(`Payment Batch gagal disimpan ke database: ${message}`);
      }
    }

    this.notify();
  }

  public subscribe(listener: (state: DatabaseState) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notify(): void {
    this.listeners.forEach((listener) => {
      try {
        listener(this.state);
      } catch (err) {
        console.error('Listener callback error:', err);
      }
    });
  }

  public async resetToInitial(): Promise<void> {
    const fresh = this.getDefaultState();
    this.state = fresh;
    await this.saveToStorage();
    this.notify();
  }

  public getState(): DatabaseState {
    return this.state;
  }

  public getNextFDAFormNumber(branch: string, date: string): string {
    return nextFormNumber(this.state.jobCalls, 'FDA', branch, date);
  }

  public async setRole(role: UserRole): Promise<void> {
    this.state.currentRole = role;
    this.notify();
  }

  public async setSelectedJobId(jobId: string): Promise<void> {
    this.state.selectedJobId = jobId;
    this.notify();
  }

  public resetToSeeds(): void {
    const retainedAdjustments = this.state.cashBalanceAdjustments || [];
    const adjustmentAccountIds = new Set(retainedAdjustments.map((adjustment) => adjustment.bankAccountId));
    this.state = {
      branches: this.state.branches,
      users: INITIAL_USERS,
      customers: INITIAL_CUSTOMERS,
      vessels: INITIAL_VESSELS,
      ports: INITIAL_PORTS,
      zones: INITIAL_ZONES,
      fixTariffs: INITIAL_FIX_TARIFFS,
      expensesItems: INITIAL_EXPENSES_ITEMS,
      vendorPartners: [],
      bankAccounts: (this.state.bankAccounts || []).filter((account) => adjustmentAccountIds.has(account.id)),
      chartOfAccounts: this.state.chartOfAccounts || [],
      cashBalanceAdjustments: retainedAdjustments,
      paymentVouchers: [],
      paymentBatches: [],
      jobCalls: withoutRemovedJobCalls(LOCAL_INITIAL_JOB_CALLS),
      currentRole: this.state.currentRole,
      selectedJobId: LOCAL_INITIAL_JOB_CALLS[0]?.jobId || '',
      auditLogs: [],
    };
    this.saveToStorage();
  }

  public async resetMasterDataKeepUsers(): Promise<void> {
    this.state = {
      ...this.state,
      customers: [],
      vessels: [],
      ports: [],
      zones: [],
      fixTariffs: [],
      expensesItems: [],
    };
    await this.saveToStorage();
  }

  public importDatabase(jsonString: string): boolean {
    try {
      const data = JSON.parse(jsonString);
      if (Array.isArray(data.jobCalls) && Array.isArray(data.users)) {
        const migration = migrateJobData(data.jobCalls);
        this.state = {
          ...this.state,
          ...data,
          jobCalls: migration.jobCalls,
        };
        this.saveToStorage();
        return true;
      }
    } catch (err) {
      console.error('Failed to import database JSON:', err);
    }
    return false;
  }

  public exportDatabase(): string {
    return JSON.stringify(this.state, null, 2);
  }

  // --- Master Data CRUD ---

  // Users
  public async addUser(user: Omit<User, 'id'>): Promise<User> {
    const isHeadOfficeRole = ['ACCOUNTING', 'DIRECTOR'].includes(user.role);
    const branch = isHeadOfficeRole
      ? undefined
      : getBranchByValue(user.branchId || user.branch, this.state.branches);
    if (!isHeadOfficeRole && !branch) throw new Error('Pilih branch aktif dari master branch.');
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const id = `USR-${String(nextMasterSequence(this.state.users, 'USR')).padStart(3, '0')}`;
    const newUser: User = {
      ...user,
      branch: branch?.code || '',
      ...(branch ? { branchId: branch.id } : { branchId: undefined }),
      id,
    };
    this.state.users = [...this.state.users, newUser];
    this.audit('CREATE', 'USER', `Created user ${newUser.name}`, newUser.id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'user', action: 'CREATE', record: newUser as unknown as Record<string, unknown>,
    });
    return newUser;
  }

  public async updateUser(id: string, updates: Partial<User>): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const currentUser = this.state.users.find((user) => user.id === id);
    const headOfficeUser = ['ACCOUNTING', 'DIRECTOR'].includes(updates.role || currentUser?.role || '');
    const branch = headOfficeUser
      ? undefined
      : getBranchByValue(updates.branchId || updates.branch || currentUser?.branchId || currentUser?.branch, this.state.branches);
    const normalizedUpdates = headOfficeUser
      ? { ...updates, branch: '', branchId: undefined }
      : branch ? { ...updates, branch: branch.code, branchId: branch.id } : updates;
    this.state.users = this.state.users.map((u) =>
      u.id === id ? { ...u, ...normalizedUpdates } : u
    );
    const statusChanged = currentUser && normalizedUpdates.status && currentUser.status !== normalizedUpdates.status;
    const action = statusChanged ? (normalizedUpdates.status === 'ACTIVE' ? 'ACTIVATE' : 'DEACTIVATE') : 'UPDATE';
    const description = statusChanged
      ? `Admin ${normalizedUpdates.status === 'ACTIVE' ? 'mengaktifkan' : 'menonaktifkan'} akun ${currentUser.name}.`
      : `Updated user ${id}`;
    this.audit(action, 'USER', description, id);
    const record = this.state.users.find((item) => item.id === id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'user', action: 'UPDATE', recordId: id, record: record as unknown as Record<string, unknown>,
    });
  }

  public async deleteUser(id: string): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.users = this.state.users.filter((u) => u.id !== id);
    this.audit('DELETE', 'USER', `Deleted user ${id}`, id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'user', action: 'DELETE', recordId: id,
    });
  }

  // Customers
  public async addCustomer(customer: Omit<Customer, 'id'>): Promise<Customer> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const usedCustomerIds = new Set([
      ...this.state.customers.map((item) => item.id),
      ...this.state.jobCalls.map((job) => job.customerId).filter(Boolean),
    ]);
    let sequence = nextMasterSequence(this.state.customers, 'CUST');
    let id = `CUST-${String(sequence).padStart(3, '0')}`;
    while (usedCustomerIds.has(id)) {
      sequence += 1;
      id = `CUST-${String(sequence).padStart(3, '0')}`;
    }
    const newCust: Customer = { ...customer, id };
    this.state.customers = [...this.state.customers, newCust];
    this.audit('CREATE', 'CUSTOMER', `Created customer ${newCust.companyName}`, newCust.id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'customer', action: 'CREATE', record: newCust as unknown as Record<string, unknown>,
    });
    return newCust;
  }

  public async updateCustomer(id: string, updates: Partial<Customer>): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.customers = this.state.customers.map((c) =>
      c.id === id ? { ...c, ...updates } : c
    );
    const record = this.state.customers.find((item) => item.id === id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'customer', action: 'UPDATE', recordId: id, record: record as unknown as Record<string, unknown>,
    });
  }

  public async deleteCustomer(id: string): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.customers = this.state.customers.filter((c) => c.id !== id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'customer', action: 'DELETE', recordId: id,
    });
  }

  public async addChartOfAccount(account: Omit<ChartOfAccount, 'id'>): Promise<ChartOfAccount> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const id = `COA-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const newAccount: ChartOfAccount = { ...account, id };
    this.state.chartOfAccounts = [...this.state.chartOfAccounts, newAccount];
    this.audit('CREATE', 'CHART_OF_ACCOUNT', `Created COA ${newAccount.code} - ${newAccount.accountDesc}`, id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'chart_account', action: 'CREATE', record: newAccount as unknown as Record<string, unknown>,
    });
    return newAccount;
  }

  public async updateChartOfAccount(id: string, updates: Partial<Omit<ChartOfAccount, 'id'>>): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const account = this.state.chartOfAccounts.find((item) => item.id === id);
    if (!account) throw new Error('COA tidak ditemukan.');
    this.state.chartOfAccounts = this.state.chartOfAccounts.map((item) =>
      item.id === id ? { ...item, ...updates } : item
    );
    this.audit('UPDATE', 'CHART_OF_ACCOUNT', `Updated COA ${account.code} - ${account.accountDesc}`, id);
    const record = this.state.chartOfAccounts.find((item) => item.id === id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'chart_account', action: 'UPDATE', recordId: id, record: record as unknown as Record<string, unknown>,
    });
  }

  // Vessels
  public async addVessel(vessel: Omit<Vessel, 'id'>): Promise<Vessel> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const id = `VES-${String(nextMasterSequence(this.state.vessels, 'VES')).padStart(3, '0')}`;
    const newVessel: Vessel = { ...vessel, id };
    this.state.vessels = [...this.state.vessels, newVessel];
    this.audit('CREATE', 'VESSEL', `Created vessel ${newVessel.name}`, newVessel.id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'vessel', action: 'CREATE', record: newVessel as unknown as Record<string, unknown>,
    });
    return newVessel;
  }

  public async updateVessel(id: string, updates: Partial<Vessel>): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.vessels = this.state.vessels.map((v) =>
      v.id === id ? { ...v, ...updates } : v
    );
    const record = this.state.vessels.find((item) => item.id === id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'vessel', action: 'UPDATE', recordId: id, record: record as unknown as Record<string, unknown>,
    });
  }

  public async deleteVessel(id: string): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.vessels = this.state.vessels.filter((v) => v.id !== id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'vessel', action: 'DELETE', recordId: id,
    });
  }

  // Ports
  public async addPort(port: Omit<Port, 'id'>): Promise<Port> {
    const code = this.assertUniquePortCode(port.code);
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const id = `PRT-${String(nextMasterSequence(this.state.ports, 'PRT')).padStart(3, '0')}`;
    const newPort: Port = { ...port, code, id };
    this.state.ports = [...this.state.ports, newPort];
    this.audit('CREATE', 'PORT', `Created port ${newPort.name}`, newPort.id);
    if (apiAuth.enabled) {
      if (!this.apiRevision) throw new Error('Revisi database XAMPP tidak tersedia.');
      try {
        const result = await dataApi.saveMasterPort({
          action: 'CREATE',
          revision: this.apiRevision,
          port: newPort as unknown as Record<string, unknown>,
        });
        this.apiRevision = result.revision;
      } catch (error) {
        this.state = previousState;
        this.notify();
        throw error;
      }
    }
    this.notify();
    return newPort;
  }

  public async updatePort(id: string, updates: Partial<Port>): Promise<void> {
    const currentPort = this.state.ports.find((port) => port.id === id);
    if (!currentPort) throw new Error('Port tidak ditemukan.');
    const code = this.assertUniquePortCode(updates.code ?? currentPort.code, id);
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.ports = this.state.ports.map((p) =>
      p.id === id ? { ...p, ...updates, code } : p
    );
    this.audit('UPDATE', 'PORT', `Updated port ${updates.name ?? currentPort.name}`, id);
    if (apiAuth.enabled) {
      if (!this.apiRevision) throw new Error('Revisi database XAMPP tidak tersedia.');
      try {
        const result = await dataApi.saveMasterPort({
          action: 'UPDATE',
          revision: this.apiRevision,
          portId: id,
          port: this.state.ports.find((port) => port.id === id) as unknown as Record<string, unknown>,
        });
        this.apiRevision = result.revision;
      } catch (error) {
        this.state = previousState;
        this.notify();
        throw error;
      }
    }
    this.notify();
  }

  public async deletePort(id: string): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.ports = this.state.ports.filter((p) => p.id !== id);
    this.state.zones = this.state.zones.filter((zone) => zone.portId !== id);
    this.state.fixTariffs = this.state.fixTariffs.filter((tariff) => tariff.portId !== id);
    this.state.expensesItems = this.state.expensesItems.map((item) =>
      item.portId === id ? { ...item, portId: '', portName: item.portName || previousState.ports.find((port) => port.id === id)?.name || '' } : item
    );
    this.audit('DELETE', 'PORT', `Deleted port ${previousState.ports.find((port) => port.id === id)?.name || id}`, id);
    if (apiAuth.enabled) {
      if (!this.apiRevision) throw new Error('Revisi database XAMPP tidak tersedia.');
      try {
        const result = await dataApi.saveMasterPort({
          action: 'DELETE',
          revision: this.apiRevision,
          portId: id,
        });
        this.apiRevision = result.revision;
      } catch (error) {
        this.state = previousState;
        this.notify();
        throw error;
      }
    }
    this.notify();
  }

  // Zones
  public async addZone(zone: Omit<Zone, 'id'>): Promise<Zone> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const id = `ZON-${String(nextMasterSequence(this.state.zones, 'ZON')).padStart(3, '0')}`;
    const newZone: Zone = { ...zone, id };
    this.state.zones = [...this.state.zones, newZone];
    this.audit('CREATE', 'ZONE', `Created zone ${newZone.zoneName}`, newZone.id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'zone', action: 'CREATE', record: newZone as unknown as Record<string, unknown>,
    });
    return newZone;
  }

  public async updateZone(id: string, updates: Partial<Zone>): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.zones = this.state.zones.map((z) =>
      z.id === id ? { ...z, ...updates } : z
    );
    const record = this.state.zones.find((item) => item.id === id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'zone', action: 'UPDATE', recordId: id, record: record as unknown as Record<string, unknown>,
    });
  }

  public async deleteZone(id: string): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.zones = this.state.zones.filter((z) => z.id !== id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'zone', action: 'DELETE', recordId: id,
    });
  }

  // Fix Tariff
  public async addFixTariff(tariff: Omit<FixTariff, 'id'>): Promise<FixTariff> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const usedIds = new Set(this.state.fixTariffs.map((item) => item.id));
    let sequence = nextFixTariffSequence(this.state.fixTariffs);
    let id = `TAR-${String(sequence).padStart(4, '0')}`;
    while (usedIds.has(id)) {
      sequence += 1;
      id = `TAR-${String(sequence).padStart(4, '0')}`;
    }
    const newTariff: FixTariff = { ...tariff, id };
    this.state.fixTariffs = [...this.state.fixTariffs, newTariff];
    this.audit('CREATE', 'FIX_TARIFF', `Created tariff ${newTariff.id}`, newTariff.id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'fix_tariff', action: 'CREATE', record: newTariff as unknown as Record<string, unknown>,
    });
    return newTariff;
  }

  public async addFixTariffsBulk(tariffs: Array<Omit<FixTariff, 'id'>>): Promise<FixTariff[]> {
    if (!tariffs.length) return [];
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const usedIds = new Set(this.state.fixTariffs.map((item) => item.id));
    let sequence = nextFixTariffSequence(this.state.fixTariffs);
    const newTariffs = tariffs.map((tariff) => {
      let id = `TAR-${String(sequence).padStart(4, '0')}`;
      while (usedIds.has(id)) {
        sequence += 1;
        id = `TAR-${String(sequence).padStart(4, '0')}`;
      }
      usedIds.add(id);
      sequence += 1;
      return { ...tariff, id };
    });
    this.state.fixTariffs = [...this.state.fixTariffs, ...newTariffs];
    this.audit('CREATE_BULK', 'FIX_TARIFF', `Imported ${newTariffs.length} tariffs`);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'fix_tariff', action: 'CREATE_BULK',
      records: newTariffs as unknown as Record<string, unknown>[],
    });
    return newTariffs;
  }

  public async updateFixTariff(id: string, updates: Partial<FixTariff>): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.fixTariffs = this.state.fixTariffs.map((t) =>
      t.id === id ? { ...t, ...updates } : t
    );
    const record = this.state.fixTariffs.find((item) => item.id === id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'fix_tariff', action: 'UPDATE', recordId: id, record: record as unknown as Record<string, unknown>,
    });
  }

  public async deleteFixTariff(id: string): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.fixTariffs = this.state.fixTariffs.filter((t) => t.id !== id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'fix_tariff', action: 'DELETE', recordId: id,
    });
  }

  // Expenses Items
  private createExpensesItems(items: Array<Omit<ExpensesItem, 'id'>>): ExpensesItem[] {
    const usedIdentifiers = new Set<string>();
    let nextSequence = 1;
    this.state.expensesItems.forEach((item) => {
      usedIdentifiers.add(item.id.toLowerCase());
      usedIdentifiers.add(item.code.trim().toLowerCase());
      const match = /^EXP-(\d+)$/i.exec(item.id);
      if (match) nextSequence = Math.max(nextSequence, Number(match[1]) + 1);
    });
    items.forEach((item) => {
      const code = item.code?.trim();
      if (code) usedIdentifiers.add(code.toLowerCase());
    });

    return items.map((item) => {
      let id = `EXP-${String(nextSequence).padStart(3, '0')}`;
      while (usedIdentifiers.has(id.toLowerCase())) {
        nextSequence += 1;
        id = `EXP-${String(nextSequence).padStart(3, '0')}`;
      }
      nextSequence += 1;
      usedIdentifiers.add(id.toLowerCase());
      const code = item.code?.trim() || id;
      usedIdentifiers.add(code.toLowerCase());
      return {
        ...item,
        id,
        code,
        portName: item.portName || this.state.ports.find((port) => port.id === item.portId)?.name || '',
      };
    });
  }

  public async addExpensesItem(item: Omit<ExpensesItem, 'id'>): Promise<ExpensesItem> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const [newItem] = this.createExpensesItems([item]);
    this.state.expensesItems = [...this.state.expensesItems, newItem];
    this.audit('CREATE', 'EXPENSE_ITEM', `Created expense item ${newItem.name}`, newItem.id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'expense', action: 'CREATE', record: newItem as unknown as Record<string, unknown>,
    });
    return newItem;
  }

  public async addExpensesItemsBulk(items: Array<Omit<ExpensesItem, 'id'>>): Promise<ExpensesItem[]> {
    if (!items.length) return [];
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const newItems = this.createExpensesItems(items);
    this.state.expensesItems = [...this.state.expensesItems, ...newItems];
    this.audit('CREATE_BULK', 'EXPENSE_ITEM', `Imported ${newItems.length} expense items`);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'expense', action: 'CREATE_BULK',
      records: newItems as unknown as Record<string, unknown>[],
    });
    return newItems;
  }

  public async updateExpensesItem(id: string, updates: Partial<ExpensesItem>): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.expensesItems = this.state.expensesItems.map((e) => {
      if (e.id !== id) return e;
      const resolvedPortId = updates.portId ?? e.portId;
      const resolvedPortName = updates.portName || e.portName || this.state.ports.find((p) => p.id === resolvedPortId)?.name || e.portName || '';
      return { ...e, ...updates, portId: resolvedPortId, portName: resolvedPortName };
    });
    const record = this.state.expensesItems.find((item) => item.id === id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'expense', action: 'UPDATE', recordId: id, record: record as unknown as Record<string, unknown>,
    });
  }

  public async deleteExpensesItem(id: string): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.expensesItems = this.state.expensesItems.filter((e) => e.id !== id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'expense', action: 'DELETE', recordId: id,
    });
  }

  // Vendor Partners
  public async addVendorPartner(item: Omit<VendorPartner, 'id'>): Promise<VendorPartner> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const list = this.state.vendorPartners || [];
    const maxNumber = list.reduce((max, v) => Math.max(max, Number(v.id.replace(/\D/g, '')) || 0), 0);
    const newItem: VendorPartner = { ...item, id: `VND-${String(maxNumber + 1).padStart(3, '0')}` };
    this.state.vendorPartners = [...list, newItem];
    this.audit('CREATE', 'VENDOR_PARTNER', `Created vendor partner ${newItem.vendorName}`, newItem.id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'vendor_partner', action: 'CREATE', record: newItem as unknown as Record<string, unknown>,
    });
    return newItem;
  }

  public async updateVendorPartner(id: string, updates: Partial<VendorPartner>): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.vendorPartners = (this.state.vendorPartners || []).map((v) => (v.id === id ? { ...v, ...updates, id } : v));
    this.audit('UPDATE', 'VENDOR_PARTNER', `Updated vendor partner ${updates.vendorName || id}`, id);
    const record = this.state.vendorPartners.find((item) => item.id === id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'vendor_partner', action: 'UPDATE', recordId: id, record: record as unknown as Record<string, unknown>,
    });
  }

  public async deleteVendorPartner(id: string): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.vendorPartners = (this.state.vendorPartners || []).filter((v) => v.id !== id);
    this.state.paymentVouchers = (this.state.paymentVouchers || []).map((voucher) =>
      voucher.vendorPartnerId === id ? { ...voucher, vendorPartnerId: '' } : voucher
    );
    this.audit('DELETE', 'VENDOR_PARTNER', `Deleted vendor partner ${id}`, id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'vendor_partner', action: 'DELETE', recordId: id,
    });
  }

  // Bank Accounts
  public async addBankAccount(item: Omit<BankAccount, 'id'>): Promise<BankAccount> {
    const branch = getBranchByValue(item.branchId || item.branchName, this.state.branches);
    if (!branch) throw new Error('Pilih branch aktif dari master branch.');
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const list = this.state.bankAccounts || [];
    const maxNumber = list.reduce((max, v) => Math.max(max, Number(v.id.replace(/\D/g, '')) || 0), 0);
    const newItem: BankAccount = { ...item, branchName: branch.code, branchId: branch.id, id: `BANK-${String(maxNumber + 1).padStart(3, '0')}` };
    this.state.bankAccounts = [...list, newItem];
    this.audit('CREATE', 'BANK_ACCOUNT', `Created bank account ${newItem.bankName}`, newItem.id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'bank_account', action: 'CREATE', record: newItem as unknown as Record<string, unknown>,
    });
    return newItem;
  }

  public async updateBankAccount(id: string, updates: Partial<BankAccount>): Promise<void> {
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const current = (this.state.bankAccounts || []).find((account) => account.id === id);
    const branch = getBranchByValue(updates.branchId || updates.branchName || current?.branchId || current?.branchName, this.state.branches);
    if (!branch) throw new Error('Pilih branch aktif dari master branch.');
    this.state.bankAccounts = (this.state.bankAccounts || []).map((account) => (account.id === id
      ? { ...account, ...updates, branchName: branch.code, branchId: branch.id, id }
      : account));
    this.audit('UPDATE', 'BANK_ACCOUNT', `Updated bank account ${updates.bankName || id}`, id);
    const record = this.state.bankAccounts.find((item) => item.id === id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'bank_account', action: 'UPDATE', recordId: id, record: record as unknown as Record<string, unknown>,
    });
  }

  public async deleteBankAccount(id: string): Promise<void> {
    if ((this.state.cashBalanceAdjustments || []).some((adjustment) => adjustment.bankAccountId === id)) {
      throw new Error('Rekening tidak dapat dihapus karena memiliki riwayat penyesuaian saldo kas.');
    }
    if ((this.state.paymentVouchers || []).some((voucher) =>
      voucher.paidFromBankAccountId === id
      || (voucher.paymentHistory || []).some((payment) => payment.paidFromBankAccountId === id),
    )) {
      throw new Error('Rekening tidak dapat dihapus karena memiliki riwayat pembayaran.');
    }
    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    this.state.bankAccounts = (this.state.bankAccounts || []).filter((account) => account.id !== id);
    this.audit('DELETE', 'BANK_ACCOUNT', `Deleted bank account ${id}`, id);
    await this.persistMasterEntityMutation(previousState, {
      entity: 'bank_account', action: 'DELETE', recordId: id,
    });
  }

  public async addCashBalanceAdjustment(input: {
    bankAccountId: string;
    amount: number;
    effectiveDate: string;
    reason: string;
  }): Promise<void> {
    if (this.actor.role !== 'ADMIN') throw new Error('Hanya Admin yang dapat menambahkan penyesuaian saldo kas.');
    const account = (this.state.bankAccounts || []).find((item) => item.id === input.bankAccountId);
    if (!account) throw new Error('Rekening bank tidak ditemukan.');
    if (!account.currency) throw new Error('Currency rekening belum diatur pada Master Bank Account.');
    if (!Number.isFinite(input.amount) || input.amount === 0) throw new Error('Nominal penyesuaian harus berupa angka selain nol.');
    const [year, month, day] = input.effectiveDate.split('-').map(Number);
    const effectiveDate = new Date(Date.UTC(year, month - 1, day));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveDate)
      || effectiveDate.getUTCFullYear() !== year
      || effectiveDate.getUTCMonth() !== month - 1
      || effectiveDate.getUTCDate() !== day
      || input.effectiveDate < '2026-10-22') {
      throw new Error('Tanggal efektif harus pada atau setelah 22 Oktober 2026.');
    }
    const reason = input.reason.trim();
    if (!reason || reason.length > 2000) throw new Error('Alasan wajib diisi dan maksimal 2.000 karakter.');

    const previousState = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const adjustment: CashBalanceAdjustment = {
      id: `CBA-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      bankAccountId: account.id,
      branchName: account.branchName || '',
      branchId: account.branchId || getBranchByValue(account.branchName, this.state.branches)?.id,
      bankName: account.bankName,
      accountNumber: account.accountNumber,
      currency: account.currency,
      amount: input.amount,
      effectiveDate: input.effectiveDate,
      reason,
      createdBy: this.actor.name,
      createdAt: new Date().toISOString(),
    };
    this.state.cashBalanceAdjustments = [...(this.state.cashBalanceAdjustments || []), adjustment];
    this.audit(
      'CREATE',
      'CASH_BALANCE_ADJUSTMENT',
      `Added ${adjustment.amount} ${adjustment.currency} cash balance adjustment for ${account.accountNumber}, effective ${adjustment.effectiveDate}: ${reason}`,
      adjustment.id,
    );
    await this.persistMasterEntityMutation(previousState, {
      entity: 'cash_adjustment', action: 'CREATE',
      record: adjustment as unknown as Record<string, unknown>,
    });
  }

  // Payment Vouchers
  public getNextPaymentVoucherNumber(requestDate: string, branch = this.getActorBranch()): string {
    const date = new Date(requestDate);
    const valid = Number.isNaN(date.getTime()) ? new Date() : date;
    const suffix = `${String(valid.getMonth() + 1).padStart(2, '0')}${String(valid.getFullYear()).slice(-2)}`;
    const yearSuffix = suffix.slice(-2);
    const branchCode = branchCodeFor(branch, this.state.branches);
    const maxSequence = (this.state.paymentVouchers || []).reduce((max, v) => {
      const match = /^OPS([A-Z0-9]+)-(\d+)-(\d{2})(\d{2})$/.exec(v.requestNumber)
        || /^OPS-(\d+)-(\d{2})(\d{2})$/.exec(v.requestNumber);
      if (!match) return max;
      const legacyJkt = match.length === 4 && branchCode === 'JKT';
      const sequence = legacyJkt ? match[1] : match[2];
      const numberYear = legacyJkt ? match[3] : match[4];
      const matchesBranch = legacyJkt || match[1] === branchCode;
      return matchesBranch && numberYear === yearSuffix ? Math.max(max, Number(sequence)) : max;
    }, 0);
    return `OPS${branchCode}-${String(maxSequence + 1).padStart(4, '0')}-${suffix}`;
  }

  public getNextFinanceVoucherNumber(paymentDate: string, branch = this.getActorBranch()): string {
    const date = new Date(`${paymentDate}T00:00:00`);
    const valid = Number.isNaN(date.getTime()) ? new Date() : date;
    const suffix = `${String(valid.getMonth() + 1).padStart(2, '0')}${String(valid.getFullYear()).slice(-2)}`;
    const branchCode = branchCodeFor(branch, this.state.branches);
    const usedNumbers = [
      ...(this.state.paymentVouchers || []).flatMap((voucher) => [
        voucher.voucherNumber || '',
        ...(voucher.paymentHistory || []).map((payment) => payment.voucherNumber),
      ]),
      ...(this.state.paymentBatches || []).flatMap((batch) => [
        batch.batchNumber,
        ...(batch.allocations || []).map((allocation) => allocation.voucherNumber),
      ]),
    ];
    const maxSequence = usedNumbers.reduce((max, number) => {
      const match = /^PV([A-Z0-9]+)-(\d+)-(\d{2})(\d{2})$/.exec(number);
      if (!match) return max;
      const numberMonthYear = `${match[3]}${match[4]}`;
      return match[1] === branchCode && numberMonthYear === suffix
        ? Math.max(max, Number(match[2]))
        : max;
    }, 0);
    return `PV${branchCode}-${String(maxSequence + 1).padStart(4, '0')}-${suffix}`;
  }

  public async createPaymentBatch(input: {
    voucherIds: string[];
    paymentDate: string;
    paidFromBankAccountId: string;
    accountingSignerUserId: string;
    bankCharge: number;
    bankChargeExchangeRateUSDToIDR?: number;
    bankTransferReference?: string;
    paymentProofName?: string;
    paymentProofDataUrl?: string;
  }): Promise<PaymentBatch> {
    if (this.actor.role !== 'FINANCE') throw new Error('Hanya Finance yang dapat memproses Payment Batch.');
    const branchName = this.getActorBranch();
    const branchId = this.actor.branchId || getBranchByValue(branchName, this.state.branches)?.id;
    const branchCode = branchCodeFor(branchName, this.state.branches);
    const isJktFinance = branchCode === 'JKT';
    const paymentDate = input.paymentDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) throw new Error('Tanggal pembayaran tidak valid.');
    const [year, month, day] = paymentDate.split('-').map(Number);
    const checkedDate = new Date(Date.UTC(year, month - 1, day));
    if (checkedDate.getUTCFullYear() !== year || checkedDate.getUTCMonth() !== month - 1 || checkedDate.getUTCDate() !== day) {
      throw new Error('Tanggal pembayaran tidak valid.');
    }
    const voucherIds = [...new Set(input.voucherIds.map((id) => id.trim()).filter(Boolean))];
    if (voucherIds.length < 1) throw new Error('Pilih sedikitnya satu voucher untuk membuat Payment Batch.');
    if (input.bankTransferReference && input.bankTransferReference.trim().length > 150) {
      throw new Error('Referensi transfer maksimal 150 karakter.');
    }

    const selectedVouchers = voucherIds.map((id) =>
      (this.state.paymentVouchers || []).find((voucher) => voucher.id === id),
    );
    if (selectedVouchers.some((voucher) => !voucher)) throw new Error('Ada voucher yang tidak ditemukan. Muat ulang data sebelum mencoba kembali.');
    const vouchers = selectedVouchers.filter((voucher): voucher is PaymentVoucher => !!voucher);
    const alreadyBatched = new Set((this.state.paymentBatches || [])
      .flatMap((batch) => batch.allocations.map((allocation) => allocation.voucherId)));
    if (vouchers.some((voucher) => voucher.status !== 'APPROVED' || alreadyBatched.has(voucher.id))) {
      throw new Error('Payment Batch hanya dapat berisi voucher yang disetujui dan belum pernah dibayar.');
    }

    const first = vouchers[0];
    const normalize = (value: string | undefined) => (value || '').trim().toLocaleLowerCase();
    const sameVendor = (left: PaymentVoucher, right: PaymentVoucher) =>
      left.vendorPartnerId && right.vendorPartnerId
        ? left.vendorPartnerId === right.vendorPartnerId
        : normalize(left.vendorName) === normalize(right.vendorName);
    if (vouchers.some((voucher) =>
      !sameVendor(first, voucher)
      || normalize(voucher.vendorName) !== normalize(first.vendorName)
      || normalize(voucher.paidTo) !== normalize(first.paidTo)
      || normalize(voucher.bankName) !== normalize(first.bankName)
      || (voucher.accountNumber || '').replace(/\s+/g, '') !== (first.accountNumber || '').replace(/\s+/g, '')
      || (voucher.currency || 'IDR') !== (first.currency || 'IDR')
    )) {
      throw new Error('Voucher yang dipilih harus memiliki vendor, rekening tujuan, dan mata uang yang sama.');
    }

    if (!isJktFinance && vouchers.some((voucher) =>
      (voucher.branchId && branchId)
        ? voucher.branchId !== branchId
        : normalize(voucher.branchName) !== normalize(branchName),
    )) {
      throw new Error('Finance hanya dapat membuat batch untuk voucher dari branch sendiri.');
    }
    const bankAccount = (this.state.bankAccounts || []).find((account) => account.id === input.paidFromBankAccountId);
    if (!bankAccount) throw new Error('Pilih rekening sumber pembayaran.');
    if ((bankAccount.branchId && branchId)
      ? bankAccount.branchId !== branchId
      : normalize(bankAccount.branchName) !== normalize(branchName)) {
      throw new Error('Rekening sumber harus dimiliki branch Finance yang sedang login.');
    }
    const accountingSignerUserId = input.accountingSignerUserId.trim();
    const accountingSigner = (this.state.users || []).find((user) =>
      user.id === accountingSignerUserId && user.role === 'DIRECTOR' && user.status === 'ACTIVE',
    );
    if (!accountingSigner) throw new Error('Pilih pejabat Direktur aktif pada field Mengetahui Pembukuan.');

    const bankCharge = Math.round(Number(input.bankCharge) * 100) / 100;
    if (!Number.isFinite(bankCharge) || bankCharge < 0) throw new Error('Bank Charge harus berupa angka nol atau lebih.');
    const bankChargeExchangeRateUSDToIDR = first.currency === 'USD'
      ? Number(input.bankChargeExchangeRateUSDToIDR) || 0
      : 1;
    if (first.currency === 'USD' && bankCharge > 0
      && (!Number.isFinite(bankChargeExchangeRateUSDToIDR) || bankChargeExchangeRateUSDToIDR <= 0)) {
      throw new Error('Kurs USD/IDR pada tanggal transfer wajib tersedia jika Payment Batch memiliki Bank Charge.');
    }
    const totalAmount = Math.round(vouchers.reduce((sum, voucher) => sum + Number(voucher.totalPaidAmount || 0), 0) * 100) / 100;
    if (totalAmount <= 0) throw new Error('Total pembayaran harus lebih besar dari nol.');
    const id = `PAYMENT-BATCH-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const batchNumber = this.getNextFinanceVoucherNumber(paymentDate, first.branchName || branchName);
    const paidAt = `${paymentDate}T12:00:00Z`;
    const previousVouchers = this.state.paymentVouchers;
    const previousBatches = this.state.paymentBatches || [];
    const previousAuditLogs = this.state.auditLogs;
    let updatedVouchers = [...previousVouchers];
    const allocations: PaymentBatchAllocation[] = [];

    try {
      for (const voucher of vouchers) {
        this.state.paymentVouchers = updatedVouchers;
        const voucherNumber = voucher.voucherNumber || '';
        const amount = Math.round(Number(voucher.totalPaidAmount || 0) * 100) / 100;
        const paymentRecord: PaymentVoucherPaymentRecord = {
          voucherNumber,
          journalNumber: voucher.journalNumber,
          paymentBatchId: id,
          paymentBatchNumber: batchNumber,
          bankTransferReference: input.bankTransferReference?.trim() || '',
          paidBy: this.actor.name,
          accountingSignerName: accountingSigner.name,
          paidAt,
          paidFromBankAccountId: bankAccount.id,
          bankName: voucher.bankName,
          accountNumber: voucher.accountNumber,
          paymentDescription: `Payment Batch starting PV ${batchNumber}`,
          paymentTotalAmount: amount,
        };
        const updatedVoucher: PaymentVoucher = {
          ...voucher,
          voucherNumber,
          status: 'PAID',
          paymentBatchId: id,
          paymentBatchNumber: batchNumber,
          bankTransferReference: input.bankTransferReference?.trim() || '',
          paidBy: this.actor.name,
          accountingSignerName: accountingSigner.name,
          paidAt,
          paymentSurcharge: 0,
          paymentOtherExpenses: 0,
          paymentDescription: `Payment Batch starting PV ${batchNumber}`,
          paymentTotalAmount: amount,
          paidFromBankAccountId: bankAccount.id,
          paymentHistory: [...(voucher.paymentHistory || []), paymentRecord],
        };
        updatedVouchers = updatedVouchers.map((item) => item.id === voucher.id ? updatedVoucher : item);
        allocations.push({
          voucherId: voucher.id,
          requestNumber: voucher.requestNumber,
          voucherNumber,
          branchName: voucher.branchName || branchName,
          branchId: voucher.branchId || branchId,
          jobNumbers: [...new Set(voucher.items.map((item) => item.jobNumber).filter(Boolean))],
          amount,
        });
      }
    } finally {
      this.state.paymentVouchers = previousVouchers;
    }

    const batch: PaymentBatch = {
      id,
      batchNumber,
      branchName,
      branchId,
      createdByUserId: this.actor.id,
      currency: first.currency || 'IDR',
      vendorPartnerId: first.vendorPartnerId || '',
      vendorName: first.vendorName,
      paidTo: first.paidTo,
      bankName: first.bankName,
      accountNumber: first.accountNumber,
      paidFromBankAccountId: bankAccount.id,
      sourceBankName: bankAccount.bankName,
      sourceAccountName: bankAccount.accountName,
      sourceAccountNumber: bankAccount.accountNumber,
      paymentDate,
      paidAt,
      paidBy: this.actor.name,
      accountingSignerName: accountingSigner.name,
      accountingSignerUserId: accountingSigner.id,
      bankTransferReference: input.bankTransferReference?.trim() || '',
      paymentProofName: input.paymentProofName || '',
      paymentProofDataUrl: input.paymentProofDataUrl || '',
      totalAmount,
      bankCharge,
      bankChargeExchangeRateUSDToIDR,
      allocations,
      createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    };
    this.state.paymentVouchers = updatedVouchers;
    this.state.paymentBatches = [batch, ...previousBatches];
    this.audit(
      'PAY',
      'PAYMENT_BATCH',
      `Paid ${allocations.length} payment vouchers through Payment Batch starting PV ${batchNumber}`,
      id,
    );
    await this.persistPaymentBatchMutation(previousVouchers, previousBatches, previousAuditLogs);
    return batch;
  }

  private getPaymentBatchCorrectionApprover(
    batch: PaymentBatch,
  ): PaymentBatchCorrection['requiredApprovers'][number] {
    let signer = batch.accountingSignerUserId
      ? this.state.users.find((user) =>
        user.id === batch.accountingSignerUserId && user.role === 'DIRECTOR' && user.status === 'ACTIVE',
      )
      : undefined;

    if (!batch.accountingSignerUserId) {
      const matchingSigners = this.state.users.filter((user) =>
        user.role === 'DIRECTOR'
        && user.status === 'ACTIVE'
        && user.name.trim() === batch.accountingSignerName.trim(),
      );
      if (matchingSigners.length === 1) signer = matchingSigners[0];
    }

    if (!signer) {
      throw new Error('Direktur aktif yang dipilih sebagai pejabat pembukuan pada batch tidak ditemukan.');
    }

    return { userId: signer.id, role: 'DIRECTOR', name: signer.name };
  }

  public async requestPaymentBatchCorrection(
    batchId: string,
    input: {
      correctedPrintDate?: string;
      correctedBankCharge?: number;
      bankChargeExchangeRateUSDToIDR?: number;
      reason: string;
    },
  ): Promise<void> {
    if (this.actor.role !== 'FINANCE') throw new Error('Hanya Finance yang dapat mengajukan koreksi Payment Batch.');
    const batch = (this.state.paymentBatches || []).find((item) => item.id === batchId);
    if (!batch) throw new Error('Payment Batch tidak ditemukan.');
    const approvedCorrections = (batch.correctionRequests || [])
      .filter((correction) => correction.status === 'APPROVED')
      .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt));
    const currentPrintDate = approvedCorrections.find((correction) => correction.correctedPrintDate)?.correctedPrintDate || batch.paymentDate;
    const requestedPrintDate = input.correctedPrintDate?.trim() || undefined;
    if (requestedPrintDate) {
      const dateParts = requestedPrintDate.split('-').map(Number);
      const date = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2]));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedPrintDate)
        || date.getUTCFullYear() !== dateParts[0]
        || date.getUTCMonth() !== dateParts[1] - 1
        || date.getUTCDate() !== dateParts[2]) {
        throw new Error('Tanggal koreksi dokumen tidak valid.');
      }
    }
    const correctedPrintDate = requestedPrintDate === currentPrintDate ? undefined : requestedPrintDate;
    const correctedBankCharge = input.correctedBankCharge === undefined
      ? undefined
      : Math.round(Number(input.correctedBankCharge) * 100) / 100;
    if (correctedBankCharge !== undefined && (!Number.isFinite(correctedBankCharge) || correctedBankCharge < 0)) {
      throw new Error('Bank Charge koreksi harus berupa angka nol atau lebih.');
    }
    const exchangeRate = batch.currency === 'USD'
      ? Number(input.bankChargeExchangeRateUSDToIDR ?? batch.bankChargeExchangeRateUSDToIDR) || 0
      : 1;
    const hasBankChargeCorrection = correctedBankCharge !== undefined
      && (correctedBankCharge !== Math.round(Number(batch.bankCharge || 0) * 100) / 100
        || (batch.currency === 'USD' && exchangeRate !== Number(batch.bankChargeExchangeRateUSDToIDR || 0)));
    if (correctedBankCharge !== undefined && batch.currency === 'USD'
      && correctedBankCharge > 0 && (!Number.isFinite(exchangeRate) || exchangeRate <= 0)) {
      throw new Error('Kurs USD/IDR pada tanggal transaksi wajib tersedia untuk koreksi Bank Charge.');
    }
    if (!correctedPrintDate && !hasBankChargeCorrection) {
      throw new Error('Masukkan tanggal cetak atau Bank Charge yang benar-benar akan dikoreksi.');
    }
    const rejectionReason = input.reason.trim();
    if (!rejectionReason) throw new Error('Alasan koreksi wajib diisi.');
    if (Array.from(rejectionReason).length > 1000) throw new Error('Alasan koreksi maksimal 1000 karakter.');
    if (!this.actor.id) throw new Error('Akun Finance tidak memiliki ID yang valid.');
    const actorBranchId = this.getActorBranchId();
    const batchBranchId = batch.branchId || getBranchByValue(batch.branchName, this.state.branches)?.id || '';
    const sameBranch = actorBranchId && batchBranchId
      ? actorBranchId === batchBranchId
      : (batch.branchName || '').trim().toLocaleLowerCase() === this.getActorBranch().trim().toLocaleLowerCase();
    if (!sameBranch && branchCodeFor(this.getActorBranch(), this.state.branches) !== 'JKT') {
      throw new Error('Finance hanya dapat mengajukan koreksi untuk Payment Batch branch sendiri.');
    }
    if (batch.allocations.some((allocation) => {
      const voucher = this.state.paymentVouchers.find((item) => item.id === allocation.voucherId);
      return !voucher || voucher.status !== 'PAID' || voucher.paymentBatchId !== batch.id;
    })) {
      throw new Error('Koreksi hanya tersedia jika semua voucher tetap berstatus PAID pada batch ini.');
    }
    if ((batch.correctionRequests || []).some((correction) => correction.status === 'PENDING')) {
      throw new Error('Koreksi sebelumnya masih menunggu persetujuan.');
    }

    const requiredApprovers = [this.getPaymentBatchCorrectionApprover(batch)];

    const correction: PaymentBatchCorrection = {
      id: `PAYMENT-BATCH-CORRECTION-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      approvalPolicy: 'ACCOUNTING_SIGNER',
      ...(correctedPrintDate ? { correctedPrintDate } : {}),
      ...(correctedBankCharge !== undefined && hasBankChargeCorrection
        ? {
          correctedBankCharge,
          bankChargeExchangeRateUSDToIDR: exchangeRate,
        }
        : {}),
      reason: rejectionReason,
      requestedByUserId: this.actor.id,
      requestedBy: this.actor.name,
      requestedAt: new Date().toISOString(),
      requiredApprovers,
      decisions: [],
      status: 'PENDING',
    };
    const previousBatches = this.state.paymentBatches || [];
    const previousAuditLogs = this.state.auditLogs;
    this.state.paymentBatches = previousBatches.map((item) => item.id === batchId
      ? { ...item, correctionRequests: [...(item.correctionRequests || []), correction] }
      : item);
    if (!apiAuth.enabled) {
      this.audit('REQUEST', 'PAYMENT_BATCH_CORRECTION', `Requested Payment Batch correction for ${batch.batchNumber}: ${rejectionReason}`, correction.id);
    }
    await this.persistPaymentBatchMutation(this.state.paymentVouchers, previousBatches, previousAuditLogs);
  }

  public async reviewPaymentBatchCorrection(
    batchId: string,
    correctionId: string,
    decision: PaymentBatchCorrectionDecision['decision'],
    note = '',
  ): Promise<void> {
    if (this.actor.role !== 'MANAGER_OPS' && this.actor.role !== 'DIRECTOR') {
      throw new Error('Hanya pejabat Manager Ops atau Direktur yang ditunjuk dapat memproses koreksi.');
    }
    if (!this.actor.id) throw new Error('Akun approver tidak memiliki ID yang valid.');
    const batch = (this.state.paymentBatches || []).find((item) => item.id === batchId);
    const correction = batch?.correctionRequests?.find((item) => item.id === correctionId);
    if (!batch || !correction) throw new Error('Permintaan koreksi tidak ditemukan.');
    if (correction.status !== 'PENDING') throw new Error('Permintaan koreksi ini tidak lagi menunggu persetujuan.');
    const target = correction.requiredApprovers.find((approver) =>
      approver.userId === this.actor.id && approver.role === this.actor.role && approver.name === this.actor.name,
    );
    if (!target) throw new Error('Anda bukan pejabat yang ditunjuk untuk menyetujui koreksi ini.');
    if (correction.decisions.some((entry) => entry.userId === this.actor.id)) {
      throw new Error('Anda sudah memberikan keputusan untuk koreksi ini.');
    }
    const reviewNote = note.trim();
    if (decision === 'REJECTED' && !reviewNote) throw new Error('Alasan penolakan wajib diisi.');
    if (Array.from(reviewNote).length > 1000) throw new Error('Catatan approval maksimal 1000 karakter.');

    const newDecision: PaymentBatchCorrectionDecision = {
      userId: target.userId,
      role: target.role,
      name: target.name,
      decision,
      note: reviewNote,
      decidedAt: new Date().toISOString(),
    };
    const decisions = [...correction.decisions, newDecision];
    const status = decision === 'REJECTED'
      ? 'REJECTED'
      : decisions.length === correction.requiredApprovers.length
        && decisions.every((entry) => entry.decision === 'APPROVED')
        ? 'APPROVED'
        : 'PENDING';
    const previousBatches = this.state.paymentBatches || [];
    const previousAuditLogs = this.state.auditLogs;
    this.state.paymentBatches = previousBatches.map((item) => item.id !== batchId
      ? item
      : {
        ...item,
        ...(status === 'APPROVED' && correction.correctedBankCharge !== undefined
          ? {
            bankCharge: correction.correctedBankCharge,
            bankChargeExchangeRateUSDToIDR: correction.bankChargeExchangeRateUSDToIDR,
          }
          : {}),
        correctionRequests: (item.correctionRequests || []).map((entry) => entry.id !== correctionId
          ? entry
          : {
            ...entry,
            decisions,
            status,
            ...(status === 'PENDING' ? {} : { resolvedAt: new Date().toISOString() }),
          }),
      });
    if (!apiAuth.enabled) {
      this.audit(decision === 'APPROVED' ? 'APPROVE' : 'REJECT', 'PAYMENT_BATCH_CORRECTION', `${decision} correction for Payment Batch ${batch.batchNumber}`, correction.id);
    }
    await this.persistPaymentBatchMutation(this.state.paymentVouchers, previousBatches, previousAuditLogs);
  }

  public getNextOperationalJobNumber(requestDate: string): string {
    const date = new Date(requestDate);
    const valid = Number.isNaN(date.getTime()) ? new Date() : date;
    const suffix = `${String(valid.getMonth() + 1).padStart(2, '0')}${String(valid.getFullYear()).slice(-2)}`;
    const yearSuffix = suffix.slice(-2);
    const maxSequence = (this.state.paymentVouchers || []).reduce((max, voucher) => {
      if (voucher.jobInfo !== 'OPERASIONAL') return max;
      return voucher.items.reduce((itemMax, item) => {
        const match = /^OPJ-(\d+)-(\d{2})(\d{2})$/.exec(item.jobNumber);
        return match && match[3] === yearSuffix ? Math.max(itemMax, Number(match[1])) : itemMax;
      }, max);
    }, 0);
    return `OPJ-${String(maxSequence + 1).padStart(4, '0')}-${suffix}`;
  }

  public async addPaymentVoucher(
    voucher: Omit<PaymentVoucher, 'id' | 'requestNumber' | 'createdAt'>,
    submissionId?: string,
  ): Promise<PaymentVoucher> {
    const previousVouchers = this.state.paymentVouchers;
    const previousAuditLogs = this.state.auditLogs;
    const branchName = this.getActorBranch();
    const requestNumber = this.getNextPaymentVoucherNumber(voucher.requestDate, branchName);
    const newVoucher: PaymentVoucher = {
      ...voucher,
      branchName,
      branchId: this.getActorBranchId(),
      status: 'PENDING_MANAGER',
      id: submissionId || `PV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      requestNumber,
      createdAt: new Date().toISOString(),
    };
    if (apiAuth.enabled) {
      if (this.apiPaymentVoucherWritePending) throw new Error('Request Payment lain sedang disimpan. Tunggu sebentar lalu coba lagi.');
      this.apiPaymentVoucherWritePending = true;
      let savedVoucher = newVoucher;
      try {
        await this.savePaymentVoucherDirect('CREATE', newVoucher.id, newVoucher, (result) => {
          savedVoucher = { ...newVoucher, ...result.voucher } as PaymentVoucher;
          this.state.paymentVouchers = [savedVoucher, ...(this.state.paymentVouchers || [])];
          if (result.auditLog) this.state.auditLogs = [result.auditLog, ...previousAuditLogs].slice(0, 1000);
          this.stateVersion += 1;
          this.notify();
        });
        return savedVoucher;
      } finally {
        this.apiPaymentVoucherWritePending = false;
      }
    }

    this.state.paymentVouchers = [newVoucher, ...(this.state.paymentVouchers || [])];
    this.audit('CREATE', 'PAYMENT_VOUCHER', `Created payment voucher ${requestNumber}`, newVoucher.id);
    await this.persistPaymentVoucherMutation(previousVouchers, previousAuditLogs);
    return newVoucher;
  }

  public async updatePaymentVoucher(id: string, patch: Partial<Omit<PaymentVoucher, 'id' | 'requestNumber' | 'createdAt'>>): Promise<void> {
    const existing = (this.state.paymentVouchers || []).find((v) => v.id === id);
    if (!existing) throw new Error('Payment Voucher tidak ditemukan.');
    const previousVouchers = this.state.paymentVouchers;
    const previousAuditLogs = this.state.auditLogs;
    const resubmit = existing.status === 'REJECTED';
    const updatedVoucher = this.state.paymentVouchers.map((v) => (v.id === id
      ? { ...v, ...patch, ...(resubmit ? { status: 'PENDING_MANAGER' as const, managerNote: '', reviewedBy: '', reviewedAt: '' } : {}) }
      : v));
    if (apiAuth.enabled) {
      if (this.apiPaymentVoucherWritePending) throw new Error('Request Payment lain sedang disimpan. Tunggu sebentar lalu coba lagi.');
      const voucher = updatedVoucher.find((item) => item.id === id);
      if (!voucher) throw new Error('Payment Voucher tidak ditemukan.');
      this.apiPaymentVoucherWritePending = true;
      try {
        await this.savePaymentVoucherDirect('UPDATE', id, voucher, (result) => {
          const savedVoucher = { ...voucher, ...result.voucher } as PaymentVoucher;
          this.state.paymentVouchers = updatedVoucher.map((item) => item.id === id ? savedVoucher : item);
          if (result.auditLog) this.state.auditLogs = [result.auditLog, ...previousAuditLogs].slice(0, 1000);
          this.stateVersion += 1;
          this.notify();
        });
        return;
      } finally {
        this.apiPaymentVoucherWritePending = false;
      }
    }

    this.state.paymentVouchers = updatedVoucher;
    this.audit('UPDATE', 'PAYMENT_VOUCHER', `Updated payment voucher ${existing.requestNumber}`, id);
    await this.persistPaymentVoucherMutation(previousVouchers, previousAuditLogs);
  }

  public async reviewPaymentVoucher(id: string, decision: 'APPROVED' | 'REJECTED', reviewer: string, note = ''): Promise<void> {
    const existing = (this.state.paymentVouchers || []).find((v) => v.id === id);
    if (!existing) throw new Error('Payment Voucher tidak ditemukan.');
    if ((existing.status || 'PENDING_MANAGER') !== 'PENDING_MANAGER') throw new Error('Voucher ini tidak sedang menunggu persetujuan.');
    if (existing.approvalTargetUserId
      ? existing.approvalTargetUserId !== this.actor.id || existing.approvalTargetRole !== this.actor.role
      : this.actor.role !== 'MANAGER_OPS') {
      throw new Error('Voucher ini hanya dapat diproses oleh user approver yang dituju.');
    }
    if (decision === 'REJECTED' && !note.trim()) throw new Error('Alasan penolakan wajib diisi.');
    if (apiAuth.enabled) {
      await this.apiSaveQueue;
      await dataApi.reviewPaymentVoucher({ voucherId: id, decision, note: note.trim() });
      try {
        await this.refreshRemote();
      } catch (error) {
        this.apiSyncError = error;
        throw new Error('Voucher berhasil diproses di database, tetapi status terbaru gagal dimuat. Muat ulang halaman sebelum melanjutkan.');
      }
      this.apiSyncError = null;
      return;
    }

    const previousVouchers = this.state.paymentVouchers;
    const previousAuditLogs = this.state.auditLogs;
    const reviewedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    this.state.paymentVouchers = this.state.paymentVouchers.map((v) => (v.id === id
      ? { ...v, status: decision, managerNote: note.trim(), reviewedBy: reviewer, reviewedAt }
      : v));
    this.audit(decision === 'APPROVED' ? 'APPROVE' : 'REJECT', 'PAYMENT_VOUCHER', `Payment voucher ${existing.requestNumber} ${decision}`, id);
    await this.persistPaymentVoucherMutation(previousVouchers, previousAuditLogs);
  }

  public async rejectApprovedPaymentVoucher(id: string, reviewer: string, note: string): Promise<void> {
    const existing = (this.state.paymentVouchers || []).find((voucher) => voucher.id === id);
    if (!existing) throw new Error('Payment Voucher tidak ditemukan.');
    if (this.actor.role !== 'FINANCE') throw new Error('Hanya Finance yang dapat menolak voucher yang menunggu pembayaran.');
    if (existing.status !== 'APPROVED') throw new Error('Voucher tidak lagi menunggu pembayaran.');
    const rejectionNote = note.trim();
    if (!rejectionNote) throw new Error('Alasan penolakan wajib diisi.');
    if (Array.from(rejectionNote).length > 1000) throw new Error('Alasan penolakan maksimal 1000 karakter.');
    if (reviewer.trim() !== this.actor.name.trim()) throw new Error('Nama Finance tidak sesuai dengan akun yang sedang login.');

    const previousVouchers = this.state.paymentVouchers;
    const previousAuditLogs = this.state.auditLogs;
    const reviewedAt = new Date().toISOString();
    this.state.paymentVouchers = this.state.paymentVouchers.map((voucher) => (voucher.id === id
      ? { ...voucher, status: 'REJECTED' as const, managerNote: rejectionNote, reviewedBy: reviewer, reviewedAt }
      : voucher));
    this.audit('REJECT', 'PAYMENT_VOUCHER', `Finance menolak payment voucher ${existing.requestNumber}: ${rejectionNote}`, id);
    await this.persistPaymentVoucherMutation(previousVouchers, previousAuditLogs);
  }

  public async payPaymentVoucher(
    id: string,
    payer: string,
    paymentDate?: string,
    paymentDetails: { surcharge?: number; surchargeCoaId?: string; otherExpenses?: number; otherExpensesCoaId?: string; description?: string; totalAmount?: number; paidFromBankAccountId?: string; accountingSignerName?: string; paymentProofDataUrl?: string; paymentJournalLines?: PaymentVoucher['paymentJournalLines']; items?: PaymentVoucher['items'] } = {},
  ): Promise<void> {
    const existing = (this.state.paymentVouchers || []).find((v) => v.id === id);
    if (!existing) throw new Error('Payment Voucher tidak ditemukan.');
    if (existing.status === 'PAID') throw new Error('Voucher ini sudah dibayar sebelumnya.');
    if (existing.status !== 'APPROVED') {
      throw new Error(`Voucher belum berstatus Disetujui (status saat ini: ${existing.status || 'PENDING_MANAGER'}).`);
    }
    const accountingSignerName = paymentDetails.accountingSignerName?.trim() || '';
    const accountingSigner = this.state.users.find((user) =>
      user.role === 'DIRECTOR' && user.status === 'ACTIVE' && user.name === accountingSignerName,
    );
    if (!accountingSigner) {
      throw new Error('Pilih pejabat Direktur aktif pada field Mengetahui Pembukuan.');
    }
    const paymentCurrency = existing.currency || 'IDR';
    const paidFromBankAccount = (this.state.bankAccounts || []).find(
      (account) => account.id === paymentDetails.paidFromBankAccountId,
    );
    if (!paidFromBankAccount) {
      throw new Error('Pilih rekening pembayaran sebelum memproses voucher.');
    }
    if (!paidFromBankAccount.currency) {
      throw new Error(`Mata uang rekening ${paidFromBankAccount.accountNumber} belum diatur pada Master Bank Account.`);
    }
    if (paidFromBankAccount.currency !== paymentCurrency) {
      throw new Error(`Mata uang rekening ${paidFromBankAccount.accountNumber} (${paidFromBankAccount.currency}) tidak sesuai dengan voucher ${paymentCurrency}.`);
    }
    const previousVouchers = this.state.paymentVouchers;
    const previousAuditLogs = this.state.auditLogs;
    const paidOn = paymentDate || todayISO();
    const paidAt = new Date(`${paidOn}T12:00:00`).toISOString();
    const voucherNumber = existing.voucherNumber || this.getNextFinanceVoucherNumber(paidOn, existing.branchName || this.getActorBranch());
    const surcharge = Number(paymentDetails.surcharge) || 0;
    const otherExpenses = Number(paymentDetails.otherExpenses) || 0;
    const totalAmount = Number(paymentDetails.totalAmount) || existing.totalPaidAmount + surcharge + otherExpenses;
    const description = paymentDetails.description || '';
    const paymentRecord: PaymentVoucherPaymentRecord = {
      voucherNumber,
      journalNumber: existing.journalNumber,
      paidBy: payer,
      accountingSignerName: accountingSigner.name,
      paidAt,
      paidFromBankAccountId: paymentDetails.paidFromBankAccountId,
      bankName: existing.bankName,
      accountNumber: existing.accountNumber,
      paymentSurcharge: surcharge,
      paymentSurchargeCoaId: paymentDetails.surchargeCoaId || '',
      paymentOtherExpenses: otherExpenses,
      paymentOtherExpensesCoaId: paymentDetails.otherExpensesCoaId || '',
      paymentDescription: description,
      paymentTotalAmount: totalAmount,
      paymentProofDataUrl: paymentDetails.paymentProofDataUrl,
      paymentJournalLines: paymentDetails.paymentJournalLines || [],
    };
    this.state.paymentVouchers = this.state.paymentVouchers.map((v) => (v.id === id
      ? {
          ...v,
          voucherNumber,
          status: 'PAID' as const,
          paidBy: payer,
          accountingSignerName: accountingSigner.name,
          paidAt,
          paymentSurcharge: surcharge,
          paymentSurchargeCoaId: paymentDetails.surchargeCoaId || '',
          paymentOtherExpenses: otherExpenses,
          paymentOtherExpensesCoaId: paymentDetails.otherExpensesCoaId || '',
          paymentDescription: description,
          paymentTotalAmount: totalAmount,
          paidFromBankAccountId: paymentDetails.paidFromBankAccountId || existing.paidFromBankAccountId,
          paymentJournalLines: paymentDetails.paymentJournalLines || [],
          ...(paymentDetails.items ? { items: paymentDetails.items } : {}),
          ...(paymentDetails.paymentProofDataUrl ? { paymentProofDataUrl: paymentDetails.paymentProofDataUrl } : {}),
          paymentHistory: [...(v.paymentHistory || []), paymentRecord],
        }
      : v));
    this.audit(
      'PAY',
      'PAYMENT_VOUCHER',
      `Paid payment voucher ${existing.requestNumber}`,
      id,
    );
    await this.persistPaymentVoucherMutation(previousVouchers, previousAuditLogs);
  }

  // --- JOB / VESSEL CALL LIFECYCLE ---

  public getJob(jobId: string): JobCall | undefined {
    return this.state.jobCalls.find((j) => j.jobId === jobId);
  }

  public async clearAllJobs(): Promise<void> {
    this.state.jobCalls = [];
    this.state.selectedJobId = '';
    await this.saveToStorage();
  }

  public updateJob(jobId: string, updates: Partial<JobCall>, auditDescription?: string): boolean {
    const existingJob = this.getJob(jobId);
    if (existingJob?.voidedAt) return false;
    if (existingJob && this.actor.role === 'FDA') {
      if (
        existingJob.currentStage === 'CLOSED'
        || existingJob.status === 'CLOSED'
        || existingJob.closing?.isClosed
        || existingJob.fda?.approvalStatus === 'SUBMITTED'
        || existingJob.fda?.approvalStatus === 'APPROVED'
        || existingJob.fda?.fdaApproved
      ) {
        return false;
      }

      if (existingJob.managerApproval?.status !== 'APPROVED') {
        const allowedFields = new Set(['fda', 'fdaItems', 'currentStage']);
        if (Object.keys(updates).some((field) => !allowedFields.has(field))) return false;
        if (
          updates.currentStage !== undefined
          && updates.currentStage !== 'FDA'
          && updates.currentStage !== existingJob.currentStage
        ) {
          return false;
        }
        if (updates.fda) {
          const editableFdaFields = new Set([
            'currency',
            'exchangeRateUSDToIDR',
            'eta',
            'etd',
            'etaRemarks',
            'etdRemarks',
            'pph23Applied',
            'globalVatApplied',
            'discountAmount',
            'pdfFileName',
            'pdfDataUrl',
          ]);
          const fdaFields = new Set([
            ...Object.keys(existingJob.fda || {}),
            ...Object.keys(updates.fda),
          ]);
          if ([...fdaFields].some((field) =>
            !editableFdaFields.has(field)
            && existingJob.fda?.[field as keyof typeof existingJob.fda] !== updates.fda?.[field as keyof typeof updates.fda]
          )) {
            return false;
          }
        }
      }
    }
    if (
      existingJob &&
      this.actor.role === 'SALES' &&
      !sameBranch(existingJob.inquiry?.createdByBranch, this.actor.branch)
    ) {
      return false;
    }
    if (
      existingJob &&
      this.actor.role === 'SALES' &&
      updates.quotation &&
      (existingJob.managerApproval?.status === 'APPROVED' ||
        existingJob.quotation?.epda?.status === 'SUBMITTED' ||
        existingJob.quotation?.epda?.status === 'APPROVED')
    ) {
      return false;
    }
    const previousJobCalls = this.state.jobCalls;
    const previousAuditLogs = this.state.auditLogs;
    let jobUpdated = false;
    this.state.jobCalls = this.state.jobCalls.map((j) => {
      if (jobUpdated || j.jobId !== jobId) return j;
      jobUpdated = true;
      const updatedJob = {
        ...j,
        ...updates,
        updatedAt: new Date().toISOString(),
      };
      return 'principalReceipts' in updates || 'principalInvoice' in updates || 'fda' in updates
        ? syncPrincipalInvoiceSettlement(updatedJob)
        : updatedJob;
    });
    if (!jobUpdated) return false;
    this.audit('UPDATE', 'VESSEL_CALL', auditDescription || `Updated vessel call ${jobId}`, jobId);
    if (!this.saveToStorage()) {
      this.state.jobCalls = previousJobCalls;
      this.state.auditLogs = previousAuditLogs;
      this.notify();
      return false;
    }
    return true;
  }

  public async updateJobAndPersist(
    jobId: string,
    updates: Partial<JobCall>,
    auditDescription?: string,
  ): Promise<{ saved: boolean; error?: string }> {
    const previousJob = this.getJob(jobId);
    const previousAuditLogs = this.state.auditLogs;
    if (!previousJob || !this.updateJob(jobId, updates, auditDescription)) return { saved: false };

    const updatedJob = this.getJob(jobId);
    const updatedAuditLogs = this.state.auditLogs;
    const save = this.apiSaveQueue;
    await save;
    if (!this.apiSyncError) return { saved: true };

    const error = this.apiSyncError instanceof Error
      ? this.apiSyncError.message
      : String(this.apiSyncError);
    if (updatedJob && this.getJob(jobId) === updatedJob) {
      this.state.jobCalls = this.state.jobCalls.map((job) => job === updatedJob ? previousJob : job);
    }
    if (this.state.auditLogs === updatedAuditLogs) this.state.auditLogs = previousAuditLogs;
    this.stateVersion += 1;
    this.notify();
    return { saved: false, error };
  }

  public async updateInquiryAndPersist(
    jobId: string,
    updates: Pick<JobCall, 'vesselId' | 'vesselName' | 'portId' | 'portName' | 'customerId' | 'customerName' | 'eta' | 'etd' | 'purposeOfCall' | 'inquiry'>,
  ): Promise<{ saved: boolean; error?: string }> {
    const job = this.getJob(jobId);
    if (!job) {
      return { saved: false, error: 'Job yang akan dikoreksi tidak ditemukan.' };
    }
    if (this.actor.role !== 'SALES' || !sameBranch(job.inquiry?.createdByBranch, this.actor.branch)) {
      return { saved: false, error: 'Inquiry hanya dapat diedit oleh Sales dari branch pemilik Job.' };
    }
    if (
      job.closing?.isClosed ||
      job.currentStage === 'CLOSED' ||
      job.status === 'CLOSED' ||
      job.voidedAt
    ) return { saved: false, error: 'Inquiry tidak dapat diedit karena Job sudah ditutup atau dibatalkan.' };

    const before = {
      vesselId: job.vesselId,
      portId: job.portId,
      customerId: job.customerId,
      eta: job.eta,
      etd: job.etd,
      purposeOfCall: job.purposeOfCall,
      inquiry: job.inquiry,
    };
    const after = {
      vesselId: updates.vesselId,
      portId: updates.portId,
      customerId: updates.customerId,
      eta: updates.eta,
      etd: updates.etd,
      purposeOfCall: updates.purposeOfCall,
      inquiry: updates.inquiry,
    };
    return this.updateJobAndPersist(
      jobId,
      updates,
      `Koreksi Inquiry ${jobId}. Sebelum: ${JSON.stringify(before)}. Sesudah: ${JSON.stringify(after)}`,
    );
  }

  public async deleteInquiryAndPersist(jobId: string): Promise<{ saved: boolean; error?: string }> {
    const job = this.getJob(jobId);
    if (
      !job ||
      this.actor.role !== 'SALES' ||
      !sameBranch(job.inquiry?.createdByBranch, this.actor.branch) ||
      job.voidedAt ||
      job.managerApproval?.status === 'APPROVED' ||
      job.quotation?.epda?.status === 'SUBMITTED' ||
      job.quotation?.epda?.status === 'APPROVED' ||
      job.fda?.fdaApproved ||
      job.fda?.approvalStatus === 'SUBMITTED' ||
      job.fda?.approvalStatus === 'APPROVED' ||
      job.closing?.isClosed ||
      job.currentStage === 'CLOSED' ||
      job.status === 'CLOSED'
    ) return { saved: false };

    const previousJobCalls = this.state.jobCalls;
    const previousReservedJobIds = this.state.reservedJobIds;
    const previousSelectedJobId = this.state.selectedJobId;
    const previousAuditLogs = this.state.auditLogs;
    const deletedJobIds = new Set(
      this.state.auditLogs
        .filter((log) => log.entity === 'VESSEL_CALL' && log.action === 'DELETE')
        .map((log) => log.entityId || ''),
    );
    deletedJobIds.add(jobId);
    this.state.jobCalls = previousJobCalls.filter((item) => item.jobId !== jobId);
    this.state.reservedJobIds = (previousReservedJobIds || []).filter((id) => !deletedJobIds.has(id));
    if (this.state.selectedJobId === jobId) {
      this.state.selectedJobId = this.state.jobCalls[0]?.jobId || '';
    }
    this.audit('DELETE', 'VESSEL_CALL', `Permanently deleted inquiry and vessel call ${jobId}`, jobId);
    if (!this.saveToStorage(false)) {
      this.state.jobCalls = previousJobCalls;
      this.state.reservedJobIds = previousReservedJobIds;
      this.state.selectedJobId = previousSelectedJobId;
      this.state.auditLogs = previousAuditLogs;
      this.notify();
      return { saved: false, error: 'Inquiry gagal dihapus dari database.' };
    }

    await this.apiSaveQueue;
    if (this.apiSyncError) {
      const error = this.apiSyncError instanceof Error
        ? this.apiSyncError.message
        : String(this.apiSyncError);
      this.state.jobCalls = previousJobCalls;
      this.state.reservedJobIds = previousReservedJobIds;
      this.state.selectedJobId = previousSelectedJobId;
      this.state.auditLogs = previousAuditLogs;
      this.stateVersion += 1;
      this.notify();
      return { saved: false, error };
    }

    this.notify();
    return { saved: true };
  }

  public async voidJobAndPersist(
    jobId: string,
    reason: string,
  ): Promise<{ saved: boolean; error?: string }> {
    const job = this.getJob(jobId);
    const normalizedReason = reason.trim();
    if (!job || !normalizedReason || this.actor.role !== 'SALES' || !sameBranch(job.inquiry?.createdByBranch, this.actor.branch)) {
      return { saved: false };
    }

    if (
      job.managerApproval?.status === 'APPROVED' ||
      job.quotation?.epda?.status === 'SUBMITTED' ||
      job.quotation?.epda?.status === 'APPROVED' ||
      job.fda?.fdaApproved ||
      job.fda?.approvalStatus === 'SUBMITTED' ||
      job.fda?.approvalStatus === 'APPROVED' ||
      job.closing?.isClosed ||
      job.currentStage === 'CLOSED' ||
      job.status === 'CLOSED' ||
      job.voidedAt
    ) return { saved: false };

    return this.updateJobAndPersist(jobId, {
      voidedAt: new Date().toISOString(),
      voidedBy: this.actor.name,
      voidReason: normalizedReason,
      currentStage: 'CLOSED',
      status: 'CLOSED',
    }, `VOID vessel call ${jobId}. Alasan: ${normalizedReason}`);
  }

  public async createJob(jobData: Partial<JobCall>): Promise<JobCall> {
    if (this.apiPaymentVoucherWritePending) {
      throw new Error('Request Payment sedang disimpan. Tunggu sebentar sebelum membuat Job.');
    }
    const year = new Date().getFullYear();
    const documentDate = toLocalDate(new Date());
    const actorBranch = this.actor.role === 'SALES'
      ? (this.actor.branch || 'Head Office')
      : (jobData.inquiry?.createdByBranch || getCurrentBranchName());
    const branchCode = branchCodeFor(actorBranch, this.state.branches);
    const previousJobCalls = [...this.state.jobCalls];
    const previousSelectedJobId = this.state.selectedJobId;
    const previousAuditLogs = this.state.auditLogs;
    const deletedJobIds = new Set(
      this.state.auditLogs
        .filter((log) => log.entity === 'VESSEL_CALL' && log.action === 'DELETE')
        .map((log) => log.entityId || ''),
    );
    const activeJobIds = new Set(previousJobCalls.map((job) => job.jobId));
    const existingJobIds = new Set([
      ...activeJobIds,
      ...(this.state.reservedJobIds || []).filter((jobId) => !deletedJobIds.has(jobId)),
    ]);
    const maxSequence = [
      ...activeJobIds,
      ...(this.state.reservedJobIds || []).filter((jobId) => !deletedJobIds.has(jobId)),
    ].reduce((max, jobId) => {
      const sequence = jobNumberSequence(jobId, branchCode, year);
      return Number.isInteger(sequence) && sequence > max ? sequence : max;
    }, 0);
    let nextSeq = maxSequence + 1;
    let generatedJobId = `VC-${branchCode}-${year}-${String(nextSeq).padStart(4, '0')}`;
    const reusableJobId = this.state.auditLogs
      .filter((log) =>
        log.entity === 'VESSEL_CALL' &&
        log.action === 'DELETE' &&
        jobNumberSequence(log.entityId || '', branchCode, year) > 0 &&
        !activeJobIds.has(log.entityId),
      )
      .sort((first, second) => second.timestamp.localeCompare(first.timestamp))
      .find((log) => !existingJobIds.has(log.entityId || ''))?.entityId;
    if (reusableJobId) generatedJobId = reusableJobId;
    while (existingJobIds.has(generatedJobId)) {
      nextSeq += 1;
      generatedJobId = `VC-${branchCode}-${year}-${String(nextSeq).padStart(4, '0')}`;
    }
    const requestedJobId = jobData.jobId?.trim();
    const newJobId = requestedJobId && !existingJobIds.has(requestedJobId) ? requestedJobId : generatedJobId;
    const documentSequence = reusableJobId
      ? jobNumberSequence(reusableJobId, branchCode, year)
      : nextSeq;
    const documentNumberJobId = `VC-${branchCode}-${year}-${String(documentSequence).padStart(4, '0')}`;
    const epdaNo = nextFormNumber(previousJobCalls, 'EPDA', actorBranch, documentDate);
    const fdaNo = nextFormNumber(previousJobCalls, 'FDA', actorBranch, documentDate);

    const newJob: JobCall = {
      jobId: newJobId,
      vesselId: jobData.vesselId || '',
      vesselName: jobData.vesselName || 'MV UNNAMED',
      portId: jobData.portId || '',
      portName: jobData.portName || '',
      customerId: jobData.customerId || '',
      customerName: jobData.customerName || '',
      currency: jobData.currency || 'USD',
      exchangeRateUSDToIDR: 0,
      eta: jobData.eta ?? '',
      etd: jobData.etd ?? '',
      purposeOfCall: jobData.purposeOfCall || 'CARGO_DISCHARGE',
      currentStage: 'INQUIRY',
      status: 'INQUIRY',
      createdAt: new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(),
      updatedAt: new Date().toISOString(),

      inquiry: {
        ...(jobData.inquiry || {}),
        inquiryNo: `INQ-${branchCode}-${year}-${String(documentSequence).padStart(4, '0')}`,
        date: jobData.inquiry?.date || documentDate,
        eta: jobData.inquiry?.eta ?? jobData.eta ?? '',
        etd: jobData.inquiry?.etd ?? jobData.etd ?? '',
        cargoDetails: jobData.inquiry?.cargoDetails || 'General Cargo Inspection / Port Call',
        estimatedDays: jobData.inquiry?.estimatedDays ?? 3,
        specialRequirements: jobData.inquiry?.specialRequirements ?? '',
        status: jobData.inquiry?.status || 'RECEIVED',
        createdBy: jobData.inquiry?.createdBy || 'Sarah Wijaya (SALES)',
        createdByBranch: actorBranch,
        createdByBranchId: this.actor.branchId || getBranchByValue(actorBranch, this.state.branches)?.id,
      },

      quotation: jobData.quotation || {
        epda: {
          quoteNo: epdaNo,
          date: documentDate,
          currency: 'USD',
          totalAmount: 0,
          status: 'DRAFT',
          items: [],
        },
        crewChange: {
          id: `CC-${generatedJobId}`,
          date: documentDate,
          signOnCount: 0,
          signOffCount: 0,
          logisticsCost: 0,
          immigrationVisaCost: 0,
          transportCost: 0,
          totalCostUSD: 0,
          totalCostIDR: 0,
          status: 'PLANNED',
          members: [],
        },
      },

      managerApproval: {
        status: 'PENDING',
      },

      operationalData: {
        statementOfFacts: [
          {
            id: `SOF-INIT-${documentNumberJobId}`,
            timestamp: new Date().toISOString().slice(0, 16).replace('T', ' '),
            event: 'Job opened in MaritimPort system',
          },
        ],
      },

      fda: {
        fdaNo,
        date: documentDate,
        finalBilledToPrincipal: 0,
        fdaApproved: false,
      },

      ap: [],
      ar: [],

      principalInvoice: {
        invoiceNo: `INV-${generatedJobId}`,
        invoiceDate: todayISO(),
        dueDate: new Date(Date.now() + 86400000 * 14).toISOString().slice(0, 10),
        totalAmountUSD: 0,
        totalAmountIDR: 0,
        advanceDeductedUSD: 0,
        advanceDeductedIDR: 0,
        balanceDueUSD: 0,
        balanceDueIDR: 0,
        status: 'DRAFT',
        pdfGenerated: false,
      },

      closing: { isClosed: false },
    };

    this.state.jobCalls = [newJob, ...previousJobCalls];
    this.state.selectedJobId = newJob.jobId;
    this.audit('CREATE', 'VESSEL_CALL', `Created vessel call ${newJob.jobId}`, newJob.jobId);
    if (!apiAuth.enabled) {
      this.state.jobCalls = previousJobCalls;
      this.state.selectedJobId = previousSelectedJobId;
      this.state.auditLogs = previousAuditLogs;
      throw new Error('API XAMPP harus diaktifkan untuk menyimpan nomor EPDA dan FDA.');
    }

    const snapshot = JSON.parse(JSON.stringify(this.state)) as DatabaseState;
    const saveOperation = this.apiSaveQueue.then(async () => {
      if (!this.apiRevision) throw new Error('Revisi database XAMPP tidak tersedia.');
      this.apiRevision = (await dataApi.save(snapshot, this.apiRevision)).revision;
      this.apiSyncError = null;
    });
    this.apiSaveQueue = saveOperation.catch((error: unknown) => {
      this.apiSyncError = error;
      window.dispatchEvent(new CustomEvent('lgm:api-save-error', {
        detail: error instanceof Error ? error.message : String(error),
      }));
    });

    try {
      await saveOperation;
    } catch (error) {
      if (this.getJob(newJob.jobId) === newJob) {
        this.state.jobCalls = this.state.jobCalls.filter((job) => job !== newJob);
        this.state.selectedJobId = previousSelectedJobId;
        this.state.auditLogs = previousAuditLogs;
      }
      this.stateVersion += 1;
      this.notify();
      throw error instanceof Error ? error : new Error(String(error));
    }
    this.notify();
    return newJob;
  }

  // --- Workflow guards / transitions ---
  // One Job/Vessel Call ID owns the complete lifecycle. UI actions should use these guards
  // so a later department cannot bypass an earlier approval.
  public isCrewOnlyJob(jobId: string): boolean {
    const job = this.getJob(jobId);
    return Boolean(
      job
      && (job.purposeOfCall === 'CREW_CHANGE_ONLY' || job.purposeOfCall === 'CREW_PASSENGER_OPERATIONS')
      && (job.quotation?.epda?.items || []).length === 0
      && !(job.quotation?.epda?.totalAmount > 0)
    );
  }

  public canApproveJob(jobId: string): { ok: boolean; message?: string } {
    const job = this.getJob(jobId);
    if (!job) return { ok: false, message: 'Job/Vessel Call tidak ditemukan.' };
    if (job.managerApproval.status === 'APPROVED') return { ok: false, message: 'Job sudah disetujui Manager.' };
    if (!this.isCrewOnlyJob(jobId) && job.quotation.epda.status !== 'SUBMITTED') {
      return { ok: false, message: 'EPDA belum disubmit oleh Sales.' };
    }
    return { ok: true };
  }

  public canFinalizeFDA(jobId: string): { ok: boolean; message?: string } {
    const job = this.getJob(jobId);
    if (!job) return { ok: false, message: 'Job/Vessel Call tidak ditemukan.' };
    if (this.isCrewOnlyJob(jobId)) {
      return { ok: false, message: 'Job crew-only menggunakan FPDA; proses FDA tidak berlaku.' };
    }
    if (job.managerApproval.status !== 'APPROVED') return { ok: false, message: 'FDA belum dapat diproses. Manager Approval harus APPROVED.' };
    if (job.quotation.epda.status !== 'APPROVED') return { ok: false, message: 'EPDA harus APPROVED sebelum FDA.' };
    const approvedVoucherExists = (this.state.paymentVouchers || []).some((voucher) =>
      (voucher.status === 'APPROVED' || voucher.status === 'PAID')
      && voucher.items.some((item) => item.jobNumber.trim() === jobId)
    );
    if (!approvedVoucherExists) {
      return { ok: false, message: `Payment Voucher untuk Job ${jobId} harus dibuat dan disetujui Manager OPS sebelum FDA dikirim.` };
    }
    if (job.fda.approvalStatus === 'SUBMITTED') return { ok: false, message: 'FDA sedang menunggu approval Manager OPS.' };
    if (job.fda.fdaApproved || job.fda.approvalStatus === 'APPROVED') return { ok: false, message: 'FDA untuk Job ini sudah disetujui Manager.' };
    return { ok: true };
  }

  public canApproveFDA(jobId: string): { ok: boolean; message?: string } {
    const job = this.getJob(jobId);
    if (!job) return { ok: false, message: 'Job/Vessel Call tidak ditemukan.' };
    if (this.isCrewOnlyJob(jobId)) {
      return { ok: false, message: 'Job crew-only menggunakan FPDA; approval FDA tidak berlaku.' };
    }
    if (job.fda.approvalStatus !== 'SUBMITTED') return { ok: false, message: 'FDA belum dikirim oleh tim FDA.' };
    if (job.fda.fdaApproved) return { ok: false, message: 'FDA sudah disetujui Manager OPS.' };
    return { ok: true };
  }

  public canCloseJob(
    jobId: string,
    approvedFpda?: { total: number; currency: Currency; exchangeRate: number; pdaNo?: string },
  ): { ok: boolean; message?: string } {
    const job = this.getJob(jobId);
    if (!job) return { ok: false, message: 'Job/Vessel Call tidak ditemukan.' };
    const crewOnlyFpda = this.isCrewOnlyJob(jobId)
      && job.managerApproval?.status === 'APPROVED'
      && Boolean(approvedFpda?.pdaNo)
      && Number(approvedFpda?.total) > 0;
    if (!job.fda.fdaApproved && !crewOnlyFpda) {
      return { ok: false, message: 'Closing belum dapat dilakukan. FDA belum Approved atau FPDA crew-only belum approved.' };
    }
    if ((job.principalReceipts || []).some((receipt) => receipt.refundStatus === 'PENDING')) {
      return { ok: false, message: 'Closing belum dapat dilakukan. Refund lebih bayar masih menunggu transfer.' };
    }
    if (job.principalInvoice?.status !== 'SETTLED') {
      return { ok: false, message: 'Closing belum dapat dilakukan. Tandai pembayaran PAID di AR setelah saldo lunas.' };
    }
    const invoiceCurrency = crewOnlyFpda
      ? approvedFpda.currency
      : job.fda.currency || job.currency || 'IDR';
    const exchangeRate = crewOnlyFpda
      ? approvedFpda.exchangeRate || 0
      : job.fda.exchangeRateUSDToIDR || job.quotation?.epda?.exchangeRateUSDToIDR || 0;
    const rawInvoiceTotal = crewOnlyFpda
      ? approvedFpda.total
      : job.fda.finalBilledToPrincipal
        || job.principalInvoice?.totalAmountUSD
        || Math.max(0, (job.quotation?.epda?.totalAmount || 0) - (job.quotation?.epda?.discountAmount || 0))
        || 0;
    const invoicePrecision = invoiceCurrency === 'IDR' ? 1 : 100;
    const invoiceTotal = Math.round((rawInvoiceTotal + Number.EPSILON) * invoicePrecision) / invoicePrecision;
    const rawReceivedTotal = (job.principalReceipts || []).reduce((sum, receipt) => {
      const receiptCurrency = receipt.currency || job.currency || 'IDR';
      const received = convertPrincipalReceiptAmount(
        job,
        receipt.amount || 0,
        receiptCurrency,
        invoiceCurrency,
        receipt.exchangeRateUSDToIDR,
      );
      const refund = receipt.refundStatus === 'PAID'
        ? convertPrincipalReceiptAmount(
            job,
            receipt.refundAmount || 0,
            receiptCurrency,
            invoiceCurrency,
            receipt.refundExchangeRateUSDToIDR || receipt.exchangeRateUSDToIDR,
          )
        : 0;
      return sum + received - refund;
    }, 0);
    if (!Number.isFinite(rawReceivedTotal)) {
      return { ok: false, message: 'Closing belum dapat dilakukan. Kurs penerimaan atau refund lintas mata uang belum tersedia.' };
    }
    const receivedTotal = Math.round((rawReceivedTotal + Number.EPSILON) * invoicePrecision) / invoicePrecision;
    const outstanding = Math.max(0, invoiceTotal - receivedTotal);
    const floatingPointTolerance = Number.EPSILON * Math.max(1, Math.abs(invoiceTotal), Math.abs(receivedTotal)) * 4;
    if (outstanding > floatingPointTolerance) {
      return { ok: false, message: `Closing belum dapat dilakukan. Sisa tagihan AR ${invoiceCurrency} ${outstanding.toLocaleString('en-US')} belum lunas.` };
    }
    return { ok: true };
  }

  public closeJobWhenPrincipalCollected(
    jobId: string,
    closerName: string,
    approvedFpda?: { total: number; currency: Currency; exchangeRate: number; pdaNo?: string },
  ): boolean {
    const job = this.getJob(jobId);
    const guard = this.canCloseJob(jobId, approvedFpda);
    if (!job || !guard.ok || job.closing.isClosed || job.currentStage === 'CLOSED' || job.status === 'CLOSED') return false;
    return this.recordJobClosure(
      jobId,
      closerName,
      this.isCrewOnlyJob(jobId) && approvedFpda
        ? `Approved FPDA ${approvedFpda.pdaNo || ''} and principal payment fully received.`
        : 'FDA approved and principal payment fully received.',
    );
  }

  // Manager Approval Action
  public approveJobQuote(jobId: string, approverName: string, notes?: string): boolean {
    const job = this.getJob(jobId);
    const guard = this.canApproveJob(jobId);
    if (!job || !guard.ok) return false;
    const crewOnly = this.isCrewOnlyJob(jobId);

    this.audit('APPROVE', 'MANAGER_APPROVAL', `Approved quotation for ${jobId}`, jobId);
    this.updateJob(jobId, {
      status: 'APPROVED',
      currentStage: 'OPERATIONAL',
      quotation: {
        ...job.quotation,
        epda: crewOnly ? job.quotation.epda : { ...job.quotation.epda, status: 'APPROVED' },
      },
      managerApproval: {
        status: 'APPROVED',
        approvedBy: approverName,
        approvedAt: new Date().toISOString(),
        notes: notes || 'Approved by Operations Manager.',
      },
    });
    return true;
  }

  public async approveJobQuoteAndPersist(
    jobId: string,
    approverName: string,
    notes?: string,
  ): Promise<{ saved: boolean; error?: string }> {
    if (!apiAuth.enabled) return { saved: false, error: 'API MariaDB/Hostinger harus aktif untuk approval Job.' };
    try {
      const result = await dataApi.reviewJobApproval({
        jobId,
        decision: 'APPROVED',
        notes: notes?.trim() || 'Approved by Operations Manager.',
      });
      this.apiRevision = result.revision;
      await this.refreshRemote().catch((error: unknown) => {
        console.error('Manager approval refresh failed:', error);
      });
      return { saved: true };
    } catch (error) {
      return {
        saved: false,
        error: error instanceof Error ? error.message : 'Approval Job gagal disimpan.',
      };
    }
  }

  public async rejectJobQuoteAndPersist(
    jobId: string,
    approverName: string,
    notes?: string,
  ): Promise<{ saved: boolean; error?: string }> {
    if (!apiAuth.enabled) return { saved: false, error: 'API MariaDB/Hostinger harus aktif untuk penolakan Job.' };
    try {
      const result = await dataApi.reviewJobApproval({
        jobId,
        decision: 'REJECTED',
        notes: notes?.trim() || 'Rejected: Please review the EPDA Amount.',
      });
      this.apiRevision = result.revision;
      await this.refreshRemote().catch((error: unknown) => {
        console.error('Manager approval refresh failed:', error);
      });
      return { saved: true };
    } catch (error) {
      return {
        saved: false,
        error: error instanceof Error ? error.message : 'Penolakan Job gagal disimpan.',
      };
    }
  }

  public rejectJobQuote(jobId: string, approverName: string, notes?: string): boolean {
    const job = this.getJob(jobId);
    if (!job) return false;
    this.audit('REJECT', 'MANAGER_APPROVAL', `Rejected quotation for ${jobId}`, jobId);
    this.updateJob(jobId, {
      status: 'INQUIRY',
      currentStage: 'QUOTATION',
      quotation: {
        ...job.quotation,
        epda: { ...job.quotation.epda, status: 'DRAFT' },
      },
      managerApproval: {
        status: 'REJECTED',
        approvedBy: approverName,
        approvedAt: new Date().toISOString(),
        notes: notes || 'Rejected: Please review the EPDA Amount.',
      },
    });
    return true;
  }

  public submitFDAForManager(jobId: string, updates: Pick<JobCall, 'fda' | 'ap' | 'ar' | 'principalInvoice'>, submitterName: string): boolean {
    const guard = this.canFinalizeFDA(jobId);
    if (!guard.ok) return false;

    this.updateJob(jobId, {
      ...updates,
      fda: {
        ...updates.fda,
        fdaApproved: false,
        approvalStatus: 'SUBMITTED',
        submittedBy: submitterName,
        submittedAt: new Date().toISOString(),
        approvedBy: undefined,
        approvedAt: undefined,
      },
      currentStage: 'FDA',
      status: 'IN_PROGRESS',
    });
    this.audit('SUBMIT', 'FDA_APPROVAL', `Submitted FDA for Manager approval: ${jobId}`, jobId);
    return true;
  }

  public approveFDA(jobId: string, approverName: string, notes?: string): boolean {
    const job = this.getJob(jobId);
    const guard = this.canApproveFDA(jobId);
    if (!job || !guard.ok) return false;

    this.updateJob(jobId, {
      fda: {
        ...job.fda,
        fdaApproved: true,
        advancePaymentAtApproval: getPrincipalReceiptSummary(
          job,
          job.fda?.currency || job.quotation?.epda?.currency || job.currency || 'IDR',
        ).advanceReceived,
        approvalStatus: 'APPROVED',
        approvedBy: approverName,
        approvedAt: new Date().toISOString(),
        notes: notes || 'FDA disetujui Manager OPS dan diteruskan ke Finance.',
      },
      currentStage: 'AP_AR',
      status: 'IN_PROGRESS',
    });
    this.audit('APPROVE', 'FDA_APPROVAL', `Approved FDA for ${jobId}`, jobId);
    return true;
  }

  public rejectFDA(jobId: string, reviewerName: string, notes?: string): boolean {
    const job = this.getJob(jobId);
    const guard = this.canApproveFDA(jobId);
    if (!job || !guard.ok) return false;

    this.updateJob(jobId, {
      fda: {
        ...job.fda,
        fdaApproved: false,
        approvalStatus: 'REJECTED',
        approvedBy: reviewerName,
        approvedAt: new Date().toISOString(),
        notes: notes || 'FDA dikembalikan untuk revisi oleh Manager OPS.',
      },
      currentStage: 'FDA',
      status: 'IN_PROGRESS',
    });
    this.audit('REJECT', 'FDA_APPROVAL', `Rejected FDA for ${jobId}`, jobId);
    return true;
  }

  public async approveFDAAndPersist(
    jobId: string,
    approverName: string,
    notes?: string,
  ): Promise<{ saved: boolean; error?: string }> {
    if (!apiAuth.enabled) return { saved: false, error: 'API MariaDB/Hostinger harus aktif untuk approval FDA.' };
    try {
      const result = await dataApi.reviewFdaApproval({
        jobId,
        decision: 'APPROVED',
        notes: notes?.trim() || 'FDA disetujui Manager OPS dan diteruskan ke Finance.',
      });
      this.apiRevision = result.revision;
      await this.refreshRemote().catch((error: unknown) => {
        console.error('FDA approval refresh failed:', error);
      });
      return { saved: true };
    } catch (error) {
      return {
        saved: false,
        error: error instanceof Error ? error.message : 'Approval FDA gagal disimpan.',
      };
    }
  }

  public async rejectFDAAndPersist(
    jobId: string,
    reviewerName: string,
    notes?: string,
  ): Promise<{ saved: boolean; error?: string }> {
    if (!apiAuth.enabled) return { saved: false, error: 'API MariaDB/Hostinger harus aktif untuk penolakan FDA.' };
    try {
      const result = await dataApi.reviewFdaApproval({
        jobId,
        decision: 'REJECTED',
        notes: notes?.trim() || 'FDA dikembalikan untuk revisi oleh Manager OPS.',
      });
      this.apiRevision = result.revision;
      await this.refreshRemote().catch((error: unknown) => {
        console.error('FDA rejection refresh failed:', error);
      });
      return { saved: true };
    } catch (error) {
      return {
        saved: false,
        error: error instanceof Error ? error.message : 'Penolakan FDA gagal disimpan.',
      };
    }
  }

  // Close Job Action — only after FDA and AR/Invoice are complete.
  public closeJob(
    jobId: string,
    closerName: string,
    auditNotes?: string,
    approvedFpda?: { total: number; currency: Currency; exchangeRate: number; pdaNo?: string },
  ): boolean {
    const job = this.getJob(jobId);
    const guard = this.canCloseJob(jobId, approvedFpda);
    if (!job || !guard.ok) return false;

    return this.recordJobClosure(jobId, closerName, auditNotes || 'FDA reconciliation and principal invoice settled in full.');
  }

  private recordJobClosure(jobId: string, closerName: string, auditNotes: string): boolean {
    const job = this.getJob(jobId);
    if (!job || job.closing.isClosed || job.currentStage === 'CLOSED' || job.status === 'CLOSED') return false;

    const previousAuditLogs = this.state.auditLogs;
    this.audit('CLOSE', 'VESSEL_CALL', `Closed vessel call ${jobId}`, jobId);
    const saved = this.updateJob(jobId, {
      currentStage: 'CLOSED',
      status: 'CLOSED',
      closing: {
        isClosed: true,
        closedAt: new Date().toISOString(),
        closedBy: closerName,
        postVoyageRemarks: auditNotes,
      },
    });
    if (!saved) {
      this.state.auditLogs = previousAuditLogs;
      this.notify();
      return false;
    }
    return true;
  }
}

export const db = new DatabaseService();
