import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Check,
  X,
  Save,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  ClientRecord,
  ColumnDef,
  formatCurrencyRM,
  safeNum,
  TAX_PAYMENT_FOLLOWUP_STATUSES,
  TAX_PAYMENT_TYPES,
  TAX_PAYMENT_VERIFICATION_STATUSES,
  TaxPaymentFollowUpStatus,
  TaxPaymentRecord,
  TaxPaymentType,
  TaxPaymentVerificationStatus,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { RegisterToolbar } from '../../components/RegisterToolbar';
import { StatusPill } from '../../components/StatusPill';
import { RemarksPreviewCell } from '../../components/RemarksPreviewCell';
import { ClientSelectorField } from '../../components/ClientSelectorField';
import { ExcelColumnFilter } from '../../components/ExcelColumnFilter';
import { useColumnVisibility, usePinnedColumnOffsets } from '../../hooks/useColumnVisibility';
import { useExcelTableFilters } from '../../hooks/useExcelTableFilters';
import { useStaffOptions } from '../../hooks/useStaffOptions';
import { exportToExcel, printRegisterHtml } from '../../lib/exportUtils';
import { addCalendarDays, formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import { findClientRecordForRow, normalizeClientIdKey } from '../../lib/jobUtils';
import { showToast } from '../../lib/toast';
import { ClientModal } from '../ClientMaster/ClientModal';

const PAYMENT_COLUMNS: ColumnDef[] = [
  { key: 'paymentId', label: 'Payment ID', defaultVisible: true },
  { key: 'clientName', label: 'Client Name', defaultVisible: true },
  { key: 'paymentType', label: 'Payment Type', defaultVisible: true },
  { key: 'ya', label: 'YA', defaultVisible: true },
  { key: 'pic', label: 'PIC', defaultVisible: true },
  { key: 'referenceCaseNo', label: 'Reference / Case No.', defaultVisible: true },
  { key: 'dueDate', label: 'Due Date', defaultVisible: true },
  { key: 'amountDue', label: 'Amount Due', defaultVisible: true, align: 'right' },
  { key: 'amountPaid', label: 'Amount Paid', defaultVisible: true, align: 'right' },
  { key: 'outstandingAmount', label: 'Outstanding', defaultVisible: true, align: 'right' },
  { key: 'paymentDate', label: 'Payment Date', defaultVisible: true },
  { key: 'paymentReference', label: 'Payment Ref', defaultVisible: true },
  { key: 'verificationStatus', label: 'Verification', defaultVisible: true },
  { key: 'followUpStatus', label: 'Follow-Up', defaultVisible: true },
  { key: 'remarks', label: 'Remarks', defaultVisible: false },
];

const PAYMENT_COL_WIDTHS: Record<string, string> = {
  paymentId: 'w-[130px] min-w-[130px]',
  clientName: 'min-w-[235px]',
  paymentType: 'min-w-[155px]',
  ya: 'min-w-[75px]',
  pic: 'min-w-[110px]',
  referenceCaseNo: 'min-w-[175px]',
  dueDate: 'min-w-[120px]',
  amountDue: 'min-w-[125px]',
  amountPaid: 'min-w-[125px]',
  outstandingAmount: 'min-w-[125px]',
  paymentDate: 'min-w-[120px]',
  paymentReference: 'min-w-[150px]',
  verificationStatus: 'min-w-[150px]',
  followUpStatus: 'min-w-[165px]',
  remarks: 'min-w-[200px]',
};

const PAYMENT_COL_FALLBACK_WIDTHS: Record<string, number> = {
  paymentId: 130,
  clientName: 235,
  paymentType: 155,
  ya: 75,
  pic: 110,
  referenceCaseNo: 175,
  dueDate: 120,
  amountDue: 125,
  amountPaid: 125,
  outstandingAmount: 125,
  paymentDate: 120,
  paymentReference: 150,
  verificationStatus: 150,
  followUpStatus: 165,
  remarks: 200,
};

const inputCls =
  'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50 disabled:text-slate-500';
const labelCls = 'block text-[11px] font-medium text-slate-600 mb-1';

// =============================================================================
// Record / Edit Tax Payment Modal
// =============================================================================
interface TaxPaymentModalProps {
  open: boolean;
  editing: TaxPaymentRecord | null;
  onClose: () => void;
}

const TaxPaymentModal: React.FC<TaxPaymentModalProps> = ({ open, editing, onClose }) => {
  const { isReadOnly } = useAuth();
  const { clients, saveTaxPayment } = useData();

  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [paymentType, setPaymentType] = useState<TaxPaymentType>('CP204 Instalment');
  const [ya, setYa] = useState(String(new Date().getFullYear()));
  const [referenceCaseNo, setReferenceCaseNo] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [amountDue, setAmountDue] = useState('0');
  const [amountPaid, setAmountPaid] = useState('0');
  const [paymentDate, setPaymentDate] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [verificationStatus, setVerificationStatus] =
    useState<TaxPaymentVerificationStatus>('Not Verified');
  const [followUpStatus, setFollowUpStatus] = useState<TaxPaymentFollowUpStatus>('Pending');
  const [pic, setPic] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const staffOptions = useStaffOptions(pic);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editing) {
      setClientId(editing.clientId);
      setClientName(editing.clientName);
      setPaymentType(editing.paymentType);
      setYa(editing.ya || '');
      setReferenceCaseNo(editing.referenceCaseNo || '');
      setDueDate(editing.dueDate || '');
      setAmountDue(String(editing.amountDue ?? 0));
      setAmountPaid(String(editing.amountPaid ?? 0));
      setPaymentDate(editing.paymentDate || '');
      setPaymentReference(editing.paymentReference || '');
      setVerificationStatus(editing.verificationStatus || 'Not Verified');
      setFollowUpStatus(editing.followUpStatus || 'Pending');
      setPic(editing.pic || '');
      setRemarks(editing.remarks || '');
    } else {
      setClientId('');
      setClientName('');
      setPaymentType('CP204 Instalment');
      setYa(String(new Date().getFullYear()));
      setReferenceCaseNo('');
      setDueDate('');
      setAmountDue('0');
      setAmountPaid('0');
      setPaymentDate('');
      setPaymentReference('');
      setVerificationStatus('Not Verified');
      setFollowUpStatus('Pending');
      setPic('');
      setRemarks('');
    }
  }, [open, editing]);

  if (!open) return null;

  const numDue = Math.max(0, safeNum(amountDue));
  const numPaid = Math.max(0, safeNum(amountPaid));
  const liveOutstanding = Math.max(0, Math.round((numDue - numPaid) * 100) / 100);

  const needsPaymentDate = numPaid > 0 && !paymentDate.trim();
  const verificationBlocked =
    verificationStatus === 'Verified' &&
    (numPaid <= 0 || !paymentDate.trim() || !paymentReference.trim());

  const handleClientSelect = (found: ClientRecord | null) => {
    if (!found) {
      setClientId('');
      setClientName('');
      return;
    }
    setClientId(found.clientId);
    setClientName(found.clientName);
    if (found.taxPic) setPic(found.taxPic);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    setError(null);

    if (!clientId) {
      setError('Please select a client.');
      return;
    }
    if (numPaid > 0 && !paymentDate.trim()) {
      setError('Payment Date is required when Amount Paid is greater than 0.');
      return;
    }
    if (
      verificationStatus === 'Verified' &&
      (numPaid <= 0 || !paymentDate.trim() || !paymentReference.trim())
    ) {
      setError(
        'Payment cannot be marked Verified unless Amount Paid > 0, Payment Date, and Payment Reference are filled.'
      );
      return;
    }

    setSaving(true);
    try {
      await saveTaxPayment(
        {
          paymentId: editing?.paymentId,
          clientId,
          clientName,
          paymentType,
          ya,
          referenceCaseNo,
          dueDate,
          amountDue: numDue,
          amountPaid: numPaid,
          paymentDate,
          paymentReference,
          verificationStatus,
          followUpStatus,
          pic,
          remarks,
        },
        editing?.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save tax payment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900">
              {editing
                ? `${isReadOnly ? 'View' : 'Edit'} Tax Payment (${editing.paymentId})`
                : 'Record Tax Payment'}
            </h3>
            <p className="text-[11px] text-slate-500">
              Track LHDN payments, instalment balances, payment references, and verification status
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Client Picker */}
          <ClientSelectorField
            clients={clients}
            value={clientId}
            onSelectClient={handleClientSelect}
            disabled={isReadOnly}
            required
            label="Client"
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelCls}>Payment Type *</label>
              <select
                disabled={isReadOnly}
                value={paymentType}
                onChange={(e) => setPaymentType(e.target.value as TaxPaymentType)}
                className={inputCls}
              >
                {TAX_PAYMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Year of Assessment (YA)</label>
              <input
                maxLength={16}
                disabled={isReadOnly}
                value={ya}
                onChange={(e) => setYa(e.target.value)}
                placeholder="2026"
                className={`${inputCls} font-mono`}
              />
            </div>
            <div>
              <label className={labelCls}>Due Date</label>
              <input
                type="date"
                disabled={isReadOnly}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-8">
              <label className={labelCls}>
                Reference / Case No. (Bill No., Notice Ref, Instalment No.)
              </label>
              <input
                maxLength={120}
                disabled={isReadOnly}
                value={referenceCaseNo}
                onChange={(e) => setReferenceCaseNo(e.target.value)}
                placeholder="e.g. Bill No. 20260415-001 / Instalment #4"
                className={inputCls}
              />
            </div>
            <div className="sm:col-span-4">
              <label className={labelCls}>PIC</label>
              <select
                disabled={isReadOnly}
                value={pic}
                onChange={(e) => setPic(e.target.value)}
                className={inputCls}
              >
                {staffOptions.map((opt) => (
                  <option key={opt.value || '__blank__'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Financial Calculation Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div>
              <label className={labelCls}>Amount Due (RM) *</label>
              <input
                type="number"
                step="0.01"
                min={0}
                required
                disabled={isReadOnly}
                value={amountDue}
                onChange={(e) => setAmountDue(e.target.value)}
                className={`${inputCls} font-mono text-right`}
              />
            </div>
            <div>
              <label className={labelCls}>Amount Paid (RM)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                disabled={isReadOnly}
                value={amountPaid}
                onChange={(e) => setAmountPaid(e.target.value)}
                className={`${inputCls} font-mono text-right`}
              />
            </div>
            <div>
              <label className={labelCls}>Outstanding Balance (RM)</label>
              <div
                className={`px-2.5 py-1.5 text-xs font-mono tabular-nums font-bold rounded-md border text-right ${
                  liveOutstanding > 0
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {formatCurrencyRM(liveOutstanding)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>
                Payment Date {numPaid > 0 ? <span className="text-rose-600">*</span> : null}
              </label>
              <input
                type="date"
                disabled={isReadOnly}
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className={`${inputCls} font-mono ${needsPaymentDate ? 'border-rose-400' : ''}`}
              />
              {needsPaymentDate && (
                <p className="mt-1 text-[11px] text-rose-600">
                  Required whenever Amount Paid is greater than 0.
                </p>
              )}
            </div>
            <div>
              <label className={labelCls}>
                Payment Reference (FPX / ByrHASiL Receipt No.)
                {verificationStatus === 'Verified' ? <span className="text-rose-600"> *</span> : null}
              </label>
              <input
                maxLength={120}
                disabled={isReadOnly}
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder="e.g. FPX20260415982311"
                className={`${inputCls} font-mono`}
              />
            </div>
            <div>
              <label className={labelCls}>Verification Status</label>
              <select
                disabled={isReadOnly}
                value={verificationStatus}
                onChange={(e) =>
                  setVerificationStatus(e.target.value as TaxPaymentVerificationStatus)
                }
                className={inputCls}
              >
                {TAX_PAYMENT_VERIFICATION_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              {verificationBlocked && (
                <p className="mt-1 text-[11px] text-rose-600">
                  Verified requires Amount Paid &gt; 0, Payment Date, and Payment Reference.
                </p>
              )}
            </div>
            <div>
              <label className={labelCls}>Follow-Up Status</label>
              <select
                disabled={isReadOnly}
                value={followUpStatus}
                onChange={(e) => setFollowUpStatus(e.target.value as TaxPaymentFollowUpStatus)}
                className={inputCls}
              >
                {TAX_PAYMENT_FOLLOWUP_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={labelCls}>Remarks</label>
            <textarea
              rows={2}
              maxLength={2000}
              disabled={isReadOnly}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className={inputCls}
            />
          </div>

          </div>

          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              {isReadOnly ? 'Close' : 'Cancel'}
            </button>
            {!isReadOnly && (
              <button
                type="submit"
                disabled={saving || needsPaymentDate || verificationBlocked}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : editing ? 'Save Changes' : 'Record Payment'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};

// =============================================================================
// Tax Payment Monitor Main View
// =============================================================================
export const TaxPaymentMonitorView: React.FC = () => {
  const { isReadOnly, hasFullOperationalAccess: isManagerOrAdmin } = useAuth();
  const {
    clients,
    jobs,
    taxPayments,
    saveTaxPayment,
    deleteTaxPayment,
    batchDeleteTaxPayments,
    refreshAll,
    refreshing,
  } = useData();
  const [profileClient, setProfileClient] = useState<ClientRecord | null>(null);
  const [syncingFormC, setSyncingFormC] = useState(false);

  // Bulk selection & cleanup modal states
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [cleanSyncedModalOpen, setCleanSyncedModalOpen] = useState(false);
  const [cleaningSynced, setCleaningSynced] = useState(false);

  // Sync Unpaid Form C preview checklist modal state
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncSelection, setSyncSelection] = useState<Record<string, boolean>>({});

  const handleOpenClientProfile = (clientId?: string, clientName?: string) => {
    const matched = findClientRecordForRow(clients, { clientId, clientName });
    if (matched) {
      setProfileClient(matched);
    } else {
      showToast('Client profile not found in Client Master.', 'warning', 2500);
    }
  };

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [verificationFilter, setVerificationFilter] = useState('');
  const [followUpFilter, setFollowUpFilter] = useState('');
  const [yaFilter, setYaFilter] = useState('');

  const {
    visibleColumns,
    pinnedColumns,
    orderedColumns,
    activeColumns,
    pinnedActiveKeys,
    toggleColumn,
    togglePin,
    moveColumn,
    reorderColumn,
    resetColumns,
  } = useColumnVisibility('tax_payments', PAYMENT_COLUMNS, ['paymentId', 'clientName']);
  const { headerRowRef, getHeaderStickyProps, getCellStickyProps } = usePinnedColumnOffsets(
    pinnedActiveKeys,
    PAYMENT_COL_FALLBACK_WIDTHS,
    isManagerOrAdmin ? 38 : 0
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<TaxPaymentRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const in14DaysStr = useMemo(() => addCalendarDays(todayStr, 14), [todayStr]);

  const distinctYas = useMemo(() => {
    const set = new Set<string>();
    for (const p of taxPayments) {
      if (p.ya) set.add(p.ya.trim());
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [taxPayments]);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return taxPayments.filter((p) => {
      if (typeFilter && p.paymentType !== typeFilter) return false;
      if (verificationFilter && p.verificationStatus !== verificationFilter) return false;
      if (followUpFilter && p.followUpStatus !== followUpFilter) return false;
      if (yaFilter && (p.ya || '').trim() !== yaFilter) return false;
      if (q) {
        const hay = `${p.paymentId} ${p.clientName} ${p.clientId} ${p.paymentType} ${p.ya} ${p.pic || ''} ${p.referenceCaseNo} ${p.paymentReference} ${p.remarks}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [taxPayments, typeFilter, verificationFilter, followUpFilter, yaFilter, search]);

  const paymentValueGetters = useMemo(
    () => ({
      paymentId: (p: TaxPaymentRecord) => p.paymentId,
      clientName: (p: TaxPaymentRecord) => p.clientName,
      paymentType: (p: TaxPaymentRecord) => p.paymentType,
      ya: (p: TaxPaymentRecord) => p.ya || '',
      pic: (p: TaxPaymentRecord) => p.pic || '',
      referenceCaseNo: (p: TaxPaymentRecord) => p.referenceCaseNo || '',
      dueDate: (p: TaxPaymentRecord) => formatDateDDMMYYYY(p.dueDate),
      amountDue: (p: TaxPaymentRecord) => p.amountDue,
      amountPaid: (p: TaxPaymentRecord) => p.amountPaid,
      outstandingAmount: (p: TaxPaymentRecord) => p.outstandingAmount,
      paymentDate: (p: TaxPaymentRecord) => formatDateDDMMYYYY(p.paymentDate),
      paymentReference: (p: TaxPaymentRecord) => p.paymentReference || '',
      verificationStatus: (p: TaxPaymentRecord) => p.verificationStatus,
      followUpStatus: (p: TaxPaymentRecord) => p.followUpStatus,
      remarks: (p: TaxPaymentRecord) => p.remarks || '',
    }),
    []
  );

  const excel = useExcelTableFilters(filteredPayments, paymentValueGetters);
  const displayedPayments = excel.rows;

  const totals = useMemo(() => {
    let totalDue = 0;
    let totalPaid = 0;
    let totalOutstanding = 0;
    let dueWithin14Amount = 0;
    let dueWithin14Count = 0;
    let overdueCount = 0;
    let overdueAmount = 0;
    for (const p of displayedPayments) {
      totalDue += safeNum(p.amountDue);
      totalPaid += safeNum(p.amountPaid);
      const out = safeNum(p.outstandingAmount);
      totalOutstanding += out;
      if (out > 0 && p.dueDate) {
        if (p.dueDate < todayStr) {
          overdueCount += 1;
          overdueAmount += out;
        } else if (p.dueDate <= in14DaysStr) {
          dueWithin14Count += 1;
          dueWithin14Amount += out;
        }
      }
    }
    return {
      totalDue,
      totalPaid,
      totalOutstanding,
      dueWithin14Amount,
      dueWithin14Count,
      overdueCount,
      overdueAmount,
    };
  }, [displayedPayments, todayStr, in14DaysStr]);

  // Prune stale selectedIds whenever taxPayments changes
  useEffect(() => {
    const existingSet = new Set(taxPayments.map((p) => p.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [id, checked] of Object.entries(prev)) {
        if (checked && existingSet.has(id)) {
          next[id] = true;
        } else if (checked) {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [taxPayments]);

  const selectedDisplayedRecords = useMemo(
    () => displayedPayments.filter((p) => Boolean(selectedIds[p.id])),
    [displayedPayments, selectedIds]
  );

  const allDisplayedSelected =
    displayedPayments.length > 0 && selectedDisplayedRecords.length === displayedPayments.length;
  const someDisplayedSelected =
    selectedDisplayedRecords.length > 0 && selectedDisplayedRecords.length < displayedPayments.length;

  const toggleSelectAllDisplayed = () => {
    if (allDisplayedSelected) {
      setSelectedIds((prev) => {
        const next = { ...prev };
        for (const p of displayedPayments) delete next[p.id];
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = { ...prev };
        for (const p of displayedPayments) next[p.id] = true;
        return next;
      });
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      if (prev[id]) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: true };
    });
  };

  // Lookup helpers for engaged clients & tracked jobs
  const trackedJobKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const j of jobs) {
      if (j.trackTaxPayment === true) {
        set.add(`${normalizeClientIdKey(j.clientId)}|${(j.ya || '').trim()}`);
      }
    }
    return set;
  }, [jobs]);

  const autoSyncedFormCRecords = useMemo(
    () =>
      taxPayments.filter(
        (p) => p.paymentType === 'Form C Balance Tax' || p.paymentType === 'Form C Balance'
      ),
    [taxPayments]
  );

  const nonEngagedFormCRecords = useMemo(() => {
    return autoSyncedFormCRecords.filter((p) => {
      const matchedClient = findClientRecordForRow(clients, {
        clientId: p.clientId,
        clientName: p.clientName,
      });
      if (matchedClient?.taxPaymentService === 'Yes') return false;
      const jobKey = `${normalizeClientIdKey(p.clientId)}|${(p.ya || '').trim()}`;
      if (trackedJobKeySet.has(jobKey)) return false;
      return true;
    });
  }, [autoSyncedFormCRecords, clients, trackedJobKeySet]);

  interface FormCSyncCandidate {
    key: string;
    jobId: string;
    jobCode: string;
    clientId: string;
    clientName: string;
    ya: string;
    dueAmount: number;
    dueDate: string;
    taxPaymentDate: string;
    taxPaymentStatus: 'Unpaid' | 'Partial' | 'Paid' | '';
    pic: string;
    sourceLabel: 'Client Master' | 'Job Override';
    syncState: 'new' | 'update' | 'synced';
    existing?: TaxPaymentRecord;
  }

  const formCSyncCandidates = useMemo<FormCSyncCandidate[]>(() => {
    const existingByKey = new Map<string, TaxPaymentRecord>();
    for (const p of taxPayments) {
      if (p.paymentType === 'Form C Balance Tax' || p.paymentType === 'Form C Balance') {
        const key = `${normalizeClientIdKey(p.clientId)}|${(p.ya || '').trim()}`;
        if (!existingByKey.has(key)) {
          existingByKey.set(key, p);
        }
      }
    }

    const dedup = new Map<string, FormCSyncCandidate>();
    for (const job of jobs) {
      const isCorporateFormC =
        job.module === 'Corporate' || (job.jobType || '').trim().toLowerCase() === 'form c';
      if (!isCorporateFormC) continue;
      const dueAmount = Math.round(safeNum(job.finalTaxPayable) * 100) / 100;
      if (dueAmount <= 0) continue;

      const matchedClient = findClientRecordForRow(clients, {
        clientId: job.clientId,
        clientName: job.clientName,
      });
      const clientEngaged = matchedClient?.taxPaymentService === 'Yes';
      const jobTracked = job.trackTaxPayment === true;
      if (!clientEngaged && !jobTracked) continue;

      const key = `${normalizeClientIdKey(job.clientId)}|${(job.ya || '').trim()}`;
      if (dedup.has(key)) continue;

      const jobDueDate = (job.finalTaxPayableDate || '').trim();
      const jobPaymentDate = (job.taxPaymentDate || '').trim();
      const jobPaymentStatus = job.taxPaymentStatus || '';
      const jobPic = (job.taxPic || matchedClient?.taxPic || '').trim();
      const jobRef = (job.jobCode || '').trim();
      const existing = existingByKey.get(key);

      let syncState: 'new' | 'update' | 'synced' = 'new';
      if (existing) {
        const nextDueDate = jobDueDate || existing.dueDate || '';
        const nextPayDate = jobPaymentDate || existing.paymentDate || '';
        const nextPic = existing.pic || jobPic;
        const nextRef = existing.referenceCaseNo || jobRef;
        const needsUpdate =
          Math.abs(safeNum(existing.amountDue) - dueAmount) > 0.005 ||
          nextDueDate !== (existing.dueDate || '') ||
          nextPayDate !== (existing.paymentDate || '') ||
          nextPic !== (existing.pic || '') ||
          nextRef !== (existing.referenceCaseNo || '') ||
          (!existing.jobId && Boolean(job.id));
        syncState = needsUpdate ? 'update' : 'synced';
      }

      dedup.set(key, {
        key,
        jobId: job.id,
        jobCode: jobRef,
        clientId: job.clientId,
        clientName: job.clientName,
        ya: (job.ya || '').trim(),
        dueAmount,
        dueDate: jobDueDate,
        taxPaymentDate: jobPaymentDate,
        taxPaymentStatus: jobPaymentStatus,
        pic: jobPic,
        sourceLabel: clientEngaged ? 'Client Master' : 'Job Override',
        syncState,
        existing,
      });
    }

    return Array.from(dedup.values()).sort((a, b) => {
      const order = { new: 0, update: 1, synced: 2 };
      if (order[a.syncState] !== order[b.syncState]) {
        return order[a.syncState] - order[b.syncState];
      }
      return a.clientName.localeCompare(b.clientName);
    });
  }, [jobs, clients, taxPayments]);

  const actionableSyncCandidates = useMemo(
    () => formCSyncCandidates.filter((c) => c.syncState !== 'synced'),
    [formCSyncCandidates]
  );

  const selectedSyncCandidates = useMemo(
    () => actionableSyncCandidates.filter((c) => Boolean(syncSelection[c.key])),
    [actionableSyncCandidates, syncSelection]
  );

  const handleOpenSyncModal = () => {
    if (isReadOnly) return;
    const initial: Record<string, boolean> = {};
    for (const c of actionableSyncCandidates) {
      initial[c.key] = true;
    }
    setSyncSelection(initial);
    setSyncModalOpen(true);
  };

  const handleConfirmSyncFormC = async () => {
    if (isReadOnly || syncingFormC || selectedSyncCandidates.length === 0) return;

    setSyncingFormC(true);
    try {
      let maxSeq = 0;
      for (const p of taxPayments) {
        const m = /(\d+)$/.exec((p.paymentId || p.id || '').trim());
        if (m) {
          const n = Number(m[1]);
          if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
        }
      }

      let createdCount = 0;
      let updatedCount = 0;

      for (const candidate of selectedSyncCandidates) {
        if (candidate.existing) {
          const existing = candidate.existing;
          const nextDueDate = candidate.dueDate || existing.dueDate || '';
          const nextPayDate = candidate.taxPaymentDate || existing.paymentDate || '';
          const nextPic = existing.pic || candidate.pic;
          const nextRef = existing.referenceCaseNo || candidate.jobCode;
          const nextAmountPaid =
            candidate.taxPaymentStatus === 'Paid' && safeNum(existing.amountPaid) <= 0
              ? candidate.dueAmount
              : safeNum(existing.amountPaid);
          const nextFollowUp: TaxPaymentFollowUpStatus =
            candidate.taxPaymentStatus === 'Paid'
              ? existing.verificationStatus === 'Verified'
                ? 'Verified Paid'
                : 'Paid - Pending Verification'
              : candidate.taxPaymentStatus === 'Partial'
              ? 'Partially Paid'
              : existing.followUpStatus;
          await saveTaxPayment(
            {
              paymentId: existing.paymentId,
              jobId: existing.jobId || candidate.jobId,
              clientId: existing.clientId,
              clientName: existing.clientName,
              paymentType: existing.paymentType,
              ya: existing.ya,
              referenceCaseNo: nextRef,
              dueDate: nextDueDate,
              amountDue: candidate.dueAmount,
              amountPaid: nextAmountPaid,
              paymentDate: nextPayDate,
              paymentReference: existing.paymentReference || '',
              verificationStatus: existing.verificationStatus,
              followUpStatus: nextFollowUp,
              pic: nextPic,
              remarks: existing.remarks || '',
            },
            existing.id
          );
          updatedCount += 1;
        } else {
          maxSeq += 1;
          const nextPaymentId = `TAXPAY-${String(maxSeq).padStart(4, '0')}`;
          const initialAmountPaid =
            candidate.taxPaymentStatus === 'Paid' ? candidate.dueAmount : 0;
          const initialFollowUp: TaxPaymentFollowUpStatus =
            candidate.taxPaymentStatus === 'Paid'
              ? 'Paid - Pending Verification'
              : candidate.taxPaymentStatus === 'Partial'
              ? 'Partially Paid'
              : candidate.dueDate && candidate.dueDate < todayStr
              ? 'Overdue'
              : 'Pending';
          await saveTaxPayment({
            paymentId: nextPaymentId,
            jobId: candidate.jobId,
            clientId: candidate.clientId,
            clientName: candidate.clientName,
            paymentType: 'Form C Balance Tax',
            ya: candidate.ya,
            referenceCaseNo: candidate.jobCode,
            dueDate: candidate.dueDate,
            amountDue: candidate.dueAmount,
            amountPaid: initialAmountPaid,
            paymentDate: candidate.taxPaymentDate,
            paymentReference: '',
            verificationStatus: 'Not Verified',
            followUpStatus: initialFollowUp,
            pic: candidate.pic,
            remarks: `Synced from Form C job ${candidate.jobCode || candidate.jobId}`,
          });
          createdCount += 1;
        }
      }

      setSyncModalOpen(false);
      showToast(
        `Form C Sync complete: ${createdCount} created, ${updatedCount} updated.`,
        'success',
        4000
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to sync Form C balances.',
        'error',
        4000
      );
    } finally {
      setSyncingFormC(false);
    }
  };

  const handleConfirmBulkDeleteSelected = async () => {
    if (!isManagerOrAdmin || bulkDeleting) return;
    const ids = selectedDisplayedRecords.map((p) => p.id);
    if (ids.length === 0) return;

    setBulkDeleting(true);
    try {
      const deletedCount = await batchDeleteTaxPayments(
        ids,
        `Bulk deleted ${ids.length} selected tax payment record(s) from Tax Payment Monitor`
      );
      setSelectedIds((prev) => {
        const next = { ...prev };
        for (const id of ids) delete next[id];
        return next;
      });
      setBulkDeleteModalOpen(false);
      showToast(`Deleted ${deletedCount} selected tax payment record(s).`, 'success', 3500);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to delete selected records.',
        'error',
        4000
      );
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleCleanAutoSynced = async (mode: 'non_engaged' | 'all') => {
    if (!isManagerOrAdmin || cleaningSynced) return;
    const targets = mode === 'non_engaged' ? nonEngagedFormCRecords : autoSyncedFormCRecords;
    const ids = targets.map((p) => p.id);
    if (ids.length === 0) {
      showToast('No matching auto-synced Form C balance records to remove.', 'info', 3000);
      return;
    }

    setCleaningSynced(true);
    try {
      const summary =
        mode === 'non_engaged'
          ? `Cleaned ${ids.length} auto-synced Form C Balance Tax record(s) for non-engaged clients`
          : `Cleaned all ${ids.length} auto-synced Form C Balance Tax record(s)`;
      const deletedCount = await batchDeleteTaxPayments(ids, summary);
      setSelectedIds((prev) => {
        const next = { ...prev };
        for (const id of ids) delete next[id];
        return next;
      });
      setCleanSyncedModalOpen(false);
      showToast(
        `Removed ${deletedCount} auto-synced Form C balance tax record(s).`,
        'success',
        4000
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to clean auto-synced records.',
        'error',
        4000
      );
    } finally {
      setCleaningSynced(false);
    }
  };

  const hasActiveFilters = Boolean(
    search.trim() ||
      typeFilter ||
      verificationFilter ||
      followUpFilter ||
      yaFilter ||
      excel.hasActiveColumnFilters
  );

  const handleResetFilters = () => {
    setSearch('');
    setTypeFilter('');
    setVerificationFilter('');
    setFollowUpFilter('');
    setYaFilter('');
    excel.resetColumnFilters();
  };

  const buildExport = () => {
    const cols = activeColumns.map((c) => ({
      key: c.key,
      label: c.label,
    }));
    const rows = displayedPayments.map((p) => ({
      paymentId: p.paymentId,
      clientName: `${p.clientName} (${p.clientId})`,
      paymentType: p.paymentType,
      ya: p.ya || '—',
      pic: p.pic || '—',
      referenceCaseNo: p.referenceCaseNo || '—',
      dueDate: formatDateDDMMYYYY(p.dueDate),
      amountDue: formatCurrencyRM(p.amountDue),
      amountPaid: formatCurrencyRM(p.amountPaid),
      outstandingAmount: formatCurrencyRM(p.outstandingAmount),
      paymentDate: formatDateDDMMYYYY(p.paymentDate),
      paymentReference: p.paymentReference || '—',
      verificationStatus: p.verificationStatus,
      followUpStatus: p.followUpStatus,
      remarks: p.remarks || '',
    }));
    return { cols, rows };
  };

  const handleExportExcel = () => {
    const { cols, rows } = buildExport();
    exportToExcel(`TPMS_Tax_Payments_${todayStr}`, 'Tax Payments', cols, rows);
  };

  const handlePrint = () => {
    const { cols, rows } = buildExport();
    printRegisterHtml(
      'Tax Payment Monitor',
      `Total Due: ${formatCurrencyRM(totals.totalDue)} | Total Paid: ${formatCurrencyRM(
        totals.totalPaid
      )} | Outstanding: ${formatCurrencyRM(totals.totalOutstanding)}`,
      cols,
      rows,
      false
    );
  };

  const handleSavePdf = () => {
    const { cols, rows } = buildExport();
    printRegisterHtml(
      'Tax Payment Monitor',
      `Total Due: ${formatCurrencyRM(totals.totalDue)} | Total Paid: ${formatCurrencyRM(
        totals.totalPaid
      )} | Outstanding: ${formatCurrencyRM(totals.totalOutstanding)}`,
      cols,
      rows,
      true
    );
  };

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await deleteTaxPayment(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const getVerificationColor = (status: TaxPaymentVerificationStatus): string => {
    switch (status) {
      case 'Verified':
        return '#047857';
      case 'Pending Verification':
        return '#d97706';
      case 'Rejected / Mismatch':
        return '#be123c';
      default:
        return '#475569';
    }
  };

  const getFollowUpColor = (status: TaxPaymentFollowUpStatus): string => {
    switch (status) {
      case 'Verified Paid':
        return '#047857';
      case 'Paid - Pending Verification':
        return '#0369a1';
      case 'Partially Paid':
        return '#d97706';
      case 'Overdue':
        return '#be123c';
      case 'On Hold':
        return '#64748b';
      default:
        return '#b45309';
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-lg text-slate-900 tracking-tight">
            Tax Payment Monitor
          </h1>
          <p className="text-xs text-slate-500">
            Track CP204 instalments, Form C balances, audit settlements, penalties, receipts, and LHDN payment verification
          </p>
        </div>
        <button
          type="button"
          onClick={refreshAll}
          disabled={refreshing}
          className="no-print inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Summary KPI Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-slate-500">Total Unpaid Tax (RM)</div>
          <div
            className={`mt-0.5 font-mono tabular-nums text-base font-bold ${
              totals.totalOutstanding > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {formatCurrencyRM(totals.totalOutstanding)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            Total Due: {formatCurrencyRM(totals.totalDue)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-slate-500">Due Within 14 Days (RM)</div>
          <div
            className={`mt-0.5 font-mono tabular-nums text-base font-bold ${
              totals.dueWithin14Amount > 0 ? 'text-amber-700' : 'text-slate-800'
            }`}
          >
            {formatCurrencyRM(totals.dueWithin14Amount)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {totals.dueWithin14Count} item{totals.dueWithin14Count === 1 ? '' : 's'} due ≤ 14 days
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-slate-500">Overdue Payments</div>
          <div
            className={`mt-0.5 font-mono tabular-nums text-base font-bold ${
              totals.overdueCount > 0 ? 'text-rose-700' : 'text-slate-800'
            }`}
          >
            {totals.overdueCount.toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {formatCurrencyRM(totals.overdueAmount)} past due
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-slate-500">Settled / Paid (RM)</div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-emerald-700">
            {formatCurrencyRM(totals.totalPaid)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Filtered register total</div>
        </div>
      </div>

      {/* Toolbar */}
      <RegisterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search Payment ID, client, PIC, reference/case no., FPX receipt, or remarks..."
        hasActiveFilters={hasActiveFilters}
        onResetFilters={handleResetFilters}
        columns={orderedColumns}
        visibleColumns={visibleColumns}
        onToggleColumn={toggleColumn}
        onResetColumns={resetColumns}
        pinnedColumns={pinnedColumns}
        onTogglePin={togglePin}
        onMoveColumn={moveColumn}
        onReorderColumn={reorderColumn}
        onExportExcel={handleExportExcel}
        onPrint={handlePrint}
        onSavePdf={handleSavePdf}
        recordCount={displayedPayments.length}
        totalCount={taxPayments.length}
        primaryAction={
          !isReadOnly ? (
            <div className="flex flex-wrap items-center gap-2">
              {isManagerOrAdmin && selectedDisplayedRecords.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkDeleteModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md whitespace-nowrap shadow-xs"
                  title="Delete all checked rows from Tax Payment Monitor"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Selected ({selectedDisplayedRecords.length})
                </button>
              )}
              {isManagerOrAdmin && autoSyncedFormCRecords.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCleanSyncedModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-md whitespace-nowrap"
                  title="Clean up auto-synced Form C Balance Tax records"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clean Auto-Synced ({autoSyncedFormCRecords.length})
                </button>
              )}
              <button
                type="button"
                onClick={handleOpenSyncModal}
                disabled={syncingFormC}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap disabled:opacity-50"
                title="Preview and sync engaged Form C jobs with Final Tax Payable > 0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingFormC ? 'animate-spin' : ''}`} />
                Sync Unpaid Form C Balances
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingRecord(null);
                  setModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Record Tax Payment
              </button>
            </div>
          ) : undefined
        }
        filters={
          <>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Payment Types</option>
              {TAX_PAYMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              value={verificationFilter}
              onChange={(e) => setVerificationFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Verification</option>
              {TAX_PAYMENT_VERIFICATION_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              value={followUpFilter}
              onChange={(e) => setFollowUpFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Follow-Up Status</option>
              {TAX_PAYMENT_FOLLOWUP_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              value={yaFilter}
              onChange={(e) => setYaFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All YA</option>
              {distinctYas.map((y) => (
                <option key={y} value={y}>
                  YA {y}
                </option>
              ))}
            </select>
          </>
        }
      />

      {/* Register Table */}
      <div className="max-h-[calc(100vh-64px)] overflow-auto relative bg-white border border-slate-200 rounded-lg">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-20 bg-slate-50 shadow-sm border-b border-slate-200 text-slate-700">
            <tr ref={headerRowRef}>
              {isManagerOrAdmin && (
                <th className="sticky top-0 left-0 z-30 bg-slate-50 w-[38px] min-w-[38px] px-2 py-2 text-center border-b border-slate-200 shadow-[inset_-1px_0_0_#e2e8f0] no-print">
                  <input
                    type="checkbox"
                    checked={allDisplayedSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someDisplayedSelected;
                    }}
                    onChange={toggleSelectAllDisplayed}
                    aria-label="Select all displayed tax payments"
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600/30 cursor-pointer"
                  />
                </th>
              )}
              {activeColumns.map((col) => {
                const stickyTh = getHeaderStickyProps(col.key);
                return (
                  <th
                    key={col.key}
                    data-pinned-col={stickyTh['data-pinned-col']}
                    style={stickyTh.style}
                    className={`px-3 py-2 text-xs font-semibold whitespace-nowrap border-b border-slate-200 ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    } ${PAYMENT_COL_WIDTHS[col.key] || 'min-w-[120px]'} ${stickyTh.className}`}
                  >
                    <ExcelColumnFilter
                      columnKey={col.key}
                      title={col.label}
                      values={excel.getColumnValues(col.key)}
                      selectedValues={excel.columnFilters[col.key]}
                      onChangeSelected={(next) => excel.setColumnFilter(col.key, next)}
                      sortDirection={
                        excel.sortState?.key === col.key ? excel.sortState.direction : null
                      }
                      onSort={(dir) => excel.setColumnSort(col.key, dir)}
                      align={col.align === 'right' ? 'right' : 'left'}
                    />
                  </th>
                );
              })}
              <th className="sticky top-0 right-0 z-30 bg-slate-50 px-3 py-2 text-right text-xs font-semibold whitespace-nowrap border-b border-l border-slate-200 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] min-w-[115px] no-print">
                Action
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
              {displayedPayments.length === 0 ? (
                <tr>
                  <td
                    colSpan={activeColumns.length + (isManagerOrAdmin ? 2 : 1)}
                    className="px-4 py-12 text-center text-slate-500"
                  >
                    {taxPayments.length === 0
                      ? 'No tax payments recorded yet. Click "+ Record Tax Payment" to log an entry.'
                      : 'No tax payments match the current filters.'}
                  </td>
                </tr>
              ) : (
                displayedPayments.map((p) => {
                  const isOverdue = p.outstandingAmount > 0 && Boolean(p.dueDate) && p.dueDate < todayStr;
                  const isSelected = Boolean(selectedIds[p.id]);
                  const stickyRowBg = isSelected
                    ? 'bg-teal-50/70 group-hover:bg-teal-50'
                    : 'bg-white group-hover:bg-slate-50';
                  return (
                    <tr
                      key={p.id}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement)?.closest('a, button, input, select, textarea'))
                          return;
                        setEditingRecord(p);
                        setModalOpen(true);
                      }}
                      className={`group align-top ${isSelected ? 'bg-teal-50/40 hover:bg-teal-50/70' : 'hover:bg-slate-50'}`}
                    >
                      {isManagerOrAdmin && (
                        <td
                          className={`sticky left-0 z-10 w-[38px] min-w-[38px] px-2 py-2 text-center shadow-[inset_-1px_0_0_#e2e8f0] no-print ${stickyRowBg}`}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectOne(p.id)}
                            aria-label={`Select ${p.paymentId}`}
                            className="rounded border-slate-300 text-teal-700 focus:ring-teal-600/30 cursor-pointer"
                          />
                        </td>
                      )}
                      {activeColumns.map((col) => {
                        const key = col.key;
                        const stickyTd = getCellStickyProps(key, stickyRowBg);
                        const colWidth = PAYMENT_COL_WIDTHS[key] || 'min-w-[120px]';
                        const wrapTd = (
                          cls: string,
                          content: React.ReactNode,
                          title?: string
                        ) => (
                          <td
                            key={key}
                            style={stickyTd.style}
                            title={title}
                            className={`${cls} ${colWidth} ${stickyTd.className}`}
                          >
                            {content}
                          </td>
                        );

                        switch (key) {
                          case 'paymentId':
                            return wrapTd(
                              'px-3 py-2 font-mono font-semibold text-slate-800 whitespace-nowrap',
                              p.paymentId
                            );
                          case 'clientName':
                            return wrapTd(
                              'px-3 py-2',
                              <div className="flex items-start justify-between gap-1.5">
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenClientProfile(p.clientId, p.clientName)}
                                    className="text-left font-medium text-slate-900 leading-snug hover:underline hover:text-teal-700 cursor-pointer block"
                                    title={`${p.clientName} — Click to open Client Profile`}
                                  >
                                    {p.clientName}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenClientProfile(p.clientId, p.clientName)}
                                    className="text-[11px] font-mono text-slate-400 hover:underline hover:text-teal-700 cursor-pointer block"
                                  >
                                    {p.clientId}
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingRecord(p);
                                    setModalOpen(true);
                                  }}
                                  className="shrink-0 p-1 rounded text-slate-400 hover:text-teal-700 hover:bg-teal-50 transition-colors no-print"
                                  title={isReadOnly ? 'View Tax Payment' : 'Edit Tax Payment'}
                                  aria-label={isReadOnly ? 'View Tax Payment' : 'Edit Tax Payment'}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          case 'paymentType':
                            return wrapTd(
                              'px-3 py-2 text-slate-700 whitespace-nowrap',
                              p.paymentType
                            );
                          case 'ya':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              p.ya || '—'
                            );
                          case 'pic':
                            return wrapTd(
                              'px-3 py-2 text-slate-700 whitespace-nowrap',
                              p.pic || '—'
                            );
                          case 'referenceCaseNo':
                            return wrapTd(
                              'px-3 py-2 text-slate-700 max-w-[180px] truncate',
                              p.referenceCaseNo || '—',
                              p.referenceCaseNo
                            );
                          case 'dueDate':
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              <>
                                <div className="font-mono text-slate-800">
                                  {formatDateDDMMYYYY(p.dueDate)}
                                </div>
                                {isOverdue && (
                                  <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-rose-100 text-rose-700">
                                    Overdue
                                  </span>
                                )}
                              </>
                            );
                          case 'amountDue':
                            return wrapTd(
                              'px-3 py-2 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap',
                              formatCurrencyRM(p.amountDue)
                            );
                          case 'amountPaid':
                            return wrapTd(
                              'px-3 py-2 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap',
                              formatCurrencyRM(p.amountPaid)
                            );
                          case 'outstandingAmount':
                            return wrapTd(
                              'px-3 py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap',
                              <span
                                className={
                                  p.outstandingAmount > 0 ? 'text-rose-700' : 'text-emerald-700'
                                }
                              >
                                {formatCurrencyRM(p.outstandingAmount)}
                              </span>
                            );
                          case 'paymentDate':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              formatDateDDMMYYYY(p.paymentDate)
                            );
                          case 'paymentReference':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              p.paymentReference || '—'
                            );
                          case 'verificationStatus':
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              <StatusPill
                                group="PAYMENT_STATUS"
                                value={p.verificationStatus}
                                customColor={getVerificationColor(p.verificationStatus)}
                              />
                            );
                          case 'followUpStatus':
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              <StatusPill
                                group="PAYMENT_STATUS"
                                value={p.followUpStatus}
                                customColor={getFollowUpColor(p.followUpStatus)}
                              />
                            );
                          case 'remarks':
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              <RemarksPreviewCell
                                text={p.remarks}
                                recordTitle={p.clientName}
                                recordId={p.paymentId || p.clientId}
                                fieldLabel="Payment Remarks"
                              />
                            );
                          default:
                            return wrapTd('px-3 py-2 text-slate-600 whitespace-nowrap', '—');
                        }
                      })}
                      <td className="sticky right-0 z-10 bg-white group-hover:bg-slate-50 border-l border-slate-100 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] px-3 py-2 text-right whitespace-nowrap no-print">
                        {confirmDeleteId === p.id ? (
                          <div className="inline-flex items-center gap-1">
                            <span className="text-[11px] text-rose-700 font-medium mr-1">
                              Delete?
                            </span>
                            <button
                              type="button"
                              disabled={deletingId === p.id}
                              onClick={() => void handleConfirmDelete(p.id)}
                              className="p-1 rounded bg-rose-600 text-white hover:bg-rose-700"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="p-1 rounded bg-slate-200 text-slate-700 hover:bg-slate-300"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRecord(p);
                                setModalOpen(true);
                              }}
                              className="text-xs font-medium text-teal-700 hover:underline"
                            >
                              {isReadOnly ? 'View' : 'Edit'}
                            </button>
                            {isManagerOrAdmin && (
                              <>
                                <span className="text-slate-300">·</span>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  className="text-xs font-medium text-rose-600 hover:text-rose-800 hover:underline"
                                  title="Delete payment"
                                >
                                  Delete
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
          </tbody>
        </table>
      </div>

      <TaxPaymentModal
        open={modalOpen}
        editing={editingRecord}
        onClose={() => setModalOpen(false)}
      />

      <ClientModal
        open={Boolean(profileClient)}
        client={profileClient}
        onClose={() => setProfileClient(null)}
      />

      {/* Sync Unpaid Form C Balances — Engaged Clients Preview Checklist Modal */}
      {syncModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 no-print">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div>
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Sync Unpaid Form C Balances — Engaged Clients
                </h3>
                <p className="text-[11px] text-slate-500">
                  Only clients with <span className="font-semibold text-slate-700">Tax Payment Service = Yes</span> in Client Master (or jobs with <span className="font-semibold text-slate-700">Track in Tax Payment Monitor</span> checked) are eligible.
                </p>
              </div>
              <button
                type="button"
                disabled={syncingFormC}
                onClick={() => setSyncModalOpen(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
              {formCSyncCandidates.length === 0 ? (
                <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 rounded-lg bg-slate-50/50 px-6">
                  <p className="text-xs font-semibold text-slate-800">
                    No eligible engaged Form C balance tax jobs found
                  </p>
                  <p className="text-[11px] text-slate-500 max-w-lg mx-auto">
                    Enable <span className="font-semibold text-slate-700">Tax Payment Service = Yes</span> in Client Master (or toggle the column directly in Client Master), or check{' '}
                    <span className="font-semibold text-slate-700">Track in Tax Payment Monitor</span> inside a Corporate Form C job with Balance Tax Payable &gt; RM 0.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2">
                    <div className="text-slate-700">
                      <span className="font-semibold">{formCSyncCandidates.length}</span> eligible job(s) ·{' '}
                      <span className="font-semibold text-teal-800">{actionableSyncCandidates.length}</span> ready to sync ·{' '}
                      <span className="text-slate-500">
                        {formCSyncCandidates.length - actionableSyncCandidates.length} already up to date
                      </span>
                    </div>
                    {actionableSyncCandidates.length > 0 && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const next: Record<string, boolean> = {};
                            for (const c of actionableSyncCandidates) next[c.key] = true;
                            setSyncSelection(next);
                          }}
                          className="text-[11px] font-medium text-teal-700 hover:underline"
                        >
                          Select All ({actionableSyncCandidates.length})
                        </button>
                        <span className="text-slate-300">·</span>
                        <button
                          type="button"
                          onClick={() => setSyncSelection({})}
                          className="text-[11px] font-medium text-slate-600 hover:underline"
                        >
                          Clear
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="w-9 px-2.5 py-2 text-center">
                            <input
                              type="checkbox"
                              disabled={actionableSyncCandidates.length === 0}
                              checked={
                                actionableSyncCandidates.length > 0 &&
                                selectedSyncCandidates.length === actionableSyncCandidates.length
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  const next: Record<string, boolean> = {};
                                  for (const c of actionableSyncCandidates) next[c.key] = true;
                                  setSyncSelection(next);
                                } else {
                                  setSyncSelection({});
                                }
                              }}
                              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600/30"
                            />
                          </th>
                          <th className="px-3 py-2 text-left font-semibold">Client</th>
                          <th className="px-3 py-2 text-left font-semibold">YA</th>
                          <th className="px-3 py-2 text-left font-semibold">Engagement</th>
                          <th className="px-3 py-2 text-right font-semibold">Balance Tax (RM)</th>
                          <th className="px-3 py-2 text-left font-semibold">Due Date</th>
                          <th className="px-3 py-2 text-left font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {formCSyncCandidates.map((c) => {
                          const disabled = c.syncState === 'synced';
                          const checked = !disabled && Boolean(syncSelection[c.key]);
                          return (
                            <tr
                              key={c.key}
                              className={disabled ? 'bg-slate-50/60 text-slate-400' : 'hover:bg-slate-50'}
                            >
                              <td className="px-2.5 py-2 text-center">
                                <input
                                  type="checkbox"
                                  disabled={disabled || syncingFormC}
                                  checked={checked}
                                  onChange={(e) =>
                                    setSyncSelection((prev) => ({
                                      ...prev,
                                      [c.key]: e.target.checked,
                                    }))
                                  }
                                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600/30 disabled:opacity-40"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <div className="font-medium text-slate-900">{c.clientName}</div>
                                <div className="text-[11px] font-mono text-slate-400">
                                  {c.clientId} {c.jobCode ? `· ${c.jobCode}` : ''}
                                </div>
                              </td>
                              <td className="px-3 py-2 font-mono whitespace-nowrap">{c.ya || '—'}</td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <span
                                  className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                                    c.sourceLabel === 'Client Master'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-sky-50 text-sky-700 border-sky-200'
                                  }`}
                                >
                                  {c.sourceLabel}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                                {formatCurrencyRM(c.dueAmount)}
                              </td>
                              <td className="px-3 py-2 font-mono whitespace-nowrap">
                                {formatDateDDMMYYYY(c.dueDate)}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                {c.syncState === 'new' ? (
                                  <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold bg-teal-50 text-teal-800 border border-teal-200">
                                    New
                                  </span>
                                ) : c.syncState === 'update' ? (
                                  <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                    Update
                                  </span>
                                ) : (
                                  <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                                    Already Synced
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={syncingFormC}
                onClick={() => setSyncModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={syncingFormC || selectedSyncCandidates.length === 0}
                onClick={() => void handleConfirmSyncFormC()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingFormC ? 'animate-spin' : ''}`} />
                {syncingFormC
                  ? 'Syncing...'
                  : `Sync Selected (${selectedSyncCandidates.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Selected Confirmation Modal */}
      {bulkDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 no-print">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2.5 bg-rose-50/70">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
              <h3 className="font-display font-bold text-sm text-slate-900">
                Delete {selectedDisplayedRecords.length} Selected Record
                {selectedDisplayedRecords.length === 1 ? '' : 's'}?
              </h3>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-600">
              <p>
                This will permanently remove{' '}
                <span className="font-semibold text-slate-900">
                  {selectedDisplayedRecords.length}
                </span>{' '}
                selected tax payment record{selectedDisplayedRecords.length === 1 ? '' : 's'} from
                Tax Payment Monitor and record the bulk deletion in the Audit Trail.
              </p>
              <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                Underlying Corporate Form C jobs and Client Master records will not be affected.
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setBulkDeleteModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => void handleConfirmBulkDeleteSelected()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {bulkDeleting ? 'Deleting...' : `Delete ${selectedDisplayedRecords.length} Record(s)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean Auto-Synced Form C Balance Records Modal */}
      {cleanSyncedModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 no-print">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-rose-50/70">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Clean Auto-Synced Form C Balance Tax Records
                </h3>
              </div>
              <button
                type="button"
                disabled={cleaningSynced}
                onClick={() => setCleanSyncedModalOpen(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/60"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs text-slate-600">
              <p>
                Found{' '}
                <span className="font-semibold text-slate-900">
                  {autoSyncedFormCRecords.length}
                </span>{' '}
                Form C Balance Tax record(s) in Tax Payment Monitor, including{' '}
                <span className="font-semibold text-rose-700">
                  {nonEngagedFormCRecords.length}
                </span>{' '}
                for clients who are not flagged for Tax Payment Service.
              </p>

              <div className="space-y-2.5">
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">
                      Remove Non-Engaged Clients Only
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Deletes Form C Balance Tax rows where Client Master{' '}
                      <span className="font-mono">Tax Payment Service ≠ Yes</span> and job tracking is off.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={cleaningSynced || nonEngagedFormCRecords.length === 0}
                    onClick={() => void handleCleanAutoSynced('non_engaged')}
                    className="shrink-0 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-white border border-rose-300 hover:bg-rose-50 rounded-md disabled:opacity-40 whitespace-nowrap"
                  >
                    {cleaningSynced
                      ? 'Cleaning...'
                      : `Delete (${nonEngagedFormCRecords.length})`}
                  </button>
                </div>

                <div className="p-3 rounded-lg border border-rose-200 bg-rose-50/40 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-rose-900">
                      Delete All Synced Form C Balance Tax Records
                    </div>
                    <div className="text-[11px] text-rose-700/80 mt-0.5">
                      Clears all {autoSyncedFormCRecords.length} Form C Balance Tax records so you can start completely clean and re-sync only engaged clients.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={cleaningSynced || autoSyncedFormCRecords.length === 0}
                    onClick={() => void handleCleanAutoSynced('all')}
                    className="shrink-0 px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md disabled:opacity-40 whitespace-nowrap"
                  >
                    {cleaningSynced
                      ? 'Cleaning...'
                      : `Delete All (${autoSyncedFormCRecords.length})`}
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                All bulk removals are logged to the Admin Audit Trail. Corporate Form C jobs are never deleted.
              </p>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end">
              <button
                type="button"
                disabled={cleaningSynced}
                onClick={() => setCleanSyncedModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
