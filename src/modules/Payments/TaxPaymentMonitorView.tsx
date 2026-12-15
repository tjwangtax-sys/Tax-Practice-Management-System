import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Layers,
  X,
  Save,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Pencil,
  Trash2,
  Calendar,
  CalendarClock,
  Copy,
  SlidersHorizontal,
  Search,
  ShieldCheck,
  Wand2,
  FileSpreadsheet,
  Wrench,
} from 'lucide-react';
import {
  ClientRecord,
  ColumnDef,
  formatCurrencyRM,
  isClientInactive,
  NavigationFilterPreset,
  safeNum,
  SettingValue,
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
import {
  ActiveFilterChip,
  ActiveFilterChipsBar,
  buildExcelColumnFilterChips,
} from '../../components/ActiveFilterChipsBar';
import { useColumnVisibility, usePinnedColumnOffsets } from '../../hooks/useColumnVisibility';
import { useExcelTableFilters } from '../../hooks/useExcelTableFilters';
import { useStaffOptions } from '../../hooks/useStaffOptions';
import { exportToExcel, printRegisterHtml } from '../../lib/exportUtils';
import { addCalendarDays, formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  extractYaYear,
  findClientRecordForRow,
  getClientAttentionHintByLookup,
  getClientNameHighlightClassByLookup,
  isIndividualCp500Job,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import { showToast } from '../../lib/toast';
import { ClientModal } from '../ClientMaster/ClientModal';
import { MonthlyPaymentControlSheet } from './MonthlyPaymentControlSheet';
import {
  computeCp204BasisDates,
  computeCp204CurrentEstimatedTax,
  generateTwelveCp204Instalments,
  getCp204InstalmentCountForYa,
  normalizeCp204Instalments,
  splitCp204InstalmentAmounts,
} from '../CP204/cp204Utils';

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
  followUpStatus: 'min-w-[190px]',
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
  followUpStatus: 190,
  remarks: 200,
};

const inputCls =
  'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50 disabled:text-slate-500';
const labelCls = 'block text-[11px] font-medium text-slate-600 mb-1';

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatMonthLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec((ym || '').trim());
  if (!m) return ym || '';
  const idx = Number(m[2]) - 1;
  return `${MONTH_SHORT_NAMES[idx] || m[2]} ${m[1]}`;
}

function extractInstalmentNumber(ref?: string): number | null {
  if (!ref) return null;
  const m =
    /#0*(\d{1,2})(?:\s*\/\s*\d{1,2})?/i.exec(ref) ||
    /instalment\s*(?:no\.?\s*)?0*(\d{1,2})/i.exec(ref);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 1 && n <= 12 ? n : null;
}

