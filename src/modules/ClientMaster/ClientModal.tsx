import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Plus,
  Trash2,
  UserX,
  UserCheck,
  Lock,
  Save,
  Printer,
  AlertTriangle,
  Pencil,
  Check,
  Link2,
  Unlink,
  Search,
  Building2,
  History,
  Users,
  ArrowLeft,
  ArrowUpRight,
  ShieldCheck,
} from 'lucide-react';
import {
  BusinessHistoryItem,
  CLIENT_STATUS_OPTIONS,
  ClientCategory,
  ClientRecord,
  FYE_MONTHS,
  INDIVIDUAL_INCOME_TYPES,
  PartnershipPartnerItem,
  RelatedPersonItem,
  YaMonitoringItem,
  formatCurrencyRM,
  isClientInactive,
  isPartnershipCategory,
  isSocietyCategory,
  normalizeClientCategory,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { StatusPill } from '../../components/StatusPill';
import { buildDynamicSelectOptions } from '../../lib/settingsDropdown';
import { useStaffOptions } from '../../hooks/useStaffOptions';
import {
  FYE_MONTH_LABELS,
  formatDateDDMMYYYY,
  formatFyeTwoDigit,
  formatOverdueLabel,
  getDefaultIndividualJobType,
  getStagePillClasses,
  getSubmissionStatusPillClasses,
  getYaSequencePillClasses,
  hasIndividualBusinessIncomeSource,
  isIsoDateString,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import {
  buildConsolidatedYaSchedule,
  normalizeYaKey,
  printClientComplianceHistory,
} from './yaMonitoringUtils';
import { printHtml } from '../../lib/exportUtils';
import { buildSeededPrimaryBusinessHistoryEntry } from '../Admin/importSchemas';

interface ClientModalProps {
  open: boolean;
  client: ClientRecord | null;
  defaultCategory?: ClientCategory;
  initialSection?: number;
  readOnly?: boolean;
  onClose: () => void;
  onSelectClient?: (client: ClientRecord) => void;
  onRequestInactivate?: (client: ClientRecord) => void;
  onRequestReactivate?: (client: ClientRecord) => void;
}

type ModalTab =
  | 'details'
  | 'business-history'
  | 'related-persons'
  | 'partnership-partners'
  | 'ya-monitoring';

type DetailsSubTab =
  | 'basic'
  | 'corporate-dates'
  | 'tax-setup'
  | 'compliance'
  | 'business-individual'
  | 'contact-other';

const DETAILS_SUB_TABS: Array<{ id: DetailsSubTab; label: string; shortLabel: string }> = [
  { id: 'basic', label: 'Basic Info', shortLabel: '1. Basic Info' },
  {
    id: 'corporate-dates',
    label: 'Corporate Dates & Operational',
    shortLabel: '2. Corporate Dates & Operational',
  },
  { id: 'tax-setup', label: 'Tax & Engagement Setup', shortLabel: '3. Tax & Engagement Setup' },
  { id: 'compliance', label: 'Compliance & Portals', shortLabel: '4. Compliance & Portals' },
  {
    id: 'business-individual',
    label: 'Business / Individual Details',
    shortLabel: '5. Business / Individual',
  },
  { id: 'contact-other', label: 'Contact & Other Info', shortLabel: '6. Contact & Other Info' },
];

const SECTION_NUMBER_TO_SUB_TAB: Record<number, DetailsSubTab> = {
  1: 'basic',
  2: 'corporate-dates',
  3: 'tax-setup',
  4: 'compliance',
  5: 'business-individual',
  6: 'contact-other',
};

function resolveDetailsSubTabBySection(
  section?: number,
  category?: ClientCategory
): DetailsSubTab {
  const mapped = section ? SECTION_NUMBER_TO_SUB_TAB[section] : undefined;
  if (!mapped) return 'basic';
  if (mapped === 'corporate-dates' && category && category !== 'Corporate') {
    return 'basic';
  }
  return mapped;
}

type ClientFormState = Omit<
  ClientRecord,
  'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
>;

function hasIndividualBusinessContext(
  state: Pick<ClientFormState, 'incomeTypes' | 'businessHistory' | 'businessName'>
): boolean {
  const types = Array.isArray(state.incomeTypes) ? state.incomeTypes : [];
  const hasBizIncome =
    types.includes('Business / Sole Prop (Form B)') || types.includes('Partnership');
  return (
    hasBizIncome ||
    (Array.isArray(state.businessHistory) && state.businessHistory.length > 0) ||
    Boolean((state.businessName || '').trim())
  );
}

function createEmptyClient(defaultCategory: ClientCategory = 'Corporate'): ClientFormState {
  const defaultFirstYa = String(new Date().getFullYear());
  const isCorp = defaultCategory === 'Corporate';
  const isIndiv = defaultCategory === 'Individual';
  const isSoc = isSocietyCategory(defaultCategory);
  return {
    clientId: '',
    clientName: '',
    companyNo: '',
    tin: '',
    fye: isCorp ? '12' : '',
    taxPic: '',
    category: defaultCategory,
    clientStatus: 'Active',
    smeStatus: isCorp ? 'SME' : '',
    taxAgent: '',
    myTaxAppointment: 'Pending',
    eInvoiceStatus: isSoc ? 'Not Applicable' : 'Phase 3 (RM5M–25M)',
    sstRegistered: 'No',
    sstNo: '',
    email: '',
    ccEmail: '',
    phone: '',
    secondaryPhone: '',
    dateOfIncorporation: '',
    dateOfCommencementBusiness: '',
    dateOfEngagement: new Date().toISOString().slice(0, 10),
    dateOfResigned: '',
    lastAgmDate: '',
    cNumberCancellationDate: '',
    eNumberCancellationDate: '',
    taxCancellationRemarks: '',
    auditor: '',
    account: '',
    eNumber: '',
    specialRemarks: '',
    personNo: '',
    relationship: '',
    engagementStatus: 'LOE Signed',
    taxPaymentService: 'No',
    businessName: '',
    businessType: '',
    businessSsmNo: '',
    businessENumber: '',
    businessStartDate: '',
    businessStatus: isIndiv ? '' : 'Operating',
    firstYa: isCorp ? defaultFirstYa : '',
    firstYA: isCorp ? defaultFirstYa : '',
    firstYaStatus: isCorp ? 'In Progress' : '',
    secondYa: isCorp ? String(new Date().getFullYear() + 1) : '',
    secondYaStatus: isCorp ? 'Pending Docs' : '',
    groupId: '',
    companySecretary: '',
    registeredAddress: '',
    oldRegNo: '',
    principalActivity: '',
    principalActivity1: '',
    msicCode1: '',
    principalActivity2: '',
    msicCode2: '',
    principalActivity3: '',
    msicCode3: '',
    feeBillingNotes: '',
    eInvoiceImplDate: '',
    maritalStatus: '',
    spouseName: '',
    spouseTin: '',
    employerDetails: '',
    incomeTypes: [],
    contactPerson: '',
    correspondenceAddress: '',
    businessHistory: [],
    relatedPersons: [],
    partnershipPartners: [],
    yaMonitoring: [],
    picHistory: [],
  };
}

function makeRowId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function isRowOperating(row: BusinessHistoryItem): boolean {
  if ((row.endDate || '').trim()) return false;
  const st = (row.status || '').trim().toLowerCase();
  return !st || st === 'operating' || st === 'active';
}

function findPrimaryBusinessRowIndex(rows: BusinessHistoryItem[]): number {
  if (rows.length === 0) return -1;
  const primaryOperatingIdx = rows.findIndex((r) => Boolean(r.isPrimary) && isRowOperating(r));
  if (primaryOperatingIdx >= 0) return primaryOperatingIdx;
  const operatingIdx = rows.findIndex(isRowOperating);
  if (operatingIdx >= 0) return operatingIdx;
  const primaryIdx = rows.findIndex((r) => Boolean(r.isPrimary));
  if (primaryIdx >= 0) return primaryIdx;
  const nonClosedIdx = rows.findIndex((r) => {
    if ((r.endDate || '').trim()) return false;
    const st = (r.status || '').trim().toLowerCase();
    return st !== 'ceased' && st !== 'closed / ceased' && st !== 'closed';
  });
  if (nonClosedIdx >= 0) return nonClosedIdx;
  return 0;
}

function applyRowToSection5Fields(row: BusinessHistoryItem) {
  return {
    businessName: row.businessName ?? '',
    businessType: row.businessType ?? '',
    businessSsmNo: row.ssmNo ?? '',
    businessENumber: row.eNumber ?? '',
    businessStartDate: row.startDate ?? '',
    businessStatus: row.status ?? '',
  };
}

function normalizeIdToken(val?: string): string {
  return (val || '').trim().replace(/[\s-]+/g, '').toUpperCase();
}

interface ClientLinkPickerProps {
  clientOptions: ClientRecord[];
  linkedClientId?: string;
  linkedClientDocId?: string;
  disabled?: boolean;
  triggerLabel?: string;
  searchPlaceholder?: string;
  emptyNoun?: string;
  showCategoryBadge?: boolean;
  onSelect: (chosen: ClientRecord | null) => void;
}

const ClientLinkPicker: React.FC<ClientLinkPickerProps> = ({
  clientOptions,
  linkedClientId,
  linkedClientDocId,
  disabled = false,
  triggerLabel = 'Link Individual...',
  searchPlaceholder = 'Search ID, Name, IC, or TIN...',
  emptyNoun = 'Individual clients',
  showCategoryBadge = false,
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 300,
  });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const isLinked = Boolean((linkedClientId || '').trim() || (linkedClientDocId || '').trim());

  const openPopover = () => {
    if (disabled) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const panelHeight = 290;
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < panelHeight && rect.top > panelHeight
          ? Math.max(8, rect.top - panelHeight - 4)
          : Math.min(window.innerHeight - panelHeight - 8, rect.bottom + 4);
      const width = Math.max(300, Math.min(360, window.innerWidth - 24));
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      setCoords({ top, left, width });
    }
    setQuery('');
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleScroll = () => setOpen(false);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScroll);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScroll);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const qToken = normalizeIdToken(query);
    if (!q) return clientOptions.slice(0, 50);
    return clientOptions
      .filter((c) => {
        if (
          (c.clientId || '').toLowerCase().includes(q) ||
          (c.clientName || '').toLowerCase().includes(q) ||
          (c.personNo || '').toLowerCase().includes(q) ||
          (c.companyNo || '').toLowerCase().includes(q) ||
          (c.tin || '').toLowerCase().includes(q) ||
          (c.category || '').toLowerCase().includes(q)
        ) {
          return true;
        }
        if (qToken) {
          if (normalizeIdToken(c.personNo).includes(qToken)) return true;
          if (normalizeIdToken(c.companyNo).includes(qToken)) return true;
          if (normalizeIdToken(c.tin).includes(qToken)) return true;
        }
        return false;
      })
      .slice(0, 50);
  }, [clientOptions, query]);

  if (isLinked) {
    return (
      <div className="flex items-center gap-1 min-w-[175px]">
        <span
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-mono font-semibold truncate max-w-[130px]"
          title={`Linked Client: ${linkedClientId || linkedClientDocId}`}
        >
          <Link2 className="w-3 h-3 shrink-0 text-teal-600" />
          Linked: {linkedClientId || 'Client'}
        </span>
        {!disabled && (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded text-[10px] font-medium text-slate-500 hover:text-rose-700 hover:bg-rose-50 border border-slate-200 hover:border-rose-200 transition-colors shrink-0"
            title="Unlink client (preserves typed details)"
          >
            <Unlink className="w-2.5 h-2.5" />
            Unlink
          </button>
        )}
      </div>
    );
  }

  if (disabled) {
    return <span className="text-[11px] text-slate-400">Manual Entry</span>;
  }

  return (
    <div className="min-w-[175px]">
      <button
        ref={triggerRef}
        type="button"
        onClick={openPopover}
        className="w-full inline-flex items-center justify-between gap-1.5 px-2 py-1.5 text-[11px] text-slate-600 bg-white border border-slate-200 hover:border-teal-600 hover:text-teal-800 rounded-md transition-colors text-left"
      >
        <span className="inline-flex items-center gap-1 truncate">
          <Search className="w-3 h-3 text-slate-400 shrink-0" />
          <span className="truncate">{triggerLabel}</span>
        </span>
      </button>

      {open && (
        <div
          ref={popoverRef}
          style={{
            position: 'fixed',
            top: coords.top,
            left: coords.left,
            width: coords.width,
            zIndex: 80,
          }}
          className="bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden"
        >
          <div className="p-2 border-b border-slate-100 bg-slate-50/70">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full pl-7 pr-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                setOpen(false);
              }}
              className="w-full px-3 py-2 text-left text-[11px] text-slate-600 hover:bg-slate-50 flex items-center justify-between"
            >
              <span className="font-medium">Manual Entry / Not in Client Master</span>
              <span className="text-[10px] text-slate-400">Free text</span>
            </button>
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11px] text-slate-400">
                No {emptyNoun} match &ldquo;{query}&rdquo;.
              </div>
            ) : (
              filtered.map((opt) => {
                const idNo = opt.personNo || opt.companyNo || '';
                const idLabel = opt.personNo ? 'IC' : opt.companyNo ? 'SSM' : '';
                const normCat = normalizeClientCategory(opt.category);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      onSelect(opt);
                      setOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-teal-50/70 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-teal-800 shrink-0">
                        {opt.clientId}
                      </span>
                      <span className="text-[11px] font-medium text-slate-900 truncate flex-1">
                        {opt.clientName}
                      </span>
                      {showCategoryBadge && (
                        <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                          {normCat}
                        </span>
                      )}
                    </div>
                    {(idNo || opt.tin) && (
                      <div className="mt-0.5 flex items-center gap-2 text-[10px] font-mono text-slate-500 truncate">
                        {idNo && (
                          <span>
                            {idLabel}: {idNo}
                          </span>
                        )}
                        {opt.tin && <span>TIN: {opt.tin}</span>}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const ClientModal: React.FC<ClientModalProps> = ({
  open,
  client,
  defaultCategory = 'Corporate',
  initialSection = 1,
  readOnly = false,
  onClose,
  onSelectClient,
  onRequestInactivate,
  onRequestReactivate,
}) => {
  const {
    isReadOnly: authIsReadOnly,
    canEditClientProfile,
    hasFullOperationalAccess,
    role,
  } = useAuth();
  const isReadOnly = authIsReadOnly || !canEditClientProfile || readOnly;
  const {
    clients,
    jobs,
    cp204Records,
    taxPayments,
    saveClient,
    reactivateClient,
    getSettingsByGroup,
  } = useData();

  const [tab, setTab] = useState<ModalTab>('details');
  const [detailsSubTab, setDetailsSubTab] = useState<DetailsSubTab>('basic');
  const [jumpedClient, setJumpedClient] = useState<ClientRecord | null>(null);
  const [form, setForm] = useState<ClientFormState>(() => createEmptyClient(defaultCategory));
  const [editingManualYaId, setEditingManualYaId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reactivating, setReactivating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setJumpedClient(null);
  }, [open, client?.id]);

  const activeClient = jumpedClient ?? client;

  const handleOpenLinkedClient = (target: ClientRecord) => {
    const freshTarget = clients.find((c) => c.id === target.id) ?? target;
    if (onSelectClient) {
      onSelectClient(freshTarget);
      return;
    }
    setJumpedClient(freshTarget);
  };

  useEffect(() => {
    if (!open) return;
    const targetCategory = activeClient
      ? normalizeClientCategory(activeClient.category)
      : defaultCategory;
    setTab('details');
    setDetailsSubTab(
      jumpedClient ? 'basic' : resolveDetailsSubTabBySection(initialSection, targetCategory)
    );
    setEditingManualYaId(null);
    setError(null);
    if (activeClient) {
      const normalizedCategory = normalizeClientCategory(activeClient.category);
      const isCorpClient = normalizedCategory === 'Corporate';
      const resolvedFirstYa = isCorpClient ? (activeClient.firstYA || activeClient.firstYa || '') : '';
      const resolvedActivity1 = isCorpClient
        ? (activeClient.principalActivity1 || activeClient.principalActivity || '')
        : '';
      const loadedIncomeTypes = Array.isArray(activeClient.incomeTypes)
        ? activeClient.incomeTypes
        : [];
      const existingBusinessHistory = Array.isArray(activeClient.businessHistory)
        ? activeClient.businessHistory
        : [];
      const seededPrimaryBusiness =
        existingBusinessHistory.length === 0
          ? buildSeededPrimaryBusinessHistoryEntry({
              category: normalizedCategory,
              businessName: activeClient.businessName,
              businessType: activeClient.businessType,
              businessSsmNo: activeClient.businessSsmNo,
              businessENumber: activeClient.businessENumber,
              businessStartDate: activeClient.businessStartDate,
              businessStatus: activeClient.businessStatus,
            })
          : null;
      const loadedBusinessHistory = seededPrimaryBusiness
        ? [seededPrimaryBusiness]
        : existingBusinessHistory;
      const loadedBusinessName = activeClient.businessName ?? '';
      const loadedHasIndivBiz = hasIndividualBusinessContext({
        incomeTypes: loadedIncomeTypes,
        businessHistory: loadedBusinessHistory,
        businessName: loadedBusinessName,
      });

      setForm({
        clientId: activeClient.clientId ?? '',
        clientName: activeClient.clientName ?? '',
        companyNo: activeClient.companyNo ?? '',
        tin: activeClient.tin ?? '',
        fye: isCorpClient ? formatFyeTwoDigit(activeClient.fye) : '',
        taxPic: activeClient.taxPic ?? '',
        category: normalizedCategory,
        clientStatus: activeClient.clientStatus ?? 'Active',
        smeStatus: isCorpClient ? (activeClient.smeStatus ?? '') : '',
        taxAgent: activeClient.taxAgent ?? '',
        myTaxAppointment: activeClient.myTaxAppointment ?? '',
        eInvoiceStatus: activeClient.eInvoiceStatus ?? '',
        sstRegistered: activeClient.sstRegistered ?? 'No',
        sstNo: activeClient.sstNo ?? '',
        email: activeClient.email ?? '',
        ccEmail: activeClient.ccEmail ?? '',
        phone: activeClient.phone ?? '',
        secondaryPhone: activeClient.secondaryPhone ?? '',
        dateOfIncorporation: isCorpClient ? (activeClient.dateOfIncorporation ?? '') : '',
        dateOfCommencementBusiness: isCorpClient
          ? (activeClient.dateOfCommencementBusiness ?? '')
          : '',
        dateOfEngagement: activeClient.dateOfEngagement ?? '',
        dateOfResigned: activeClient.dateOfResigned ?? '',
        lastAgmDate: activeClient.lastAgmDate ?? '',
        cNumberCancellationDate: activeClient.cNumberCancellationDate ?? '',
        eNumberCancellationDate: activeClient.eNumberCancellationDate ?? '',
        taxCancellationRemarks: activeClient.taxCancellationRemarks ?? '',
        auditor: isCorpClient ? (activeClient.auditor ?? '') : '',
        account: activeClient.account ?? '',
        eNumber: activeClient.eNumber ?? '',
        specialRemarks: activeClient.specialRemarks ?? '',
        personNo: activeClient.personNo ?? '',
        relationship: activeClient.relationship ?? '',
        engagementStatus: activeClient.engagementStatus ?? '',
        taxPaymentService: activeClient.taxPaymentService === 'Yes' ? 'Yes' : 'No',
        businessName: loadedBusinessName,
        businessType: seededPrimaryBusiness
          ? seededPrimaryBusiness.businessType
          : (activeClient.businessType ?? ''),
        businessSsmNo: activeClient.businessSsmNo ?? '',
        businessENumber: activeClient.businessENumber ?? '',
        businessStartDate: activeClient.businessStartDate ?? '',
        businessStatus: seededPrimaryBusiness
          ? seededPrimaryBusiness.status
          : normalizedCategory === 'Individual' && !loadedHasIndivBiz
          ? ''
          : (activeClient.businessStatus ?? ''),
        firstYa: resolvedFirstYa,
        firstYA: resolvedFirstYa,
        firstYaStatus: isCorpClient ? (activeClient.firstYaStatus ?? '') : '',
        secondYa: isCorpClient ? (activeClient.secondYa ?? '') : '',
        secondYaStatus: isCorpClient ? (activeClient.secondYaStatus ?? '') : '',
        groupId: activeClient.groupId ?? '',
        companySecretary: isCorpClient ? (activeClient.companySecretary ?? '') : '',
        registeredAddress: activeClient.registeredAddress ?? '',
        oldRegNo: activeClient.oldRegNo ?? '',
        principalActivity: resolvedActivity1,
        principalActivity1: resolvedActivity1,
        msicCode1: isCorpClient ? (activeClient.msicCode1 ?? '') : '',
        principalActivity2: isCorpClient ? (activeClient.principalActivity2 ?? '') : '',
        msicCode2: isCorpClient ? (activeClient.msicCode2 ?? '') : '',
        principalActivity3: isCorpClient ? (activeClient.principalActivity3 ?? '') : '',
        msicCode3: isCorpClient ? (activeClient.msicCode3 ?? '') : '',
        feeBillingNotes: activeClient.feeBillingNotes ?? '',
        eInvoiceImplDate: activeClient.eInvoiceImplDate ?? '',
        maritalStatus: activeClient.maritalStatus ?? '',
        spouseName: activeClient.spouseName ?? '',
        spouseTin: activeClient.spouseTin ?? '',
        employerDetails: activeClient.employerDetails ?? '',
        incomeTypes: loadedIncomeTypes,
        contactPerson: activeClient.contactPerson ?? '',
        correspondenceAddress: activeClient.correspondenceAddress ?? '',
        businessHistory: loadedBusinessHistory,
        relatedPersons: Array.isArray(activeClient.relatedPersons)
          ? activeClient.relatedPersons
          : [],
        partnershipPartners: Array.isArray(activeClient.partnershipPartners)
          ? activeClient.partnershipPartners
          : [],
        yaMonitoring: Array.isArray(activeClient.yaMonitoring) ? activeClient.yaMonitoring : [],
        picHistory: Array.isArray(activeClient.picHistory) ? activeClient.picHistory : [],
      });
    } else {
      setForm(createEmptyClient(defaultCategory));
    }
  }, [open, activeClient, jumpedClient, defaultCategory, initialSection]);

  const consolidatedYaRows = useMemo(
    () =>
      buildConsolidatedYaSchedule({
        clientDocId: activeClient?.id,
        clientId: form.clientId || activeClient?.clientId || '',
        category: form.category,
        fye: form.fye,
        smeStatus: form.smeStatus,
        firstYa: form.firstYA || form.firstYa || '',
        secondYa: form.secondYa || '',
        manualItems: form.yaMonitoring,
        jobs,
        cp204Records,
        taxPayments,
      }),
    [
      activeClient?.id,
      activeClient?.clientId,
      form.clientId,
      form.category,
      form.fye,
      form.smeStatus,
      form.firstYA,
      form.firstYa,
      form.secondYa,
      form.yaMonitoring,
      jobs,
      cp204Records,
      taxPayments,
    ]
  );

  const staffOptions = useStaffOptions(form.taxPic);

  const isIndividual = form.category === 'Individual';

  // In-memory list of Individual clients for linking directors/related persons (zero extra Firestore reads)
  const individualClients = useMemo(() => {
    return clients
      .filter((c) => {
        if (normalizeClientCategory(c.category) !== 'Individual') return false;
        if (activeClient?.id && c.id === activeClient.id) return false;
        return true;
      })
      .sort((a, b) =>
        (a.clientName || a.clientId || '').localeCompare(b.clientName || b.clientId || '')
      );
  }, [clients, activeClient?.id]);

  // In-memory list of existing clients (Individual, Corporate, etc.) for linking Partnership Partners
  const linkablePartnerClients = useMemo(() => {
    const selfClientIdKey = normalizeClientIdKey(form.clientId || activeClient?.clientId || '');
    return clients
      .filter((c) => {
        if (activeClient?.id && c.id === activeClient.id) return false;
        if (selfClientIdKey && normalizeClientIdKey(c.clientId) === selfClientIdKey) return false;
        return true;
      })
      .sort((a, b) =>
        (a.clientName || a.clientId || '').localeCompare(b.clientName || b.clientId || '')
      );
  }, [clients, activeClient?.id, activeClient?.clientId, form.clientId]);

  // Reverse lookup on Individual profiles: Corporate/entity clients referencing this Individual in relatedPersons
  const linkedCompanyDirectorships = useMemo(() => {
    if (!isIndividual) return [];
    const selfDocId = activeClient?.id || '';
    const selfClientIdKey = normalizeClientIdKey(form.clientId || activeClient?.clientId || '');
    const selfPersonNo = normalizeIdToken(form.personNo);
    const selfTin = normalizeIdToken(form.tin);
    if (!selfDocId && !selfClientIdKey && !selfPersonNo && !selfTin) return [];

    const results: Array<{
      key: string;
      company: ClientRecord;
      relationship: string;
      role: string;
    }> = [];
    const seen = new Set<string>();

    for (const other of clients) {
      if (selfDocId && other.id === selfDocId) continue;
      if (selfClientIdKey && normalizeClientIdKey(other.clientId) === selfClientIdKey) continue;
      const relList = Array.isArray(other.relatedPersons) ? other.relatedPersons : [];
      if (relList.length === 0) continue;

      for (const rp of relList) {
        const matched =
          (Boolean(selfDocId) && rp.linkedClientDocId === selfDocId) ||
          (Boolean(selfClientIdKey) &&
            Boolean(rp.linkedClientId) &&
            normalizeClientIdKey(rp.linkedClientId) === selfClientIdKey) ||
          (Boolean(selfPersonNo) && normalizeIdToken(rp.personNo) === selfPersonNo) ||
          (Boolean(selfTin) && normalizeIdToken(rp.tin) === selfTin);
        if (!matched) continue;
        const dedupeKey = `${other.id}|${(rp.relationship || '').trim().toLowerCase()}|${(
          rp.role || ''
        )
          .trim()
          .toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        results.push({
          key: dedupeKey,
          company: other,
          relationship: (rp.relationship || '').trim(),
          role: (rp.role || '').trim(),
        });
      }
    }

    return results.sort((a, b) =>
      (a.company.clientName || a.company.clientId || '').localeCompare(
        b.company.clientName || b.company.clientId || ''
      )
    );
  }, [
    isIndividual,
    clients,
    activeClient?.id,
    activeClient?.clientId,
    form.clientId,
    form.personNo,
    form.tin,
  ]);

  // Reverse lookup on Individual / Corporate profiles: Partnership clients referencing this client in partnershipPartners
  const linkedPartnerships = useMemo(() => {
    if (form.category !== 'Individual' && form.category !== 'Corporate') return [];
    const selfDocId = activeClient?.id || '';
    const selfClientIdKey = normalizeClientIdKey(form.clientId || activeClient?.clientId || '');
    const selfPersonNo = normalizeIdToken(form.personNo);
    const selfCompanyNo = normalizeIdToken(form.companyNo);
    const selfTin = normalizeIdToken(form.tin);
    if (!selfDocId && !selfClientIdKey && !selfPersonNo && !selfCompanyNo && !selfTin) return [];

    const results: Array<{
      key: string;
      partnership: ClientRecord;
      partner: PartnershipPartnerItem;
    }> = [];
    const seen = new Set<string>();

    for (const other of clients) {
      if (!isPartnershipCategory(other.category)) continue;
      if (selfDocId && other.id === selfDocId) continue;
      if (selfClientIdKey && normalizeClientIdKey(other.clientId) === selfClientIdKey) continue;
      const partnerList = Array.isArray(other.partnershipPartners)
        ? other.partnershipPartners
        : [];
      if (partnerList.length === 0) continue;

      partnerList.forEach((pp, idx) => {
        const ppIdToken = normalizeIdToken(pp.icOrCompanyNo);
        const matched =
          (Boolean(selfDocId) && pp.linkedClientDocId === selfDocId) ||
          (Boolean(selfClientIdKey) &&
            Boolean(pp.linkedClientId) &&
            normalizeClientIdKey(pp.linkedClientId) === selfClientIdKey) ||
          (Boolean(selfPersonNo) && Boolean(ppIdToken) && ppIdToken === selfPersonNo) ||
          (Boolean(selfCompanyNo) && Boolean(ppIdToken) && ppIdToken === selfCompanyNo) ||
          (Boolean(selfTin) && normalizeIdToken(pp.tin) === selfTin);
        if (!matched) return;
        const dedupeKey = `${other.id}|${pp.id || idx}`;
        if (seen.has(dedupeKey)) return;
        seen.add(dedupeKey);
        results.push({
          key: dedupeKey,
          partnership: other,
          partner: pp,
        });
      });
    }

    return results.sort((a, b) =>
      (a.partnership.clientName || a.partnership.clientId || '').localeCompare(
        b.partnership.clientName || b.partnership.clientId || ''
      )
    );
  }, [
    form.category,
    clients,
    activeClient?.id,
    activeClient?.clientId,
    form.clientId,
    form.personNo,
    form.companyNo,
    form.tin,
  ]);

  // Safety fallback: if Category changes and hides the currently active relational tab or sub-tab,
  // switch cleanly back to 'details' / 'basic'.
  useEffect(() => {
    if (!open) return;
    const isCorp = form.category === 'Corporate';
    const isIndiv = form.category === 'Individual';
    const isPart = isPartnershipCategory(form.category);
    const canShowBizHistory =
      isIndiv || isPart || form.businessHistory.length > 0 || linkedPartnerships.length > 0;

    if (
      (tab === 'ya-monitoring' && !(isCorp || isIndiv)) ||
      (tab === 'partnership-partners' && !isPart) ||
      (tab === 'business-history' && !canShowBizHistory)
    ) {
      setTab('details');
    }

    if (detailsSubTab === 'corporate-dates' && !isCorp) {
      setDetailsSubTab('basic');
    }
  }, [open, form.category, form.businessHistory.length, linkedPartnerships.length, tab, detailsSubTab]);

  if (!open) return null;

  const isEdit = Boolean(activeClient);
  const statusOptions = buildDynamicSelectOptions(
    getSettingsByGroup('CLIENT_STATUS'),
    CLIENT_STATUS_OPTIONS,
    form.clientStatus
  );
  const smeOptions = buildDynamicSelectOptions(
    getSettingsByGroup('SME_STATUS'),
    ['SME', 'Non-SME', 'N/A'],
    form.smeStatus
  );
  const myTaxOptions = buildDynamicSelectOptions(
    getSettingsByGroup('MYTAX_APPOINTMENT'),
    ['Appointed', 'Pending', 'Not Appointed', 'Revoked'],
    form.myTaxAppointment
  );
  const eInvoiceOptions = buildDynamicSelectOptions(
    getSettingsByGroup('E_INVOICE_STATUS'),
    [
      'Phase 1 (>RM100M)',
      'Phase 2 (RM25M–100M)',
      'Phase 3 (RM5M–25M)',
      'Phase 4 (RM3M–5M)',
      'Exempt (<RM3M)',
      'Voluntary / Implemented',
      'Not Applicable',
    ],
    form.eInvoiceStatus
  );
  const engagementOptions = buildDynamicSelectOptions(
    getSettingsByGroup('ENGAGEMENT_STATUS'),
    ['LOE Signed', 'Pending LOE', 'Renewal Due', 'Terminated'],
    form.engagementStatus
  );
  const businessStatusOptions = buildDynamicSelectOptions(
    getSettingsByGroup('BUSINESS_STATUS'),
    ['Operating', 'Dormant', 'Closed / Ceased', 'Ceased'],
    form.businessStatus
  );
  const firstYaStatusOptions = buildDynamicSelectOptions(
    getSettingsByGroup('YA_STATUS'),
    ['Filed', 'In Progress', 'Pending Docs', 'Exempt / Not Applicable'],
    form.firstYaStatus
  );
  const secondYaStatusOptions = buildDynamicSelectOptions(
    getSettingsByGroup('YA_STATUS'),
    ['Filed', 'In Progress', 'Pending Docs', 'Exempt / Not Applicable'],
    form.secondYaStatus
  );

  const setField = <K extends keyof ClientFormState>(key: K, val: ClientFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: val }));
  };

  const handleCategoryChange = (nextCategory: ClientCategory) => {
    setForm((prev) => {
      const next: ClientFormState = { ...prev, category: nextCategory };
      if (nextCategory !== 'Corporate') {
        next.smeStatus = '';
        next.fye = '';
        next.firstYa = '';
        next.firstYA = '';
        next.firstYaStatus = '';
        next.secondYa = '';
        next.secondYaStatus = '';
      }
      if (nextCategory === 'Individual' && !hasIndividualBusinessContext(next)) {
        next.businessStatus = '';
      }
      return next;
    });
  };

  const canEditStatus = !isReadOnly && (!isEdit || hasFullOperationalAccess);
  const inputCls =
    'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50 disabled:text-slate-500';
  const labelCls = 'block text-[11px] font-medium text-slate-600 mb-1';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    if (!form.clientId.trim() || !form.clientName.trim()) {
      setError('Client ID and Client Name are required.');
      setTab('details');
      setDetailsSubTab('basic');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const isCorporateClient = form.category === 'Corporate';
      const syncedFirstYa = isCorporateClient ? (form.firstYA ?? form.firstYa ?? '') : '';
      const syncedActivity1 = isCorporateClient
        ? (form.principalActivity1 ?? form.principalActivity ?? '')
        : '';
      const normalizedFye = isCorporateClient ? formatFyeTwoDigit(form.fye) : '';
      const sanitizedBusinessStatus =
        form.category === 'Individual' && !hasIndividualBusinessContext(form)
          ? ''
          : form.businessStatus;

      await saveClient(
        {
          ...form,
          fye: normalizedFye,
          smeStatus: isCorporateClient ? form.smeStatus : '',
          firstYa: syncedFirstYa,
          firstYA: syncedFirstYa,
          firstYaStatus: isCorporateClient ? form.firstYaStatus : '',
          secondYa: isCorporateClient ? form.secondYa : '',
          secondYaStatus: isCorporateClient ? form.secondYaStatus : '',
          dateOfIncorporation: isCorporateClient ? form.dateOfIncorporation : '',
          dateOfCommencementBusiness: isCorporateClient ? form.dateOfCommencementBusiness : '',
          auditor: isCorporateClient ? form.auditor : '',
          companySecretary: isCorporateClient ? form.companySecretary : '',
          principalActivity: syncedActivity1,
          principalActivity1: syncedActivity1,
          msicCode1: isCorporateClient ? (form.msicCode1 ?? '') : '',
          principalActivity2: isCorporateClient ? (form.principalActivity2 ?? '') : '',
          msicCode2: isCorporateClient ? (form.msicCode2 ?? '') : '',
          principalActivity3: isCorporateClient ? (form.principalActivity3 ?? '') : '',
          msicCode3: isCorporateClient ? (form.msicCode3 ?? '') : '',
          businessStatus: sanitizedBusinessStatus,
        },
        activeClient?.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save client record.');
    } finally {
      setSaving(false);
    }
  };

  // Two-way sync between Section 5 Business Registration fields and primary Business History row
  const updateSection5BusinessField = (
    field:
      | 'businessName'
      | 'businessType'
      | 'businessSsmNo'
      | 'businessENumber'
      | 'businessStartDate'
      | 'businessStatus',
    value: string
  ) => {
    setForm((prev) => {
      const nextForm: ClientFormState = { ...prev, [field]: value };
      const fieldToRowKey: Record<typeof field, keyof BusinessHistoryItem> = {
        businessName: 'businessName',
        businessType: 'businessType',
        businessSsmNo: 'ssmNo',
        businessENumber: 'eNumber',
        businessStartDate: 'startDate',
        businessStatus: 'status',
      };

      const historyCopy = [...prev.businessHistory];
      if (historyCopy.length === 0) {
        historyCopy.push({
          id: makeRowId('bh'),
          isPrimary: true,
          businessName: nextForm.businessName,
          businessType: nextForm.businessType || 'Sole Proprietorship',
          ssmNo: nextForm.businessSsmNo,
          eNumber: nextForm.businessENumber,
          startDate: nextForm.businessStartDate,
          endDate: '',
          status: nextForm.businessStatus || 'Operating',
          remarks: '',
        });
      } else {
        const primaryIdx = findPrimaryBusinessRowIndex(historyCopy);
        const targetIdx = primaryIdx >= 0 ? primaryIdx : 0;
        historyCopy[targetIdx] = {
          ...historyCopy[targetIdx],
          [fieldToRowKey[field]]: value,
        };
      }

      return {
        ...nextForm,
        businessHistory: historyCopy,
      };
    });
  };

  const updateBusinessHistoryRow = (idx: number, patch: Partial<BusinessHistoryItem>) => {
    setForm((prev) => {
      if (idx < 0 || idx >= prev.businessHistory.length) return prev;
      const prevPrimaryIdx = findPrimaryBusinessRowIndex(prev.businessHistory);
      const nextHistory = [...prev.businessHistory];
      const merged: BusinessHistoryItem = {
        ...nextHistory[idx],
        ...patch,
      };
      // Automatically mark row as Closed / Ceased whenever an End Date is entered
      if (patch.endDate !== undefined && patch.endDate.trim() !== '') {
        merged.status = 'Closed / Ceased';
      }
      nextHistory[idx] = merged;

      const operatingIdx = nextHistory.findIndex(isRowOperating);
      if (operatingIdx >= 0) {
        return {
          ...prev,
          ...applyRowToSection5Fields(nextHistory[operatingIdx]),
          businessHistory: nextHistory,
        };
      }
      if (idx === prevPrimaryIdx) {
        return {
          ...prev,
          ...applyRowToSection5Fields(merged),
          businessHistory: nextHistory,
        };
      }
      return {
        ...prev,
        businessHistory: nextHistory,
      };
    });
  };

  const removeBusinessHistoryRow = (idx: number) => {
    setForm((prev) => {
      const nextHistory = prev.businessHistory.filter((_, i) => i !== idx);
      if (nextHistory.length === 0) {
        return {
          ...prev,
          businessName: '',
          businessType: '',
          businessSsmNo: '',
          businessENumber: '',
          businessStartDate: '',
          businessStatus: '',
          businessHistory: [],
        };
      }
      const nextPrimaryIdx = findPrimaryBusinessRowIndex(nextHistory);
      const primaryRow = nextHistory[nextPrimaryIdx >= 0 ? nextPrimaryIdx : 0];
      return {
        ...prev,
        ...applyRowToSection5Fields(primaryRow),
        businessHistory: nextHistory,
      };
    });
  };

  const toggleIncomeType = (option: string) => {
    if (isReadOnly) return;
    setForm((prev) => {
      const current = Array.isArray(prev.incomeTypes) ? prev.incomeTypes : [];
      const exists = current.includes(option);
      const nextTypes = exists ? current.filter((item) => item !== option) : [...current, option];
      const nextState: ClientFormState = { ...prev, incomeTypes: nextTypes };
      if (prev.category === 'Individual' && !hasIndividualBusinessContext(nextState)) {
        nextState.businessStatus = '';
      }
      return nextState;
    });
  };

  // Sub-tab array helpers
  const addBusinessHistory = () => {
    setForm((prev) => {
      const hadOperating = prev.businessHistory.some(isRowOperating);
      const row: BusinessHistoryItem = {
        id: makeRowId('bh'),
        businessName: '',
        businessType: prev.category === 'Corporate' ? 'Sdn Bhd' : 'Sole Proprietorship',
        ssmNo: '',
        eNumber: '',
        startDate: '',
        endDate: '',
        status: 'Operating',
        remarks: '',
      };
      const nextHistory = [...prev.businessHistory, row];
      if (!hadOperating) {
        return {
          ...prev,
          ...applyRowToSection5Fields(row),
          businessHistory: nextHistory,
        };
      }
      return {
        ...prev,
        businessHistory: nextHistory,
      };
    });
  };

  const addRelatedPerson = () => {
    const row: RelatedPersonItem = {
      id: makeRowId('rp'),
      linkedClientDocId: '',
      linkedClientId: '',
      personName: '',
      personNo: '',
      tin: '',
      relationship: 'Director',
      role: 'Key Contact',
      phone: '',
      email: '',
      remarks: '',
    };
    setField('relatedPersons', [...form.relatedPersons, row]);
  };

  const addPartner = () => {
    const row: PartnershipPartnerItem = {
      id: makeRowId('pp'),
      linkedClientDocId: '',
      linkedClientId: '',
      partnerName: '',
      icOrCompanyNo: '',
      tin: '',
      profitSharePct: '50',
      joinDate: '',
      exitDate: '',
      status: 'Active',
    };
    setField('partnershipPartners', [...form.partnershipPartners, row]);
  };

  const addHistoricalYaRow = () => {
    // Pick the next earlier year before the oldest existing YA (or last year if empty)
    const numericYears = consolidatedYaRows
      .map((r) => r.yaSortNum)
      .filter((n) => n >= 1990 && n <= 2100);
    const defaultYa =
      numericYears.length > 0
        ? String(Math.min(...numericYears) - 1)
        : String(new Date().getFullYear() - 1);

    const newId = makeRowId('ya');
    const row: YaMonitoringItem = {
      id: newId,
      ya: defaultYa,
      formType:
        isPartnershipCategory(form.category)
          ? 'Form P'
          : form.category === 'Individual'
          ? 'Form B'
          : isSocietyCategory(form.category)
          ? 'Form TF'
          : 'Form C',
      filingDueDate: '',
      submissionDate: '',
      yaStatus: 'Filed',
      taxPayable: '',
      remarks: '',
      source: 'Manual / Prior Agent',
      yaSequence: '',
      mitrsStatus: '',
      cp204Estimate: '',
      cp204Exempt: false,
      totalTax: '',
      underEstimatePenalty: '',
      formEStatus: '',
      formESubmissionDate: '',
      cp500Original: '',
      cp502Revised: '',
      cp502SubmissionDate: '',
      cp500Status: '',
    };
    setField('yaMonitoring', [...form.yaMonitoring, row]);
    setEditingManualYaId(newId);
  };

  const updateManualYaItem = (itemId: string, patch: Partial<YaMonitoringItem>) => {
    setField(
      'yaMonitoring',
      form.yaMonitoring.map((m) => (m.id === itemId ? { ...m, ...patch } : m))
    );
  };

  const removeManualYaItem = (itemId: string) => {
    setField(
      'yaMonitoring',
      form.yaMonitoring.filter((m) => m.id !== itemId)
    );
    if (editingManualYaId === itemId) {
      setEditingManualYaId(null);
    }
  };

  const handlePrintComplianceHistory = () => {
    printClientComplianceHistory(
      {
        clientId: form.clientId || activeClient?.clientId || '',
        clientName: form.clientName || activeClient?.clientName || '',
        category: form.category,
        tin: form.tin,
        companyNo: form.companyNo,
        fye: form.fye,
        smeStatus: form.smeStatus,
        taxPic: form.taxPic,
        clientStatus: form.clientStatus,
      },
      consolidatedYaRows
    );
  };

  const isInactive = isClientInactive(activeClient?.clientStatus);
  const isSociety = isSocietyCategory(form.category);
  const isPartnership = isPartnershipCategory(form.category);
  const isCorporate = form.category === 'Corporate';
  const selectedIncomeTypes = form.incomeTypes ?? [];
  const hasEmploymentSelected = selectedIncomeTypes.includes('Employment (Form BE)');
  const hasBusinessOrPartnershipSelected =
    selectedIncomeTypes.includes('Business / Sole Prop (Form B)') ||
    selectedIncomeTypes.includes('Partnership');
  const showIndividualBusinessFields =
    hasBusinessOrPartnershipSelected ||
    form.businessHistory.length > 0 ||
    Boolean((form.businessName || '').trim());
  const showYaMonitoringTab = isCorporate || isIndividual;
  const showPartnershipPartnersTab = isPartnership;
  const showBusinessHistoryTab =
    isIndividual ||
    isPartnership ||
    form.businessHistory.length > 0 ||
    linkedPartnerships.length > 0;
  const showCorporateDatesSubTab = isCorporate;
  const visibleDetailsSubTabs = DETAILS_SUB_TABS.filter(
    (sub) => sub.id !== 'corporate-dates' || showCorporateDatesSubTab
  );
  const highlightBusinessHistoryTab =
    isIndividual &&
    (hasBusinessOrPartnershipSelected ||
      form.businessHistory.length > 0 ||
      linkedPartnerships.length > 0);
  const highlightPartnershipPartnersTab = isPartnership;
  const isMarried = (form.maritalStatus || '').toLowerCase().includes('married');
  const defaultIndividualFormType = isIndividual ? getDefaultIndividualJobType(form) : null;
  const defaultIndividualHasBusiness = isIndividual ? hasIndividualBusinessIncomeSource(form) : false;

  const handlePrintCompleteProfile = () => {
    const esc = (val: unknown): string => {
      const s = val === null || val === undefined ? '' : String(val);
      return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    };

    const fmtDate = (raw?: string | null): string => {
      const trimmed = (raw ?? '').trim();
      if (!trimmed) return '';
      if (isIsoDateString(trimmed)) return formatDateDDMMYYYY(trimmed);
      return trimmed;
    };

    const cellText = (raw?: string | null, mono = false): string => {
      const trimmed = (raw ?? '').trim();
      if (!trimmed) return '<span class="muted">—</span>';
      return mono ? `<span class="mono">${esc(trimmed)}</span>` : esc(trimmed);
    };

    const renderKvGrid = (
      items: Array<{ label: string; value?: string | null; mono?: boolean; fullWidth?: boolean }>
    ): string => {
      const cells = items
        .map((it) => {
          const val = (it.value ?? '').trim();
          const spanCls = it.fullWidth ? ' kv-item kv-full' : ' kv-item';
          const valCls = it.mono ? 'kv-value mono' : 'kv-value';
          return `
            <div class="${spanCls.trim()}">
              <div class="kv-label">${esc(it.label)}</div>
              <div class="${valCls}">${val ? esc(val) : '<span class="muted">—</span>'}</div>
            </div>
          `;
        })
        .join('');
      return `<div class="kv-grid">${cells}</div>`;
    };

    const now = new Date();
    const printedAt = `${String(now.getDate()).padStart(2, '0')}/${String(
      now.getMonth() + 1
    ).padStart(2, '0')}/${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}`;

    const displayClientId = (form.clientId || activeClient?.clientId || '').trim() || 'UNASSIGNED';
    const displayClientName =
      (form.clientName || activeClient?.clientName || '').trim() || 'Unnamed Client';
    const displayStatus = (form.clientStatus || 'Active').trim();
    const displayFyeNorm = isCorporate ? formatFyeTwoDigit(form.fye) : '';
    const displayFye = displayFyeNorm ? FYE_MONTH_LABELS[displayFyeNorm] || displayFyeNorm : '';

    const regNoParts = [
      (form.companyNo || '').trim(),
      (form.oldRegNo || '').trim() ? `(Old: ${(form.oldRegNo || '').trim()})` : '',
    ].filter(Boolean);

    const effectiveENo = (form.eNumber || form.businessENumber || '').trim();
    const firstYaStr = isCorporate
      ? [
          (form.firstYA || form.firstYa || '').trim(),
          (form.firstYaStatus || '').trim() ? `(${(form.firstYaStatus || '').trim()})` : '',
        ]
          .filter(Boolean)
          .join(' ')
      : '';
    const secondYaStr = isCorporate
      ? [
          (form.secondYa || '').trim(),
          (form.secondYaStatus || '').trim() ? `(${(form.secondYaStatus || '').trim()})` : '',
        ]
          .filter(Boolean)
          .join(' ')
      : '';
    const firstSecondYaDisplay = [
      firstYaStr ? `1st YA: ${firstYaStr}` : '',
      secondYaStr ? `2nd YA: ${secondYaStr}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const incorpCommenceDisplay = [
      fmtDate(form.dateOfIncorporation) ? `Inc: ${fmtDate(form.dateOfIncorporation)}` : '',
      fmtDate(form.dateOfCommencementBusiness)
        ? `Comm: ${fmtDate(form.dateOfCommencementBusiness)}`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const eInvoiceDisplay = [
      (form.eInvoiceStatus || '').trim(),
      fmtDate(form.eInvoiceImplDate) ? `(${fmtDate(form.eInvoiceImplDate)})` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const section1Items: Array<{
      label: string;
      value?: string | null;
      mono?: boolean;
      fullWidth?: boolean;
    }> = [
      { label: 'TIN (Tax Identification No.)', value: form.tin, mono: true },
      { label: 'Registration / SSM No.', value: regNoParts.join(' '), mono: true },
      { label: 'Employer E No.', value: effectiveENo, mono: true },
      { label: 'Category', value: form.category },
      { label: 'Client Status', value: displayStatus },
      { label: 'Tax PIC', value: form.taxPic },
      { label: 'Account PIC', value: form.account },
      { label: 'FYE', value: displayFye, mono: true },
      { label: 'SME Status', value: isCorporate ? form.smeStatus : '' },
      { label: 'First YA / Second YA', value: firstSecondYaDisplay, mono: true },
      { label: 'Incorporation / Commencement Date', value: incorpCommenceDisplay, mono: true },
      { label: 'Tax Payment Service', value: form.taxPaymentService },
      { label: 'MyTax Appointment', value: form.myTaxAppointment },
      { label: 'e-Invoice Status', value: eInvoiceDisplay },
    ];

    if ((form.dateOfResigned || '').trim()) {
      section1Items.push({
        label: 'Date of Resigned / Inactive',
        value: fmtDate(form.dateOfResigned),
        mono: true,
      });
    }
    if ((form.cNumberCancellationDate || '').trim()) {
      section1Items.push({
        label: 'C Number / TIN Cancellation Date',
        value: fmtDate(form.cNumberCancellationDate),
        mono: true,
      });
    }
    if ((form.eNumberCancellationDate || '').trim()) {
      section1Items.push({
        label: 'E Number Cancellation Date',
        value: fmtDate(form.eNumberCancellationDate),
        mono: true,
      });
    }
    if ((form.taxCancellationRemarks || '').trim()) {
      section1Items.push({
        label: 'Tax File Cancellation Remarks',
        value: form.taxCancellationRemarks,
        fullWidth: true,
      });
    }

    const defaultReturnDisplay =
      isIndividual && defaultIndividualFormType
        ? defaultIndividualFormType === 'Form TP'
          ? `Form TP (${defaultIndividualHasBusiness ? '30 Jun' : '30 Apr'})`
          : defaultIndividualFormType
        : isPartnership
        ? 'Form P (30 Jun)'
        : isSociety
        ? 'Form TF'
        : isCorporate
        ? 'Form C'
        : '';

    const spouseDisplay = [
      (form.spouseName || '').trim(),
      (form.spouseTin || '').trim() ? `TIN: ${(form.spouseTin || '').trim()}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const section2Items: Array<{
      label: string;
      value?: string | null;
      mono?: boolean;
      fullWidth?: boolean;
    }> = [
      { label: 'NRIC / Passport No. (Person No.)', value: form.personNo, mono: true },
      { label: 'Income Types', value: (form.incomeTypes || []).join(', ') },
      { label: 'Default Return', value: defaultReturnDisplay },
      { label: 'Marital Status', value: form.maritalStatus },
      { label: 'Spouse Name / TIN', value: spouseDisplay },
      { label: 'Employer Details', value: form.employerDetails },
      { label: 'Business Name', value: form.businessName },
      { label: 'Business Type', value: form.businessType },
      { label: 'Business SSM No.', value: form.businessSsmNo, mono: true },
      { label: 'Business Status', value: form.businessStatus },
    ];

    const section3Items: Array<{
      label: string;
      value?: string | null;
      mono?: boolean;
      fullWidth?: boolean;
    }> = [
      { label: 'Primary Phone', value: form.phone, mono: true },
      { label: 'Secondary / Office Contact No.', value: form.secondaryPhone, mono: true },
      { label: 'Contact Person', value: form.contactPerson },
      { label: 'Email', value: form.email },
      { label: 'CC Email', value: form.ccEmail },
      {
        label: 'Registered Address',
        value: form.registeredAddress,
        fullWidth: true,
      },
      {
        label: 'Correspondence Address',
        value: form.correspondenceAddress,
        fullWidth: true,
      },
    ];

    // Section 4: Related Persons & Linked Directorships
    const relatedPersonsTableHtml =
      form.relatedPersons.length === 0
        ? '<p class="empty-note">No related persons recorded.</p>'
        : `
          <table>
            <thead>
              <tr>
                <th>Full Name</th>
                <th>Linked Client ID</th>
                <th>IC / Person No.</th>
                <th>TIN</th>
                <th>Relationship</th>
                <th>Role</th>
                <th>Phone</th>
                <th>Email</th>
              </tr>
            </thead>
            <tbody>
              ${form.relatedPersons
                .map(
                  (item) => `
                  <tr>
                    <td><strong>${cellText(item.personName)}</strong></td>
                    <td>${
                      (item.linkedClientId || '').trim()
                        ? `<span class="badge badge-teal mono">${esc(item.linkedClientId)}</span>`
                        : '<span class="muted">—</span>'
                    }</td>
                    <td>${cellText(item.personNo, true)}</td>
                    <td>${cellText(item.tin, true)}</td>
                    <td>${cellText(item.relationship)}</td>
                    <td>${cellText(item.role)}</td>
                    <td>${cellText(item.phone, true)}</td>
                    <td>${cellText(item.email)}</td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>
        `;

    const linkedDirectorshipsHtml = isIndividual
      ? `
        <div class="subsection">
          <h3 class="subsection-title">Linked Companies &amp; Directorships (${linkedCompanyDirectorships.length})</h3>
          ${
            linkedCompanyDirectorships.length === 0
              ? '<p class="empty-note">No linked companies matched to this Individual profile.</p>'
              : `
                <table>
                  <thead>
                    <tr>
                      <th>Company Client ID</th>
                      <th>Company Name</th>
                      <th>Relationship / Role</th>
                      <th>FYE</th>
                      <th>Client Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${linkedCompanyDirectorships
                      .map((entry) => {
                        const roleStr = [entry.relationship, entry.role]
                          .filter(Boolean)
                          .join(' / ');
                        const coFyeNorm = formatFyeTwoDigit(entry.company.fye);
                        const coFyeLabel = coFyeNorm
                          ? FYE_MONTH_LABELS[coFyeNorm] || coFyeNorm
                          : '';
                        return `
                          <tr>
                            <td class="mono"><strong>${esc(entry.company.clientId)}</strong></td>
                            <td>${esc(entry.company.clientName)}</td>
                            <td>${cellText(roleStr)}</td>
                            <td>${cellText(coFyeLabel, true)}</td>
                            <td>${cellText(entry.company.clientStatus || 'Active')}</td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              `
          }
        </div>
      `
      : '';

    // Section 5: Business History, Partnership Partners & Linked Partnerships (only if non-empty)
    const hasSection5 =
      form.businessHistory.length > 0 ||
      form.partnershipPartners.length > 0 ||
      linkedPartnerships.length > 0;
    const section5Html = hasSection5
      ? `
        <section class="section">
          <h2 class="section-title">Section 5 — Business History &amp; Partnerships</h2>
          ${
            form.businessHistory.length > 0
              ? `
                <div class="subsection">
                  <h3 class="subsection-title">Business Registration History (${form.businessHistory.length})</h3>
                  <table>
                    <thead>
                      <tr>
                        <th>Business Name</th>
                        <th>Type</th>
                        <th>SSM No.</th>
                        <th>E Number</th>
                        <th>Start Date</th>
                        <th>End Date</th>
                        <th>Status</th>
                        <th>Remarks</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${form.businessHistory
                        .map(
                          (row) => `
                          <tr>
                            <td><strong>${cellText(row.businessName)}</strong></td>
                            <td>${cellText(row.businessType)}</td>
                            <td>${cellText(row.ssmNo, true)}</td>
                            <td>${cellText(row.eNumber, true)}</td>
                            <td>${cellText(fmtDate(row.startDate), true)}</td>
                            <td>${cellText(fmtDate(row.endDate), true)}</td>
                            <td>${cellText(row.status)}</td>
                            <td>${cellText(row.remarks)}</td>
                          </tr>
                        `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
              `
              : ''
          }
          ${
            form.partnershipPartners.length > 0
              ? `
                <div class="subsection">
                  <h3 class="subsection-title">Partnership Partners (${form.partnershipPartners.length})</h3>
                  <table>
                    <thead>
                      <tr>
                        <th>Partner Name</th>
                        <th>IC / Company No.</th>
                        <th>TIN</th>
                        <th class="num">Profit Share %</th>
                        <th>Join Date</th>
                        <th>Exit Date</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${form.partnershipPartners
                        .map(
                          (p) => `
                          <tr>
                            <td>
                              <strong>${cellText(p.partnerName)}</strong>
                              ${
                                (p.linkedClientId || '').trim()
                                  ? ` <span class="mono muted">(${esc(p.linkedClientId)})</span>`
                                  : ''
                              }
                            </td>
                            <td>${cellText(p.icOrCompanyNo, true)}</td>
                            <td>${cellText(p.tin, true)}</td>
                            <td class="num mono">${
                              (p.profitSharePct || '').trim()
                                ? `${esc(p.profitSharePct)}%`
                                : '<span class="muted">—</span>'
                            }</td>
                            <td>${cellText(fmtDate(p.joinDate), true)}</td>
                            <td>${cellText(fmtDate(p.exitDate), true)}</td>
                            <td>${cellText(p.status)}</td>
                          </tr>
                        `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
              `
              : ''
          }
          ${
            linkedPartnerships.length > 0
              ? `
                <div class="subsection">
                  <h3 class="subsection-title">Linked Partnerships (Form P / LLP) (${linkedPartnerships.length})</h3>
                  <table>
                    <thead>
                      <tr>
                        <th>Partnership Client ID</th>
                        <th>Partnership Name</th>
                        <th>SSM / Reg No.</th>
                        <th>TIN</th>
                        <th class="num">Profit Share %</th>
                        <th>Join Date</th>
                        <th>Exit Date</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${linkedPartnerships
                        .map(
                          ({ partnership, partner }) => `
                          <tr>
                            <td>${cellText(partnership.clientId, true)}</td>
                            <td><strong>${cellText(partnership.clientName)}</strong></td>
                            <td>${cellText(partnership.companyNo || partnership.businessSsmNo, true)}</td>
                            <td>${cellText(partnership.tin, true)}</td>
                            <td class="num mono">${
                              (partner.profitSharePct || '').trim()
                                ? `${esc(partner.profitSharePct)}%`
                                : '<span class="muted">—</span>'
                            }</td>
                            <td>${cellText(fmtDate(partner.joinDate), true)}</td>
                            <td>${cellText(fmtDate(partner.exitDate), true)}</td>
                            <td>${cellText(partner.status || partnership.clientStatus)}</td>
                          </tr>
                        `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
              `
              : ''
          }
        </section>
      `
      : '';

    // Section 6: Consolidated YA Monitoring Schedule (only if consolidatedYaRows.length > 0)
    const section6Html =
      consolidatedYaRows.length > 0
        ? `
          <section class="section">
            <h2 class="section-title">Section 6 — Consolidated YA Monitoring Schedule (${consolidatedYaRows.length})</h2>
            <table>
              <thead>
                <tr>
                  <th>YA</th>
                  <th>Return / Type</th>
                  <th class="num">Estimate / Revision</th>
                  <th class="num">Total Tax</th>
                  <th class="num">Less Paid / Balance</th>
                  <th>Tax Payments (Inst. &amp; Bal)</th>
                  <th>Variance / Status</th>
                </tr>
              </thead>
              <tbody>
                ${consolidatedYaRows
                  .map((row) => {
                    const dueStr = fmtDate(row.finalDeadline);
                    const subStr = fmtDate(row.formCSubmittedDate);
                    const returnLines = [
                      row.formType ? `<strong>${esc(row.formType)}</strong>` : '—',
                      dueStr ? `<div class="subline mono">Due: ${esc(dueStr)}</div>` : '',
                      subStr ? `<div class="subline mono">Sub: ${esc(subStr)}</div>` : '',
                      row.hasFormE
                        ? `<div class="subline">Form E: ${esc(row.formEStatus)}${
                            fmtDate(row.formESubmissionDate)
                              ? ` (${esc(fmtDate(row.formESubmissionDate))})`
                              : ''
                          }</div>`
                        : '',
                    ]
                      .filter(Boolean)
                      .join('');

                    let estCell = '<span class="muted">—</span>';
                    if (row.cp204Mode === 'amount' && row.cp204Estimate !== null) {
                      estCell = `
                        <div class="mono"><strong>${esc(
                          formatCurrencyRM(row.cp204Estimate)
                        )}</strong></div>
                        ${
                          row.cp204Label
                            ? `<div class="subline">${esc(row.cp204Label)}</div>`
                            : ''
                        }
                        ${
                          isIndividual && row.cp502SubmissionDate
                            ? `<div class="subline mono">CP502: ${esc(
                                fmtDate(row.cp502SubmissionDate)
                              )}</div>`
                            : ''
                        }
                      `;
                    } else if (row.cp204Mode === 'sme-exempt') {
                      estCell = `<span class="badge badge-emerald">${esc(
                        row.cp204Label || 'SME Exempt'
                      )}</span>`;
                    } else if (row.cp204Label || row.cp204Status) {
                      estCell = `
                        ${row.cp204Label ? `<div>${esc(row.cp204Label)}</div>` : ''}
                        ${
                          row.cp204Status
                            ? `<div class="subline">${esc(row.cp204Status)}</div>`
                            : ''
                        }
                      `;
                    }

                    const totalTaxCell =
                      row.totalTax !== null && row.totalTax > 0
                        ? `<span class="mono"><strong>${esc(
                            formatCurrencyRM(row.totalTax)
                          )}</strong></span>`
                        : '<span class="muted">—</span>';

                    const paidBalParts: string[] = [];
                    if (row.cp204Payment !== null && row.cp204Payment > 0) {
                      paidBalParts.push(
                        `<div class="subline mono">${
                          isIndividual ? 'Less CP500' : 'Less CP204'
                        }: ${esc(formatCurrencyRM(row.cp204Payment))}</div>`
                      );
                    }
                    if (row.underEstimatePenalty !== null && row.underEstimatePenalty > 0) {
                      paidBalParts.push(
                        `<div class="subline mono">+ Penalty: ${esc(
                          formatCurrencyRM(row.underEstimatePenalty)
                        )}</div>`
                      );
                    }
                    if (row.finalTaxPayable !== null) {
                      paidBalParts.push(
                        `<div class="mono"><strong>Bal: ${esc(
                          formatCurrencyRM(row.finalTaxPayable)
                        )}</strong></div>`
                      );
                    }
                    const paidBalCell =
                      paidBalParts.length > 0
                        ? paidBalParts.join('')
                        : '<span class="muted">—</span>';

                    const statusParts: string[] = [];
                    if (row.jobStatus) {
                      statusParts.push(`<span class="badge badge-slate">${esc(row.jobStatus)}</span>`);
                    }
                    if (!isIndividual && row.mitrsStatus) {
                      statusParts.push(
                        `<div class="subline">MITRS: ${esc(row.mitrsStatus)}</div>`
                      );
                    }
                    if (row.hasSection107CVariance) {
                      statusParts.push(
                        `<div style="margin-top:2px;"><span class="badge badge-amber">&gt;30% Var${
                          row.variancePct ? ` (${esc(row.variancePct)}%)` : ''
                        }</span></div>`
                      );
                    }
                    if (row.overdueDays > 0) {
                      statusParts.push(
                        `<div style="margin-top:2px;"><span class="badge badge-rose">${esc(
                          formatOverdueLabel(row.overdueDays)
                        )}</span></div>`
                      );
                    }
                    const statusCell =
                      statusParts.length > 0
                        ? statusParts.join('')
                        : '<span class="muted">—</span>';

                    const ps = row.paymentSummary;
                    const taxPayParts: string[] = [];
                    if (ps.instalmentsPaidTotal > 0 || ps.instalmentsVerifiedCount > 0) {
                      taxPayParts.push(
                        `<div class="mono"><strong>${
                          isIndividual ? 'CP500' : 'CP204'
                        }: ${esc(formatCurrencyRM(ps.instalmentsPaidTotal))}</strong></div>`
                      );
                      if (ps.instalmentsTotalCount > 0) {
                        const allDone = ps.instalmentsVerifiedCount >= ps.instalmentsTotalCount;
                        taxPayParts.push(
                          `<div style="margin-top:2px;"><span class="badge ${
                            allDone ? 'badge-emerald' : 'badge-slate'
                          }">${ps.instalmentsVerifiedCount}/${ps.instalmentsTotalCount} LHDN Done</span></div>`
                        );
                      }
                      const instMeta = [
                        ps.latestInstalmentPaymentDate
                          ? fmtDate(ps.latestInstalmentPaymentDate)
                          : '',
                        ps.latestInstalmentPaymentRef,
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      if (instMeta) {
                        taxPayParts.push(`<div class="subline mono">Last: ${esc(instMeta)}</div>`);
                      }
                    }
                    if (ps.instalmentsSelfPayCount > 0) {
                      taxPayParts.push(
                        `<div style="margin-top:2px;"><span class="badge badge-slate">${ps.instalmentsSelfPayCount} Self-Pay</span></div>`
                      );
                    }
                    if (ps.balanceTaxPaidTotal > 0 || ps.hasBalanceTaxPaymentRecord) {
                      const balLabel =
                        ps.balanceTaxPaidTotal > 0
                          ? `Bal Paid: ${formatCurrencyRM(ps.balanceTaxPaidTotal)}${
                              ps.balanceTaxVerified ? ' ✓' : ''
                            }`
                          : ps.balanceTaxSelfPayment
                          ? 'Bal: Self-Payment'
                          : `Bal Due: ${formatCurrencyRM(ps.balanceTaxDueTotal)}`;
                      taxPayParts.push(`<div class="subline mono"><strong>${esc(balLabel)}</strong></div>`);
                      const balMeta = [
                        ps.balanceTaxPaymentDate ? fmtDate(ps.balanceTaxPaymentDate) : '',
                        ps.balanceTaxPaymentRef,
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      if (balMeta) {
                        taxPayParts.push(`<div class="subline mono">${esc(balMeta)}</div>`);
                      }
                    }
                    const taxPayCell =
                      taxPayParts.length > 0
                        ? taxPayParts.join('')
                        : '<span class="muted">—</span>';

                    return `
                      <tr>
                        <td class="mono">
                          <strong>YA ${esc(row.ya)}</strong>
                          ${
                            row.yaSequence
                              ? `<div class="subline">${esc(row.yaSequence)}</div>`
                              : ''
                          }
                        </td>
                        <td>${returnLines}</td>
                        <td class="num">${estCell}</td>
                        <td class="num">${totalTaxCell}</td>
                        <td class="num">${paidBalCell}</td>
                        <td>${taxPayCell}</td>
                        <td>${statusCell}</td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </section>
        `
        : '';

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>TJW GROUP — Client Profile Dossier (${esc(displayClientId)})</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 16px;
      font-size: 10.5px;
      line-height: 1.4;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    }
    .muted { color: #94a3b8; }
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      padding-bottom: 10px;
      margin-bottom: 12px;
      border-bottom: 2px solid #0f766e;
    }
    .brand-title {
      font-size: 15px;
      font-weight: 800;
      letter-spacing: 0.04em;
      color: #0f766e;
      margin: 0;
    }
    .doc-subtitle {
      font-size: 10px;
      color: #475569;
      margin: 2px 0 0;
    }
    .client-banner {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      margin-bottom: 14px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .client-banner-main {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .client-id-pill {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      background: #0f766e;
      color: #ffffff;
      font-weight: 700;
      font-size: 11px;
    }
    .client-name {
      font-size: 13px;
      font-weight: 700;
      color: #0f172a;
    }
    .meta-right {
      text-align: right;
      font-size: 9.5px;
      color: #64748b;
    }
    .section {
      margin-bottom: 14px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .section-title {
      font-size: 11px;
      font-weight: 700;
      color: #0f766e;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin: 0 0 7px;
      padding-bottom: 4px;
      border-bottom: 1px solid #cbd5e1;
    }
    .subsection {
      margin-top: 10px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .subsection-title {
      font-size: 10px;
      font-weight: 700;
      color: #334155;
      margin: 0 0 5px;
    }
    .kv-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px 10px;
    }
    .kv-item {
      padding: 5px 7px;
      border: 1px solid #e2e8f0;
      border-radius: 4px;
      background: #ffffff;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .kv-full {
      grid-column: 1 / -1;
    }
    .kv-label {
      font-size: 8.5px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.02em;
      color: #64748b;
      margin-bottom: 2px;
    }
    .kv-value {
      font-size: 10px;
      font-weight: 500;
      color: #0f172a;
      word-break: break-word;
      white-space: pre-wrap;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9.5px;
      margin-top: 2px;
    }
    thead th {
      background: #f1f5f9;
      color: #334155;
      font-weight: 700;
      text-align: left;
      padding: 5px 6px;
      border: 1px solid #cbd5e1;
      font-size: 8.5px;
      text-transform: uppercase;
      letter-spacing: 0.02em;
    }
    tbody td {
      padding: 5px 6px;
      border: 1px solid #e2e8f0;
      vertical-align: top;
      word-break: break-word;
    }
    tbody tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    tbody tr:nth-child(even) {
      background: #f8fafc;
    }
    .num { text-align: right; white-space: nowrap; }
    .subline {
      font-size: 8.5px;
      color: #475569;
      margin-top: 1px;
    }
    .empty-note {
      font-size: 9.5px;
      color: #64748b;
      font-style: italic;
      margin: 4px 0;
    }
    .badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 3px;
      font-size: 8.5px;
      font-weight: 700;
      line-height: 1.3;
      white-space: nowrap;
    }
    .badge-teal {
      background: #f0fdfa;
      border: 1px solid #99f6e4;
      color: #115e59;
    }
    .badge-slate {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      color: #334155;
    }
    .badge-emerald {
      background: #ecfdf5;
      border: 1px solid #a7f3d0;
      color: #065f46;
    }
    .badge-amber {
      background: #fef3c7;
      border: 1px solid #f59e0b;
      color: #92400e;
    }
    .badge-rose {
      background: #fee2e2;
      border: 1px solid #fca5a5;
      color: #b91c1c;
    }
    .doc-footer {
      margin-top: 14px;
      padding-top: 6px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      font-size: 8.5px;
      color: #64748b;
    }
    @media print {
      body { padding: 0; }
      .section { page-break-inside: avoid; break-inside: avoid; }
      tr { page-break-inside: avoid; break-inside: avoid; }
    }
  </style>
</head>
<body>
  <header class="doc-header">
    <div>
      <h1 class="brand-title">TJW GROUP</h1>
      <p class="doc-subtitle">Client Profile &amp; Compliance Dossier</p>
    </div>
    <div class="meta-right">
      <div><strong>Printed:</strong> <span class="mono">${esc(printedAt)}</span></div>
      <div>Category: <strong>${esc(form.category)}</strong></div>
    </div>
  </header>

  <div class="client-banner">
    <div class="client-banner-main">
      <span class="client-id-pill mono">${esc(displayClientId)}</span>
      <span class="client-name">${esc(displayClientName)}</span>
    </div>
    <div>
      <span class="badge ${
        isClientInactive(displayStatus) ? 'badge-rose' : 'badge-emerald'
      }">${esc(displayStatus)}</span>
    </div>
  </div>

  <section class="section">
    <h2 class="section-title">Section 1 — Tax Registration, Engagement &amp; Dates</h2>
    ${renderKvGrid(section1Items)}
  </section>

  <section class="section">
    <h2 class="section-title">Section 2 — Individual &amp; Business Profile</h2>
    ${renderKvGrid(section2Items)}
  </section>

  <section class="section">
    <h2 class="section-title">Section 3 — Contact &amp; Correspondence</h2>
    ${renderKvGrid(section3Items)}
  </section>

  <section class="section">
    <h2 class="section-title">Section 4 — Related Persons &amp; Linked Directorships</h2>
    ${relatedPersonsTableHtml}
    ${linkedDirectorshipsHtml}
  </section>

  ${section5Html}
  ${section6Html}

  <footer class="doc-footer">
    <span>TJW GROUP · Tax Practice Management System</span>
    <span class="mono">${esc(displayClientId)} · ${esc(displayClientName)}</span>
  </footer>
</body>
</html>`;

    printHtml(html);
  };

  const primaryBusinessRowIdx = findPrimaryBusinessRowIndex(form.businessHistory);
  const showCancellationInBasic =
    isClientInactive(form.clientStatus) ||
    Boolean(
      (form.cNumberCancellationDate || '').trim() ||
        (form.eNumberCancellationDate || '').trim() ||
        (form.taxCancellationRemarks || '').trim()
    );

  const handleReactivateClick = async () => {
    if (isReadOnly || !activeClient) return;
    if (onRequestReactivate) {
      onRequestReactivate(activeClient);
      return;
    }
    setReactivating(true);
    setError(null);
    try {
      await reactivateClient(activeClient.id);
      setForm((prev) => ({ ...prev, clientStatus: 'Active', dateOfResigned: '' }));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reactivate client.');
    } finally {
      setReactivating(false);
    }
  };

  const renderLinkedPartnershipsCard = () => {
    if (linkedPartnerships.length === 0) return null;
    return (
      <div className="mt-4 rounded-lg border border-violet-200/80 bg-violet-50/30 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-violet-700" />
              Linked Partnerships (Form P / LLP) ({linkedPartnerships.length})
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Automatically matched from Partnership clients referencing this client in Partnership
              Partners via Client Link, NRIC/SSM, or TIN.
            </p>
          </div>
          <span className="inline-flex items-center px-2 py-0.5 rounded bg-violet-100/80 text-violet-800 border border-violet-200 text-[10px] font-semibold">
            Read-Only
          </span>
        </div>
        <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                  Partnership Client ID
                </th>
                <th className="px-2.5 py-2 text-left font-semibold">Partnership Name</th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                  SSM / Reg No.
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">TIN</th>
                <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap">
                  Profit Share (%)
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Join Date</th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Exit Date</th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Status</th>
                <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {linkedPartnerships.map(({ key, partnership, partner }) => {
                const regNo = (partnership.companyNo || partnership.businessSsmNo || '').trim();
                const joinLabel = (partner.joinDate || '').trim()
                  ? isIsoDateString(partner.joinDate)
                    ? formatDateDDMMYYYY(partner.joinDate)
                    : partner.joinDate
                  : '—';
                const exitLabel = (partner.exitDate || '').trim()
                  ? isIsoDateString(partner.exitDate)
                    ? formatDateDDMMYYYY(partner.exitDate)
                    : partner.exitDate
                  : '—';
                const partnerStatus = (partner.status || '').trim() || 'Active';
                const isPartnerActive = partnerStatus.toLowerCase() === 'active';
                return (
                  <tr key={key} className="hover:bg-violet-50/30 transition-colors">
                    <td className="px-2.5 py-2 font-mono font-semibold text-teal-800 whitespace-nowrap">
                      {partnership.clientId || '—'}
                    </td>
                    <td className="px-2.5 py-2 font-medium text-slate-900">
                      <div>{partnership.clientName || '—'}</div>
                      {partnership.clientStatus &&
                        partnership.clientStatus.toLowerCase() !== 'active' && (
                          <div className="text-[10px] text-slate-500">
                            Entity Status: {partnership.clientStatus}
                          </div>
                        )}
                    </td>
                    <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">
                      {regNo || '—'}
                    </td>
                    <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">
                      {(partnership.tin || '').trim() || '—'}
                    </td>
                    <td className="px-2.5 py-2 font-mono text-right text-slate-800 whitespace-nowrap">
                      {(partner.profitSharePct || '').trim()
                        ? `${partner.profitSharePct.trim()}%`
                        : '—'}
                    </td>
                    <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">
                      {joinLabel}
                    </td>
                    <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">
                      {exitLabel}
                    </td>
                    <td className="px-2.5 py-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          isPartnerActive
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {partnerStatus}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleOpenLinkedClient(partnership)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-violet-800 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded transition-colors"
                        title={`Open Partnership ${partnership.clientId} — ${partnership.clientName}`}
                      >
                        Open
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderTaxFileCancellationCard = () => (
    <div className="mt-4 rounded-lg border border-amber-200/80 bg-amber-50/40 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-200/70">
        <div>
          <h4 className="text-xs font-semibold text-slate-900">
            LHDN Tax File Cancellation (C / TIN &amp; E Number)
          </h4>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Track official LHDN cancellation dates for C Number / TIN and Employer E Number upon
            Strike-Off, Winding-Up, or cessation.
          </p>
        </div>
        {(form.cNumberCancellationDate || form.eNumberCancellationDate) && (
          <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-semibold">
            Cancellation Recorded
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        <div>
          <label className={labelCls}>C Number / TIN Cancellation Date</label>
          <input
            type="date"
            disabled={isReadOnly}
            value={form.cNumberCancellationDate ?? ''}
            onChange={(e) => setField('cNumberCancellationDate', e.target.value)}
            className={`${inputCls} font-mono`}
          />
          {form.cNumberCancellationDate && (
            <p className="mt-1 text-[10px] font-mono text-slate-500">
              {formatDateDDMMYYYY(form.cNumberCancellationDate)}
            </p>
          )}
        </div>
        <div>
          <label className={labelCls}>E Number Cancellation Date</label>
          <input
            type="date"
            disabled={isReadOnly}
            value={form.eNumberCancellationDate ?? ''}
            onChange={(e) => setField('eNumberCancellationDate', e.target.value)}
            className={`${inputCls} font-mono`}
          />
          {form.eNumberCancellationDate && (
            <p className="mt-1 text-[10px] font-mono text-slate-500">
              {formatDateDDMMYYYY(form.eNumberCancellationDate)}
            </p>
          )}
        </div>
        <div className="sm:col-span-2 lg:col-span-1">
          <label className={labelCls}>Cancellation Reference / Remarks</label>
          <input
            type="text"
            maxLength={500}
            disabled={isReadOnly}
            value={form.taxCancellationRemarks ?? ''}
            onChange={(e) => setField('taxCancellationRemarks', e.target.value)}
            placeholder="e.g. LHDN ref no. / MyTax cancellation ack."
            className={inputCls}
          />
        </div>
      </div>
    </div>
  );

  const computedRosDueDate = (() => {
    const raw = (form.lastAgmDate || '').trim();
    if (!isIsoDateString(raw)) return '';
    const d = new Date(`${raw}T00:00:00`);
    if (Number.isNaN(d.getTime())) return '';
    d.setDate(d.getDate() + 60);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  })();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 no-print">
      <div
        className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-6xl max-h-[90vh] bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-3 min-w-0">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                {jumpedClient && client && (
                  <button
                    type="button"
                    onClick={() => setJumpedClient(null)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded transition-colors"
                    title={`Return to ${client.clientId} — ${client.clientName}`}
                  >
                    <ArrowLeft className="w-3 h-3" />
                    Back to {client.clientId}
                  </button>
                )}
                <h2 className="font-display font-bold text-base text-slate-900 truncate">
                  {isReadOnly
                    ? `Client Profile — ${activeClient?.clientName || ''}`
                    : isEdit
                    ? `Edit Client — ${activeClient?.clientId}`
                    : 'Add New Client'}
                </h2>
                {isEdit && <StatusPill group="CLIENT_STATUS" value={form.clientStatus} />}
                {isReadOnly && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                    <Lock className="w-3 h-3" /> Read-Only
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Malaysian Tax Client Master · 40 Core Fields &amp; 4 Relational Schedules
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isEdit && (
              <button
                type="button"
                onClick={handlePrintCompleteProfile}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 hover:text-slate-900 rounded-md transition-colors"
                title="Print complete Client Profile & Compliance Dossier"
              >
                <Printer className="w-3.5 h-3.5 text-teal-700" />
                Print Profile
              </button>
            )}
            {!isReadOnly &&
              isEdit &&
              activeClient &&
              hasFullOperationalAccess &&
              !isInactive &&
              onRequestInactivate && (
              <button
                type="button"
                onClick={() => onRequestInactivate(activeClient)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-md transition-colors"
              >
                <UserX className="w-3.5 h-3.5" />
                Inactivate (Resigned)
              </button>
            )}
            {!isReadOnly && isEdit && activeClient && hasFullOperationalAccess && isInactive && (
              <button
                type="button"
                disabled={reactivating}
                onClick={() => void handleReactivateClick()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md transition-colors disabled:opacity-60"
              >
                <UserCheck className="w-3.5 h-3.5" />
                {reactivating ? 'Reactivating...' : 'Reactivate Client'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Tabs */}
        <div className="px-5 pt-2.5 border-b border-slate-200 bg-white flex items-center gap-1 overflow-x-auto shrink-0">
          {(
            [
              { id: 'details', label: 'Client Details (40 Fields)', visible: true },
              {
                id: 'business-history',
                label:
                  linkedPartnerships.length > 0
                    ? `Business History (${form.businessHistory.length}) · ${linkedPartnerships.length} Part.`
                    : `Business History (${form.businessHistory.length})`,
                visible: showBusinessHistoryTab,
              },
              {
                id: 'related-persons',
                label:
                  isIndividual && linkedCompanyDirectorships.length > 0
                    ? `Related Persons (${form.relatedPersons.length}) · ${linkedCompanyDirectorships.length} Co.`
                    : `Related Persons (${form.relatedPersons.length})`,
                visible: true,
              },
              {
                id: 'partnership-partners',
                label: `Partnership Partners (${form.partnershipPartners.length})`,
                visible: showPartnershipPartnersTab,
              },
              {
                id: 'ya-monitoring',
                label: `YA Monitoring (${consolidatedYaRows.length})`,
                visible: showYaMonitoringTab,
              },
            ] as const
          )
            .filter((t) => t.visible)
            .map((t) => {
            const isHighlightedBiz = t.id === 'business-history' && highlightBusinessHistoryTab;
            const isHighlightedPartners =
              t.id === 'partnership-partners' && highlightPartnershipPartnersTab;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  tab === t.id
                    ? 'border-teal-700 text-teal-800 bg-teal-50/40'
                    : isHighlightedPartners
                    ? 'border-violet-400 text-violet-800 bg-violet-50/60 hover:bg-violet-50'
                    : isHighlightedBiz
                    ? 'border-amber-400 text-amber-800 bg-amber-50/60 hover:bg-amber-50'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                {isHighlightedBiz && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                    title="Business / Partnership income active"
                  />
                )}
                {isHighlightedPartners && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-violet-500 shrink-0"
                    title="Partnership client (Form P) — manage partners"
                  />
                )}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Modal Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {error}
              </div>
            )}

            {tab === 'details' && (
              <div className="space-y-4">
                {/* Organized Core Sub-Tabs */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-1.5 flex items-center gap-1 overflow-x-auto">
                  {visibleDetailsSubTabs.map((sub) => {
                    const isActive = detailsSubTab === sub.id;
                    const subLabel =
                      sub.id === 'business-individual' && linkedPartnerships.length > 0
                        ? `${sub.shortLabel} · ${linkedPartnerships.length} Part.`
                        : sub.shortLabel;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setDetailsSubTab(sub.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'bg-teal-700 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                        }`}
                      >
                        {subLabel}
                      </button>
                    );
                  })}
                </div>

                {/* Sub-Tab 1: Basic Info */}
                {detailsSubTab === 'basic' && (
                  <section className="space-y-3">
                    <div className="pb-2 border-b border-slate-200">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Basic Info &amp; Core Registration
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {isSociety
                          ? 'Primary society / association / trust body identity, ROS registration number, LHDN TIN/E-number, and active status.'
                          : isIndividual
                          ? 'Primary individual client identity, NRIC / Passport No., LHDN TIN/E-number, and active status.'
                          : 'Primary client identity, SSM registration numbers, LHDN TIN/E-number, and active status.'}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                      <div>
                        <label className={labelCls}>Client ID *</label>
                        <input
                          type="text"
                          required
                          maxLength={40}
                          disabled={isReadOnly}
                          value={form.clientId}
                          onChange={(e) => setField('clientId', e.target.value)}
                          placeholder="e.g. C-0001"
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Category *</label>
                        <select
                          disabled={isReadOnly}
                          value={form.category}
                          onChange={(e) => handleCategoryChange(e.target.value as ClientCategory)}
                          className={inputCls}
                        >
                          <option value="Corporate">Corporate</option>
                          <option value="Individual">Individual</option>
                          <option value="Partnership">Partnership</option>
                          <option value="Society">Society</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>
                          Client Status{' '}
                          {!isReadOnly && !canEditStatus && role === 'Reviewer' && (
                            <span className="text-[10px] text-slate-400">(Admin/Manager-HOD/Senior)</span>
                          )}
                        </label>
                        <select
                          disabled={isReadOnly || !canEditStatus}
                          value={form.clientStatus}
                          onChange={(e) => setField('clientStatus', e.target.value)}
                          className={inputCls}
                        >
                          {statusOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className={labelCls}>Client Name *</label>
                        <input
                          type="text"
                          required
                          maxLength={200}
                          disabled={isReadOnly}
                          value={form.clientName}
                          onChange={(e) => setField('clientName', e.target.value)}
                          placeholder="e.g. Meranti Precision Engineering Sdn Bhd"
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Group ID</label>
                        <input
                          type="text"
                          maxLength={60}
                          disabled={isReadOnly}
                          value={form.groupId}
                          onChange={(e) => setField('groupId', e.target.value)}
                          placeholder="e.g. GRP-MERANTI"
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      {isIndividual && (
                        <div>
                          <label className={labelCls}>NRIC / Passport No. (Person No.)</label>
                          <input
                            type="text"
                            maxLength={60}
                            disabled={isReadOnly}
                            value={form.personNo}
                            onChange={(e) => setField('personNo', e.target.value)}
                            placeholder="e.g. 820415-14-5123"
                            className={`${inputCls} font-mono`}
                          />
                        </div>
                      )}
                      <div>
                        <label className={labelCls}>
                          {isSociety ? 'ROS / Registration No.' : 'Company / SSM No.'}
                        </label>
                        <input
                          type="text"
                          maxLength={60}
                          disabled={isReadOnly}
                          value={form.companyNo}
                          onChange={(e) => setField('companyNo', e.target.value)}
                          placeholder={isSociety ? 'e.g. PPM-001-10-12032018' : 'e.g. 201901024512'}
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Old Reg. No.</label>
                        <input
                          type="text"
                          maxLength={60}
                          disabled={isReadOnly}
                          value={form.oldRegNo ?? ''}
                          onChange={(e) => setField('oldRegNo', e.target.value)}
                          placeholder="e.g. 1333841-K"
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>TIN (Tax Identification No.)</label>
                        <input
                          type="text"
                          maxLength={60}
                          disabled={isReadOnly}
                          value={form.tin}
                          onChange={(e) => setField('tin', e.target.value)}
                          placeholder="e.g. C 25849102030"
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>E Number (Employer No.)</label>
                        <input
                          type="text"
                          maxLength={60}
                          disabled={isReadOnly}
                          value={form.eNumber}
                          onChange={(e) => setField('eNumber', e.target.value)}
                          placeholder="e.g. E 9012345601"
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>SST Registered</label>
                        <select
                          disabled={isReadOnly}
                          value={form.sstRegistered}
                          onChange={(e) => setField('sstRegistered', e.target.value)}
                          className={inputCls}
                        >
                          <option value="No">No</option>
                          <option value="Yes">Yes</option>
                          <option value="Exempt">Exempt</option>
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>SST No.</label>
                        <input
                          type="text"
                          maxLength={60}
                          disabled={isReadOnly}
                          value={form.sstNo}
                          onChange={(e) => setField('sstNo', e.target.value)}
                          placeholder="e.g. W10-1904-32001234"
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                    </div>
                    {showCancellationInBasic && renderTaxFileCancellationCard()}
                  </section>
                )}

                {/* Sub-Tab 2: Corporate Dates & Operational (Corporate only) */}
                {detailsSubTab === 'corporate-dates' && showCorporateDatesSubTab && (
                  <section className="space-y-3">
                    <div className="pb-2 border-b border-slate-200">
                      <h3 className="text-xs font-semibold text-slate-900">
                        {isSociety
                          ? 'Society Dates & Operational Parties'
                          : 'Corporate Dates & Operational Parties'}
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {isSociety
                          ? 'Key registration, AGM, and engagement milestones for ROS annual return and LHDN compliance.'
                          : 'Key incorporation and engagement milestones along with external auditor, accountant, and company secretary.'}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                      <div>
                        <label className={labelCls}>
                          {isSociety ? 'Registration Date' : 'Incorporation Date'}
                        </label>
                        <input
                          type="date"
                          disabled={isReadOnly}
                          value={form.dateOfIncorporation}
                          onChange={(e) => setField('dateOfIncorporation', e.target.value)}
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      {isSociety ? (
                        <div>
                          <label className={labelCls}>Last AGM Date</label>
                          <input
                            type="date"
                            disabled={isReadOnly}
                            value={form.lastAgmDate ?? ''}
                            onChange={(e) => setField('lastAgmDate', e.target.value)}
                            className={`${inputCls} font-mono`}
                          />
                          <p className="mt-1 text-[10px] text-teal-700 leading-snug">
                            ROS annual return due within 60 days after AGM
                            {computedRosDueDate && (
                              <span className="ml-1 font-mono font-semibold text-teal-900">
                                (Est. Due: {formatDateDDMMYYYY(computedRosDueDate)})
                              </span>
                            )}
                          </p>
                        </div>
                      ) : (
                        <div>
                          <label className={labelCls}>Commencement Date</label>
                          <input
                            type="date"
                            disabled={isReadOnly}
                            value={form.dateOfCommencementBusiness}
                            onChange={(e) => setField('dateOfCommencementBusiness', e.target.value)}
                            className={`${inputCls} font-mono`}
                          />
                        </div>
                      )}
                      <div>
                        <label className={labelCls}>Date of Engagement</label>
                        <input
                          type="date"
                          disabled={isReadOnly}
                          value={form.dateOfEngagement}
                          onChange={(e) => setField('dateOfEngagement', e.target.value)}
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Date of Resigned</label>
                        <input
                          type="date"
                          disabled={isReadOnly || !canEditStatus}
                          value={form.dateOfResigned}
                          onChange={(e) => setField('dateOfResigned', e.target.value)}
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className={labelCls}>Account (Accounting PIC / Firm)</label>
                        <input
                          type="text"
                          maxLength={120}
                          disabled={isReadOnly}
                          value={form.account}
                          onChange={(e) => setField('account', e.target.value)}
                          placeholder="Accounting PIC / Firm"
                          className={inputCls}
                        />
                      </div>
                      {!isSociety && (
                        <>
                          <div className="sm:col-span-2">
                            <label className={labelCls}>Auditor</label>
                            <input
                              type="text"
                              maxLength={120}
                              disabled={isReadOnly}
                              value={form.auditor}
                              onChange={(e) => setField('auditor', e.target.value)}
                              placeholder="External Audit Firm"
                              className={inputCls}
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className={labelCls}>Company Secretary</label>
                            <input
                              type="text"
                              maxLength={120}
                              disabled={isReadOnly}
                              value={form.companySecretary}
                              onChange={(e) => setField('companySecretary', e.target.value)}
                              placeholder="Company Secretary Name / Firm"
                              className={inputCls}
                            />
                          </div>
                        </>
                      )}
                      {!isSociety && (
                      <div className="sm:col-span-2 lg:col-span-4 pt-1">
                        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-slate-700">
                              SSM Principal Business Activities &amp; MSIC Codes (up to 3)
                            </span>
                            <span className="text-[10px] text-slate-400">
                              Paired SSM nature of business &amp; 5-digit MSIC code
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                            <div className="sm:col-span-3">
                              <label className={labelCls}>Principal Activity 1</label>
                              <input
                                type="text"
                                maxLength={250}
                                disabled={isReadOnly}
                                value={form.principalActivity1 ?? form.principalActivity ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setForm((prev) => ({
                                    ...prev,
                                    principalActivity: val,
                                    principalActivity1: val,
                                  }));
                                }}
                                placeholder="e.g. Precision metal fabrication & engineering services"
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>MSIC Code 1</label>
                              <input
                                type="text"
                                maxLength={20}
                                disabled={isReadOnly}
                                value={form.msicCode1 ?? ''}
                                onChange={(e) => setField('msicCode1', e.target.value)}
                                placeholder="e.g. 25920"
                                className={`${inputCls} font-mono`}
                              />
                            </div>

                            <div className="sm:col-span-3">
                              <label className={labelCls}>Activity 2</label>
                              <input
                                type="text"
                                maxLength={250}
                                disabled={isReadOnly}
                                value={form.principalActivity2 ?? ''}
                                onChange={(e) => setField('principalActivity2', e.target.value)}
                                placeholder="Secondary SSM business activity (optional)"
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>MSIC Code 2</label>
                              <input
                                type="text"
                                maxLength={20}
                                disabled={isReadOnly}
                                value={form.msicCode2 ?? ''}
                                onChange={(e) => setField('msicCode2', e.target.value)}
                                placeholder="e.g. 46909"
                                className={`${inputCls} font-mono`}
                              />
                            </div>

                            <div className="sm:col-span-3">
                              <label className={labelCls}>Activity 3</label>
                              <input
                                type="text"
                                maxLength={250}
                                disabled={isReadOnly}
                                value={form.principalActivity3 ?? ''}
                                onChange={(e) => setField('principalActivity3', e.target.value)}
                                placeholder="Tertiary SSM business activity (optional)"
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>MSIC Code 3</label>
                              <input
                                type="text"
                                maxLength={20}
                                disabled={isReadOnly}
                                value={form.msicCode3 ?? ''}
                                onChange={(e) => setField('msicCode3', e.target.value)}
                                placeholder="e.g. 68109"
                                className={`${inputCls} font-mono`}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                      )}
                    </div>
                    {renderTaxFileCancellationCard()}
                  </section>
                )}

                {/* Sub-Tab 3: Tax & Engagement Setup */}
                {detailsSubTab === 'tax-setup' && (
                  <section className="space-y-3">
                    <div className="pb-2 border-b border-slate-200">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Tax &amp; Engagement Setup
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {isCorporate
                          ? 'Financial year end, 1st & 2nd basis period YA tracking, assigned Tax PIC, SME profile, and engagement setup.'
                          : 'Assigned Tax PIC, tax agent, accounting PIC / firm, engagement & resignation dates, and billing setup.'}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                      {isCorporate && (
                        <>
                          <div>
                            <label className={labelCls}>FYE [01–12]</label>
                            <select
                              disabled={isReadOnly}
                              value={formatFyeTwoDigit(form.fye)}
                              onChange={(e) => setField('fye', formatFyeTwoDigit(e.target.value))}
                              className={`${inputCls} font-mono`}
                            >
                              <option value="">Select FYE Month</option>
                              {FYE_MONTHS.map((m) => (
                                <option key={m} value={m}>
                                  {FYE_MONTH_LABELS[m] || m}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className={labelCls}>1st YA</label>
                            <input
                              type="text"
                              maxLength={20}
                              disabled={isReadOnly}
                              value={form.firstYA ?? form.firstYa}
                              onChange={(e) => {
                                const val = e.target.value;
                                setForm((prev) => ({ ...prev, firstYa: val, firstYA: val }));
                              }}
                              placeholder="e.g. 2026, 2027"
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>1st YA Status</label>
                            <select
                              disabled={isReadOnly}
                              value={form.firstYaStatus}
                              onChange={(e) => setField('firstYaStatus', e.target.value)}
                              className={inputCls}
                            >
                              <option value="">Select YA Status</option>
                              {firstYaStatusOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className={labelCls}>2nd YA</label>
                            <input
                              type="text"
                              maxLength={20}
                              disabled={isReadOnly}
                              value={form.secondYa}
                              onChange={(e) => setField('secondYa', e.target.value)}
                              placeholder="e.g. 2027, 2028"
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>2nd YA Status</label>
                            <select
                              disabled={isReadOnly}
                              value={form.secondYaStatus}
                              onChange={(e) => setField('secondYaStatus', e.target.value)}
                              className={inputCls}
                            >
                              <option value="">Select YA Status</option>
                              {secondYaStatusOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </>
                      )}
                      <div>
                        <label className={labelCls}>TAX PIC</label>
                        <select
                          disabled={isReadOnly}
                          value={form.taxPic}
                          onChange={(e) => setField('taxPic', e.target.value)}
                          className={inputCls}
                        >
                          {staffOptions.map((opt) => (
                            <option key={opt.value || '__blank__'} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>Tax Agent</label>
                        <input
                          type="text"
                          maxLength={120}
                          disabled={isReadOnly}
                          value={form.taxAgent}
                          onChange={(e) => setField('taxAgent', e.target.value)}
                          placeholder="Appointed Tax Agent Name / TA No."
                          className={inputCls}
                        />
                      </div>
                      {isCorporate && (
                        <div>
                          <label className={labelCls}>SME Status</label>
                          <select
                            disabled={isReadOnly}
                            value={form.smeStatus}
                            onChange={(e) => setField('smeStatus', e.target.value)}
                            className={inputCls}
                          >
                            <option value="">Select SME Status</option>
                            {smeOptions.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {!isCorporate && (
                        <>
                          <div>
                            <label className={labelCls}>Account (Accounting PIC / Firm)</label>
                            <input
                              type="text"
                              maxLength={120}
                              disabled={isReadOnly}
                              value={form.account}
                              onChange={(e) => setField('account', e.target.value)}
                              placeholder="Accounting PIC / Firm"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Date of Engagement</label>
                            <input
                              type="date"
                              disabled={isReadOnly}
                              value={form.dateOfEngagement}
                              onChange={(e) => setField('dateOfEngagement', e.target.value)}
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Date of Resigned</label>
                            <input
                              type="date"
                              disabled={isReadOnly || !canEditStatus}
                              value={form.dateOfResigned}
                              onChange={(e) => setField('dateOfResigned', e.target.value)}
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                        </>
                      )}
                      <div>
                        <label className={labelCls}>Engagement Status</label>
                        <select
                          disabled={isReadOnly}
                          value={form.engagementStatus}
                          onChange={(e) => setField('engagementStatus', e.target.value)}
                          className={inputCls}
                        >
                          <option value="">Select Engagement Status</option>
                          {engagementOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>Tax Payment Service</label>
                        <select
                          disabled={isReadOnly}
                          value={form.taxPaymentService === 'Yes' ? 'Yes' : 'No'}
                          onChange={(e) =>
                            setField('taxPaymentService', e.target.value === 'Yes' ? 'Yes' : 'No')
                          }
                          className={inputCls}
                        >
                          <option value="No">No — Client Self-Pays</option>
                          <option value="Yes">Yes — Firm Handles Payment</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2 lg:col-span-4">
                        <label className={labelCls}>Fee / Billing Notes</label>
                        <textarea
                          rows={2}
                          maxLength={500}
                          disabled={isReadOnly}
                          value={form.feeBillingNotes ?? ''}
                          onChange={(e) => setField('feeBillingNotes', e.target.value)}
                          placeholder="Agreed annual tax fee, billing schedule, or special disbursement arrangements..."
                          className={inputCls}
                        />
                      </div>
                    </div>

                    {/* PIC Handover History Timeline */}
                    <div className="mt-4 pt-4 border-t border-slate-200 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <History className="w-3.5 h-3.5 text-teal-700" />
                          <h4 className="text-xs font-semibold text-slate-900">
                            PIC Handover History
                          </h4>
                          <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-slate-100 text-slate-600 border border-slate-200">
                            {(form.picHistory ?? []).length}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          Automatically logged on manual PIC edits or Batch Portfolio Handover
                        </span>
                      </div>

                      {(form.picHistory ?? []).length === 0 ? (
                        <div className="px-3.5 py-3 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] text-slate-500">
                          No PIC reassignments recorded for this client yet.
                        </div>
                      ) : (
                        <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 bg-white max-h-56 overflow-y-auto">
                          {[...(form.picHistory ?? [])]
                            .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
                            .map((entry, idx) => (
                              <div
                                key={`${entry.date}-${entry.fromPic}-${entry.toPic}-${idx}`}
                                className="px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs hover:bg-slate-50/70"
                              >
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-medium text-slate-700 text-[11px]">
                                      {entry.fromPic || 'Unassigned'}
                                    </span>
                                    <span className="text-slate-400 font-semibold">→</span>
                                    <span className="px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 font-semibold text-teal-800 text-[11px]">
                                      {entry.toPic || 'Unassigned'}
                                    </span>
                                  </div>
                                  {entry.note && (
                                    <p className="text-[11px] text-slate-600 leading-snug">
                                      {entry.note}
                                    </p>
                                  )}
                                </div>
                                <div className="text-right shrink-0 space-y-0.5">
                                  <div className="font-mono text-[11px] font-medium text-slate-700 tabular-nums">
                                    {formatDateDDMMYYYY(entry.date)}
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    by {entry.transferredBy || 'System'}
                                  </div>
                                </div>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {/* Sub-Tab 4: Compliance & Portals */}
                {detailsSubTab === 'compliance' && (
                  <section className="space-y-3">
                    <div className="pb-2 border-b border-slate-200">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Compliance &amp; Statutory Portals
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        LHDN MyTax agent appointment and e-Invoice implementation phase.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                      <div>
                        <label className={labelCls}>MyTax Appointment</label>
                        <select
                          disabled={isReadOnly}
                          value={form.myTaxAppointment}
                          onChange={(e) => setField('myTaxAppointment', e.target.value)}
                          className={inputCls}
                        >
                          <option value="">Select Status</option>
                          {myTaxOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>e-Invoice Status</label>
                        <select
                          disabled={isReadOnly}
                          value={form.eInvoiceStatus}
                          onChange={(e) => setField('eInvoiceStatus', e.target.value)}
                          className={inputCls}
                        >
                          <option value="">Select Phase</option>
                          {eInvoiceOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>e-Invoice Implementation Date</label>
                        <input
                          type="date"
                          disabled={isReadOnly}
                          value={form.eInvoiceImplDate ?? ''}
                          onChange={(e) => setField('eInvoiceImplDate', e.target.value)}
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                    </div>
                  </section>
                )}

                {/* Sub-Tab 5: Business / Individual Details */}
                {detailsSubTab === 'business-individual' && (
                  <section className="space-y-4">
                    <div className="pb-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900">
                          {isCorporate
                            ? 'Company Business & Trade Registration Details'
                            : isPartnership
                            ? 'Partnership Profile & Trade Registration Details'
                            : isIndividual
                            ? 'Individual Profile, Income Types & Business Details'
                            : 'Business & Registration Details'}
                        </h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {isCorporate
                            ? 'Company trade name, business type, SSM/E-Number registration, and operating status (synced two-way with Business History).'
                            : isPartnership
                            ? 'Form P partnership trade registration and partner schedule management.'
                            : isIndividual
                            ? 'Select applicable LHDN income sources to show relevant employer, spouse, and sole prop / partnership fields.'
                            : 'Trade registration details and linked business records.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span>Top tabs:</span>
                        {showBusinessHistoryTab && (
                          <>
                            <button
                              type="button"
                              onClick={() => setTab('business-history')}
                              className={`font-medium hover:underline ${
                                highlightBusinessHistoryTab
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-teal-700'
                              }`}
                            >
                              Business History ({form.businessHistory.length})
                            </button>
                            <span>·</span>
                          </>
                        )}
                        {showPartnershipPartnersTab && (
                          <>
                            <button
                              type="button"
                              onClick={() => setTab('partnership-partners')}
                              className={`font-medium hover:underline ${
                                highlightPartnershipPartnersTab
                                  ? 'text-violet-700 font-semibold'
                                  : 'text-teal-700'
                              }`}
                            >
                              Partnership Partners ({form.partnershipPartners.length})
                            </button>
                            <span>·</span>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setTab('related-persons')}
                          className="text-teal-700 font-medium hover:underline"
                        >
                          Related Persons
                        </button>
                      </div>
                    </div>

                    {/* Partnership (Form P) Quick Banner & Direct Partners Action */}
                    {isPartnership && (
                      <div className="rounded-lg border border-violet-200 bg-violet-50/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-950">
                              <Users className="w-3.5 h-3.5 text-violet-700" />
                              Partnership Client (Form P)
                            </span>
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-violet-100 text-violet-800 border border-violet-200 text-[10px] font-semibold">
                              Default Return: Form P
                            </span>
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-white text-violet-700 border border-violet-200 text-[10px] font-mono font-medium">
                              Statutory Due: 30 Jun (e-Filing: 15 Jul)
                            </span>
                          </div>
                          <p className="text-[11px] text-violet-900/80">
                            Enter partner names, IC/Company numbers, TINs, and profit-sharing percentages in the Partnership Partners schedule ({form.partnershipPartners.length} recorded).
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTab('partnership-partners')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-md shadow-xs transition-colors whitespace-nowrap shrink-0"
                        >
                          Manage Partnership Partners →
                        </button>
                      </div>
                    )}

                    {/* Individual Income Type Selector + Default Form Indicator */}
                    {isIndividual && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <label className="text-xs font-semibold text-slate-800">
                              Income Type (Multi-Select)
                            </label>
                            <p className="text-[11px] text-slate-500">
                              Controls visible profile sections and auto-preselects Form BE, Form B, Form M, or Form TP during job creation.
                            </p>
                          </div>
                          {defaultIndividualFormType && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${
                                defaultIndividualFormType === 'Form TP'
                                  ? 'bg-slate-100 text-slate-800 border-slate-300'
                                  : defaultIndividualFormType === 'Form M'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : defaultIndividualFormType === 'Form B'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-sky-50 text-sky-700 border-sky-200'
                              }`}
                            >
                              Default Return:{' '}
                              {defaultIndividualFormType === 'Form TP'
                                ? `Form TP (${defaultIndividualHasBusiness ? '30 Jun' : '30 Apr'})`
                                : defaultIndividualFormType}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {INDIVIDUAL_INCOME_TYPES.map((opt) => {
                            const active = selectedIncomeTypes.includes(opt);
                            const activeStyle =
                              opt === 'Deceased Person (Form TP)'
                                ? 'bg-slate-800 text-white border-slate-800 shadow-xs'
                                : opt === 'Non-Resident (Form M)'
                                ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                                : opt === 'Business / Sole Prop (Form B)'
                                ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                                : opt === 'Partnership'
                                ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                                : opt === 'Rental / Investment'
                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                : 'bg-sky-600 text-white border-sky-600 shadow-xs';
                            return (
                              <button
                                key={opt}
                                type="button"
                                disabled={isReadOnly}
                                onClick={() => toggleIncomeType(opt)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                                  active
                                    ? activeStyle
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                                } disabled:opacity-60 disabled:cursor-not-allowed`}
                              >
                                {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                                <span>{opt}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Individual Profile Fields (Hidden for Corporate / Partnership) */}
                    {isIndividual && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                        <div>
                          <label className={labelCls}>NRIC / Passport No. (Person No.)</label>
                          <input
                            type="text"
                            maxLength={60}
                            disabled={isReadOnly}
                            value={form.personNo}
                            onChange={(e) => setField('personNo', e.target.value)}
                            placeholder="e.g. 820415-14-5123"
                            className={`${inputCls} font-mono`}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>Relationship</label>
                          <input
                            type="text"
                            maxLength={80}
                            disabled={isReadOnly}
                            value={form.relationship}
                            onChange={(e) => setField('relationship', e.target.value)}
                            placeholder="e.g. Director / Shareholder / Spouse"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>Marital Status</label>
                          <select
                            disabled={isReadOnly}
                            value={form.maritalStatus ?? ''}
                            onChange={(e) => setField('maritalStatus', e.target.value)}
                            className={inputCls}
                          >
                            <option value="">Select Marital Status</option>
                            <option value="Single">Single</option>
                            <option value="Married">Married</option>
                            <option value="Married — Separate Assessment">
                              Married — Separate Assessment
                            </option>
                            <option value="Married — Joint Assessment">
                              Married — Joint Assessment
                            </option>
                            <option value="Divorced / Widowed">Divorced / Widowed</option>
                            <option value="Not Applicable">Not Applicable</option>
                          </select>
                        </div>

                        {hasEmploymentSelected && (
                          <div>
                            <label className={labelCls}>Employer Details</label>
                            <input
                              type="text"
                              maxLength={250}
                              disabled={isReadOnly}
                              value={form.employerDetails ?? ''}
                              onChange={(e) => setField('employerDetails', e.target.value)}
                              placeholder="Employer Name / E-No."
                              className={inputCls}
                            />
                          </div>
                        )}

                        {isMarried && (
                          <>
                            <div>
                              <label className={labelCls}>Spouse Name</label>
                              <input
                                type="text"
                                maxLength={160}
                                disabled={isReadOnly}
                                value={form.spouseName ?? ''}
                                onChange={(e) => setField('spouseName', e.target.value)}
                                placeholder="Full name of spouse"
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Spouse TIN</label>
                              <input
                                type="text"
                                maxLength={60}
                                disabled={isReadOnly}
                                value={form.spouseTin ?? ''}
                                onChange={(e) => setField('spouseTin', e.target.value)}
                                placeholder="e.g. IG 12345678010"
                                className={`${inputCls} font-mono`}
                              />
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* Business Registration Fields: Shown for Corporate/Society/Other, or for Individual when Form B / Partnership / Business History applies */}
                    {(!isIndividual || showIndividualBusinessFields) && (
                      <div
                        className={`${
                          isIndividual ? 'pt-3 border-t border-slate-200' : ''
                        } space-y-3`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <h4 className="text-xs font-semibold text-slate-800">
                              {isCorporate
                                ? 'Company Business / Trade Registration'
                                : 'Business / Sole Prop / Partnership Registration'}
                            </h4>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-medium">
                              <Link2 className="w-3 h-3" />
                              Synced with Business History
                            </span>
                          </div>
                          {showBusinessHistoryTab && (
                            <button
                              type="button"
                              onClick={() => setTab('business-history')}
                              className="text-[11px] font-medium text-teal-700 hover:underline"
                            >
                              Open Business History Tab →
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                          <div>
                            <label className={labelCls}>Business Name</label>
                            <input
                              type="text"
                              maxLength={200}
                              disabled={isReadOnly}
                              value={form.businessName}
                              onChange={(e) =>
                                updateSection5BusinessField('businessName', e.target.value)
                              }
                              placeholder="Trade / Enterprise Name"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Business Type</label>
                            <input
                              type="text"
                              maxLength={80}
                              disabled={isReadOnly}
                              value={form.businessType}
                              onChange={(e) =>
                                updateSection5BusinessField('businessType', e.target.value)
                              }
                              placeholder="e.g. Sdn Bhd / Sole Prop / Partnership / LLP"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Business SSM No.</label>
                            <input
                              type="text"
                              maxLength={60}
                              disabled={isReadOnly}
                              value={form.businessSsmNo}
                              onChange={(e) =>
                                updateSection5BusinessField('businessSsmNo', e.target.value)
                              }
                              placeholder="SSM Registration No."
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Business E Number</label>
                            <input
                              type="text"
                              maxLength={60}
                              disabled={isReadOnly}
                              value={form.businessENumber}
                              onChange={(e) =>
                                updateSection5BusinessField('businessENumber', e.target.value)
                              }
                              placeholder="Business Employer E No."
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Business Start Date</label>
                            <input
                              type="date"
                              disabled={isReadOnly}
                              value={form.businessStartDate}
                              onChange={(e) =>
                                updateSection5BusinessField('businessStartDate', e.target.value)
                              }
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Business Status</label>
                            <select
                              disabled={isReadOnly}
                              value={form.businessStatus}
                              onChange={(e) =>
                                updateSection5BusinessField('businessStatus', e.target.value)
                              }
                              className={inputCls}
                            >
                              <option value="">Select Business Status</option>
                              {businessStatusOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    )}
                    {renderLinkedPartnershipsCard()}
                  </section>
                )}

                {/* Sub-Tab 6: Contact & Other Info */}
                {detailsSubTab === 'contact-other' && (
                  <section className="space-y-3">
                    <div className="pb-2 border-b border-slate-200">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Contact Details, Addresses &amp; Special Remarks
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Primary contact person, phone/WhatsApp, email, registered/correspondence addresses, and permanent remarks.
                      </p>
                    </div>
                    <div className="space-y-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                        <div>
                          <label className={labelCls}>Contact Person</label>
                          <input
                            type="text"
                            maxLength={160}
                            disabled={isReadOnly}
                            value={form.contactPerson ?? ''}
                            onChange={(e) => setField('contactPerson', e.target.value)}
                            placeholder="e.g. Ms. Lim Mei Ling (Finance Manager)"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>Mobile / WhatsApp No.</label>
                          <input
                            type="text"
                            maxLength={60}
                            disabled={isReadOnly}
                            value={form.phone}
                            onChange={(e) => setField('phone', e.target.value)}
                            placeholder="+60 12-XXX XXXX"
                            className={`${inputCls} font-mono`}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>Secondary / Office Contact No.</label>
                          <input
                            type="text"
                            maxLength={60}
                            disabled={isReadOnly}
                            value={form.secondaryPhone ?? ''}
                            onChange={(e) => setField('secondaryPhone', e.target.value)}
                            placeholder="+60 3-XXXX XXXX (Optional)"
                            className={`${inputCls} font-mono`}
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className={labelCls}>Personal / Primary Email</label>
                          <input
                            type="email"
                            maxLength={160}
                            disabled={isReadOnly}
                            value={form.email}
                            onChange={(e) => setField('email', e.target.value)}
                            placeholder="finance@client.com.my"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>CC Email</label>
                          <input
                            type="text"
                            maxLength={200}
                            disabled={isReadOnly}
                            value={form.ccEmail ?? ''}
                            onChange={(e) => setField('ccEmail', e.target.value)}
                            placeholder="Optional CC email(s), comma-separated"
                            className={inputCls}
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className={labelCls}>Registered Address</label>
                          <textarea
                            rows={3}
                            maxLength={500}
                            disabled={isReadOnly}
                            value={form.registeredAddress}
                            onChange={(e) => setField('registeredAddress', e.target.value)}
                            placeholder="Registered office address (per SSM)"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>Correspondence Address</label>
                          <textarea
                            rows={3}
                            maxLength={500}
                            disabled={isReadOnly}
                            value={form.correspondenceAddress ?? ''}
                            onChange={(e) => setField('correspondenceAddress', e.target.value)}
                            placeholder="Mailing / business operating address (if different)"
                            className={inputCls}
                          />
                        </div>
                      </div>
                      <div className="sm:col-span-2 lg:col-span-4">
                        <label className={labelCls}>Special Remarks</label>
                        <textarea
                          rows={3}
                          maxLength={2000}
                          disabled={isReadOnly}
                          value={form.specialRemarks}
                          onChange={(e) => setField('specialRemarks', e.target.value)}
                          placeholder="Tax incentives, pioneer status, RA claims, LHDN audit notes, standing instructions..."
                          className={inputCls}
                        />
                      </div>
                    </div>
                  </section>
                )}

                {/* Quick Sub-Tab Stepper Footer */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  {(() => {
                    const idx = visibleDetailsSubTabs.findIndex((s) => s.id === detailsSubTab);
                    const safeIdx = idx >= 0 ? idx : 0;
                    const prev = safeIdx > 0 ? visibleDetailsSubTabs[safeIdx - 1] : null;
                    const next =
                      safeIdx < visibleDetailsSubTabs.length - 1
                        ? visibleDetailsSubTabs[safeIdx + 1]
                        : null;
                    return (
                      <>
                        <div>
                          {prev && (
                            <button
                              type="button"
                              onClick={() => setDetailsSubTab(prev.id)}
                              className="px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded border border-slate-200 transition-colors"
                            >
                              ← {prev.label}
                            </button>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-400">
                          Section {safeIdx + 1} of {visibleDetailsSubTabs.length}
                        </span>
                        <div>
                          {next && (
                            <button
                              type="button"
                              onClick={() => setDetailsSubTab(next.id)}
                              className="px-2.5 py-1 text-[11px] font-medium text-teal-700 hover:text-teal-900 hover:bg-teal-50 rounded border border-teal-200 transition-colors"
                            >
                              {next.label} →
                            </button>
                          )}
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            )}

            {/* TAB 2: Business History */}
            {tab === 'business-history' && showBusinessHistoryTab && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">Business History</h3>
                    <p className="text-[11px] text-slate-500">
                      Track historical and concurrent sole proprietorships or businesses. The primary
                      Operating row stays synced two-way with Section 5, and entering an End Date
                      automatically sets Status to Closed / Ceased.
                    </p>
                  </div>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={addBusinessHistory}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Business Row
                    </button>
                  )}
                </div>

                {form.businessHistory.length === 0 ? (
                  <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                    No business history entries recorded.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2 text-left font-semibold">Business Name</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Type</th>
                          <th className="px-2.5 py-2 text-left font-semibold">SSM No.</th>
                          <th className="px-2.5 py-2 text-left font-semibold">E Number</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Start Date</th>
                          <th className="px-2.5 py-2 text-left font-semibold">End Date</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Status</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Remarks</th>
                          {!isReadOnly && <th className="px-2 py-2 w-10" />}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {form.businessHistory.map((item, idx) => {
                          const isPrimaryRow = idx === primaryBusinessRowIdx;
                          const rowStatusOpts = buildDynamicSelectOptions(
                            getSettingsByGroup('BUSINESS_STATUS'),
                            ['Operating', 'Dormant', 'Closed / Ceased', 'Ceased'],
                            item.status
                          );
                          return (
                            <tr
                              key={item.id}
                              className={isPrimaryRow ? 'bg-teal-50/30' : undefined}
                            >
                              <td className="p-1.5">
                                <div className="flex items-center gap-1.5">
                                  <input
                                    disabled={isReadOnly}
                                    value={item.businessName}
                                    onChange={(e) =>
                                      updateBusinessHistoryRow(idx, {
                                        businessName: e.target.value,
                                      })
                                    }
                                    className={inputCls}
                                  />
                                  {isPrimaryRow && (
                                    <span
                                      className="shrink-0 px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 text-[9px] font-semibold uppercase"
                                      title="Synced with Section 5 Business fields"
                                    >
                                      Primary
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-1.5">
                                <input
                                  disabled={isReadOnly}
                                  value={item.businessType}
                                  onChange={(e) =>
                                    updateBusinessHistoryRow(idx, {
                                      businessType: e.target.value,
                                    })
                                  }
                                  className={inputCls}
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  disabled={isReadOnly}
                                  value={item.ssmNo}
                                  onChange={(e) =>
                                    updateBusinessHistoryRow(idx, { ssmNo: e.target.value })
                                  }
                                  className={`${inputCls} font-mono`}
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  disabled={isReadOnly}
                                  value={item.eNumber}
                                  onChange={(e) =>
                                    updateBusinessHistoryRow(idx, { eNumber: e.target.value })
                                  }
                                  className={`${inputCls} font-mono`}
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="date"
                                  disabled={isReadOnly}
                                  value={item.startDate}
                                  onChange={(e) =>
                                    updateBusinessHistoryRow(idx, { startDate: e.target.value })
                                  }
                                  className={`${inputCls} font-mono`}
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="date"
                                  disabled={isReadOnly}
                                  value={item.endDate}
                                  onChange={(e) =>
                                    updateBusinessHistoryRow(idx, { endDate: e.target.value })
                                  }
                                  className={`${inputCls} font-mono`}
                                />
                              </td>
                              <td className="p-1.5">
                                <select
                                  disabled={isReadOnly}
                                  value={item.status}
                                  onChange={(e) =>
                                    updateBusinessHistoryRow(idx, { status: e.target.value })
                                  }
                                  className={inputCls}
                                >
                                  {rowStatusOpts.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="p-1.5">
                                <input
                                  disabled={isReadOnly}
                                  value={item.remarks}
                                  onChange={(e) =>
                                    updateBusinessHistoryRow(idx, { remarks: e.target.value })
                                  }
                                  className={inputCls}
                                />
                              </td>
                              {!isReadOnly && (
                                <td className="p-1.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() => removeBusinessHistoryRow(idx)}
                                    className="p-1 text-slate-400 hover:text-rose-600 rounded"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {renderLinkedPartnershipsCard()}
              </div>
            )}

            {/* TAB 3: Related Persons */}
            {tab === 'related-persons' && (
              <div className="space-y-4">
                {isIndividual && (
                  <div className="rounded-lg border border-teal-200/80 bg-teal-50/30 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-teal-700" />
                          Linked Companies &amp; Directorships ({linkedCompanyDirectorships.length})
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Automatically matched from Corporate &amp; entity Related Persons via Client Link, IC No., or TIN.
                        </p>
                      </div>
                    </div>
                    {linkedCompanyDirectorships.length === 0 ? (
                      <div className="py-4 px-3 text-center border border-dashed border-teal-200 rounded-md bg-white/70 text-[11px] text-slate-500">
                        No linked companies found yet. Link this Individual from a Corporate client&apos;s Related Persons tab (or match via IC / TIN).
                      </div>
                    ) : (
                      <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                        <table className="w-full text-xs border-collapse">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <tr>
                              <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                                Company Client ID
                              </th>
                              <th className="px-3 py-2 text-left font-semibold">Company Name</th>
                              <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                                Relationship / Role
                              </th>
                              <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                                FYE
                              </th>
                              <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                                Client Status
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {linkedCompanyDirectorships.map((entry) => {
                              const roleText = [entry.relationship, entry.role]
                                .filter(Boolean)
                                .join(' / ');
                              const fyeNorm = formatFyeTwoDigit(entry.company.fye);
                              const fyeLabel = fyeNorm
                                ? FYE_MONTH_LABELS[fyeNorm] || fyeNorm
                                : '—';
                              return (
                                <tr key={entry.key} className="hover:bg-slate-50/70">
                                  <td className="px-3 py-2 font-mono font-semibold text-teal-800 whitespace-nowrap">
                                    {entry.company.clientId}
                                  </td>
                                  <td className="px-3 py-2 font-medium text-slate-900">
                                    {entry.company.clientName}
                                  </td>
                                  <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                                    {roleText || '—'}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                                    {fyeLabel}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    <StatusPill
                                      group="CLIENT_STATUS"
                                      value={entry.company.clientStatus || 'Active'}
                                    />
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-semibold text-slate-900">Related Persons</h3>
                      <p className="text-[11px] text-slate-500">
                        Directors, major shareholders, spouses, or key finance contacts. Link an existing Individual client to auto-fill IC, TIN, phone, and email, or type manually.
                      </p>
                    </div>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={addRelatedPerson}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Related Person
                      </button>
                    )}
                  </div>

                  {form.relatedPersons.length === 0 ? (
                    <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                      No related persons linked yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-xs border-collapse">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                              Link Individual Client
                            </th>
                            <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                              Full Name
                            </th>
                            <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                              Person No. (IC)
                            </th>
                            <th className="px-2.5 py-2 text-left font-semibold">TIN</th>
                            <th className="px-2.5 py-2 text-left font-semibold">Relationship</th>
                            <th className="px-2.5 py-2 text-left font-semibold">Role</th>
                            <th className="px-2.5 py-2 text-left font-semibold">Phone</th>
                            <th className="px-2.5 py-2 text-left font-semibold">Email</th>
                            {!isReadOnly && <th className="px-2 py-2 w-10" />}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {form.relatedPersons.map((item, idx) => (
                            <tr key={item.id}>
                              <td className="p-1.5 align-middle">
                                <ClientLinkPicker
                                  clientOptions={individualClients}
                                  linkedClientId={item.linkedClientId}
                                  linkedClientDocId={item.linkedClientDocId}
                                  disabled={isReadOnly}
                                  onSelect={(chosen) => {
                                    const next = [...form.relatedPersons];
                                    if (chosen) {
                                      next[idx] = {
                                        ...item,
                                        linkedClientDocId: chosen.id,
                                        linkedClientId: chosen.clientId,
                                        personName: chosen.clientName || item.personName,
                                        personNo: chosen.personNo || item.personNo,
                                        tin: chosen.tin || item.tin,
                                        phone: chosen.phone || item.phone,
                                        email: chosen.email || item.email,
                                      };
                                    } else {
                                      next[idx] = {
                                        ...item,
                                        linkedClientDocId: '',
                                        linkedClientId: '',
                                      };
                                    }
                                    setField('relatedPersons', next);
                                  }}
                                />
                              </td>
                              <td className="p-1.5 min-w-[150px]">
                                <input
                                  disabled={isReadOnly}
                                  value={item.personName}
                                  onChange={(e) => {
                                    const next = [...form.relatedPersons];
                                    next[idx] = { ...item, personName: e.target.value };
                                    setField('relatedPersons', next);
                                  }}
                                  className={inputCls}
                                />
                              </td>
                              <td className="p-1.5 min-w-[125px]">
                                <input
                                  disabled={isReadOnly}
                                  value={item.personNo}
                                  onChange={(e) => {
                                    const next = [...form.relatedPersons];
                                    next[idx] = { ...item, personNo: e.target.value };
                                    setField('relatedPersons', next);
                                  }}
                                  className={`${inputCls} font-mono`}
                                />
                              </td>
                              <td className="p-1.5 min-w-[125px]">
                                <input
                                  disabled={isReadOnly}
                                  value={item.tin}
                                  onChange={(e) => {
                                    const next = [...form.relatedPersons];
                                    next[idx] = { ...item, tin: e.target.value };
                                    setField('relatedPersons', next);
                                  }}
                                  className={`${inputCls} font-mono`}
                                />
                              </td>
                              <td className="p-1.5 min-w-[110px]">
                                <input
                                  disabled={isReadOnly}
                                  value={item.relationship}
                                  onChange={(e) => {
                                    const next = [...form.relatedPersons];
                                    next[idx] = { ...item, relationship: e.target.value };
                                    setField('relatedPersons', next);
                                  }}
                                  className={inputCls}
                                />
                              </td>
                              <td className="p-1.5 min-w-[110px]">
                                <input
                                  disabled={isReadOnly}
                                  value={item.role}
                                  onChange={(e) => {
                                    const next = [...form.relatedPersons];
                                    next[idx] = { ...item, role: e.target.value };
                                    setField('relatedPersons', next);
                                  }}
                                  className={inputCls}
                                />
                              </td>
                              <td className="p-1.5 min-w-[115px]">
                                <input
                                  disabled={isReadOnly}
                                  value={item.phone}
                                  onChange={(e) => {
                                    const next = [...form.relatedPersons];
                                    next[idx] = { ...item, phone: e.target.value };
                                    setField('relatedPersons', next);
                                  }}
                                  className={`${inputCls} font-mono`}
                                />
                              </td>
                              <td className="p-1.5 min-w-[145px]">
                                <input
                                  disabled={isReadOnly}
                                  value={item.email}
                                  onChange={(e) => {
                                    const next = [...form.relatedPersons];
                                    next[idx] = { ...item, email: e.target.value };
                                    setField('relatedPersons', next);
                                  }}
                                  className={inputCls}
                                />
                              </td>
                              {!isReadOnly && (
                                <td className="p-1.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setField(
                                        'relatedPersons',
                                        form.relatedPersons.filter((_, i) => i !== idx)
                                      )
                                    }
                                    className="p-1 text-slate-400 hover:text-rose-600 rounded"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 4: Partnership Partners */}
            {tab === 'partnership-partners' && showPartnershipPartnersTab && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">Partnership Partners</h3>
                    <p className="text-[11px] text-slate-500">
                      Form P / LLP partner profit-sharing ratios, TINs, and admission/exit dates. Link an existing Client Master record or enter partner details manually.
                    </p>
                  </div>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={addPartner}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Partner
                    </button>
                  )}
                </div>

                {form.partnershipPartners.length === 0 ? (
                  <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                    No partnership partners recorded.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                            Link Existing Client
                          </th>
                          <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                            Partner Name
                          </th>
                          <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                            IC / Company No.
                          </th>
                          <th className="px-2.5 py-2 text-left font-semibold">TIN</th>
                          <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                            Profit Share (%)
                          </th>
                          <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                            Join Date
                          </th>
                          <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                            Exit Date
                          </th>
                          <th className="px-2.5 py-2 text-left font-semibold">Status</th>
                          {!isReadOnly && <th className="px-2 py-2 w-10" />}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {form.partnershipPartners.map((item, idx) => (
                          <tr key={item.id}>
                            <td className="p-1.5 align-middle">
                              <ClientLinkPicker
                                clientOptions={linkablePartnerClients}
                                linkedClientId={item.linkedClientId}
                                disabled={isReadOnly}
                                triggerLabel="Link Client..."
                                searchPlaceholder="Search Client ID, Name, IC/SSM, or TIN..."
                                emptyNoun="clients"
                                showCategoryBadge
                                onSelect={(chosen) => {
                                  const next = [...form.partnershipPartners];
                                  if (chosen) {
                                    const chosenIdNo = (
                                      chosen.personNo ||
                                      chosen.companyNo ||
                                      ''
                                    ).trim();
                                    next[idx] = {
                                      ...item,
                                      linkedClientDocId: chosen.id,
                                      linkedClientId: chosen.clientId,
                                      partnerName: (chosen.clientName || '').trim() || item.partnerName,
                                      icOrCompanyNo: chosenIdNo || item.icOrCompanyNo,
                                      tin: (chosen.tin || '').trim() || item.tin,
                                    };
                                  } else {
                                    next[idx] = {
                                      ...item,
                                      linkedClientDocId: '',
                                      linkedClientId: '',
                                    };
                                  }
                                  setField('partnershipPartners', next);
                                }}
                              />
                            </td>
                            <td className="p-1.5 min-w-[155px]">
                              <input
                                disabled={isReadOnly}
                                value={item.partnerName}
                                onChange={(e) => {
                                  const next = [...form.partnershipPartners];
                                  next[idx] = { ...item, partnerName: e.target.value };
                                  setField('partnershipPartners', next);
                                }}
                                className={inputCls}
                              />
                            </td>
                            <td className="p-1.5 min-w-[130px]">
                              <input
                                disabled={isReadOnly}
                                value={item.icOrCompanyNo}
                                onChange={(e) => {
                                  const next = [...form.partnershipPartners];
                                  next[idx] = { ...item, icOrCompanyNo: e.target.value };
                                  setField('partnershipPartners', next);
                                }}
                                className={`${inputCls} font-mono`}
                              />
                            </td>
                            <td className="p-1.5 min-w-[125px]">
                              <input
                                disabled={isReadOnly}
                                value={item.tin}
                                onChange={(e) => {
                                  const next = [...form.partnershipPartners];
                                  next[idx] = { ...item, tin: e.target.value };
                                  setField('partnershipPartners', next);
                                }}
                                className={`${inputCls} font-mono`}
                              />
                            </td>
                            <td className="p-1.5 min-w-[95px]">
                              <input
                                disabled={isReadOnly}
                                value={item.profitSharePct}
                                onChange={(e) => {
                                  const next = [...form.partnershipPartners];
                                  next[idx] = { ...item, profitSharePct: e.target.value };
                                  setField('partnershipPartners', next);
                                }}
                                className={`${inputCls} font-mono`}
                              />
                            </td>
                            <td className="p-1.5 min-w-[125px]">
                              <input
                                type="date"
                                disabled={isReadOnly}
                                value={item.joinDate}
                                onChange={(e) => {
                                  const next = [...form.partnershipPartners];
                                  next[idx] = { ...item, joinDate: e.target.value };
                                  setField('partnershipPartners', next);
                                }}
                                className={`${inputCls} font-mono`}
                              />
                            </td>
                            <td className="p-1.5 min-w-[125px]">
                              <input
                                type="date"
                                disabled={isReadOnly}
                                value={item.exitDate}
                                onChange={(e) => {
                                  const next = [...form.partnershipPartners];
                                  next[idx] = { ...item, exitDate: e.target.value };
                                  setField('partnershipPartners', next);
                                }}
                                className={`${inputCls} font-mono`}
                              />
                            </td>
                            <td className="p-1.5 min-w-[100px]">
                              <select
                                disabled={isReadOnly}
                                value={item.status}
                                onChange={(e) => {
                                  const next = [...form.partnershipPartners];
                                  next[idx] = { ...item, status: e.target.value };
                                  setField('partnershipPartners', next);
                                }}
                                className={inputCls}
                              >
                                <option value="Active">Active</option>
                                <option value="Retired">Retired</option>
                              </select>
                            </td>
                            {!isReadOnly && (
                              <td className="p-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setField(
                                      'partnershipPartners',
                                      form.partnershipPartners.filter((_, i) => i !== idx)
                                    )
                                  }
                                  className="p-1 text-slate-400 hover:text-rose-600 rounded"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 5: YA Monitoring (Consolidated Multi-Pillar Compliance Schedule) */}
            {tab === 'ya-monitoring' && showYaMonitoringTab && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">
                      {isIndividual
                        ? 'Multi-Year Compliance Schedule (Form B / BE / M · CP500 / CP502 · Form E)'
                        : 'Multi-Year Compliance Schedule (Form C · CP204 · Form E)'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {isIndividual
                        ? 'Auto-linked by Client ID across Individual Returns, CP500 / CP502 Revisions, CP500 Instalment Payments, and Form E, with manual historical rows.'
                        : 'Auto-linked by Client ID across Corporate Jobs, CP204 Monitoring, and Form E, with manual historical rows for prior tax agent transfer years.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handlePrintComplianceHistory}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
                    >
                      <Printer className="w-3.5 h-3.5 text-slate-500" />
                      Print History
                    </button>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={addHistoricalYaRow}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Historical YA
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline Editor Panel for Active Manual / Prior Agent Row */}
                {!isReadOnly &&
                  editingManualYaId &&
                  (() => {
                    const editingItem = form.yaMonitoring.find((m) => m.id === editingManualYaId);
                    if (!editingItem) return null;
                    const linkedYaSet = new Set(
                      consolidatedYaRows.filter((r) => r.hasLinkedRecords).map((r) => r.ya)
                    );
                    const editingNormYa = normalizeYaKey(editingItem.ya);
                    const overlapsLinked = Boolean(editingNormYa && linkedYaSet.has(editingNormYa));

                    return (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3.5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                              <History className="w-3 h-3" /> Manual / Prior Agent Entry
                            </span>
                            <span className="text-xs font-semibold text-slate-800">
                              {editingItem.ya ? `Editing YA ${editingItem.ya}` : 'New Historical YA'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingManualYaId(null)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md"
                            >
                              <Check className="w-3.5 h-3.5" /> Done
                            </button>
                            <button
                              type="button"
                              onClick={() => removeManualYaItem(editingItem.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Delete
                            </button>
                          </div>
                        </div>

                        {overlapsLinked && (
                          <div className="px-2.5 py-1.5 rounded bg-sky-50 border border-sky-200 text-[11px] text-sky-800">
                            YA {editingNormYa} already has live linked records — live figures take
                            precedence while your prior agent remarks are merged into the row.
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div>
                            <label className={labelCls}>YA *</label>
                            <input
                              type="text"
                              maxLength={10}
                              value={editingItem.ya}
                              onChange={(e) =>
                                updateManualYaItem(editingItem.id, { ya: e.target.value })
                              }
                              placeholder="e.g. 2024"
                              className={`${inputCls} font-mono`}
                            />
                          </div>

                          {isIndividual && (
                            <div>
                              <label className={labelCls}>Personal Return Form</label>
                              <select
                                value={editingItem.formType || 'Form B'}
                                onChange={(e) =>
                                  updateManualYaItem(editingItem.id, { formType: e.target.value })
                                }
                                className={inputCls}
                              >
                                <option value="Form B">Form B (Business)</option>
                                <option value="Form BE">Form BE (Non-Business)</option>
                                <option value="Form M">Form M (Non-Resident)</option>
                                <option value="Form MT">Form MT</option>
                                <option value="Form TP">Form TP</option>
                                <option value="Form TF">Form TF</option>
                              </select>
                            </div>
                          )}

                          <div>
                            <label className={labelCls}>
                              {isIndividual ? 'Return Due Date' : 'Form C Due Date'}
                            </label>
                            <input
                              type="date"
                              value={editingItem.filingDueDate}
                              onChange={(e) =>
                                updateManualYaItem(editingItem.id, {
                                  filingDueDate: e.target.value,
                                })
                              }
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>
                              {isIndividual ? 'Return Submitted Date' : 'Form C Submitted Date'}
                            </label>
                            <input
                              type="date"
                              value={editingItem.submissionDate}
                              onChange={(e) =>
                                updateManualYaItem(editingItem.id, {
                                  submissionDate: e.target.value,
                                })
                              }
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>
                              {isIndividual ? 'Return Status' : 'Form C Status'}
                            </label>
                            <select
                              value={editingItem.yaStatus}
                              onChange={(e) =>
                                updateManualYaItem(editingItem.id, { yaStatus: e.target.value })
                              }
                              className={inputCls}
                            >
                              {buildDynamicSelectOptions(
                                getSettingsByGroup('YA_STATUS'),
                                ['Filed', 'Submitted', 'Completed', 'In Progress', 'Pending Docs', 'Exempt / Not Applicable'],
                                editingItem.yaStatus
                              ).map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          {isIndividual ? (
                            <>
                              <div>
                                <label className={labelCls}>Original CP500 Total (RM)</label>
                                <input
                                  type="text"
                                  value={editingItem.cp500Original ?? ''}
                                  onChange={(e) =>
                                    updateManualYaItem(editingItem.id, {
                                      cp500Original: e.target.value,
                                    })
                                  }
                                  placeholder="0.00"
                                  className={`${inputCls} font-mono text-right`}
                                />
                              </div>
                              <div>
                                <label className={labelCls}>CP502 Revised Estimate (RM)</label>
                                <input
                                  type="text"
                                  value={editingItem.cp502Revised ?? ''}
                                  onChange={(e) =>
                                    updateManualYaItem(editingItem.id, {
                                      cp502Revised: e.target.value,
                                    })
                                  }
                                  placeholder="0.00"
                                  className={`${inputCls} font-mono text-right`}
                                />
                              </div>
                              <div>
                                <label className={labelCls}>CP502 Submission Date</label>
                                <input
                                  type="date"
                                  value={editingItem.cp502SubmissionDate ?? ''}
                                  onChange={(e) =>
                                    updateManualYaItem(editingItem.id, {
                                      cp502SubmissionDate: e.target.value,
                                    })
                                  }
                                  className={`${inputCls} font-mono`}
                                />
                              </div>
                              <div>
                                <label className={labelCls}>CP500 / CP502 Status</label>
                                <select
                                  value={editingItem.cp500Status ?? ''}
                                  onChange={(e) =>
                                    updateManualYaItem(editingItem.id, {
                                      cp500Status: e.target.value,
                                    })
                                  }
                                  className={inputCls}
                                >
                                  <option value="">— None / N/A —</option>
                                  <option value="Original CP500">Original CP500</option>
                                  <option value="CP502 Pending">CP502 Pending</option>
                                  <option value="CP502 Submitted">CP502 Submitted</option>
                                  <option value="No Revision Required">No Revision Required</option>
                                </select>
                              </div>
                            </>
                          ) : (
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <label className="text-[11px] font-medium text-slate-600">
                                  CP204 Estimate (RM)
                                </label>
                                <label className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(editingItem.cp204Exempt)}
                                    onChange={(e) =>
                                      updateManualYaItem(editingItem.id, {
                                        cp204Exempt: e.target.checked,
                                        cp204Estimate: e.target.checked ? '' : editingItem.cp204Estimate,
                                      })
                                    }
                                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                                  />
                                  SME Exempt
                                </label>
                              </div>
                              <input
                                type="text"
                                disabled={Boolean(editingItem.cp204Exempt)}
                                value={editingItem.cp204Exempt ? 'SME Exempt' : editingItem.cp204Estimate ?? ''}
                                onChange={(e) =>
                                  updateManualYaItem(editingItem.id, {
                                    cp204Estimate: e.target.value,
                                  })
                                }
                                placeholder="0.00"
                                className={`${inputCls} font-mono text-right`}
                              />
                            </div>
                          )}

                          <div>
                            <label className={labelCls}>Total Tax (RM)</label>
                            <input
                              type="text"
                              value={editingItem.totalTax ?? ''}
                              onChange={(e) => {
                                const nextTotalStr = e.target.value;
                                const t = Number(nextTotalStr.replace(/[^0-9.-]/g, '')) || 0;
                                const c = Number((editingItem.cp204Payment ?? '').replace(/[^0-9.-]/g, '')) || 0;
                                const p = Number((editingItem.underEstimatePenalty ?? '').replace(/[^0-9.-]/g, '')) || 0;
                                updateManualYaItem(editingItem.id, {
                                  totalTax: nextTotalStr,
                                  taxPayable: String(Number((t - c + p).toFixed(2))),
                                });
                              }}
                              placeholder="0.00"
                              className={`${inputCls} font-mono text-right`}
                            />
                          </div>

                          <div>
                            <label className={labelCls}>
                              {isIndividual ? 'Less: CP500 Paid (RM)' : 'Less: CP204 Payment (RM)'}
                            </label>
                            <input
                              type="text"
                              value={editingItem.cp204Payment ?? ''}
                              onChange={(e) => {
                                const nextCpStr = e.target.value;
                                const t = Number((editingItem.totalTax ?? '').replace(/[^0-9.-]/g, '')) || 0;
                                const c = Number(nextCpStr.replace(/[^0-9.-]/g, '')) || 0;
                                const p = Number((editingItem.underEstimatePenalty ?? '').replace(/[^0-9.-]/g, '')) || 0;
                                updateManualYaItem(editingItem.id, {
                                  cp204Payment: nextCpStr,
                                  taxPayable: String(Number((t - c + p).toFixed(2))),
                                });
                              }}
                              placeholder="0.00"
                              className={`${inputCls} font-mono text-right`}
                            />
                          </div>

                          <div>
                            <label className={labelCls}>
                              {isIndividual
                                ? 'Add: s.107B Penalty (RM)'
                                : 'Add: Under Estimate Penalty (RM)'}
                            </label>
                            <input
                              type="text"
                              value={editingItem.underEstimatePenalty ?? ''}
                              onChange={(e) => {
                                const nextPenStr = e.target.value;
                                const t = Number((editingItem.totalTax ?? '').replace(/[^0-9.-]/g, '')) || 0;
                                const c = Number((editingItem.cp204Payment ?? '').replace(/[^0-9.-]/g, '')) || 0;
                                const p = Number(nextPenStr.replace(/[^0-9.-]/g, '')) || 0;
                                updateManualYaItem(editingItem.id, {
                                  underEstimatePenalty: nextPenStr,
                                  taxPayable: String(Number((t - c + p).toFixed(2))),
                                });
                              }}
                              placeholder="0.00"
                              className={`${inputCls} font-mono text-right`}
                            />
                          </div>

                          <div>
                            <label className={labelCls}>Balance Tax Payable (RM)</label>
                            <input
                              type="text"
                              value={editingItem.taxPayable}
                              onChange={(e) =>
                                updateManualYaItem(editingItem.id, { taxPayable: e.target.value })
                              }
                              placeholder="0.00"
                              className={`${inputCls} font-mono text-right font-semibold`}
                            />
                          </div>

                          <div>
                            <label className={labelCls}>Form E Status</label>
                            <select
                              value={editingItem.formEStatus ?? ''}
                              onChange={(e) =>
                                updateManualYaItem(editingItem.id, { formEStatus: e.target.value })
                              }
                              className={inputCls}
                            >
                              <option value="">— None / N/A —</option>
                              <option value="Submitted">Submitted</option>
                              <option value="Pending">Pending</option>
                              <option value="Not Applicable">Not Applicable</option>
                            </select>
                          </div>

                          {!isIndividual && (
                            <div>
                              <label className={labelCls}>MITRS Status (Optional)</label>
                              <select
                                value={editingItem.mitrsStatus ?? ''}
                                onChange={(e) =>
                                  updateManualYaItem(editingItem.id, { mitrsStatus: e.target.value })
                                }
                                className={inputCls}
                              >
                                <option value="">— None —</option>
                                <option value="Submitted">Submitted</option>
                                <option value="Self-Submit">Self-Submit</option>
                                <option value="Pending">Pending</option>
                                <option value="Not Applicable">Not Applicable</option>
                              </select>
                            </div>
                          )}

                          <div className="sm:col-span-2 lg:col-span-4">
                            <label className={labelCls}>
                              Remarks / Prior Tax Agent Handover Notes
                            </label>
                            <input
                              type="text"
                              maxLength={400}
                              value={editingItem.remarks}
                              onChange={(e) =>
                                updateManualYaItem(editingItem.id, { remarks: e.target.value })
                              }
                              placeholder={
                                isIndividual
                                  ? 'e.g. CP502 revised before 30 Jun due to lower sole prop profit'
                                  : 'e.g. Filed by previous tax agent ABC Tax Services; CP204 revised in 9th month'
                              }
                              className={inputCls}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                {consolidatedYaRows.length === 0 ? (
                  <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                    {isIndividual
                      ? 'No linked Individual returns, CP500 / CP502 revisions, CP500 instalments, Form E, or manual historical YA records found for this client yet.'
                      : 'No linked Form C, CP204, Form E, or manual historical YA records found for this client yet.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                            {isIndividual ? 'YA & Source' : 'YA & Sequence'}
                          </th>
                          <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                            {isIndividual ? 'Personal Return (B / BE / M)' : 'Form C & MITRS'}
                          </th>
                          <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                            {isIndividual ? 'CP500 / CP502 Est.' : 'CP204 / CP204A Est.'}
                          </th>
                          <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                            {isIndividual ? 'Balance Tax & s.107B' : 'Balance Tax & s.107C'}
                          </th>
                          <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                            Tax Payments (Instalments &amp; Balance)
                          </th>
                          <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                            Form E (Employer)
                          </th>
                          <th className="px-3 py-2 text-left font-semibold">Remarks</th>
                          {!isReadOnly && (
                            <th className="px-2.5 py-2 text-right font-semibold w-16">Action</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {consolidatedYaRows.map((row) => {
                          const isEditingThis =
                            Boolean(row.manualItem) && editingManualYaId === row.manualItem?.id;
                          return (
                            <tr
                              key={row.rowKey}
                              className={`align-top transition-colors ${
                                isEditingThis ? 'bg-amber-50/60' : 'hover:bg-slate-50/70'
                              }`}
                            >
                              {/* 1. YA & Sequence + Source Badge */}
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-bold text-slate-900">
                                    {row.ya ? `YA ${row.ya}` : 'New YA'}
                                  </span>
                                  {!isIndividual && row.yaSequence && (
                                    <span
                                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${getYaSequencePillClasses(
                                        row.yaSequence
                                      )}`}
                                    >
                                      {row.yaSequence}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1">
                                  {row.source === 'Linked' ? (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-teal-50 text-teal-800 border border-teal-200 leading-none">
                                      <Link2 className="w-2.5 h-2.5" /> Linked
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 leading-none">
                                      <History className="w-2.5 h-2.5" /> Manual / Prior Agent
                                    </span>
                                  )}
                                </div>
                              </td>

                              {/* 2. Form C & MITRS OR Personal Return (B / BE / M) */}
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <div className="space-y-1">
                                  {isIndividual && row.formType && (
                                    <div>
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 leading-none">
                                        {row.formType}
                                      </span>
                                    </div>
                                  )}
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[11px] text-slate-500">Due:</span>
                                    <span
                                      className={`font-mono tabular-nums text-[11px] font-medium ${
                                        row.overdueDays > 0 ? 'text-rose-700 font-semibold' : 'text-slate-800'
                                      }`}
                                    >
                                      {row.finalDeadline ? formatDateDDMMYYYY(row.finalDeadline) : '—'}
                                    </span>
                                    {row.deadlineStage && row.finalDeadline && (
                                      <span
                                        className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${getStagePillClasses(
                                          row.deadlineStage
                                        )}`}
                                      >
                                        {row.deadlineStage}
                                      </span>
                                    )}
                                    {row.overdueDays > 0 && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-semibold leading-none">
                                        {formatOverdueLabel(row.overdueDays)}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-slate-500">
                                      {isIndividual ? 'Submitted:' : 'Form C Sub:'}
                                    </span>
                                    <span className="font-mono tabular-nums text-[11px] text-slate-700">
                                      {row.formCSubmittedDate
                                        ? formatDateDDMMYYYY(row.formCSubmittedDate)
                                        : '—'}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                                    {row.jobStatus && (
                                      <StatusPill group="JOB_STATUS" value={row.jobStatus} />
                                    )}
                                    {!isIndividual && row.mitrsStatus && (
                                      <span
                                        className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none ${getSubmissionStatusPillClasses(
                                          row.mitrsStatus
                                        )}`}
                                      >
                                        MITRS: {row.mitrsStatus}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>

                              {/* 3. CP204 / CP204A Estimate OR CP500 / CP502 Estimate */}
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                {row.cp204Mode === 'amount' && row.cp204Estimate !== null ? (
                                  <div className="flex flex-col items-end gap-0.5">
                                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                                      {formatCurrencyRM(row.cp204Estimate)}
                                    </span>
                                    {row.cp204Label && (
                                      <span
                                        className={`text-[10px] ${
                                          row.cp204Label.startsWith('CP502')
                                            ? 'font-semibold text-sky-700'
                                            : 'text-slate-500'
                                        }`}
                                      >
                                        {row.cp204Label}
                                      </span>
                                    )}
                                    {isIndividual &&
                                      row.cp502Revised &&
                                      row.cp500Original &&
                                      row.cp500Original !== row.cp502Revised && (
                                        <span className="font-mono tabular-nums text-[10px] text-slate-400">
                                          Orig CP500: {formatCurrencyRM(row.cp500Original)}
                                        </span>
                                      )}
                                    {isIndividual && row.cp502SubmissionDate && (
                                      <span className="font-mono tabular-nums text-[10px] text-teal-700">
                                        Sub: {formatDateDDMMYYYY(row.cp502SubmissionDate)}
                                      </span>
                                    )}
                                    {isIndividual && row.cp204Status && (
                                      <span className="mt-0.5 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200 leading-none">
                                        {row.cp204Status}
                                      </span>
                                    )}
                                  </div>
                                ) : row.cp204Mode === 'sme-exempt' ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 leading-none">
                                    {row.cp204Label || 'SME Exempt'}
                                  </span>
                                ) : isIndividual && (row.cp204Label || row.cp204Status) ? (
                                  <div className="flex flex-col items-end gap-1">
                                    {row.cp204Label && (
                                      <span
                                        className={`text-[10px] font-semibold ${
                                          row.cp204Label.startsWith('CP502')
                                            ? 'text-sky-700'
                                            : 'text-slate-600'
                                        }`}
                                      >
                                        {row.cp204Label}
                                      </span>
                                    )}
                                    {row.cp204Status && (
                                      <StatusPill group="JOB_STATUS" value={row.cp204Status} />
                                    )}
                                  </div>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200 leading-none">
                                    N/A
                                  </span>
                                )}
                              </td>

                              {/* 4. Balance Tax & Section 107C / 107B Variance Check */}
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                {row.finalTaxPayable !== null ||
                                (row.totalTax !== null && row.totalTax > 0) ||
                                (row.cp204Payment !== null && row.cp204Payment > 0) ||
                                (row.underEstimatePenalty !== null &&
                                  row.underEstimatePenalty > 0) ? (
                                  <div className="flex flex-col items-end gap-0.5">
                                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                                      {row.finalTaxPayable !== null
                                        ? formatCurrencyRM(row.finalTaxPayable)
                                        : '—'}
                                    </span>
                                    {row.totalTax !== null && row.totalTax > 0 && (
                                      <span className="font-mono tabular-nums text-[10px] text-slate-500">
                                        Total Tax: {formatCurrencyRM(row.totalTax)}
                                      </span>
                                    )}
                                    {row.cp204Payment !== null && row.cp204Payment > 0 && (
                                      <span
                                        className="font-mono tabular-nums text-[10px] text-teal-700"
                                        title={
                                          row.cp204PaymentFromLiveSync
                                            ? 'Auto-linked from Tax Payment Monitor & CP204/CP500 instalments'
                                            : undefined
                                        }
                                      >
                                        {isIndividual ? 'Less CP500:' : 'Less CP204:'}{' '}
                                        {formatCurrencyRM(row.cp204Payment)}
                                      </span>
                                    )}
                                    {row.underEstimatePenalty !== null &&
                                      row.underEstimatePenalty > 0 && (
                                        <span className="font-mono tabular-nums text-[10px] font-medium text-amber-700">
                                          + Penalty: {formatCurrencyRM(row.underEstimatePenalty)}
                                        </span>
                                      )}
                                    {row.hasSection107CVariance && (
                                      <span
                                        title={
                                          isIndividual
                                            ? `Section 107B(4) Underestimation Risk: CP500 / CP502 Estimate ${formatCurrencyRM(
                                                row.cp204Estimate ?? 0
                                              )} vs Actual Tax ${formatCurrencyRM(
                                                row.totalTax ??
                                                  (row.finalTaxPayable ?? 0) + (row.cp204Payment ?? 0)
                                              )} (${row.variancePct ?? '>30'}% variance)`
                                            : `Section 107C(10) Underestimation Risk: CP204 Estimate ${formatCurrencyRM(
                                                row.cp204Estimate ?? 0
                                              )} vs Total Tax ${formatCurrencyRM(
                                                row.totalTax ?? 0
                                              )} (${row.variancePct ?? '>30'}% variance)`
                                        }
                                        className="mt-0.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-300 leading-none"
                                      >
                                        <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                        &gt;30% Var
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>

                              {/* 4b. Auto-Linked Tax Payments (Instalments & Balance) */}
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                {(() => {
                                  const ps = row.paymentSummary;
                                  if (!ps.hasAnyPaymentActivity) {
                                    return <span className="text-slate-400">—</span>;
                                  }
                                  const allInstVerified =
                                    ps.instalmentsTotalCount > 0 &&
                                    ps.instalmentsVerifiedCount >= ps.instalmentsTotalCount;
                                  const instMeta = [
                                    ps.latestInstalmentPaymentDate
                                      ? formatDateDDMMYYYY(ps.latestInstalmentPaymentDate)
                                      : '',
                                    ps.latestInstalmentPaymentRef,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ');
                                  const balMeta = [
                                    ps.balanceTaxPaymentDate
                                      ? formatDateDDMMYYYY(ps.balanceTaxPaymentDate)
                                      : '',
                                    ps.balanceTaxPaymentRef,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ');

                                  return (
                                    <div className="flex flex-col items-start gap-1 max-w-[215px]">
                                      {(ps.instalmentsPaidTotal > 0 ||
                                        ps.instalmentsVerifiedCount > 0) && (
                                        <div className="flex flex-col items-start gap-0.5">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="font-mono tabular-nums font-semibold text-slate-900">
                                              {isIndividual ? 'CP500:' : 'CP204:'}{' '}
                                              {formatCurrencyRM(ps.instalmentsPaidTotal)}
                                            </span>
                                            {ps.instalmentsTotalCount > 0 && (
                                              <span
                                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border leading-none ${
                                                  allInstVerified
                                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                    : ps.instalmentsVerifiedCount > 0
                                                    ? 'bg-sky-50 text-sky-800 border-sky-200'
                                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                                }`}
                                              >
                                                {allInstVerified && (
                                                  <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                                                )}
                                                {ps.instalmentsVerifiedCount}/
                                                {ps.instalmentsTotalCount} LHDN Done
                                              </span>
                                            )}
                                          </div>
                                          {instMeta && (
                                            <span
                                              className="font-mono text-[10px] text-slate-500 truncate max-w-[205px]"
                                              title={`Latest instalment payment: ${instMeta}`}
                                            >
                                              Last: {instMeta}
                                            </span>
                                          )}
                                        </div>
                                      )}

                                      {ps.instalmentsSelfPayCount > 0 && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-indigo-800 border border-indigo-200 leading-none">
                                          {ps.instalmentsSelfPayCount} Self-Payment
                                        </span>
                                      )}

                                      {(ps.balanceTaxPaidTotal > 0 ||
                                        ps.hasBalanceTaxPaymentRecord) && (
                                        <div className="flex flex-col items-start gap-0.5 pt-0.5 border-t border-slate-100 w-full">
                                          <div className="flex items-center gap-1 flex-wrap">
                                            {ps.balanceTaxPaidTotal > 0 ? (
                                              <span
                                                className={`inline-flex items-center gap-0.5 font-mono tabular-nums text-[10px] font-semibold ${
                                                  ps.balanceTaxVerified
                                                    ? 'text-emerald-700'
                                                    : 'text-slate-700'
                                                }`}
                                              >
                                                {ps.balanceTaxVerified && (
                                                  <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                                                )}
                                                Bal Paid: {formatCurrencyRM(ps.balanceTaxPaidTotal)}
                                              </span>
                                            ) : ps.balanceTaxSelfPayment ? (
                                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-indigo-800 border border-indigo-200 leading-none">
                                                Bal: Self-Payment
                                              </span>
                                            ) : (
                                              <span className="font-mono tabular-nums text-[10px] text-amber-700">
                                                Bal Due: {formatCurrencyRM(ps.balanceTaxDueTotal)}
                                              </span>
                                            )}
                                          </div>
                                          {balMeta && (
                                            <span
                                              className="font-mono text-[10px] text-slate-500 truncate max-w-[205px]"
                                              title={`Balance tax payment: ${balMeta}`}
                                            >
                                              {balMeta}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                              </td>

                              {/* 5. Form E (Employer Return) */}
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                {row.hasFormE ? (
                                  <div className="flex flex-col items-start gap-1">
                                    <span
                                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold leading-none ${getSubmissionStatusPillClasses(
                                        row.formEStatus
                                      )}`}
                                    >
                                      {row.formEStatus === 'Submitted' && row.formESubmissionDate
                                        ? `Submitted (${
                                            isIsoDateString(row.formESubmissionDate)
                                              ? formatDateDDMMYYYY(row.formESubmissionDate)
                                              : row.formESubmissionDate
                                          })`
                                        : row.formEStatus}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-slate-400">-</span>
                                )}
                              </td>

                              {/* 6. Remarks */}
                              <td className="px-3 py-2.5 text-slate-700 min-w-[170px] max-w-[260px]">
                                <p className="text-[11px] leading-snug break-words">
                                  {row.remarks || <span className="text-slate-400">—</span>}
                                </p>
                              </td>

                              {/* 7. Action (for Manual / Prior Agent rows) */}
                              {!isReadOnly && (
                                <td className="px-2.5 py-2.5 text-right whitespace-nowrap">
                                  {row.manualItem ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        title="Edit manual historical YA entry"
                                        onClick={() =>
                                          setEditingManualYaId((curr) =>
                                            curr === row.manualItem?.id ? null : row.manualItem!.id
                                          )
                                        }
                                        className="p-1 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Delete manual historical YA entry"
                                        onClick={() => removeManualYaItem(row.manualItem!.id)}
                                        className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <span
                                      className="text-[10px] text-slate-400"
                                      title={
                                        isIndividual
                                          ? 'Synced automatically from Individual Jobs & Tax Payment Monitor'
                                          : 'Synced automatically from Jobs & CP204 modules'
                                      }
                                    >
                                      Auto
                                    </span>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-0.5">
                  <span>
                    {isIndividual ? (
                      <>
                        Section 107B(4) check flags amber{' '}
                        <strong className="text-amber-700">&gt;30% Var</strong> when (Total Tax −
                        CP500 / CP502 Estimate) / Total Tax exceeds 30%.
                      </>
                    ) : (
                      <>
                        Section 107C(10) check flags amber{' '}
                        <strong className="text-amber-700">&gt;30% Var</strong> when (Total Tax −
                        CP204 Estimate) / Total Tax exceeds 30%.
                      </>
                    )}
                  </span>
                  <span className="font-mono">
                    {consolidatedYaRows.filter((r) => r.source === 'Linked').length} linked ·{' '}
                    {consolidatedYaRows.filter((r) => r.source === 'Manual / Prior Agent').length}{' '}
                    manual
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Modal Footer */}
          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
            <span className="text-[11px] text-slate-500">
              {isEdit && activeClient?.updatedBy
                ? `Last updated by ${activeClient.updatedBy}`
                : 'All changes sync immediately to Cloud Firestore'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
              >
                {isReadOnly ? 'Close' : 'Cancel'}
              </button>
              {!isReadOnly && (
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50 transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Client'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