function parseOptionalMoney(raw?: string | number | null): number {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw).replace(/[^0-9.-]/g, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function splitAmountEvenly(total: number, count: number): number[] {
  if (count <= 0) return [];
  const safeTotal = Math.max(0, Math.round(total * 100) / 100);
  const base = Math.floor((safeTotal / count) * 100) / 100;
  const out: number[] = [];
  let running = 0;
  for (let i = 0; i < count; i++) {
    if (i === count - 1) {
      out.push(Math.max(0, Math.round((safeTotal - running) * 100) / 100));
    } else {
      out.push(base);
      running = Math.round((running + base) * 100) / 100;
    }
  }
  return out;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback for restricted iframe permissions
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const LEGACY_GENERIC_PAYMENT_STATUS_CODES = new Set([
  'UNPAID',
  'PARTIAL',
  'PAID',
  'OVERDUE',
]);

function normalizePaymentStatusToken(val?: string | null): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function isSelfPaymentStatusValue(status?: string | null): boolean {
  return normalizePaymentStatusToken(status) === 'self payment';
}

function buildPaymentFollowUpOptions(
  paymentStatusSettings: SettingValue[],
  currentValue?: string | null
): string[] {
  const options: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string | null) => {
    const val = (raw || '').trim();
    if (!val) return;
    const key = val.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    options.push(val);
  };

  for (const st of TAX_PAYMENT_FOLLOWUP_STATUSES) {
    add(st);
  }

  for (const item of paymentStatusSettings) {
    if (!item.active) continue;
    const codeUpper = (item.code || '').trim().toUpperCase();
    const label = (item.displayName || item.code || '').trim();
    if (!label) continue;
    if (LEGACY_GENERIC_PAYMENT_STATUS_CODES.has(codeUpper)) continue;
    add(label);
  }

  if (currentValue) {
    add(currentValue);
  }

  return options;
}

function getFollowUpSelectClasses(status: string): string {
  if (isSelfPaymentStatusValue(status)) {
    return 'bg-slate-100 text-indigo-800 border-indigo-200 focus:border-indigo-500';
  }
  switch (status) {
    case 'Verified Paid':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 focus:border-emerald-500';
    case 'Paid - Pending Verification':
      return 'bg-sky-50 text-sky-800 border-sky-200 focus:border-sky-500';
    case 'Reminder Sent':
      return 'bg-blue-50 text-blue-800 border-blue-200 focus:border-blue-500';
    case 'Partially Paid':
      return 'bg-amber-50 text-amber-800 border-amber-200 focus:border-amber-500';
    case 'Overdue':
      return 'bg-rose-50 text-rose-800 border-rose-200 focus:border-rose-500';
    case 'On Hold':
      return 'bg-slate-100 text-slate-700 border-slate-200 focus:border-slate-400';
    default:
      return 'bg-amber-50/70 text-amber-900 border-amber-200 focus:border-amber-500';
  }
}

// =============================================================================
// Record / Edit Tax Payment Modal
// =============================================================================
interface TaxPaymentModalPreset {
  followUpStatus?: TaxPaymentFollowUpStatus;
  verificationStatus?: TaxPaymentVerificationStatus;
  amountPaid?: number;
  paymentDate?: string;
  focusReference?: boolean;
  helperBanner?: string;
}

interface TaxPaymentModalProps {
  open: boolean;
  editing: TaxPaymentRecord | null;
  preset?: TaxPaymentModalPreset | null;
  onClose: () => void;
}

const TaxPaymentModal: React.FC<TaxPaymentModalProps> = ({ open, editing, preset, onClose }) => {
  const { isReadOnly } = useAuth();
  const { clients, saveTaxPayment, getSettingsByGroup } = useData();
  const paymentRefInputRef = useRef<HTMLInputElement | null>(null);
  const modalTodayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);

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
      setAmountPaid(
        String(preset?.amountPaid !== undefined ? preset.amountPaid : (editing.amountPaid ?? 0))
      );
      setPaymentDate(
        preset?.paymentDate !== undefined ? preset.paymentDate : editing.paymentDate || ''
      );
      setPaymentReference(editing.paymentReference || '');
      setVerificationStatus(
        preset?.verificationStatus || editing.verificationStatus || 'Not Verified'
      );
      setFollowUpStatus(preset?.followUpStatus || editing.followUpStatus || 'Pending');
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
    if (preset?.focusReference) {
      const timer = window.setTimeout(() => {
        paymentRefInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [open, editing, preset]);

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
          {preset?.helperBanner && !isReadOnly && (
            <div className="flex items-start gap-2 p-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{preset.helperBanner}</span>
            </div>
          )}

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
                ref={paymentRefInputRef}
                maxLength={120}
                disabled={isReadOnly}
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder="e.g. FPX20260415982311"
                className={`${inputCls} font-mono ${
                  verificationStatus === 'Verified' && !paymentReference.trim()
                    ? 'border-amber-400 ring-1 ring-amber-200'
                    : ''
                }`}
              />
            </div>
            <div>
              <label className={labelCls}>Verification Status</label>
              <select
                disabled={isReadOnly}
                value={verificationStatus}
                onChange={(e) => {
                  const nextVer = e.target.value as TaxPaymentVerificationStatus;
                  setVerificationStatus(nextVer);
                  if (nextVer === 'Verified') {
                    if (numPaid <= 0 && numDue > 0) setAmountPaid(String(numDue));
                    if (!paymentDate.trim()) setPaymentDate(modalTodayStr);
                    setFollowUpStatus('Verified Paid');
                  } else if (followUpStatus === 'Verified Paid') {
                    setFollowUpStatus(
                      nextVer === 'Pending Verification'
                        ? 'Paid - Pending Verification'
                        : 'Pending'
                    );
                  }
                }}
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
                onChange={(e) => {
                  const nextFu = e.target.value as TaxPaymentFollowUpStatus;
                  setFollowUpStatus(nextFu);
                  if (nextFu === 'Paid - Pending Verification') {
                    if (numPaid <= 0 && numDue > 0) setAmountPaid(String(numDue));
                    if (!paymentDate.trim()) setPaymentDate(modalTodayStr);
                    if (verificationStatus !== 'Pending Verification') {
                      setVerificationStatus('Pending Verification');
                    }
                  } else if (nextFu === 'Verified Paid') {
                    if (numPaid <= 0 && numDue > 0) setAmountPaid(String(numDue));
                    if (!paymentDate.trim()) setPaymentDate(modalTodayStr);
                    setVerificationStatus('Verified');
                  } else if (verificationStatus === 'Verified') {
                    setVerificationStatus(
                      nextFu === 'Partially Paid' ? 'Pending Verification' : 'Not Verified'
                    );
                  }
                }}
                className={inputCls}
              >
                {buildPaymentFollowUpOptions(
                  getSettingsByGroup('PAYMENT STATUS'),
                  followUpStatus
                ).map((st) => (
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
                {saving
                  ? 'Saving...'
                  : preset?.verificationStatus === 'Verified'
                  ? 'Confirm Paid to LHDN'
                  : editing
                  ? 'Save Changes'
                  : 'Record Payment'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};

// =============================================================================
// Lump-Sum Multi-Instalment Payment Allocation Modal
// =============================================================================
interface LumpSumAllocationModalProps {
  open: boolean;
  onClose: () => void;
}

const LumpSumAllocationModal: React.FC<LumpSumAllocationModalProps> = ({ open, onClose }) => {
  const { isReadOnly } = useAuth();
  const { clients, taxPayments, batchUpdateTaxPayments } = useData();
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayStr);
  const [paymentReference, setPaymentReference] = useState('');
  const [totalAmountStr, setTotalAmountStr] = useState('');
  const [targetMode, setTargetMode] = useState<'pending_verification' | 'verified'>(
    'pending_verification'
  );
  const [includeNonInstalments, setIncludeNonInstalments] = useState(false);
  const [sharedRemarks, setSharedRemarks] = useState('');
  const [selectedRowIds, setSelectedRowIds] = useState<Record<string, boolean>>({});
  const [allocatedAmounts, setAllocatedAmounts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setClientId('');
    setClientName('');
    setPaymentDate(todayStr);
    setPaymentReference('');
    setTotalAmountStr('');
    setTargetMode('pending_verification');
    setIncludeNonInstalments(false);
    setSharedRemarks('');
    setSelectedRowIds({});
    setAllocatedAmounts({});
    setError(null);
  }, [open, todayStr]);

  // Quick-pick list of clients that currently have 2+ open/overdue instalments
  const multiInstalmentClients = useMemo(() => {
    const counts = new Map<string, { clientId: string; clientName: string; count: number; total: number }>();
    for (const p of taxPayments) {
      if (p.paymentType !== 'CP204 Instalment' && p.paymentType !== 'CP500 Instalment') continue;
      if (safeNum(p.outstandingAmount) <= 0.005 || isPaidToLhdnDone(p) || isSelfPayment(p)) continue;
      const key = normalizeClientIdKey(p.clientId);
      if (!key) continue;
      const prev = counts.get(key) || {
        clientId: p.clientId,
        clientName: p.clientName,
        count: 0,
        total: 0,
      };
      prev.count += 1;
      prev.total = Math.round((prev.total + safeNum(p.outstandingAmount)) * 100) / 100;
      counts.set(key, prev);
    }
    return Array.from(counts.values())
      .filter((c) => c.count >= 2)
      .sort((a, b) => b.count - a.count || a.clientName.localeCompare(b.clientName))
      .slice(0, 8);
  }, [taxPayments]);

  const clientOpenRows = useMemo(() => {
    const normCid = normalizeClientIdKey(clientId);
    if (!normCid) return [];
    return taxPayments
      .filter((p) => {
        if (normalizeClientIdKey(p.clientId) !== normCid) return false;
        if (safeNum(p.outstandingAmount) <= 0.005 || isPaidToLhdnDone(p) || isSelfPayment(p)) return false;
        if (
          !includeNonInstalments &&
          p.paymentType !== 'CP204 Instalment' &&
          p.paymentType !== 'CP500 Instalment'
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const da = (a.dueDate || '9999-12-31').trim();
        const db = (b.dueDate || '9999-12-31').trim();
        if (da !== db) return da.localeCompare(db);
        return (a.paymentId || '').localeCompare(b.paymentId || '');
      });
  }, [taxPayments, clientId, includeNonInstalments]);

  const otherOpenBalanceCount = useMemo(() => {
    const normCid = normalizeClientIdKey(clientId);
    if (!normCid) return 0;
    return taxPayments.filter(
      (p) =>
        normalizeClientIdKey(p.clientId) === normCid &&
        safeNum(p.outstandingAmount) > 0.005 &&
        !isPaidToLhdnDone(p) &&
        !isSelfPayment(p) &&
        p.paymentType !== 'CP204 Instalment' &&
        p.paymentType !== 'CP500 Instalment'
    ).length;
  }, [taxPayments, clientId]);

  const handleSelectClient = (found: ClientRecord | null) => {
    setError(null);
    setSelectedRowIds({});
    setAllocatedAmounts({});
    setTotalAmountStr('');
    if (!found) {
      setClientId('');
      setClientName('');
      return;
    }
    setClientId(found.clientId);
    setClientName(found.clientName);
  };

  const selectedRows = useMemo(
    () => clientOpenRows.filter((r) => Boolean(selectedRowIds[r.id])),
    [clientOpenRows, selectedRowIds]
  );

  const totalAmountNum = Math.max(0, Math.round(safeNum(totalAmountStr) * 100) / 100);
  const selectedOutstandingSum = useMemo(
    () =>
      Math.round(
        selectedRows.reduce((sum, r) => sum + safeNum(r.outstandingAmount), 0) * 100
      ) / 100,
    [selectedRows]
  );
  const allocatedTotal = useMemo(
    () =>
      Math.round(
        selectedRows.reduce(
          (sum, r) => sum + Math.max(0, Math.round(safeNum(allocatedAmounts[r.id]) * 100) / 100),
          0
        ) * 100
      ) / 100,
    [selectedRows, allocatedAmounts]
  );
  const allocationDiff = Math.round((totalAmountNum - allocatedTotal) * 100) / 100;

  const hasOverAllocatedRow = useMemo(
    () =>
      selectedRows.some((r) => {
        const alloc = Math.round(safeNum(allocatedAmounts[r.id]) * 100) / 100;
        return alloc > safeNum(r.outstandingAmount) + 0.005;
      }),
    [selectedRows, allocatedAmounts]
  );

  const toggleRow = (row: TaxPaymentRecord, checked: boolean) => {
    setError(null);
    setSelectedRowIds((prev) => {
      const next = { ...prev };
      if (checked) next[row.id] = true;
      else delete next[row.id];
      return next;
    });
    setAllocatedAmounts((prev) => {
      const next = { ...prev };
      if (checked) {
        const existingVal = Math.round(safeNum(next[row.id]) * 100) / 100;
        if (existingVal <= 0) {
          const out = Math.round(safeNum(row.outstandingAmount) * 100) / 100;
          if (totalAmountNum > 0) {
            const currentAllocated = selectedRows.reduce(
              (s, r) => s + Math.max(0, Math.round(safeNum(prev[r.id]) * 100) / 100),
              0
            );
            const remaining = Math.max(
              0,
              Math.round((totalAmountNum - currentAllocated) * 100) / 100
            );
            const suggested = remaining > 0 ? Math.min(out, remaining) : out;
            next[row.id] = suggested.toFixed(2);
          } else {
            next[row.id] = out.toFixed(2);
          }
        }
      } else {
        delete next[row.id];
      }
      return next;
    });
  };

  const handleToggleAllRows = (checked: boolean) => {
    setError(null);
    if (!checked) {
      setSelectedRowIds({});
      setAllocatedAmounts({});
      return;
    }
    const nextSel: Record<string, boolean> = {};
    const nextAmt: Record<string, string> = {};
    if (totalAmountNum > 0) {
      let remaining = totalAmountNum;
      for (const r of clientOpenRows) {
        nextSel[r.id] = true;
        const out = Math.round(safeNum(r.outstandingAmount) * 100) / 100;
        const take = Math.min(out, Math.max(0, Math.round(remaining * 100) / 100));
        nextAmt[r.id] = take > 0 ? take.toFixed(2) : '0.00';
        remaining = Math.max(0, Math.round((remaining - take) * 100) / 100);
      }
    } else {
      for (const r of clientOpenRows) {
        nextSel[r.id] = true;
        nextAmt[r.id] = (Math.round(safeNum(r.outstandingAmount) * 100) / 100).toFixed(2);
      }
    }
    setSelectedRowIds(nextSel);
    setAllocatedAmounts(nextAmt);
  };

  const handleAutoDistribute = () => {
    setError(null);
    if (totalAmountNum <= 0) {
      setError('Enter a Total Amount Paid greater than RM 0.00 before auto-distributing.');
      return;
    }
    // If rows are already selected, distribute across selected rows (oldest due date first).
    // Otherwise, auto-select rows from oldest due date until the lump sum is fully distributed.
    const targets = selectedRows.length > 0 ? selectedRows : clientOpenRows;
    if (targets.length === 0) return;

    let remaining = totalAmountNum;
    const nextSel: Record<string, boolean> = selectedRows.length > 0 ? { ...selectedRowIds } : {};
    const nextAmt: Record<string, string> = {};
    for (const r of targets) {
      const out = Math.round(safeNum(r.outstandingAmount) * 100) / 100;
      const take = Math.min(out, Math.max(0, Math.round(remaining * 100) / 100));
      if (selectedRows.length === 0) {
        if (take > 0) {
          nextSel[r.id] = true;
          nextAmt[r.id] = take.toFixed(2);
        }
      } else {
        nextAmt[r.id] = take.toFixed(2);
      }
      remaining = Math.max(0, Math.round((remaining - take) * 100) / 100);
    }
    setSelectedRowIds(nextSel);
    setAllocatedAmounts(nextAmt);
  };

  const handleMatchSelectedOutstanding = () => {
    setError(null);
    const targets = selectedRows.length > 0 ? selectedRows : clientOpenRows;
    if (targets.length === 0) return;
    const nextSel: Record<string, boolean> = {};
    const nextAmt: Record<string, string> = {};
    let sum = 0;
    for (const r of targets) {
      const out = Math.round(safeNum(r.outstandingAmount) * 100) / 100;
      nextSel[r.id] = true;
      nextAmt[r.id] = out.toFixed(2);
      sum = Math.round((sum + out) * 100) / 100;
    }
    setSelectedRowIds(nextSel);
    setAllocatedAmounts(nextAmt);
    setTotalAmountStr(sum.toFixed(2));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly || saving) return;
    setError(null);

    if (!clientId) {
      setError('Please select a client.');
      return;
    }
    if (!paymentDate.trim()) {
      setError('Payment Date is required.');
      return;
    }
    const positiveAllocations = selectedRows
      .map((row) => ({
        row,
        alloc: Math.max(0, Math.round(safeNum(allocatedAmounts[row.id]) * 100) / 100),
      }))
      .filter((x) => x.alloc > 0);

    if (positiveAllocations.length === 0) {
      setError('Select at least one open instalment and enter an allocation amount greater than RM 0.00.');
      return;
    }
    if (hasOverAllocatedRow) {
      setError('One or more rows have an allocated amount exceeding their current outstanding balance.');
      return;
    }
    if (totalAmountNum > 0 && Math.abs(totalAmountNum - allocatedTotal) > 0.01) {
      setError(
        `Allocated total (${formatCurrencyRM(allocatedTotal)}) must match Total Amount Paid (${formatCurrencyRM(
          totalAmountNum
        )}). Click "Auto-Distribute" or adjust per-row amounts.`
      );
      return;
    }
    if (targetMode === 'verified' && !paymentReference.trim()) {
      setError('Payment Ref / Receipt No. is required when marking instalments as Verified Paid.');
      return;
    }

    setSaving(true);
    try {
      const trimmedRef = paymentReference.trim();
      const trimmedNote = sharedRemarks.trim();
      const totalApplied = positiveAllocations.reduce(
        (sum, x) => Math.round((sum + x.alloc) * 100) / 100,
        0
      );

      const updates = positiveAllocations.map(({ row, alloc }) => {
        const prevPaid = Math.round(safeNum(row.amountPaid) * 100) / 100;
        const due = Math.round(safeNum(row.amountDue) * 100) / 100;
        const nextPaid = Math.round((prevPaid + alloc) * 100) / 100;
        const nextOut = Math.max(0, Math.round((due - nextPaid) * 100) / 100);
        const isFullySettled = nextOut <= 0.005;

        const nextVerification: TaxPaymentVerificationStatus =
          targetMode === 'verified' && isFullySettled ? 'Verified' : 'Pending Verification';
        const nextFollowUp: TaxPaymentFollowUpStatus = isFullySettled
          ? targetMode === 'verified'
            ? 'Verified Paid'
            : 'Paid - Pending Verification'
          : 'Partially Paid';

        const prevRef = (row.paymentReference || '').trim();
        const combinedRef = !trimmedRef
          ? prevRef
          : !prevRef || prevRef === trimmedRef
          ? trimmedRef
          : `${prevRef} / ${trimmedRef}`;

        const allocTag = `Lump-sum allocation RM ${alloc.toFixed(2)} of RM ${totalApplied.toFixed(
          2
        )} on ${formatDateDDMMYYYY(paymentDate)}${trimmedRef ? ` (Ref: ${trimmedRef})` : ''}${
          trimmedNote ? ` — ${trimmedNote}` : ''
        }`;
        const prevRemarks = (row.remarks || '').trim();
        const combinedRemarks = prevRemarks ? `${prevRemarks} | ${allocTag}` : allocTag;

        return {
          id: row.id,
          record: {
            paymentId: row.paymentId,
            jobId: row.jobId,
            clientId: row.clientId,
            clientName: row.clientName,
            paymentType: row.paymentType,
            ya: row.ya,
            referenceCaseNo: row.referenceCaseNo,
            dueDate: row.dueDate,
            amountDue: due,
            amountPaid: nextPaid,
            paymentDate: paymentDate.trim(),
            paymentReference: combinedRef,
            verificationStatus: nextVerification,
            followUpStatus: nextFollowUp,
            pic: row.pic || '',
            remarks: combinedRemarks,
          },
        };
      });

      const auditSummary = `Lump-sum allocation of ${formatCurrencyRM(totalApplied)} across ${
        updates.length
      } instalment(s) for ${clientName} (${clientId}) on ${paymentDate}${
        trimmedRef ? ` [Ref: ${trimmedRef}]` : ''
      }`;

      const updatedCount = await batchUpdateTaxPayments(updates, auditSummary);
      showToast(
        `Lump-sum allocation saved: ${formatCurrencyRM(totalApplied)} applied across ${updatedCount} instalment${
          updatedCount === 1 ? '' : 's'
        }.`,
        'success',
        4000
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save lump-sum allocation.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 no-print">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900 flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-teal-700" />
              Lump-Sum Multi-Instalment Payment Allocation
            </h3>
            <p className="text-[11px] text-slate-500">
              Apply one shared receipt and payment date across multiple open or overdue instalments for a client in a single batch.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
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

            {/* Step 1: Client Selection */}
            <div className="space-y-2">
              <ClientSelectorField
                clients={clients}
                value={clientId}
                onSelectClient={handleSelectClient}
                disabled={isReadOnly || saving}
                required
                label="Client"
              />
              {!clientId && multiInstalmentClients.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                  <span className="font-medium text-slate-600">Clients with 2+ open instalments:</span>
                  {multiInstalmentClients.map((mc) => (
                    <button
                      key={mc.clientId}
                      type="button"
                      onClick={() => {
                        const found = clients.find(
                          (c) => normalizeClientIdKey(c.clientId) === normalizeClientIdKey(mc.clientId)
                        );
                        if (found) {
                          handleSelectClient(found);
                        } else {
                          setClientId(mc.clientId);
                          setClientName(mc.clientName);
                          setSelectedRowIds({});
                          setAllocatedAmounts({});
                        }
                      }}
                      className="px-2 py-0.5 rounded border border-teal-200 bg-teal-50/70 text-teal-800 hover:bg-teal-100 font-medium cursor-pointer"
                    >
                      {mc.clientName} ({mc.count})
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Step 2: Shared Payment Details */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <label className={labelCls}>
                  Payment Date <span className="text-rose-600">*</span>
                </label>
                <input
                  type="date"
                  required
                  disabled={isReadOnly || saving}
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className={labelCls}>
                  Payment Ref / Receipt No.
                  {targetMode === 'verified' ? <span className="text-rose-600"> *</span> : null}
                </label>
                <input
                  type="text"
                  maxLength={80}
                  disabled={isReadOnly || saving}
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="e.g. FPX20261214982311"
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className={labelCls}>
                  Total Amount Paid (RM) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  disabled={isReadOnly || saving}
                  value={totalAmountStr}
                  onChange={(e) => setTotalAmountStr(e.target.value)}
                  placeholder="0.00"
                  className={`${inputCls} font-mono text-right font-semibold`}
                />
              </div>
              <div>
                <label className={labelCls}>Target Status (Fully Settled Rows)</label>
                <select
                  disabled={isReadOnly || saving}
                  value={targetMode}
                  onChange={(e) =>
                    setTargetMode(e.target.value as 'pending_verification' | 'verified')
                  }
                  className={inputCls}
                >
                  <option value="pending_verification">Paid - Pending Verification</option>
                  <option value="verified">Verified Paid (LHDN Done)</option>
                </select>
              </div>
              <div className="sm:col-span-4">
                <label className={labelCls}>Shared Remarks (Optional)</label>
                <input
                  type="text"
                  maxLength={300}
                  disabled={isReadOnly || saving}
                  value={sharedRemarks}
                  onChange={(e) => setSharedRemarks(e.target.value)}
                  placeholder="e.g. 1-off lump-sum bank transfer covering 3 monthly instalments"
                  className={inputCls}
                />
              </div>
            </div>

            {/* Step 3: Client Open / Overdue Instalments Table */}
            {clientId && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-xs font-semibold text-slate-800">
                      Open / Overdue Instalments ({clientOpenRows.length})
                    </h4>
                    {otherOpenBalanceCount > 0 && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeNonInstalments}
                          onChange={(e) => setIncludeNonInstalments(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700 focus:ring-teal-600/30"
                        />
                        Include {otherOpenBalanceCount} other open balance
                        {otherOpenBalanceCount === 1 ? '' : 's'}
                      </label>
                    )}
                  </div>

                  {clientOpenRows.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleAutoDistribute}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md cursor-pointer"
                        title="Distribute Total Amount Paid sequentially from oldest due date first"
                      >
                        <Wand2 className="w-3 h-3" />
                        Auto-Distribute (Oldest First)
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleMatchSelectedOutstanding}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
                        title="Fill exact outstanding amounts and set Total Amount Paid to match"
                      >
                        Match {selectedRows.length > 0 ? 'Selected' : 'All'} Outstanding
                      </button>
                    </div>
                  )}
                </div>

                {clientOpenRows.length === 0 ? (
                  <div className="py-8 text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/50 text-xs text-slate-500">
                    No open or overdue CP204 / CP500 instalments found for {clientName || clientId}.
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-lg overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="w-9 px-2.5 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={
                                clientOpenRows.length > 0 &&
                                selectedRows.length === clientOpenRows.length
                              }
                              onChange={(e) => handleToggleAllRows(e.target.checked)}
                              aria-label="Select all open instalments"
                              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600/30 cursor-pointer"
                            />
                          </th>
                          <th className="px-2.5 py-2 text-left font-semibold">Instalment / Ref</th>
                          <th className="px-2.5 py-2 text-left font-semibold">YA</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Due Date</th>
                          <th className="px-2.5 py-2 text-right font-semibold">Amount Due</th>
                          <th className="px-2.5 py-2 text-right font-semibold">Outstanding</th>
                          <th className="px-2.5 py-2 text-right font-semibold w-[140px]">
                            Allocate (RM)
                          </th>
                          <th className="px-2.5 py-2 text-left font-semibold">Result</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {clientOpenRows.map((row) => {
                          const checked = Boolean(selectedRowIds[row.id]);
                          const out = Math.round(safeNum(row.outstandingAmount) * 100) / 100;
                          const alloc = checked
                            ? Math.max(0, Math.round(safeNum(allocatedAmounts[row.id]) * 100) / 100)
                            : 0;
                          const isOverdue = Boolean(row.dueDate) && row.dueDate < todayStr;
                          const isOverAlloc = checked && alloc > out + 0.005;
                          const isFull = checked && alloc > 0 && Math.abs(out - alloc) <= 0.005;
                          const isPartial = checked && alloc > 0 && alloc < out - 0.005;
                          return (
                            <tr
                              key={row.id}
                              className={checked ? 'bg-teal-50/40' : 'hover:bg-slate-50'}
                            >
                              <td className="px-2.5 py-2 text-center">
                                <input
                                  type="checkbox"
                                  disabled={saving}
                                  checked={checked}
                                  onChange={(e) => toggleRow(row, e.target.checked)}
                                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600/30 cursor-pointer"
                                />
                              </td>
                              <td className="px-2.5 py-2">
                                <div className="font-medium text-slate-900">
                                  {row.referenceCaseNo || row.paymentType}
                                </div>
                                <div className="text-[10px] font-mono text-slate-400">
                                  {row.paymentId} · {row.paymentType}
                                </div>
                              </td>
                              <td className="px-2.5 py-2 font-mono whitespace-nowrap">
                                {row.ya || '—'}
                              </td>
                              <td className="px-2.5 py-2 font-mono whitespace-nowrap">
                                <div>{formatDateDDMMYYYY(row.dueDate)}</div>
                                {isOverdue && (
                                  <span className="inline-block px-1.5 py-0.2 rounded text-[10px] font-semibold bg-rose-100 text-rose-700">
                                    Overdue
                                  </span>
                                )}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                {formatCurrencyRM(row.amountDue)}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono tabular-nums font-semibold text-rose-700 whitespace-nowrap">
                                {formatCurrencyRM(out)}
                              </td>
                              <td className="px-2.5 py-1.5">
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  max={out}
                                  disabled={!checked || saving}
                                  value={checked ? allocatedAmounts[row.id] ?? '' : ''}
                                  onChange={(e) =>
                                    setAllocatedAmounts((prev) => ({
                                      ...prev,
                                      [row.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="0.00"
                                  className={`w-full px-2 py-1 text-xs font-mono text-right bg-white border rounded focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:bg-slate-100 disabled:text-slate-400 ${
                                    isOverAlloc
                                      ? 'border-rose-400 text-rose-700'
                                      : 'border-slate-200 text-slate-900'
                                  }`}
                                />
                              </td>
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                {isOverAlloc ? (
                                  <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-700">
                                    Exceeds Due
                                  </span>
                                ) : isFull ? (
                                  <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    {targetMode === 'verified' ? 'Verified Paid' : 'Full Settlement'}
                                  </span>
                                ) : isPartial ? (
                                  <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                    Partial (Bal {formatCurrencyRM(out - alloc)})
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Live Reconciliation Bar */}
                {clientOpenRows.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs">
                    <div className="flex flex-wrap items-center gap-4">
                      <span>
                        Selected Outstanding:{' '}
                        <span className="font-mono font-semibold text-slate-800">
                          {formatCurrencyRM(selectedOutstandingSum)}
                        </span>
                      </span>
                      <span>
                        Allocated ({selectedRows.length} row{selectedRows.length === 1 ? '' : 's'}):{' '}
                        <span className="font-mono font-bold text-teal-800">
                          {formatCurrencyRM(allocatedTotal)}
                        </span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {totalAmountNum > 0 ? (
                        Math.abs(allocationDiff) <= 0.01 ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Balanced ({formatCurrencyRM(totalAmountNum)})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-2">
                            <span
                              className={`font-mono font-semibold ${
                                allocationDiff < 0 ? 'text-rose-700' : 'text-amber-700'
                              }`}
                            >
                              {allocationDiff > 0
                                ? `Unallocated: ${formatCurrencyRM(allocationDiff)}`
                                : `Over-allocated: ${formatCurrencyRM(Math.abs(allocationDiff))}`}
                            </span>
                            {allocatedTotal > 0 && (
                              <button
                                type="button"
                                onClick={() => setTotalAmountStr(allocatedTotal.toFixed(2))}
                                className="text-[11px] font-medium text-teal-700 hover:underline cursor-pointer"
                              >
                                Set Total = {formatCurrencyRM(allocatedTotal)}
                              </button>
                            )}
                          </span>
                        )
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          Enter Total Amount Paid or click Match Outstanding
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                !clientId ||
                !paymentDate.trim() ||
                allocatedTotal <= 0 ||
                hasOverAllocatedRow ||
                (totalAmountNum > 0 && Math.abs(allocationDiff) > 0.01) ||
                (targetMode === 'verified' && !paymentReference.trim())
              }
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving
                ? 'Saving Batch...'
                : `Save Allocation (${selectedRows.filter((r) => safeNum(allocatedAmounts[r.id]) > 0).length} Row${
                    selectedRows.filter((r) => safeNum(allocatedAmounts[r.id]) > 0).length === 1
                      ? ''
                      : 's'
                  })`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

function isAutoSyncedInstalmentRecord(p: TaxPaymentRecord): boolean {
  if (p.paymentType !== 'CP204 Instalment' && p.paymentType !== 'CP500 Instalment') return false;
  const remarks = (p.remarks || '').trim();
  const ref = (p.referenceCaseNo || '').trim();
  return (
    /^synced from cp(204|500)/i.test(remarks) ||
    /^cp(204|500)\s+instalment\s+#\d{2}\/(?:06|11|12)$/i.test(ref)
  );
}

// =============================================================================
// Tax Payment Monitor Main View
// =============================================================================
type PaymentStageTab = 'monthly_sheet' | 'collection' | 'lhdn_done' | 'all';

function isPaidToLhdnDone(
  p: Pick<TaxPaymentRecord, 'followUpStatus' | 'verificationStatus'>
): boolean {
  return p.followUpStatus === 'Verified Paid' || p.verificationStatus === 'Verified';
}

function isSelfPayment(p: Pick<TaxPaymentRecord, 'followUpStatus'>): boolean {
  return isSelfPaymentStatusValue(p.followUpStatus);
}

interface TaxPaymentMonitorViewProps {
  initialFilter?: NavigationFilterPreset | null;
}

export const TaxPaymentMonitorView: React.FC<TaxPaymentMonitorViewProps> = ({ initialFilter }) => {
  const { isReadOnly, isAdmin, hasFullOperationalAccess: isManagerOrAdmin } = useAuth();
  const {
    clients,
    jobs,
    cp204Records,
    taxPayments,
    settings,
    getSettingsByGroup,
    saveCp204,
    saveTaxPayment,
    batchUpdateTaxPayments,
    deleteTaxPayment,
    batchDeleteTaxPayments,
    refreshAll,
    refreshing,
  } = useData();

  const paymentStatusSettings = useMemo(
    () => getSettingsByGroup('PAYMENT STATUS'),
    [getSettingsByGroup]
  );

  const followUpStatusOptions = useMemo(
    () => buildPaymentFollowUpOptions(paymentStatusSettings),
    [paymentStatusSettings]
  );
  const [profileClient, setProfileClient] = useState<ClientRecord | null>(null);
  const [syncingFormC, setSyncingFormC] = useState(false);

  // Sync CP204 / CP500 Instalments preview modal state
  const [instalmentSyncModalOpen, setInstalmentSyncModalOpen] = useState(false);
  const [instalmentSyncSelection, setInstalmentSyncSelection] = useState<Record<string, boolean>>({});
  const [instalmentModalTypeFilter, setInstalmentModalTypeFilter] = useState<
    'all' | 'CP204 Instalment' | 'CP500 Instalment'
  >('all');
  const [instalmentModalMonth, setInstalmentModalMonth] = useState('');
  const [instalmentModalCutoffDate, setInstalmentModalCutoffDate] = useState('');
  const [instalmentModalHidePastDue, setInstalmentModalHidePastDue] = useState(true);
  const [instalmentModalClientSearch, setInstalmentModalClientSearch] = useState('');
  const [instalmentModalPicFilter, setInstalmentModalPicFilter] = useState('');
  const [instalmentModalYaFilter, setInstalmentModalYaFilter] = useState('');
  const [syncingInstalments, setSyncingInstalments] = useState(false);

  // Lump-Sum Multi-Instalment Payment Allocation modal state
  const [lumpSumModalOpen, setLumpSumModalOpen] = useState(false);

  // Inline follow-up & copy reminder UI feedback state
  const [updatingFollowUpId, setUpdatingFollowUpId] = useState<string | null>(null);
  const [copiedPaymentId, setCopiedPaymentId] = useState<string | null>(null);

  // Bulk selection & cleanup modal states
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [cleanSyncedModalOpen, setCleanSyncedModalOpen] = useState(false);
  const [cleaningSynced, setCleaningSynced] = useState(false);
  const [cleanInstalmentsModalOpen, setCleanInstalmentsModalOpen] = useState(false);
  const [cleaningInstalments, setCleaningInstalments] = useState(false);
  const [cleanInstalmentsProtectPaid, setCleanInstalmentsProtectPaid] = useState(true);

  // Sync Unpaid Form C preview checklist modal state
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncSelection, setSyncSelection] = useState<Record<string, boolean>>({});
  const [syncMenuOpen, setSyncMenuOpen] = useState(false);
  const syncMenuRef = useRef<HTMLDivElement>(null);
  const [adminMaintOpen, setAdminMaintOpen] = useState(false);
  const adminMaintRef = useRef<HTMLDivElement>(null);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const moreFiltersRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!syncMenuOpen && !moreFiltersOpen && !adminMaintOpen) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (syncMenuRef.current && !syncMenuRef.current.contains(e.target as Node)) {
        setSyncMenuOpen(false);
      }
      if (adminMaintRef.current && !adminMaintRef.current.contains(e.target as Node)) {
        setAdminMaintOpen(false);
      }
      if (moreFiltersRef.current && !moreFiltersRef.current.contains(e.target as Node)) {
        setMoreFiltersOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSyncMenuOpen(false);
        setAdminMaintOpen(false);
        setMoreFiltersOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [syncMenuOpen, adminMaintOpen, moreFiltersOpen]);

  const handleOpenClientProfile = (clientId?: string, clientName?: string) => {
    const matched = findClientRecordForRow(clients, { clientId, clientName });
    if (matched) {
      setProfileClient(matched);
    } else {
      showToast('Client profile not found in Client Master.', 'warning', 2500);
    }
  };

  const [stageTab, setStageTab] = useState<PaymentStageTab>('monthly_sheet');
  const [sheetInitialMonth, setSheetInitialMonth] = useState<string | undefined>(undefined);
  const [monthlySummaryExpanded, setMonthlySummaryExpanded] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [verificationFilter, setVerificationFilter] = useState('');
  const [followUpFilter, setFollowUpFilter] = useState('');
  const [yaFilter, setYaFilter] = useState('');
  const [monthFilter, setMonthFilter] = useState('');
  const [overdueOnlyFilter, setOverdueOnlyFilter] = useState(false);

  useEffect(() => {
    if (!initialFilter) return;
    setSearch(initialFilter.search || '');
    setTypeFilter(initialFilter.paymentType || '');
    setVerificationFilter('');
    setFollowUpFilter(initialFilter.followUpStatus || '');
    setYaFilter(initialFilter.ya || '');
    setMonthFilter(initialFilter.dueMonth || '');
    setOverdueOnlyFilter(Boolean(initialFilter.overdueOnly));
    if (initialFilter.dueMonth) {
      setSheetInitialMonth(initialFilter.dueMonth);
    }
    if (initialFilter.paymentView) {
      setStageTab(initialFilter.paymentView);
    } else if (initialFilter.followUpStatus === 'Verified Paid') {
      setStageTab('lhdn_done');
    } else if (initialFilter.overdueOnly) {
      setStageTab('collection');
    } else if (initialFilter.search) {
      setStageTab('all');
    } else {
      setStageTab('monthly_sheet');
    }
    setCurrentPage(1);
  }, [initialFilter?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleStageTabChange = (nextTab: PaymentStageTab) => {
    setStageTab(nextTab);
    setCurrentPage(1);
    if (nextTab === 'collection') {
      if (followUpFilter === 'Verified Paid') setFollowUpFilter('');
      if (verificationFilter === 'Verified') setVerificationFilter('');
    } else if (nextTab === 'lhdn_done') {
      if (followUpFilter && followUpFilter !== 'Verified Paid') setFollowUpFilter('');
      if (verificationFilter && verificationFilter !== 'Verified') setVerificationFilter('');
      if (overdueOnlyFilter) setOverdueOnlyFilter(false);
    }
  };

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
  const [modalPreset, setModalPreset] = useState<TaxPaymentModalPreset | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const openPaymentModal = (
    record: TaxPaymentRecord | null,
    preset: TaxPaymentModalPreset | null = null
  ) => {
    setEditingRecord(record);
    setModalPreset(preset);
    setModalOpen(true);
  };

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const currentMonthStr = useMemo(() => todayStr.slice(0, 7), [todayStr]);
  const in14DaysStr = useMemo(() => addCalendarDays(todayStr, 14), [todayStr]);

  const distinctYas = useMemo(() => {
    const set = new Set<string>();
    for (const p of taxPayments) {
      if (p.ya) set.add(p.ya.trim());
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [taxPayments]);

  const baseFilteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return taxPayments.filter((p) => {
      if (typeFilter && p.paymentType !== typeFilter) return false;
      if (verificationFilter && p.verificationStatus !== verificationFilter) return false;
      if (followUpFilter && p.followUpStatus !== followUpFilter) return false;
      if (yaFilter && (p.ya || '').trim() !== yaFilter) return false;
      if (monthFilter && !(p.dueDate || '').startsWith(monthFilter)) return false;
      if (overdueOnlyFilter) {
        const isOverdueUnpaid =
          safeNum(p.outstandingAmount) > 0 &&
          !isPaidToLhdnDone(p) &&
          !isSelfPayment(p) &&
          Boolean(p.dueDate) &&
          p.dueDate < todayStr;
        if (!isOverdueUnpaid) return false;
      }
      if (q) {
        const hay = `${p.paymentId} ${p.clientName} ${p.clientId} ${p.paymentType} ${p.ya} ${p.pic || ''} ${p.referenceCaseNo} ${p.paymentReference} ${p.remarks}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    taxPayments,
    typeFilter,
    verificationFilter,
    followUpFilter,
    yaFilter,
    monthFilter,
    overdueOnlyFilter,
    todayStr,
    search,
  ]);

  const stageCounts = useMemo(() => {
    let collection = 0;
    let lhdnDone = 0;
    for (const p of baseFilteredPayments) {
      if (isPaidToLhdnDone(p)) {
        lhdnDone += 1;
      } else {
        collection += 1;
      }
    }
    return {
      collection,
      lhdn_done: lhdnDone,
      all: baseFilteredPayments.length,
    };
  }, [baseFilteredPayments]);

  const filteredPayments = useMemo(() => {
    if (stageTab === 'collection') {
      return baseFilteredPayments.filter((p) => !isPaidToLhdnDone(p));
    }
    if (stageTab === 'lhdn_done') {
      return baseFilteredPayments.filter((p) => isPaidToLhdnDone(p));
    }
    return baseFilteredPayments;
  }, [baseFilteredPayments, stageTab]);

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

  useEffect(() => {
    setCurrentPage(1);
  }, [
    stageTab,
    search,
    typeFilter,
    verificationFilter,
    followUpFilter,
    yaFilter,
    monthFilter,
    overdueOnlyFilter,
    excel.columnFilters,
    excel.sortState,
  ]);

  const totalPages = pageSize > 0 ? Math.max(1, Math.ceil(displayedPayments.length / pageSize)) : 1;
  const safePage = Math.min(currentPage, totalPages);
  const paginatedPayments = useMemo(() => {
    if (pageSize <= 0) return displayedPayments;
    const start = (safePage - 1) * pageSize;
    return displayedPayments.slice(start, start + pageSize);
  }, [displayedPayments, pageSize, safePage]);

  const pageStartIndex =
    displayedPayments.length === 0 ? 0 : pageSize > 0 ? (safePage - 1) * pageSize + 1 : 1;
  const pageEndIndex =
    pageSize > 0 ? Math.min(safePage * pageSize, displayedPayments.length) : displayedPayments.length;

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
      if (out > 0 && p.dueDate && !isPaidToLhdnDone(p) && !isSelfPayment(p)) {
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

  const stageTotals = useMemo(() => {
    let totalDue = 0;
    let pendingCollectionAmount = 0;
    let pendingCollectionCount = 0;
    let dueWithin14Amount = 0;
    let dueWithin14Count = 0;
    let overdueCount = 0;
    let overdueAmount = 0;
    let collectedPendingLhdnAmount = 0;
    let collectedPendingLhdnCount = 0;
    let paidToLhdnAmount = 0;
    let paidToLhdnCount = 0;
    let selfPaymentCount = 0;

    for (const p of baseFilteredPayments) {
      const due = safeNum(p.amountDue);
      const paid = safeNum(p.amountPaid);
      const out = safeNum(p.outstandingAmount);
      totalDue += due;

      if (isPaidToLhdnDone(p)) {
        paidToLhdnCount += 1;
        paidToLhdnAmount += paid > 0 ? paid : due;
      } else if (isSelfPayment(p)) {
        selfPaymentCount += 1;
      } else {
        if (paid > 0) {
          collectedPendingLhdnCount += 1;
          collectedPendingLhdnAmount += paid;
        }
        if (out > 0) {
          pendingCollectionCount += 1;
          pendingCollectionAmount += out;
          if (p.dueDate) {
            if (p.dueDate < todayStr) {
              overdueCount += 1;
              overdueAmount += out;
            } else if (p.dueDate <= in14DaysStr) {
              dueWithin14Count += 1;
              dueWithin14Amount += out;
            }
          }
        }
      }
    }

    return {
      totalDue,
      pendingCollectionAmount,
      pendingCollectionCount,
      dueWithin14Amount,
      dueWithin14Count,
      overdueCount,
      overdueAmount,
      collectedPendingLhdnAmount,
      collectedPendingLhdnCount,
      paidToLhdnAmount,
      paidToLhdnCount,
      selfPaymentCount,
    };
  }, [baseFilteredPayments, todayStr, in14DaysStr]);

  const showMonthlySummaryStrip = Boolean(
    monthFilter || typeFilter === 'CP204 Instalment' || typeFilter === 'CP500 Instalment'
  );
  const activeSummaryMonth = monthFilter || currentMonthStr;

  const monthlyStats = useMemo(() => {
    const scopeRows = monthFilter
      ? baseFilteredPayments
      : baseFilteredPayments.filter((p) => (p.dueDate || '').startsWith(currentMonthStr));
    let dueCount = 0;
    let dueAmount = 0;
    let collectedPendingLhdnAmount = 0;
    let paidToLhdnAmount = 0;
    let pendingCount = 0;
    let pendingAmount = 0;
    let reminderSentCount = 0;
    let overdueCount = 0;
    let overdueAmount = 0;

    for (const p of scopeRows) {
      dueCount += 1;
      dueAmount += safeNum(p.amountDue);
      const paid = safeNum(p.amountPaid);
      const out = safeNum(p.outstandingAmount);
      if (isPaidToLhdnDone(p)) {
        paidToLhdnAmount += paid > 0 ? paid : safeNum(p.amountDue);
      } else if (isSelfPayment(p)) {
        // Excluded from Pending Client Collection & Overdue totals
      } else {
        if (paid > 0) {
          collectedPendingLhdnAmount += paid;
        }
        if (out > 0) {
          pendingCount += 1;
          pendingAmount += out;
          if (p.followUpStatus === 'Reminder Sent') {
            reminderSentCount += 1;
          }
          if (p.dueDate && p.dueDate < todayStr) {
            overdueCount += 1;
            overdueAmount += out;
          }
        }
      }
    }

    return {
      dueCount,
      dueAmount,
      collectedPendingLhdnAmount,
      paidToLhdnAmount,
      pendingCount,
      pendingAmount,
      reminderSentCount,
      overdueCount,
      overdueAmount,
    };
  }, [baseFilteredPayments, monthFilter, currentMonthStr, todayStr]);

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

  const autoSyncedInstalmentRecords = useMemo(
    () => taxPayments.filter(isAutoSyncedInstalmentRecord),
    [taxPayments]
  );

  const nonEngagedAutoSyncedInstalments = useMemo(() => {
    return autoSyncedInstalmentRecords.filter((p) => {
      const matchedClient = findClientRecordForRow(clients, {
        clientId: p.clientId,
        clientName: p.clientName,
      });
      return matchedClient?.taxPaymentService !== 'Yes';
    });
  }, [autoSyncedInstalmentRecords, clients]);

  const unpaidPastDueAutoSyncedInstalments = useMemo(() => {
    return autoSyncedInstalmentRecords.filter(
      (p) =>
        safeNum(p.amountPaid) <= 0 &&
        !isPaidToLhdnDone(p) &&
        Boolean(p.dueDate) &&
        p.dueDate < todayStr
    );
  }, [autoSyncedInstalmentRecords, todayStr]);

  const unpaidAutoSyncedInstalments = useMemo(
    () =>
      autoSyncedInstalmentRecords.filter(
        (p) => safeNum(p.amountPaid) <= 0 && !isPaidToLhdnDone(p)
      ),
    [autoSyncedInstalmentRecords]
  );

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

  // ===========================================================================
  // 1-Click Sync CP204 / CP500 Instalments (Engaged Clients Only, In-Memory)
  // ===========================================================================
  interface InstalmentSyncCandidate {
    key: string;
    paymentType: 'CP204 Instalment' | 'CP500 Instalment';
    clientId: string;
    clientName: string;
    ya: string;
    instalmentNo: number;
    totalInstalments: number;
    referenceCaseNo: string;
    dueDate: string;
    amountDue: number;
    initialAmountPaid: number;
    initialPaymentDate: string;
    initialPaymentRef: string;
    pic: string;
    sourceNote: string;
    syncState: 'new' | 'update' | 'protected' | 'synced';
    existing?: TaxPaymentRecord;
  }

  const instalmentSyncCandidates = useMemo<InstalmentSyncCandidate[]>(() => {
    const existingByInstKey = new Map<string, TaxPaymentRecord>();
    const existingByMonthKey = new Map<string, TaxPaymentRecord>();

    for (const p of taxPayments) {
      if (p.paymentType !== 'CP204 Instalment' && p.paymentType !== 'CP500 Instalment') continue;
      const normCid = normalizeClientIdKey(p.clientId);
      const yaNorm = (p.ya || '').trim();
      const instNo = extractInstalmentNumber(p.referenceCaseNo);
      if (instNo !== null) {
        const k = `${normCid}|${p.paymentType}|${yaNorm}|#${instNo}`;
        if (!existingByInstKey.has(k)) existingByInstKey.set(k, p);
      }
      const dueYm = (p.dueDate || '').slice(0, 7);
      if (dueYm.length === 7) {
        const mk = `${normCid}|${p.paymentType}|${yaNorm}|M:${dueYm}`;
        if (!existingByMonthKey.has(mk)) existingByMonthKey.set(mk, p);
      }
    }

    const findExistingInstalment = (
      clientId: string,
      paymentType: 'CP204 Instalment' | 'CP500 Instalment',
      ya: string,
      instNo: number,
      dueDate: string
    ): TaxPaymentRecord | undefined => {
      const normCid = normalizeClientIdKey(clientId);
      const yaNorm = (ya || '').trim();
      const byNo = existingByInstKey.get(`${normCid}|${paymentType}|${yaNorm}|#${instNo}`);
      if (byNo) return byNo;
      const dueYm = (dueDate || '').slice(0, 7);
      if (dueYm.length === 7) {
        return existingByMonthKey.get(`${normCid}|${paymentType}|${yaNorm}|M:${dueYm}`);
      }
      return undefined;
    };

    const isProtectedPaid = (existing?: TaxPaymentRecord): boolean => {
      if (!existing) return false;
      return (
        safeNum(existing.amountPaid) > 0 ||
        existing.verificationStatus === 'Verified' ||
        existing.followUpStatus === 'Verified Paid'
      );
    };

    const dedup = new Map<string, InstalmentSyncCandidate>();

    // 1. Corporate CP204 / CP204A monthly instalments (Engaged clients only)
    for (const rec of cp204Records) {
      const matchedClient = findClientRecordForRow(clients, {
        clientId: rec.clientId,
        clientName: rec.clientName,
      });
      if (!matchedClient || matchedClient.taxPaymentService !== 'Yes') continue;

      const recStatusLower = (rec.status || '').toLowerCase();
      if (
        recStatusLower.includes('exempt') ||
        recStatusLower.includes('inactive') ||
        recStatusLower.includes('resigned') ||
        isClientInactive(matchedClient.clientStatus)
      ) {
        continue;
      }

      const effectiveEstimate =
        safeNum(rec.currentEstimatedTax) > 0
          ? Math.round(safeNum(rec.currentEstimatedTax) * 100) / 100
          : computeCp204CurrentEstimatedTax(rec.originalEstimatedTax, rec.revisions);
      if (effectiveEstimate <= 0) continue;

      const yaNorm = (rec.ya || '').trim();
      const expectedInstalmentCount = getCp204InstalmentCountForYa(yaNorm);
      const existingRowsOnRec = normalizeCp204Instalments(rec.instalments);
      const resolvedFye = (rec.fye || matchedClient.fye || '').trim();
      const basisStart =
        (rec.basisPeriodStart || '').trim() ||
        computeCp204BasisDates(yaNorm, resolvedFye).basisPeriodStart;

      let schedule =
        existingRowsOnRec.length > 0
          ? existingRowsOnRec
          : basisStart
          ? generateTwelveCp204Instalments(basisStart, effectiveEstimate, yaNorm)
          : [];
      if (schedule.length === 0) continue;

      const totalInstalments =
        existingRowsOnRec.length > 0 ? existingRowsOnRec.length : expectedInstalmentCount;

      // Reconcile CP204A revisions across unpaid instalments without touching paid/verified ones
      const currentScheduleTotal = schedule.reduce((acc, s) => acc + safeNum(s.amountDue), 0);
      const anyTaxPayPaid = schedule.some((s) =>
        isProtectedPaid(
          findExistingInstalment(
            matchedClient.clientId,
            'CP204 Instalment',
            yaNorm,
            s.instalmentNo,
            s.dueDate
          )
        )
      );
      if (Math.abs(currentScheduleTotal - effectiveEstimate) > 0.05 || anyTaxPayPaid) {
        let lockedTotal = 0;
        const unlockedIndices: number[] = [];
        schedule.forEach((s, idx) => {
          const ex = findExistingInstalment(
            matchedClient.clientId,
            'CP204 Instalment',
            yaNorm,
            s.instalmentNo,
            s.dueDate
          );
          if (isProtectedPaid(ex)) {
            lockedTotal += safeNum(ex!.amountPaid) > 0 ? safeNum(ex!.amountPaid) : safeNum(ex!.amountDue);
          } else if (safeNum(s.amountPaid) > 0) {
            lockedTotal += safeNum(s.amountPaid);
          } else {
            unlockedIndices.push(idx);
          }
        });
        if (unlockedIndices.length > 0 && Math.abs(currentScheduleTotal - effectiveEstimate) > 0.05) {
          const remainingEstimate = Math.max(0, effectiveEstimate - lockedTotal);
          const shares = splitCp204InstalmentAmounts(
            remainingEstimate,
            unlockedIndices.length
          );
          schedule = schedule.map((s) => ({ ...s }));
          unlockedIndices.forEach((idx, pos) => {
            schedule[idx].amountDue = shares[pos];
          });
        }
      }

      const isAutoCp204Ref = (ref?: string) =>
        /^CP204 Instalment #\d{2}\/1[12]$/i.test((ref || '').trim());
      const totalLabel = String(totalInstalments).padStart(2, '0');
      const pic = (rec.pic || matchedClient.taxPic || '').trim();
      for (const inst of schedule) {
        const dueAmount = Math.round(safeNum(inst.amountDue) * 100) / 100;
        const existing = findExistingInstalment(
          matchedClient.clientId,
          'CP204 Instalment',
          yaNorm,
          inst.instalmentNo,
          inst.dueDate
        );
        if (dueAmount <= 0 && !existing) continue;

        const refLabel = `CP204 Instalment #${String(inst.instalmentNo).padStart(2, '0')}/${totalLabel}`;
        const key = `${normalizeClientIdKey(matchedClient.clientId)}|CP204 Instalment|${yaNorm}|#${inst.instalmentNo}`;
        if (dedup.has(key)) continue;

        let syncState: InstalmentSyncCandidate['syncState'] = 'new';
        if (existing) {
          if (isProtectedPaid(existing)) {
            syncState = 'protected';
          } else {
            const nextDueDate = inst.dueDate || existing.dueDate || '';
            const nextPic = existing.pic || pic;
            const nextRef =
              !existing.referenceCaseNo || isAutoCp204Ref(existing.referenceCaseNo)
                ? refLabel
                : existing.referenceCaseNo;
            const needsUpdate =
              Math.abs(safeNum(existing.amountDue) - dueAmount) > 0.005 ||
              nextDueDate !== (existing.dueDate || '') ||
              nextPic !== (existing.pic || '') ||
              nextRef !== (existing.referenceCaseNo || '');
            syncState = needsUpdate ? 'update' : 'synced';
          }
        }

        const hasCp204Paid = safeNum(inst.amountPaid) > 0 && Boolean((inst.paymentDate || '').trim());
        dedup.set(key, {
          key,
          paymentType: 'CP204 Instalment',
          clientId: matchedClient.clientId,
          clientName: matchedClient.clientName,
          ya: yaNorm,
          instalmentNo: inst.instalmentNo,
          totalInstalments,
          referenceCaseNo: refLabel,
          dueDate: inst.dueDate || '',
          amountDue: dueAmount,
          initialAmountPaid: hasCp204Paid ? Math.round(safeNum(inst.amountPaid) * 100) / 100 : 0,
          initialPaymentDate: hasCp204Paid ? (inst.paymentDate || '').trim() : '',
          initialPaymentRef: hasCp204Paid ? (inst.paymentReference || '').trim() : '',
          pic,
          sourceNote: `Synced from CP204 (${rec.cp204Id || rec.ya})`,
          syncState,
          existing,
        });
      }
    }

    // 2. Individual CP500 / CP502 bi-monthly instalments (Engaged clients only)
    for (const client of clients) {
      if (client.category !== 'Individual' || client.taxPaymentService !== 'Yes') continue;
      const clientStatusLower = (client.clientStatus || '').toLowerCase();
      if (clientStatusLower === 'inactive' || clientStatusLower === 'resigned') continue;

      const normCid = normalizeClientIdKey(client.clientId);
      const yaMap = new Map<
        string,
        { ya: string; yaYear: number; cp500Original: number; cp502Revised: number; pic: string }
      >();

      // Source A: Client Master YA Monitoring rows
      for (const item of client.yaMonitoring || []) {
        const yaYear = extractYaYear(item.ya);
        if (!yaYear) continue;
        const yaKey = String(yaYear);
        const statusLower = (item.cp500Status || '').toLowerCase();
        if (
          item.cp204Exempt ||
          statusLower.includes('no cp500') ||
          statusLower.includes('n/a') ||
          statusLower.includes('exempt')
        ) {
          continue;
        }
        const orig = parseOptionalMoney(item.cp500Original);
        const rev = parseOptionalMoney(item.cp502Revised);
        const fallbackEst = orig <= 0 && rev <= 0 ? parseOptionalMoney(item.cp204Estimate) : 0;
        const resolvedOrig = orig > 0 ? orig : fallbackEst;
        if (resolvedOrig <= 0 && rev <= 0) continue;

        yaMap.set(yaKey, {
          ya: yaKey,
          yaYear,
          cp500Original: resolvedOrig,
          cp502Revised: rev,
          pic: (client.taxPic || '').trim(),
        });
      }

      // Source B: Individual CP500 / CP502 jobs in memory
      for (const job of jobs) {
        if (!isIndividualCp500Job(job)) continue;
        if (normalizeClientIdKey(job.clientId) !== normCid) continue;
        if ((job.status || '').toLowerCase() === 'cancelled') continue;
        const yaYear = extractYaYear(job.ya);
        if (!yaYear) continue;
        const yaKey = String(yaYear);

        const jobAmt =
          [job.totalTax, job.finalTaxPayable, job.taxPayable, job.amountDue, job.cp204Estimate]
            .map((v) => parseOptionalMoney(v))
            .find((v) => v > 0) || 0;
        if (jobAmt <= 0) continue;

        const prev = yaMap.get(yaKey) || {
          ya: yaKey,
          yaYear,
          cp500Original: 0,
          cp502Revised: 0,
          pic: (job.taxPic || client.taxPic || '').trim(),
        };
        if (job.jobType === 'CP500' && prev.cp500Original <= 0) {
          prev.cp500Original = jobAmt;
        } else if (job.jobType === 'CP502' && prev.cp502Revised <= 0) {
          prev.cp502Revised = jobAmt;
        }
        if (!prev.pic && job.taxPic) prev.pic = job.taxPic.trim();
        yaMap.set(yaKey, prev);
      }

      for (const entry of yaMap.values()) {
        if (entry.cp500Original <= 0 && entry.cp502Revised <= 0) continue;
        const dueDates = [
          `${entry.yaYear}-03-01`,
          `${entry.yaYear}-05-01`,
          `${entry.yaYear}-07-01`,
          `${entry.yaYear}-09-01`,
          `${entry.yaYear}-11-01`,
          `${entry.yaYear + 1}-01-01`,
        ];

        const existingPerSlot = dueDates.map((d, idx) =>
          findExistingInstalment(client.clientId, 'CP500 Instalment', entry.ya, idx + 1, d)
        );
        const originalShares =
          entry.cp500Original > 0 ? splitAmountEvenly(entry.cp500Original, 6) : [0, 0, 0, 0, 0, 0];

        let slotAmounts = [...originalShares];
        if (entry.cp502Revised > 0) {
          // CP502 is filed by 30 Jun: Mar (#1) & May (#2) precede revision; Jul/Sep/Nov/Jan absorb revised balance
          let fixedSum = 0;
          const variableIndices: number[] = [];
          for (let i = 0; i < 6; i++) {
            const ex = existingPerSlot[i];
            if (isProtectedPaid(ex)) {
              fixedSum +=
                safeNum(ex!.amountPaid) > 0 ? safeNum(ex!.amountPaid) : safeNum(ex!.amountDue);
            } else if (entry.cp500Original > 0 && i < 2) {
              fixedSum += originalShares[i];
            } else {
              variableIndices.push(i);
            }
          }
          if (variableIndices.length > 0) {
            const revisedShares = splitAmountEvenly(
              Math.max(0, entry.cp502Revised - fixedSum),
              variableIndices.length
            );
            variableIndices.forEach((slotIdx, pos) => {
              slotAmounts[slotIdx] = revisedShares[pos];
            });
          }
        }

        for (let i = 0; i < 6; i++) {
          const instNo = i + 1;
          const dueDate = dueDates[i];
          const dueAmount = Math.round(safeNum(slotAmounts[i]) * 100) / 100;
          const existing = existingPerSlot[i];
          if (dueAmount <= 0 && !existing) continue;

          const refLabel = `CP500 Instalment #${String(instNo).padStart(2, '0')}/06`;
          const key = `${normCid}|CP500 Instalment|${entry.ya}|#${instNo}`;
          if (dedup.has(key)) continue;

          let syncState: InstalmentSyncCandidate['syncState'] = 'new';
          if (existing) {
            if (isProtectedPaid(existing)) {
              syncState = 'protected';
            } else {
              const nextDueDate = dueDate || existing.dueDate || '';
              const nextPic = existing.pic || entry.pic;
              const nextRef = existing.referenceCaseNo || refLabel;
              const needsUpdate =
                Math.abs(safeNum(existing.amountDue) - dueAmount) > 0.005 ||
                nextDueDate !== (existing.dueDate || '') ||
                nextPic !== (existing.pic || '') ||
                nextRef !== (existing.referenceCaseNo || '');
              syncState = needsUpdate ? 'update' : 'synced';
            }
          }

          dedup.set(key, {
            key,
            paymentType: 'CP500 Instalment',
            clientId: client.clientId,
            clientName: client.clientName,
            ya: entry.ya,
            instalmentNo: instNo,
            totalInstalments: 6,
            referenceCaseNo: refLabel,
            dueDate,
            amountDue: dueAmount,
            initialAmountPaid: 0,
            initialPaymentDate: '',
            initialPaymentRef: '',
            pic: entry.pic,
            sourceNote:
              entry.cp502Revised > 0
                ? `Synced from CP500 / CP502 Revised (YA ${entry.ya})`
                : `Synced from CP500 Schedule (YA ${entry.ya})`,
            syncState,
            existing,
          });
        }
      }
    }

    const order: Record<InstalmentSyncCandidate['syncState'], number> = {
      new: 0,
      update: 1,
      protected: 2,
      synced: 3,
    };
    return Array.from(dedup.values()).sort((a, b) => {
      if (order[a.syncState] !== order[b.syncState]) {
        return order[a.syncState] - order[b.syncState];
      }
      if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      return a.clientName.localeCompare(b.clientName);
    });
  }, [cp204Records, clients, jobs, taxPayments]);

  const actionableInstalmentCandidates = useMemo(
    () =>
      instalmentSyncCandidates.filter(
        (c) => c.syncState === 'new' || c.syncState === 'update'
      ),
    [instalmentSyncCandidates]
  );

  const instalmentModalYas = useMemo(() => {
    const set = new Set<string>();
    for (const c of instalmentSyncCandidates) {
      if (c.ya) set.add(c.ya);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [instalmentSyncCandidates]);

  const instalmentModalPics = useMemo(() => {
    const set = new Set<string>();
    for (const c of instalmentSyncCandidates) {
      if ((c.pic || '').trim()) set.add(c.pic.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [instalmentSyncCandidates]);

  const baseModalInstalmentCandidates = useMemo(() => {
    const q = instalmentModalClientSearch.trim().toLowerCase();
    return instalmentSyncCandidates.filter((c) => {
      if (instalmentModalTypeFilter !== 'all' && c.paymentType !== instalmentModalTypeFilter) {
        return false;
      }
      if (instalmentModalYaFilter && c.ya !== instalmentModalYaFilter) return false;
      if (instalmentModalPicFilter && (c.pic || '').trim() !== instalmentModalPicFilter) {
        return false;
      }
      if (instalmentModalMonth && !(c.dueDate || '').startsWith(instalmentModalMonth)) {
        return false;
      }
      if (instalmentModalCutoffDate && (!c.dueDate || c.dueDate < instalmentModalCutoffDate)) {
        return false;
      }
      if (q) {
        const hay = `${c.clientName} ${c.clientId} ${c.referenceCaseNo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    instalmentSyncCandidates,
    instalmentModalTypeFilter,
    instalmentModalYaFilter,
    instalmentModalPicFilter,
    instalmentModalMonth,
    instalmentModalCutoffDate,
    instalmentModalClientSearch,
  ]);

  const hiddenPastDueInstalmentCount = useMemo(() => {
    if (!instalmentModalHidePastDue) return 0;
    return baseModalInstalmentCandidates.filter((c) => Boolean(c.dueDate) && c.dueDate < todayStr)
      .length;
  }, [baseModalInstalmentCandidates, instalmentModalHidePastDue, todayStr]);

  const filteredModalInstalmentCandidates = useMemo(() => {
    if (!instalmentModalHidePastDue) return baseModalInstalmentCandidates;
    return baseModalInstalmentCandidates.filter(
      (c) => !(Boolean(c.dueDate) && c.dueDate < todayStr)
    );
  }, [baseModalInstalmentCandidates, instalmentModalHidePastDue, todayStr]);

  const visibleActionableInstalments = useMemo(
    () =>
      filteredModalInstalmentCandidates.filter(
        (c) => c.syncState === 'new' || c.syncState === 'update'
      ),
    [filteredModalInstalmentCandidates]
  );

  // Strict safety: only sync rows that are BOTH checked AND currently visible under active modal filters
  const selectedInstalmentCandidates = useMemo(
    () =>
      visibleActionableInstalments.filter((c) => Boolean(instalmentSyncSelection[c.key])),
    [visibleActionableInstalments, instalmentSyncSelection]
  );

  const handleOpenInstalmentSyncModal = () => {
    if (isReadOnly) return;
    // Safe defaults: Current Month + Hide Past-Due/Overdue so historical rows never flood Tax Payment Monitor
    const initial: Record<string, boolean> = {};
    for (const c of actionableInstalmentCandidates) {
      const inCurrentMonth = (c.dueDate || '').startsWith(currentMonthStr);
      const isPastDue = Boolean(c.dueDate) && c.dueDate < todayStr;
      if (inCurrentMonth && !isPastDue) {
        initial[c.key] = true;
      }
    }
    setInstalmentModalTypeFilter('all');
    setInstalmentModalMonth(currentMonthStr);
    setInstalmentModalCutoffDate('');
    setInstalmentModalHidePastDue(true);
    setInstalmentModalClientSearch('');
    setInstalmentModalPicFilter('');
    setInstalmentModalYaFilter('');
    setInstalmentSyncSelection(initial);
    setInstalmentSyncModalOpen(true);
  };

  const handleConfirmSyncInstalments = async () => {
    if (isReadOnly || syncingInstalments || selectedInstalmentCandidates.length === 0) return;

    setSyncingInstalments(true);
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

      for (const candidate of selectedInstalmentCandidates) {
        if (candidate.existing) {
          const existing = candidate.existing;
          // Hard guard: never overwrite paid or verified instalments
          if (
            safeNum(existing.amountPaid) > 0 ||
            existing.verificationStatus === 'Verified' ||
            existing.followUpStatus === 'Verified Paid'
          ) {
            continue;
          }
          await saveTaxPayment(
            {
              paymentId: existing.paymentId,
              clientId: existing.clientId,
              clientName: existing.clientName,
              paymentType: existing.paymentType,
              ya: existing.ya || candidate.ya,
              referenceCaseNo:
                !existing.referenceCaseNo ||
                /^CP204 Instalment #\d{2}\/1[12]$/i.test(existing.referenceCaseNo.trim())
                  ? candidate.referenceCaseNo
                  : existing.referenceCaseNo,
              dueDate: candidate.dueDate || existing.dueDate || '',
              amountDue: candidate.amountDue,
              amountPaid: safeNum(existing.amountPaid),
              paymentDate: existing.paymentDate || '',
              paymentReference: existing.paymentReference || '',
              verificationStatus: existing.verificationStatus,
              followUpStatus: existing.followUpStatus,
              pic: existing.pic || candidate.pic,
              remarks: existing.remarks || '',
            },
            existing.id
          );
          updatedCount += 1;
        } else {
          maxSeq += 1;
          const nextPaymentId = `TAXPAY-${String(maxSeq).padStart(4, '0')}`;
          const initPaid = candidate.initialAmountPaid;
          const initialFollowUp: TaxPaymentFollowUpStatus =
            initPaid >= candidate.amountDue && candidate.amountDue > 0
              ? 'Paid - Pending Verification'
              : initPaid > 0
              ? 'Partially Paid'
              : candidate.dueDate && candidate.dueDate < todayStr
              ? 'Overdue'
              : 'Pending';

          await saveTaxPayment({
            paymentId: nextPaymentId,
            clientId: candidate.clientId,
            clientName: candidate.clientName,
            paymentType: candidate.paymentType,
            ya: candidate.ya,
            referenceCaseNo: candidate.referenceCaseNo,
            dueDate: candidate.dueDate,
            amountDue: candidate.amountDue,
            amountPaid: initPaid,
            paymentDate: candidate.initialPaymentDate,
            paymentReference: candidate.initialPaymentRef,
            verificationStatus: 'Not Verified',
            followUpStatus: initialFollowUp,
            pic: candidate.pic,
            remarks: candidate.sourceNote,
          });
          createdCount += 1;
        }
      }

      setInstalmentSyncModalOpen(false);
      showToast(
        `Instalment Sync complete: ${createdCount} created, ${updatedCount} updated.`,
        'success',
        4000
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to sync instalments.',
        'error',
        4000
      );
    } finally {
      setSyncingInstalments(false);
    }
  };

  // Inline follow-up quick status update
  const handleInlineFollowUpChange = async (
    record: TaxPaymentRecord,
    nextStatus: TaxPaymentFollowUpStatus
  ) => {
    if (isReadOnly || updatingFollowUpId === record.id || nextStatus === record.followUpStatus) {
      return;
    }

    const prevAmountPaid = safeNum(record.amountPaid);
    const amountDue = safeNum(record.amountDue);
    const existingPaymentDate = (record.paymentDate || '').trim();
    const existingPaymentRef = (record.paymentReference || '').trim();

    if (
      nextStatus === 'Verified Paid' &&
      (prevAmountPaid <= 0 || !existingPaymentDate || !existingPaymentRef)
    ) {
      const defaultedAmountPaid = prevAmountPaid > 0 ? prevAmountPaid : amountDue;
      const defaultedPaymentDate = existingPaymentDate || todayStr;
      openPaymentModal(record, {
        followUpStatus: 'Verified Paid',
        verificationStatus: 'Verified',
        amountPaid: defaultedAmountPaid,
        paymentDate: defaultedPaymentDate,
        focusReference: !existingPaymentRef,
        helperBanner:
          'Confirm Amount Paid, Payment Date, and enter the FPX / ByrHASiL Receipt Reference to mark this payment as Paid to LHDN Done.',
      });
      return;
    }

    let nextAmountPaid = prevAmountPaid;
    let nextPaymentDate = existingPaymentDate;
    let nextVerificationStatus: TaxPaymentVerificationStatus = record.verificationStatus;
    let autoFilledCollectionAmount = false;

    if (nextStatus === 'Paid - Pending Verification') {
      if (nextAmountPaid <= 0) {
        nextAmountPaid = amountDue;
        if (nextAmountPaid > 0) autoFilledCollectionAmount = true;
      }
      if (!nextPaymentDate) {
        nextPaymentDate = todayStr;
      }
      if (nextVerificationStatus !== 'Pending Verification') {
        nextVerificationStatus = 'Pending Verification';
      }
    } else if (nextStatus === 'Verified Paid') {
      nextVerificationStatus = 'Verified';
    } else if (record.verificationStatus === 'Verified') {
      nextVerificationStatus =
        nextStatus === 'Partially Paid' ? 'Pending Verification' : 'Not Verified';
    }

    setUpdatingFollowUpId(record.id);
    try {
      await saveTaxPayment(
        {
          paymentId: record.paymentId,
          jobId: record.jobId,
          clientId: record.clientId,
          clientName: record.clientName,
          paymentType: record.paymentType,
          ya: record.ya,
          referenceCaseNo: record.referenceCaseNo,
          dueDate: record.dueDate,
          amountDue,
          amountPaid: nextAmountPaid,
          paymentDate: nextPaymentDate,
          paymentReference: existingPaymentRef,
          verificationStatus: nextVerificationStatus,
          followUpStatus: nextStatus,
          pic: record.pic || '',
          remarks: record.remarks || '',
        },
        record.id
      );
      if (autoFilledCollectionAmount) {
        showToast(
          `Marked "Paid - Pending Verification" (Amount Paid set to ${formatCurrencyRM(nextAmountPaid)}).`,
          'success',
          2800
        );
      } else if (nextStatus === 'Verified Paid') {
        showToast('Marked as Verified Paid (moved to Paid to LHDN Done).', 'success', 2600);
      } else {
        showToast(`Follow-Up updated to "${nextStatus}".`, 'success', 2200);
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to update Follow-Up status.',
        'error',
        3500
      );
    } finally {
      setUpdatingFollowUpId(null);
    }
  };

  // Copy WhatsApp / Email Payment Reminder & auto-advance Pending -> Reminder Sent
  const handleCopyPaymentReminder = async (record: TaxPaymentRecord) => {
    const matchedClient = findClientRecordForRow(clients, {
      clientId: record.clientId,
      clientName: record.clientName,
    });
    const tinRef =
      (matchedClient?.tin || '').trim() ||
      (matchedClient?.companyNo || '').trim() ||
      record.clientId;
    const outstanding = safeNum(record.outstandingAmount);
    const totalDue = safeNum(record.amountDue);
    const amountLine =
      safeNum(record.amountPaid) > 0 && outstanding < totalDue
        ? `• Outstanding Balance: ${formatCurrencyRM(outstanding)} (Total Due: ${formatCurrencyRM(totalDue)})`
        : `• Amount Due: ${formatCurrencyRM(outstanding > 0 ? outstanding : totalDue)}`;

    const messageLines = [
      `Dear ${record.clientName},`,
      '',
      `Friendly reminder regarding your LHDN tax payment:`,
      `• Payment Type: ${record.paymentType}`,
      `• Year of Assessment: YA ${record.ya || '—'}`,
      `• Instalment / Ref: ${record.referenceCaseNo || record.paymentId}`,
      `• TIN / Tax Ref: ${tinRef}`,
      amountLine,
      `• Due Date: ${formatDateDDMMYYYY(record.dueDate)}`,
      '',
      `Kindly arrange payment via ByrHASiL / FPX on or before the due date and share the payment receipt with us for verification. Thank you.`,
    ];

    const copied = await copyTextToClipboard(messageLines.join('\n'));
    if (!copied) {
      showToast('Unable to copy reminder to clipboard.', 'error', 3000);
      return;
    }

    setCopiedPaymentId(record.id);
    window.setTimeout(() => {
      setCopiedPaymentId((curr) => (curr === record.id ? null : curr));
    }, 2200);

    if (!isReadOnly && record.followUpStatus === 'Pending') {
      setUpdatingFollowUpId(record.id);
      try {
        await saveTaxPayment(
          {
            paymentId: record.paymentId,
            jobId: record.jobId,
            clientId: record.clientId,
            clientName: record.clientName,
            paymentType: record.paymentType,
            ya: record.ya,
            referenceCaseNo: record.referenceCaseNo,
            dueDate: record.dueDate,
            amountDue: safeNum(record.amountDue),
            amountPaid: safeNum(record.amountPaid),
            paymentDate: record.paymentDate || '',
            paymentReference: record.paymentReference || '',
            verificationStatus: record.verificationStatus,
            followUpStatus: 'Reminder Sent',
            pic: record.pic || '',
            remarks: record.remarks || '',
          },
          record.id
        );
        showToast(
          'Reminder copied & Follow-Up updated to "Reminder Sent".',
          'success',
          3200
        );
      } catch {
        showToast('Reminder copied (could not auto-update Follow-Up status).', 'warning', 3200);
      } finally {
        setUpdatingFollowUpId(null);
      }
    } else {
      showToast('Payment reminder copied to clipboard.', 'success', 2500);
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

  const handleCleanAutoSyncedInstalments = async (
    mode: 'non_engaged' | 'unpaid_past_due' | 'all'
  ) => {
    if (!isManagerOrAdmin || cleaningInstalments) return;
    const targets =
      mode === 'non_engaged'
        ? nonEngagedAutoSyncedInstalments
        : mode === 'unpaid_past_due'
        ? unpaidPastDueAutoSyncedInstalments
        : cleanInstalmentsProtectPaid
        ? unpaidAutoSyncedInstalments
        : autoSyncedInstalmentRecords;

    const ids = targets.map((p) => p.id);
    if (ids.length === 0) {
      showToast('No matching auto-synced CP204 / CP500 instalment records to remove.', 'info', 3000);
      return;
    }

    setCleaningInstalments(true);
    try {
      const summary =
        mode === 'non_engaged'
          ? `Cleaned ${ids.length} auto-synced CP204 / CP500 instalment record(s) for non-engaged clients`
          : mode === 'unpaid_past_due'
          ? `Cleaned ${ids.length} unpaid past-due auto-synced CP204 / CP500 instalment record(s)`
          : cleanInstalmentsProtectPaid
          ? `Cleaned ${ids.length} unpaid auto-synced CP204 / CP500 instalment record(s) (paid/verified rows protected)`
          : `Cleaned all ${ids.length} auto-synced CP204 / CP500 instalment record(s)`;

      const deletedCount = await batchDeleteTaxPayments(ids, summary);
      setSelectedIds((prev) => {
        const next = { ...prev };
        for (const id of ids) delete next[id];
        return next;
      });
      setCleanInstalmentsModalOpen(false);
      showToast(
        `Removed ${deletedCount} auto-synced CP204 / CP500 instalment record(s).`,
        'success',
        4000
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to clean auto-synced instalment records.',
        'error',
        4000
      );
    } finally {
      setCleaningInstalments(false);
    }
  };

  const hasActiveFilters = Boolean(
    search.trim() ||
      typeFilter ||
      verificationFilter ||
      followUpFilter ||
      yaFilter ||
      monthFilter ||
      overdueOnlyFilter ||
      excel.hasActiveColumnFilters
  );

  const handleResetFilters = () => {
    setSearch('');
    setTypeFilter('');
    setVerificationFilter('');
    setFollowUpFilter('');
    setYaFilter('');
    setMonthFilter('');
    setOverdueOnlyFilter(false);
    excel.resetColumnFilters();
  };

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (search.trim()) {
      chips.push({
        id: 'search',
        label: `Search: "${search.trim()}"`,
        onClear: () => setSearch(''),
      });
    }
    if (typeFilter) {
      chips.push({
        id: 'type',
        label: `Payment Type: ${typeFilter}`,
        onClear: () => setTypeFilter(''),
      });
    }
    if (verificationFilter) {
      chips.push({
        id: 'verification',
        label: `Verification: ${verificationFilter}`,
        onClear: () => setVerificationFilter(''),
      });
    }
    if (followUpFilter) {
      chips.push({
        id: 'followUp',
        label: `Follow-Up: ${followUpFilter}`,
        onClear: () => setFollowUpFilter(''),
      });
    }
    if (yaFilter) {
      chips.push({
        id: 'ya',
        label: `YA: ${yaFilter}`,
        onClear: () => setYaFilter(''),
      });
    }
    if (monthFilter) {
      chips.push({
        id: 'month',
        label: `Due Month: ${formatMonthLabel(monthFilter)}`,
        onClear: () => setMonthFilter(''),
      });
    }
    if (overdueOnlyFilter) {
      chips.push({
        id: 'overdueOnly',
        label: 'Overdue Only',
        tone: 'rose',
        onClear: () => setOverdueOnlyFilter(false),
      });
    }
    chips.push(
      ...buildExcelColumnFilterChips(
        excel.columnFilters,
        excel.setColumnFilter,
        orderedColumns,
        excel.sortState,
        excel.setColumnSort
      )
    );
    return chips;
  }, [
    search,
    typeFilter,
    verificationFilter,
    followUpFilter,
    yaFilter,
    monthFilter,
    overdueOnlyFilter,
    excel.columnFilters,
    excel.setColumnFilter,
    excel.sortState,
    excel.setColumnSort,
    orderedColumns,
  ]);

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

  const getFollowUpColor = (status: string): string => {
    const normStatus = normalizePaymentStatusToken(status);
    const matchedSetting = paymentStatusSettings.find(
      (s) =>
        normalizePaymentStatusToken(s.displayName) === normStatus ||
        normalizePaymentStatusToken(s.code) === normStatus
    );
    if (matchedSetting?.badgeColor) {
      return matchedSetting.badgeColor;
    }
    if (isSelfPaymentStatusValue(status)) {
      return '#4F46E5';
    }
    switch (status) {
      case 'Verified Paid':
        return '#047857';
      case 'Paid - Pending Verification':
        return '#0369a1';
      case 'Reminder Sent':
        return '#2563eb';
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
    <div className="space-y-2.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display font-bold text-lg text-slate-900 tracking-tight leading-tight">
            Tax Payment Monitor
          </h1>
          <p className="text-xs text-slate-500">
            Track instalments, tax balances, receipts, and LHDN verification.
          </p>
        </div>
        <div className="flex items-center gap-2 no-print">
          {isAdmin && (
            <div className="relative" ref={adminMaintRef}>
              <button
                type="button"
                onClick={() => setAdminMaintOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={adminMaintOpen}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                  adminMaintOpen
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
                title="Admin-only maintenance actions (historical sync & cleanup)"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Admin Maintenance</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-70" />
              </button>

              {adminMaintOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-lg shadow-lg z-40 py-1.5"
                >
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Admin Maintenance Only
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={syncingInstalments}
                    onClick={() => {
                      setAdminMaintOpen(false);
                      handleOpenInstalmentSyncModal();
                    }}
                    className="w-full flex items-start justify-between gap-2.5 px-3 py-2 text-left hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <CalendarClock
                        className={`w-4 h-4 text-indigo-600 shrink-0 mt-0.5 ${
                          syncingInstalments ? 'animate-spin' : ''
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800">
                          Sync Instalments (CP204 / CP500)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Manual batch sync for engaged client schedules
                        </div>
                      </div>
                    </div>
                    {actionableInstalmentCandidates.length > 0 && (
                      <span className="shrink-0 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-mono font-semibold">
                        {actionableInstalmentCandidates.length}
                      </span>
                    )}
                  </button>

                  {(autoSyncedInstalmentRecords.length > 0 ||
                    autoSyncedFormCRecords.length > 0) && (
                    <>
                      <div className="my-1 border-t border-slate-100" />
                      {autoSyncedInstalmentRecords.length > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAdminMaintOpen(false);
                            setCleanInstalmentsProtectPaid(true);
                            setCleanInstalmentsModalOpen(true);
                          }}
                          className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left hover:bg-rose-50 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Trash2 className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            <span className="text-xs font-medium text-rose-700">
                              Clean Auto-Synced CP204 / CP500
                            </span>
                          </div>
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-mono font-semibold">
                            {autoSyncedInstalmentRecords.length}
                          </span>
                        </button>
                      )}
                      {autoSyncedFormCRecords.length > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAdminMaintOpen(false);
                            setCleanSyncedModalOpen(true);
                          }}
                          className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left hover:bg-rose-50 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Trash2 className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            <span className="text-xs font-medium text-rose-700">
                              Clean Auto-Synced Form C
                            </span>
                          </div>
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-mono font-semibold">
                            {autoSyncedFormCRecords.length}
                          </span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={refreshAll}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Stage Tab Switcher: Monthly Control Sheet (Primary) vs Pending Collection vs Paid to LHDN Done vs All */}
      <div className="flex flex-wrap items-center justify-between gap-2 no-print">
        <div
          role="tablist"
          aria-label="Tax payment workflow stage"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg"
        >
          <button
            type="button"
            role="tab"
            aria-selected={stageTab === 'monthly_sheet'}
            onClick={() => handleStageTabChange('monthly_sheet')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
              stageTab === 'monthly_sheet'
                ? 'bg-white text-teal-900 shadow-xs ring-1 ring-teal-200/80'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
            title="Unified Excel-style Monthly Control Sheet derived from active CP204 & CP500 schedules"
          >
            <FileSpreadsheet
              className={`w-3.5 h-3.5 ${
                stageTab === 'monthly_sheet' ? 'text-teal-700' : 'text-slate-400'
              }`}
            />
            <span>Monthly Control Sheet</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={stageTab === 'collection'}
            onClick={() => handleStageTabChange('collection')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
              stageTab === 'collection'
                ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
            title="Payments pending client collection, reminders, partial payments, or awaiting LHDN verification"
          >
            <Clock
              className={`w-3.5 h-3.5 ${
                stageTab === 'collection' ? 'text-amber-600' : 'text-slate-400'
              }`}
            />
            <span>Pending Collection &amp; LHDN Remittance</span>
            <span
              className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono font-semibold ${
                stageTab === 'collection'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {stageCounts.collection.toLocaleString()}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={stageTab === 'lhdn_done'}
            onClick={() => handleStageTabChange('lhdn_done')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
              stageTab === 'lhdn_done'
                ? 'bg-white text-emerald-900 shadow-xs ring-1 ring-emerald-200/80'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
            title="Completed payments verified as paid to LHDN"
          >
            <CheckCircle2
              className={`w-3.5 h-3.5 ${
                stageTab === 'lhdn_done' ? 'text-emerald-600' : 'text-slate-400'
              }`}
            />
            <span>Paid to LHDN Done</span>
            <span
              className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono font-semibold ${
                stageTab === 'lhdn_done'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {stageCounts.lhdn_done.toLocaleString()}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={stageTab === 'all'}
            onClick={() => handleStageTabChange('all')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
              stageTab === 'all'
                ? 'bg-white text-teal-900 shadow-xs ring-1 ring-teal-200/80'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
            title="All matching tax payment records across both stages"
          >
            <Layers
              className={`w-3.5 h-3.5 ${stageTab === 'all' ? 'text-teal-700' : 'text-slate-400'}`}
            />
            <span>All Records</span>
            <span
              className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono font-semibold ${
                stageTab === 'all'
                  ? 'bg-teal-100 text-teal-800'
                  : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {stageCounts.all.toLocaleString()}
            </span>
          </button>
        </div>

        <span className="text-[11px] text-slate-500">
          {stageTab === 'monthly_sheet'
            ? 'Single monthly control sheet for CP204 & CP500 instalments with inline Bank-In & LHDN Done'
            : stageTab === 'collection'
            ? 'Showing pending client collections & payments awaiting LHDN verification'
            : stageTab === 'lhdn_done'
            ? 'Showing completed payments verified as Paid to LHDN'
            : 'Showing all payment stages combined'}
        </span>
      </div>

      {stageTab === 'monthly_sheet' ? (
        <MonthlyPaymentControlSheet
          cp204Records={cp204Records}
          clients={clients}
          jobs={jobs}
          taxPayments={taxPayments}
          settings={settings}
          isReadOnly={isReadOnly}
          initialMonth={sheetInitialMonth}
          saveCp204={saveCp204}
          saveTaxPayment={saveTaxPayment}
          batchUpdateTaxPayments={batchUpdateTaxPayments}
          onOpenClientProfile={handleOpenClientProfile}
        />
      ) : (
        <>
      {/* Compact Summary KPI Bar (Separated: Client Collection vs Paid to LHDN Done) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => handleStageTabChange('collection')}
          className={`text-left bg-white border rounded-lg px-3 py-2 transition-colors cursor-pointer ${
            stageTab === 'collection'
              ? 'border-amber-300 ring-1 ring-amber-200/60'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500 leading-tight">
            Pending Client Collection (RM)
          </div>
          <div
            className={`mt-0.5 font-mono tabular-nums text-[15px] font-bold leading-snug ${
              stageTotals.pendingCollectionAmount > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {formatCurrencyRM(stageTotals.pendingCollectionAmount)}
          </div>
          <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
            {stageTotals.pendingCollectionCount} unpaid · {stageTotals.overdueCount} overdue (
            {formatCurrencyRM(stageTotals.overdueAmount)})
            {stageTotals.selfPaymentCount > 0
              ? ` · ${stageTotals.selfPaymentCount} self-pay`
              : ''}
          </div>
        </button>

        <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
          <div className="text-[11px] font-medium text-slate-500 leading-tight">
            Due Within 14 Days (RM)
          </div>
          <div
            className={`mt-0.5 font-mono tabular-nums text-[15px] font-bold leading-snug ${
              stageTotals.dueWithin14Amount > 0 ? 'text-amber-700' : 'text-slate-800'
            }`}
          >
            {formatCurrencyRM(stageTotals.dueWithin14Amount)}
          </div>
          <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
            {stageTotals.dueWithin14Count} item{stageTotals.dueWithin14Count === 1 ? '' : 's'} due ≤
            14 days
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleStageTabChange('collection')}
          className={`text-left bg-white border rounded-lg px-3 py-2 transition-colors cursor-pointer ${
            stageTab === 'collection' && stageTotals.collectedPendingLhdnAmount > 0
              ? 'border-sky-300 ring-1 ring-sky-200/60'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500 leading-tight">
            Collected from Client — Pending LHDN
          </div>
          <div
            className={`mt-0.5 font-mono tabular-nums text-[15px] font-bold leading-snug ${
              stageTotals.collectedPendingLhdnAmount > 0 ? 'text-sky-700' : 'text-slate-800'
            }`}
          >
            {formatCurrencyRM(stageTotals.collectedPendingLhdnAmount)}
          </div>
          <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
            {stageTotals.collectedPendingLhdnCount} item
            {stageTotals.collectedPendingLhdnCount === 1 ? '' : 's'} awaiting LHDN verification
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleStageTabChange('lhdn_done')}
          className={`text-left bg-white border rounded-lg px-3 py-2 transition-colors cursor-pointer ${
            stageTab === 'lhdn_done'
              ? 'border-emerald-300 ring-1 ring-emerald-200/60'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500 leading-tight">
            Paid to LHDN Done (RM)
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-[15px] font-bold leading-snug text-emerald-700">
            {formatCurrencyRM(stageTotals.paidToLhdnAmount)}
          </div>
          <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
            {stageTotals.paidToLhdnCount} verified · Total Due:{' '}
            {formatCurrencyRM(stageTotals.totalDue)}
          </div>
        </button>
      </div>

      {/* Collapsible Compact Monthly Instalment Summary Strip */}
      {showMonthlySummaryStrip && (
        <div className="bg-teal-50/40 border border-teal-200/80 rounded-lg px-3 py-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-900">
                <Calendar className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>
                  Monthly Instalment Summary —{' '}
                  {activeSummaryMonth === currentMonthStr
                    ? `This Month (${formatMonthLabel(activeSummaryMonth)})`
                    : formatMonthLabel(activeSummaryMonth)}
                </span>
                {typeFilter && (
                  <span className="px-1.5 py-0.2 rounded bg-white border border-teal-200 text-[10px] font-medium text-teal-800">
                    {typeFilter}
                  </span>
                )}
              </div>

              {!monthlySummaryExpanded && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-600">
                  <span>
                    Due:{' '}
                    <strong className="text-slate-900">
                      {formatCurrencyRM(monthlyStats.dueAmount)}
                    </strong>{' '}
                    ({monthlyStats.dueCount})
                  </span>
                  <span>
                    LHDN Done:{' '}
                    <strong className="text-emerald-700">
                      {formatCurrencyRM(monthlyStats.paidToLhdnAmount)}
                    </strong>
                  </span>
                  <span>
                    Pending:{' '}
                    <strong
                      className={
                        monthlyStats.pendingAmount > 0 ? 'text-amber-700' : 'text-slate-700'
                      }
                    >
                      {formatCurrencyRM(monthlyStats.pendingAmount)}
                    </strong>
                  </span>
                  {monthlyStats.overdueCount > 0 && (
                    <span>
                      Overdue:{' '}
                      <strong className="text-rose-700">
                        {formatCurrencyRM(monthlyStats.overdueAmount)}
                      </strong>{' '}
                      ({monthlyStats.overdueCount})
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="inline-flex items-center gap-2.5 shrink-0 no-print">
              {!monthFilter && (
                <button
                  type="button"
                  onClick={() => setMonthFilter(currentMonthStr)}
                  className="text-[11px] font-medium text-teal-700 hover:text-teal-900 hover:underline cursor-pointer"
                >
                  Filter to {formatMonthLabel(currentMonthStr)} →
                </button>
              )}
              <button
                type="button"
                onClick={() => setMonthlySummaryExpanded((v) => !v)}
                aria-expanded={monthlySummaryExpanded}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-teal-800 bg-white border border-teal-200 hover:bg-teal-50 rounded transition-colors cursor-pointer"
              >
                <span>{monthlySummaryExpanded ? 'Collapse' : 'Breakdown'}</span>
                {monthlySummaryExpanded ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            </div>
          </div>

          {monthlySummaryExpanded && (
            <div className="mt-2 pt-2 border-t border-teal-200/60 grid grid-cols-2 lg:grid-cols-4 gap-2">
              <div className="bg-white border border-teal-100 rounded-md px-2.5 py-1.5">
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  {activeSummaryMonth === currentMonthStr
                    ? 'Due This Month'
                    : `Due in ${formatMonthLabel(activeSummaryMonth)}`}
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span className="font-mono tabular-nums text-xs font-bold text-slate-900">
                    {formatCurrencyRM(monthlyStats.dueAmount)}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    {monthlyStats.dueCount} item{monthlyStats.dueCount === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
              <div className="bg-white border border-teal-100 rounded-md px-2.5 py-1.5">
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  Paid to LHDN Done
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span className="font-mono tabular-nums text-xs font-bold text-emerald-700">
                    {formatCurrencyRM(monthlyStats.paidToLhdnAmount)}
                  </span>
                  <span className="text-[10px] font-mono text-sky-700">
                    Collected {formatCurrencyRM(monthlyStats.collectedPendingLhdnAmount)}
                  </span>
                </div>
              </div>
              <div className="bg-white border border-teal-100 rounded-md px-2.5 py-1.5">
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  Pending Follow-Up
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span
                    className={`font-mono tabular-nums text-xs font-bold ${
                      monthlyStats.pendingAmount > 0 ? 'text-amber-700' : 'text-slate-700'
                    }`}
                  >
                    {formatCurrencyRM(monthlyStats.pendingAmount)}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    {monthlyStats.pendingCount} item{monthlyStats.pendingCount === 1 ? '' : 's'}
                    {monthlyStats.reminderSentCount > 0
                      ? ` (${monthlyStats.reminderSentCount} sent)`
                      : ''}
                  </span>
                </div>
              </div>
              <div className="bg-white border border-teal-100 rounded-md px-2.5 py-1.5">
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  Overdue
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span
                    className={`font-mono tabular-nums text-xs font-bold ${
                      monthlyStats.overdueAmount > 0 ? 'text-rose-700' : 'text-slate-700'
                    }`}
                  >
                    {formatCurrencyRM(monthlyStats.overdueAmount)}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    {monthlyStats.overdueCount} item{monthlyStats.overdueCount === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Toolbar */}
      <RegisterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search client, PIC, YA, or receipt no."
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

              {/* Form C Sync Dropdown (Sync Instalments moved to Admin Maintenance) */}
              <div className="relative" ref={syncMenuRef}>
                <button
                  type="button"
                  onClick={() => setSyncMenuOpen((o) => !o)}
                  disabled={syncingFormC}
                  aria-haspopup="menu"
                  aria-expanded={syncMenuOpen}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors disabled:opacity-50 cursor-pointer ${
                    syncMenuOpen
                      ? 'bg-teal-50 text-teal-900 border-teal-300'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                  title="Sync unpaid Form C tax balances"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-teal-700 ${syncingFormC ? 'animate-spin' : ''}`}
                  />
                  <span>Sync Form C</span>
                  {actionableSyncCandidates.length > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-teal-700 text-white text-[10px] font-mono font-semibold leading-tight">
                      {actionableSyncCandidates.length}
                    </span>
                  )}
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                </button>

                {syncMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-lg shadow-lg z-40 py-1.5"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={syncingFormC}
                      onClick={() => {
                        setSyncMenuOpen(false);
                        handleOpenSyncModal();
                      }}
                      className="w-full flex items-start justify-between gap-2.5 px-3 py-2 text-left hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <RefreshCw
                          className={`w-4 h-4 text-teal-700 shrink-0 mt-0.5 ${
                            syncingFormC ? 'animate-spin' : ''
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-800">
                            Sync Unpaid Form C Balances
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Engaged Form C jobs with balance tax &gt; RM 0
                          </div>
                        </div>
                      </div>
                      {actionableSyncCandidates.length > 0 && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 text-[10px] font-mono font-semibold">
                          {actionableSyncCandidates.length}
                        </span>
                      )}
                    </button>

                    {isManagerOrAdmin &&
                      (autoSyncedInstalmentRecords.length > 0 ||
                        autoSyncedFormCRecords.length > 0) && (
                        <>
                          <div className="my-1 border-t border-slate-100" />
                          {autoSyncedInstalmentRecords.length > 0 && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setSyncMenuOpen(false);
                                setCleanInstalmentsProtectPaid(true);
                                setCleanInstalmentsModalOpen(true);
                              }}
                              className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left hover:bg-rose-50 cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Trash2 className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                <span className="text-xs font-medium text-rose-700">
                                  Clean Auto-Synced CP204 / CP500
                                </span>
                              </div>
                              <span className="shrink-0 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-mono font-semibold">
                                {autoSyncedInstalmentRecords.length}
                              </span>
                            </button>
                          )}
                          {autoSyncedFormCRecords.length > 0 && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setSyncMenuOpen(false);
                                setCleanSyncedModalOpen(true);
                              }}
                              className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left hover:bg-rose-50 cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Trash2 className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                <span className="text-xs font-medium text-rose-700">
                                  Clean Auto-Synced Form C
                                </span>
                              </div>
                              <span className="shrink-0 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-mono font-semibold">
                                {autoSyncedFormCRecords.length}
                              </span>
                            </button>
                          )}
                        </>
                      )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setLumpSumModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap cursor-pointer transition-colors"
                title="Allocate a single lump-sum payment across multiple open/overdue instalments"
              >
                <Layers className="w-3.5 h-3.5 text-teal-700" />
                Lump-Sum Allocation
              </button>

              <button
                type="button"
                onClick={() => openPaymentModal(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap cursor-pointer"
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
              aria-label="Filter by Payment Type"
              className="h-[30px] px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Types</option>
              {TAX_PAYMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              value={followUpFilter}
              onChange={(e) => {
                const next = e.target.value;
                setFollowUpFilter(next);
                if (next === 'Verified Paid' && stageTab === 'collection') {
                  setStageTab('lhdn_done');
                } else if (next && next !== 'Verified Paid' && stageTab === 'lhdn_done') {
                  setStageTab('collection');
                }
              }}
              aria-label="Filter by Follow-Up Status"
              className="h-[30px] px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Follow-Up</option>
              {followUpStatusOptions.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              value={yaFilter}
              onChange={(e) => setYaFilter(e.target.value)}
              aria-label="Filter by Year of Assessment"
              className="h-[30px] px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All YA</option>
              {distinctYas.map((y) => (
                <option key={y} value={y}>
                  YA {y}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center gap-1.5 sm:pl-2 sm:border-l sm:border-slate-200">
              <input
                type="month"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                aria-label="Filter by Due Month"
                title="Filter payments by Due Month"
                className="h-[30px] px-2 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
              <button
                type="button"
                onClick={() =>
                  setMonthFilter((prev) => (prev === currentMonthStr ? '' : currentMonthStr))
                }
                className={`h-[30px] px-2.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors cursor-pointer ${
                  monthFilter === currentMonthStr
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
                title={`Toggle filter for ${formatMonthLabel(currentMonthStr)}`}
              >
                This Month
              </button>
              <button
                type="button"
                onClick={() => setOverdueOnlyFilter((prev) => !prev)}
                className={`h-[30px] px-2.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors cursor-pointer ${
                  overdueOnlyFilter
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
                title="Show only unpaid payments past due date"
              >
                Overdue
              </button>

              {/* Compact More Filters Popover (Verification Status) */}
              <div className="relative" ref={moreFiltersRef}>
                <button
                  type="button"
                  onClick={() => setMoreFiltersOpen((o) => !o)}
                  aria-haspopup="dialog"
                  aria-expanded={moreFiltersOpen}
                  className={`h-[30px] inline-flex items-center gap-1.5 px-2.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors cursor-pointer ${
                    verificationFilter || moreFiltersOpen
                      ? 'bg-teal-50 text-teal-800 border-teal-300'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                  title="Additional filters (Verification Status)"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>More</span>
                  {verificationFilter && (
                    <span className="px-1.5 py-0.2 rounded-full bg-teal-700 text-white text-[10px] font-mono font-semibold leading-tight">
                      1
                    </span>
                  )}
                </button>

                {moreFiltersOpen && (
                  <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-lg shadow-lg z-40 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="tax-payment-verification-filter"
                        className="text-[11px] font-semibold text-slate-700"
                      >
                        Verification Status
                      </label>
                      {verificationFilter && (
                        <button
                          type="button"
                          onClick={() => setVerificationFilter('')}
                          className="text-[11px] font-medium text-teal-700 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <select
                      id="tax-payment-verification-filter"
                      value={verificationFilter}
                      onChange={(e) => {
                        const next = e.target.value;
                        setVerificationFilter(next);
                        if (next === 'Verified' && stageTab === 'collection') {
                          setStageTab('lhdn_done');
                        } else if (next && next !== 'Verified' && stageTab === 'lhdn_done') {
                          setStageTab('collection');
                        }
                      }}
                      className="w-full h-[30px] px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
                    >
                      <option value="">All Verification</option>
                      {TAX_PAYMENT_VERIFICATION_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>
          </>
        }
      />

      <ActiveFilterChipsBar chips={activeFilterChips} onClearAll={handleResetFilters} />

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
              <th className="sticky top-0 right-0 z-30 bg-slate-50 px-3 py-2 text-right text-xs font-semibold whitespace-nowrap border-b border-l border-slate-200 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] min-w-[140px] no-print">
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
                      : stageTab === 'collection'
                      ? 'No payments pending client collection or LHDN verification match the current filters.'
                      : stageTab === 'lhdn_done'
                      ? 'No LHDN-verified payments match the current filters yet.'
                      : 'No tax payments match the current filters.'}
                  </td>
                </tr>
              ) : (
                paginatedPayments.map((p) => {
                  const isOverdue =
                    !isPaidToLhdnDone(p) &&
                    !isSelfPayment(p) &&
                    p.outstandingAmount > 0 &&
                    Boolean(p.dueDate) &&
                    p.dueDate < todayStr;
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
                        openPaymentModal(p);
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
                          case 'clientName': {
                            const clientAlertLookup = {
                              clientId: p.clientId,
                              clientName: p.clientName,
                            };
                            const clientNameClass = getClientNameHighlightClassByLookup(
                              clients,
                              clientAlertLookup,
                              settings
                            );
                            const attentionHint = getClientAttentionHintByLookup(
                              clients,
                              clientAlertLookup,
                              settings
                            );
                            return wrapTd(
                              'px-3 py-2',
                              <div className="flex items-start justify-between gap-1.5">
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenClientProfile(p.clientId, p.clientName)}
                                    className={`text-left font-medium leading-snug hover:underline cursor-pointer block ${clientNameClass}`}
                                    title={
                                      attentionHint
                                        ? `${p.clientName} — ${attentionHint} (Click to open Client Profile)`
                                        : `${p.clientName} — Click to open Client Profile`
                                    }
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
                                    openPaymentModal(p);
                                  }}
                                  className="shrink-0 p-1 rounded text-slate-400 hover:text-teal-700 hover:bg-teal-50 transition-colors no-print"
                                  title={isReadOnly ? 'View Tax Payment' : 'Edit Tax Payment'}
                                  aria-label={isReadOnly ? 'View Tax Payment' : 'Edit Tax Payment'}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          }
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
                                group="PAYMENT STATUS"
                                value={p.verificationStatus}
                                customColor={getVerificationColor(p.verificationStatus)}
                              />
                            );
                          case 'followUpStatus':
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              !isReadOnly ? (
                                <select
                                  value={p.followUpStatus}
                                  disabled={updatingFollowUpId === p.id}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) =>
                                    void handleInlineFollowUpChange(
                                      p,
                                      e.target.value as TaxPaymentFollowUpStatus
                                    )
                                  }
                                  aria-label={`Follow-Up Status for ${p.clientName}`}
                                  className={`px-2 py-1 text-[11px] font-semibold rounded-md border cursor-pointer focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:opacity-50 ${getFollowUpSelectClasses(
                                    p.followUpStatus
                                  )}`}
                                >
                                  {buildPaymentFollowUpOptions(
                                    paymentStatusSettings,
                                    p.followUpStatus
                                  ).map((st) => (
                                    <option key={st} value={st} className="bg-white text-slate-800">
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <StatusPill
                                  group="PAYMENT STATUS"
                                  value={p.followUpStatus}
                                  customColor={getFollowUpColor(p.followUpStatus)}
                                />
                              )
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
                            {!isReadOnly && !isPaidToLhdnDone(p) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleInlineFollowUpChange(p, 'Verified Paid');
                                }}
                                disabled={updatingFollowUpId === p.id}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                                  p.followUpStatus === 'Paid - Pending Verification' ||
                                  safeNum(p.amountPaid) > 0
                                    ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                                    : 'bg-emerald-50/80 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                }`}
                                title={
                                  p.followUpStatus === 'Paid - Pending Verification' ||
                                  safeNum(p.amountPaid) > 0
                                    ? 'Client collected — verify receipt and move to Paid to LHDN Done'
                                    : 'Complete LHDN payment (opens pre-filled form for receipt reference)'
                                }
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>LHDN Done</span>
                              </button>
                            )}
                            {safeNum(p.outstandingAmount) > 0 &&
                              p.followUpStatus !== 'Verified Paid' &&
                              !isSelfPayment(p) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleCopyPaymentReminder(p);
                                  }}
                                  disabled={updatingFollowUpId === p.id}
                                  className={`p-1 rounded border transition-colors ${
                                    copiedPaymentId === p.id
                                      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                                      : 'text-teal-700 bg-teal-50/70 border-teal-200 hover:bg-teal-100'
                                  }`}
                                  title="Copy WhatsApp / Email Payment Reminder (auto-marks Pending → Reminder Sent)"
                                  aria-label={`Copy payment reminder for ${p.clientName}`}
                                >
                                  {copiedPaymentId === p.id ? (
                                    <Check className="w-3.5 h-3.5" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => openPaymentModal(p)}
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

      {/* Pagination Bar */}
      {displayedPayments.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-600 no-print">
          <div className="flex items-center gap-2">
            <span>
              Showing{' '}
              <span className="font-mono font-semibold text-slate-800">
                {pageStartIndex.toLocaleString()}–{pageEndIndex.toLocaleString()}
              </span>{' '}
              of{' '}
              <span className="font-mono font-semibold text-slate-800">
                {displayedPayments.length.toLocaleString()}
              </span>{' '}
              record{displayedPayments.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <span>Rows:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded text-slate-700"
              >
                <option value={50}>50</option>
                <option value={100}>100</option>
                <option value={250}>250</option>
                <option value={0}>All</option>
              </select>
            </label>
            {pageSize > 0 && totalPages > 1 && (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-0.5 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <span className="px-2 font-mono text-[11px] text-slate-700">
                  Page {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-0.5 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
        </>
      )}

      <TaxPaymentModal
        open={modalOpen}
        editing={editingRecord}
        preset={modalPreset}
        onClose={() => {
          setModalOpen(false);
          setModalPreset(null);
        }}
      />

      <LumpSumAllocationModal
        open={lumpSumModalOpen}
        onClose={() => setLumpSumModalOpen(false)}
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

      {/* Clean Auto-Synced CP204 / CP500 Instalment Records Modal */}
      {cleanInstalmentsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 no-print">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-rose-50/70">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Clean Auto-Synced CP204 / CP500 Instalments
                </h3>
              </div>
              <button
                type="button"
                disabled={cleaningInstalments}
                onClick={() => setCleanInstalmentsModalOpen(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/60"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs text-slate-600">
              <p>
                Found{' '}
                <span className="font-semibold text-slate-900">
                  {autoSyncedInstalmentRecords.length}
                </span>{' '}
                auto-synced CP204 / CP500 instalment record(s) in Tax Payment Monitor, including{' '}
                <span className="font-semibold text-rose-700">
                  {nonEngagedAutoSyncedInstalments.length}
                </span>{' '}
                for non-engaged clients and{' '}
                <span className="font-semibold text-amber-700">
                  {unpaidPastDueAutoSyncedInstalments.length}
                </span>{' '}
                unpaid past-due row(s).
              </p>

              <div className="space-y-2.5">
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">
                      Remove Non-Engaged Clients Only
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Deletes auto-synced CP204 / CP500 rows where Client Master{' '}
                      <span className="font-mono">Tax Payment Service ≠ Yes</span>.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={cleaningInstalments || nonEngagedAutoSyncedInstalments.length === 0}
                    onClick={() => void handleCleanAutoSyncedInstalments('non_engaged')}
                    className="shrink-0 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-white border border-rose-300 hover:bg-rose-50 rounded-md disabled:opacity-40 whitespace-nowrap"
                  >
                    {cleaningInstalments
                      ? 'Cleaning...'
                      : `Delete (${nonEngagedAutoSyncedInstalments.length})`}
                  </button>
                </div>

                <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/40 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-amber-950">
                      Remove Unpaid Past-Due Auto-Synced Rows
                    </div>
                    <div className="text-[11px] text-amber-800/80 mt-0.5">
                      Removes historical / overdue auto-synced instalments with RM 0 paid (paid and
                      upcoming instalments stay intact).
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={
                      cleaningInstalments || unpaidPastDueAutoSyncedInstalments.length === 0
                    }
                    onClick={() => void handleCleanAutoSyncedInstalments('unpaid_past_due')}
                    className="shrink-0 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-50 rounded-md disabled:opacity-40 whitespace-nowrap"
                  >
                    {cleaningInstalments
                      ? 'Cleaning...'
                      : `Delete (${unpaidPastDueAutoSyncedInstalments.length})`}
                  </button>
                </div>

                <div className="p-3 rounded-lg border border-rose-200 bg-rose-50/40 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-rose-900">
                        Delete All Auto-Synced CP204 / CP500 Rows
                      </div>
                      <div className="text-[11px] text-rose-700/80 mt-0.5">
                        Clears auto-synced instalment rows so you can re-sync cleanly by month.
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={
                        cleaningInstalments ||
                        (cleanInstalmentsProtectPaid
                          ? unpaidAutoSyncedInstalments.length === 0
                          : autoSyncedInstalmentRecords.length === 0)
                      }
                      onClick={() => void handleCleanAutoSyncedInstalments('all')}
                      className="shrink-0 px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md disabled:opacity-40 whitespace-nowrap"
                    >
                      {cleaningInstalments
                        ? 'Cleaning...'
                        : `Delete (${
                            cleanInstalmentsProtectPaid
                              ? unpaidAutoSyncedInstalments.length
                              : autoSyncedInstalmentRecords.length
                          })`}
                    </button>
                  </div>
                  {autoSyncedInstalmentRecords.length > unpaidAutoSyncedInstalments.length && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-rose-900 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cleanInstalmentsProtectPaid}
                        onChange={(e) => setCleanInstalmentsProtectPaid(e.target.checked)}
                        className="rounded border-rose-300 text-rose-600 focus:ring-rose-500/30"
                      />
                      Protect{' '}
                      {autoSyncedInstalmentRecords.length - unpaidAutoSyncedInstalments.length}{' '}
                      already Paid / Verified row(s)
                    </label>
                  )}
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                All bulk removals are logged to the Admin Audit Trail. Underlying CP204 / CP500
                schedules and tax jobs are never deleted.
              </p>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end">
              <button
                type="button"
                disabled={cleaningInstalments}
                onClick={() => setCleanInstalmentsModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sync CP204 / CP500 Instalments — Engaged Clients Preview Checklist Modal */}
      {instalmentSyncModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 no-print">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div>
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Sync CP204 / CP500 Instalments — Engaged Clients
                </h3>
                <p className="text-[11px] text-slate-500">
                  Scans active Corporate <span className="font-semibold text-slate-700">CP204 / CP204A</span> (11/12 monthly) and Individual{' '}
                  <span className="font-semibold text-slate-700">CP500 / CP502</span> (6 bi-monthly) schedules ONLY for clients with{' '}
                  <span className="font-semibold text-slate-700">Tax Payment Service = Yes</span>. Defaults to{' '}
                  <span className="font-semibold text-slate-700">{formatMonthLabel(currentMonthStr)}</span> with past-due rows hidden.
                </p>
              </div>
              <button
                type="button"
                disabled={syncingInstalments}
                onClick={() => setInstalmentSyncModalOpen(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
              {instalmentSyncCandidates.length === 0 ? (
                <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 rounded-lg bg-slate-50/50 px-6">
                  <p className="text-xs font-semibold text-slate-800">
                    No eligible CP204 or CP500 instalments found for engaged clients
                  </p>
                  <p className="text-[11px] text-slate-500 max-w-lg mx-auto">
                    Ensure clients have <span className="font-semibold text-slate-700">Tax Payment Service = Yes</span> in Client Master, with an active CP204 record (Estimate &gt; RM 0 and Basis Period / FYE) or Individual CP500 / CP502 estimate recorded.
                  </p>
                </div>
              ) : (
                <>
                  {/* Safer Filter Controls */}
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5 text-xs">
                    {/* Row 1: Due Month, Cut-off Date, Hide Past-Due Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center gap-1.5">
                          <span className="text-[11px] font-medium text-slate-600">Due Month:</span>
                          <input
                            type="month"
                            value={instalmentModalMonth}
                            onChange={(e) => setInstalmentModalMonth(e.target.value)}
                            aria-label="Filter sync candidates by Due Month"
                            className="h-[28px] px-2 text-[11px] font-mono bg-white border border-slate-200 rounded text-slate-700"
                          />
                          <button
                            type="button"
                            onClick={() => setInstalmentModalMonth(currentMonthStr)}
                            className={`h-[28px] px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                              instalmentModalMonth === currentMonthStr
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {formatMonthLabel(currentMonthStr)}
                          </button>
                          <button
                            type="button"
                            onClick={() => setInstalmentModalMonth('')}
                            className={`h-[28px] px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                              instalmentModalMonth === ''
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            All Months
                          </button>
                        </div>

                        <div className="inline-flex items-center gap-1.5 sm:pl-2 sm:border-l sm:border-slate-200">
                          <span className="text-[11px] font-medium text-slate-600">
                            Cut-off (Due ≥):
                          </span>
                          <input
                            type="date"
                            value={instalmentModalCutoffDate}
                            onChange={(e) => setInstalmentModalCutoffDate(e.target.value)}
                            aria-label="Filter sync candidates on or after cut-off date"
                            className="h-[28px] px-2 text-[11px] font-mono bg-white border border-slate-200 rounded text-slate-700"
                          />
                          {instalmentModalCutoffDate && (
                            <button
                              type="button"
                              onClick={() => setInstalmentModalCutoffDate('')}
                              className="text-[11px] text-slate-500 hover:text-slate-800"
                              title="Clear cut-off date"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50/70 text-[11px] font-medium text-emerald-900 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={instalmentModalHidePastDue}
                          onChange={(e) => setInstalmentModalHidePastDue(e.target.checked)}
                          className="rounded border-emerald-400 text-emerald-700 focus:ring-emerald-600/30"
                        />
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Hide Past-Due / Overdue</span>
                        {instalmentModalHidePastDue && hiddenPastDueInstalmentCount > 0 && (
                          <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-emerald-200/80 text-emerald-900 font-mono text-[10px]">
                            {hiddenPastDueInstalmentCount} hidden
                          </span>
                        )}
                      </label>
                    </div>

                    {/* Row 2: Client Search, Type, PIC, YA, and Selection Helpers */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={instalmentModalClientSearch}
                            onChange={(e) => setInstalmentModalClientSearch(e.target.value)}
                            placeholder="Filter client name or ID..."
                            aria-label="Filter sync candidates by client"
                            className="h-[28px] w-44 sm:w-52 pl-7 pr-2 text-[11px] bg-white border border-slate-200 rounded text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-600/20 focus:border-indigo-600"
                          />
                        </div>

                        {(
                          [
                            { id: 'all', label: 'All Types' },
                            { id: 'CP204 Instalment', label: 'CP204' },
                            { id: 'CP500 Instalment', label: 'CP500' },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setInstalmentModalTypeFilter(tab.id)}
                            className={`h-[28px] px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                              instalmentModalTypeFilter === tab.id
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}

                        {instalmentModalPics.length > 0 && (
                          <select
                            value={instalmentModalPicFilter}
                            onChange={(e) => setInstalmentModalPicFilter(e.target.value)}
                            aria-label="Filter sync candidates by PIC"
                            className="h-[28px] px-2 text-[11px] bg-white border border-slate-200 rounded text-slate-700"
                          >
                            <option value="">All PIC</option>
                            {instalmentModalPics.map((pic) => (
                              <option key={pic} value={pic}>
                                {pic}
                              </option>
                            ))}
                          </select>
                        )}

                        {instalmentModalYas.length > 0 && (
                          <select
                            value={instalmentModalYaFilter}
                            onChange={(e) => setInstalmentModalYaFilter(e.target.value)}
                            aria-label="Filter sync candidates by YA"
                            className="h-[28px] px-2 text-[11px] bg-white border border-slate-200 rounded text-slate-700"
                          >
                            <option value="">All YA</option>
                            {instalmentModalYas.map((y) => (
                              <option key={y} value={y}>
                                YA {y}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                        <span>
                          <span className="font-semibold text-indigo-800">
                            {visibleActionableInstalments.length}
                          </span>{' '}
                          visible ready ·{' '}
                          <span className="text-slate-500">
                            {filteredModalInstalmentCandidates.length -
                              visibleActionableInstalments.length}{' '}
                            synced / protected
                          </span>
                        </span>
                        {visibleActionableInstalments.length > 0 && (
                          <>
                            <span className="text-slate-300">|</span>
                            <button
                              type="button"
                              onClick={() => {
                                const next: Record<string, boolean> = {};
                                for (const c of visibleActionableInstalments) next[c.key] = true;
                                setInstalmentSyncSelection(next);
                              }}
                              className="font-medium text-teal-700 hover:underline cursor-pointer"
                            >
                              Select All Shown ({visibleActionableInstalments.length})
                            </button>
                            <span className="text-slate-300">·</span>
                            <button
                              type="button"
                              onClick={() => setInstalmentSyncSelection({})}
                              className="font-medium text-slate-600 hover:underline cursor-pointer"
                            >
                              Clear
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="w-9 px-2.5 py-2 text-center">
                            <input
                              type="checkbox"
                              disabled={visibleActionableInstalments.length === 0}
                              checked={
                                visibleActionableInstalments.length > 0 &&
                                visibleActionableInstalments.every((c) =>
                                  Boolean(instalmentSyncSelection[c.key])
                                )
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  const next: Record<string, boolean> = {};
                                  for (const c of visibleActionableInstalments) {
                                    next[c.key] = true;
                                  }
                                  setInstalmentSyncSelection(next);
                                } else {
                                  setInstalmentSyncSelection((prev) => {
                                    const next = { ...prev };
                                    for (const c of visibleActionableInstalments)
                                      delete next[c.key];
                                    return next;
                                  });
                                }
                              }}
                              aria-label="Select all visible actionable instalment candidates"
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-600/30"
                            />
                          </th>
                          <th className="px-3 py-2 text-left font-semibold">Client</th>
                          <th className="px-2.5 py-2 text-left font-semibold">PIC</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Type</th>
                          <th className="px-2.5 py-2 text-left font-semibold">YA</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Instalment Ref</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Due Date</th>
                          <th className="px-3 py-2 text-right font-semibold">Amount Due (RM)</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredModalInstalmentCandidates.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                              No instalment candidates match the current filters.
                              {instalmentModalMonth && (
                                <>
                                  {' '}
                                  <button
                                    type="button"
                                    onClick={() => setInstalmentModalMonth('')}
                                    className="font-medium text-indigo-700 hover:underline cursor-pointer"
                                  >
                                    View All Months
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        ) : (
                          filteredModalInstalmentCandidates.map((c) => {
                            const disabled =
                              c.syncState === 'synced' || c.syncState === 'protected';
                            const checked = !disabled && Boolean(instalmentSyncSelection[c.key]);
                            const isPastDue = Boolean(c.dueDate) && c.dueDate < todayStr;
                            return (
                              <tr
                                key={c.key}
                                className={
                                  disabled ? 'bg-slate-50/60 text-slate-400' : 'hover:bg-slate-50'
                                }
                              >
                                <td className="px-2.5 py-2 text-center">
                                  <input
                                    type="checkbox"
                                    disabled={disabled || syncingInstalments}
                                    checked={checked}
                                    onChange={(e) =>
                                      setInstalmentSyncSelection((prev) => ({
                                        ...prev,
                                        [c.key]: e.target.checked,
                                      }))
                                    }
                                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-600/30 disabled:opacity-40"
                                  />
                                </td>
                                <td className="px-3 py-2">
                                  <div className="font-medium text-slate-900">{c.clientName}</div>
                                  <div className="text-[11px] font-mono text-slate-400">
                                    {c.clientId}
                                  </div>
                                </td>
                                <td className="px-2.5 py-2 text-slate-600 whitespace-nowrap">
                                  {c.pic || '—'}
                                </td>
                                <td className="px-2.5 py-2 whitespace-nowrap">
                                  <span
                                    className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                      c.paymentType === 'CP204 Instalment'
                                        ? 'bg-teal-50 text-teal-800 border-teal-200'
                                        : 'bg-violet-50 text-violet-800 border-violet-200'
                                    }`}
                                  >
                                    {c.paymentType === 'CP204 Instalment' ? 'CP204' : 'CP500'}
                                  </span>
                                </td>
                                <td className="px-2.5 py-2 font-mono whitespace-nowrap">
                                  {c.ya || '—'}
                                </td>
                                <td className="px-2.5 py-2 whitespace-nowrap text-slate-700">
                                  {c.referenceCaseNo}
                                </td>
                                <td className="px-2.5 py-2 font-mono whitespace-nowrap">
                                  <div>{formatDateDDMMYYYY(c.dueDate)}</div>
                                  {isPastDue && (
                                    <span className="inline-block px-1 py-0.2 rounded text-[10px] font-semibold bg-rose-100 text-rose-700">
                                      Past Due
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                                  {formatCurrencyRM(c.amountDue)}
                                </td>
                                <td className="px-2.5 py-2 whitespace-nowrap">
                                  {c.syncState === 'new' ? (
                                    <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold bg-teal-50 text-teal-800 border border-teal-200">
                                      New
                                    </span>
                                  ) : c.syncState === 'update' ? (
                                    <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                      Update
                                    </span>
                                  ) : c.syncState === 'protected' ? (
                                    <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                                      Paid · Protected
                                    </span>
                                  ) : (
                                    <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                                      Already Synced
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Only checked rows currently shown in the filtered list will be synced.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={syncingInstalments}
                  onClick={() => setInstalmentSyncModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={syncingInstalments || selectedInstalmentCandidates.length === 0}
                  onClick={() => void handleConfirmSyncInstalments()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md disabled:opacity-50"
                >
                  <CalendarClock
                    className={`w-3.5 h-3.5 ${syncingInstalments ? 'animate-spin' : ''}`}
                  />
                  {syncingInstalments
                    ? 'Syncing...'
                    : `Sync Selected (${selectedInstalmentCandidates.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
