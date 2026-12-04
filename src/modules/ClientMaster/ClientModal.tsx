import React, { useState, useEffect, useMemo } from 'react';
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
  History,
  ChevronDown,
  ChevronUp,
  Phone,
  Users,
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
  isIsoDateString,
} from '../../lib/jobUtils';
import {
  buildConsolidatedYaSchedule,
  normalizeYaKey,
  printClientComplianceHistory,
} from './yaMonitoringUtils';

interface ClientModalProps {
  open: boolean;
  client: ClientRecord | null;
  defaultCategory?: ClientCategory;
  onClose: () => void;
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

type ClientFormState = Omit<
  ClientRecord,
  'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
>;

function createEmptyClient(defaultCategory: ClientCategory = 'Corporate'): ClientFormState {
  const defaultFirstYa = String(new Date().getFullYear());
  const isSoc = isSocietyCategory(defaultCategory);
  return {
    clientId: '',
    clientName: '',
    companyNo: '',
    tin: '',
    fye: '12',
    taxPic: '',
    category: defaultCategory,
    clientStatus: 'Active',
    smeStatus: isSoc ? 'N/A' : 'SME',
    taxAgent: '',
    myTaxAppointment: 'Pending',
    eInvoiceStatus: isSoc ? 'Not Applicable' : 'Phase 3 (RM5M–25M)',
    sstRegistered: 'No',
    sstNo: '',
    email: '',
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
    businessStatus: 'Operating',
    firstYa: defaultFirstYa,
    firstYA: defaultFirstYa,
    firstYaStatus: 'In Progress',
    secondYa: String(new Date().getFullYear() + 1),
    secondYaStatus: 'Pending Docs',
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
  const operatingIdx = rows.findIndex(isRowOperating);
  if (operatingIdx >= 0) return operatingIdx;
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

export const ClientModal: React.FC<ClientModalProps> = ({
  open,
  client,
  defaultCategory = 'Corporate',
  onClose,
  onRequestInactivate,
  onRequestReactivate,
}) => {
  const { isReadOnly, hasFullOperationalAccess, role } = useAuth();
  const { jobs, cp204Records, saveClient, reactivateClient, getSettingsByGroup } = useData();

  const [tab, setTab] = useState<ModalTab>('details');
  const [detailsSubTab, setDetailsSubTab] = useState<DetailsSubTab>('basic');
  const [showSection5Contact, setShowSection5Contact] = useState(false);
  const [form, setForm] = useState<ClientFormState>(() => createEmptyClient(defaultCategory));
  const [editingManualYaId, setEditingManualYaId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reactivating, setReactivating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab('details');
    setDetailsSubTab('basic');
    setShowSection5Contact(false);
    setEditingManualYaId(null);
    setError(null);
    if (client) {
      const resolvedFirstYa = client.firstYA || client.firstYa || '';
      const resolvedActivity1 = client.principalActivity1 || client.principalActivity || '';
      setForm({
        clientId: client.clientId ?? '',
        clientName: client.clientName ?? '',
        companyNo: client.companyNo ?? '',
        tin: client.tin ?? '',
        fye: formatFyeTwoDigit(client.fye),
        taxPic: client.taxPic ?? '',
        category: normalizeClientCategory(client.category),
        clientStatus: client.clientStatus ?? 'Active',
        smeStatus: client.smeStatus ?? '',
        taxAgent: client.taxAgent ?? '',
        myTaxAppointment: client.myTaxAppointment ?? '',
        eInvoiceStatus: client.eInvoiceStatus ?? '',
        sstRegistered: client.sstRegistered ?? 'No',
        sstNo: client.sstNo ?? '',
        email: client.email ?? '',
        phone: client.phone ?? '',
        secondaryPhone: client.secondaryPhone ?? '',
        dateOfIncorporation: client.dateOfIncorporation ?? '',
        dateOfCommencementBusiness: client.dateOfCommencementBusiness ?? '',
        dateOfEngagement: client.dateOfEngagement ?? '',
        dateOfResigned: client.dateOfResigned ?? '',
        lastAgmDate: client.lastAgmDate ?? '',
        cNumberCancellationDate: client.cNumberCancellationDate ?? '',
        eNumberCancellationDate: client.eNumberCancellationDate ?? '',
        taxCancellationRemarks: client.taxCancellationRemarks ?? '',
        auditor: client.auditor ?? '',
        account: client.account ?? '',
        eNumber: client.eNumber ?? '',
        specialRemarks: client.specialRemarks ?? '',
        personNo: client.personNo ?? '',
        relationship: client.relationship ?? '',
        engagementStatus: client.engagementStatus ?? '',
        taxPaymentService: client.taxPaymentService === 'Yes' ? 'Yes' : 'No',
        businessName: client.businessName ?? '',
        businessType: client.businessType ?? '',
        businessSsmNo: client.businessSsmNo ?? '',
        businessENumber: client.businessENumber ?? '',
        businessStartDate: client.businessStartDate ?? '',
        businessStatus: client.businessStatus ?? '',
        firstYa: resolvedFirstYa,
        firstYA: resolvedFirstYa,
        firstYaStatus: client.firstYaStatus ?? '',
        secondYa: client.secondYa ?? '',
        secondYaStatus: client.secondYaStatus ?? '',
        groupId: client.groupId ?? '',
        companySecretary: client.companySecretary ?? '',
        registeredAddress: client.registeredAddress ?? '',
        oldRegNo: client.oldRegNo ?? '',
        principalActivity: resolvedActivity1,
        principalActivity1: resolvedActivity1,
        msicCode1: client.msicCode1 ?? '',
        principalActivity2: client.principalActivity2 ?? '',
        msicCode2: client.msicCode2 ?? '',
        principalActivity3: client.principalActivity3 ?? '',
        msicCode3: client.msicCode3 ?? '',
        feeBillingNotes: client.feeBillingNotes ?? '',
        eInvoiceImplDate: client.eInvoiceImplDate ?? '',
        maritalStatus: client.maritalStatus ?? '',
        spouseName: client.spouseName ?? '',
        spouseTin: client.spouseTin ?? '',
        employerDetails: client.employerDetails ?? '',
        incomeTypes: Array.isArray(client.incomeTypes) ? client.incomeTypes : [],
        contactPerson: client.contactPerson ?? '',
        correspondenceAddress: client.correspondenceAddress ?? '',
        businessHistory: Array.isArray(client.businessHistory) ? client.businessHistory : [],
        relatedPersons: Array.isArray(client.relatedPersons) ? client.relatedPersons : [],
        partnershipPartners: Array.isArray(client.partnershipPartners)
          ? client.partnershipPartners
          : [],
        yaMonitoring: Array.isArray(client.yaMonitoring) ? client.yaMonitoring : [],
        picHistory: Array.isArray(client.picHistory) ? client.picHistory : [],
      });
    } else {
      setForm(createEmptyClient(defaultCategory));
    }
  }, [open, client, defaultCategory]);

  const consolidatedYaRows = useMemo(
    () =>
      buildConsolidatedYaSchedule({
        clientDocId: client?.id,
        clientId: form.clientId || client?.clientId || '',
        category: form.category,
        fye: form.fye,
        smeStatus: form.smeStatus,
        firstYa: form.firstYA || form.firstYa || '',
        secondYa: form.secondYa || '',
        manualItems: form.yaMonitoring,
        jobs,
        cp204Records,
      }),
    [
      client?.id,
      client?.clientId,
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
    ]
  );

  const staffOptions = useStaffOptions(form.taxPic);

  if (!open) return null;

  const isEdit = Boolean(client);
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

  const canEditStatus = !isEdit || hasFullOperationalAccess;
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
      const syncedFirstYa = form.firstYA ?? form.firstYa ?? '';
      const syncedActivity1 = form.principalActivity1 ?? form.principalActivity ?? '';
      const normalizedFye = formatFyeTwoDigit(form.fye);
      await saveClient(
        {
          ...form,
          fye: normalizedFye,
          firstYa: syncedFirstYa,
          firstYA: syncedFirstYa,
          principalActivity: syncedActivity1,
          principalActivity1: syncedActivity1,
        },
        client?.id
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
          businessName: nextForm.businessName,
          businessType: nextForm.businessType,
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
      return { ...prev, incomeTypes: nextTypes };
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
        clientId: form.clientId || client?.clientId || '',
        clientName: form.clientName || client?.clientName || '',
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

  const isInactive = isClientInactive(client?.clientStatus);
  const isSociety = isSocietyCategory(form.category);
  const isPartnership = isPartnershipCategory(form.category);
  const isIndividual = form.category === 'Individual';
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
  const highlightBusinessHistoryTab =
    isIndividual && (hasBusinessOrPartnershipSelected || form.businessHistory.length > 0);
  const highlightPartnershipPartnersTab = isPartnership;
  const hasSavedContactDetails = Boolean(
    (form.phone || '').trim() ||
      (form.email || '').trim() ||
      (form.secondaryPhone || '').trim()
  );
  const isMarried = (form.maritalStatus || '').toLowerCase().includes('married');
  const defaultIndividualFormType = isIndividual ? getDefaultIndividualJobType(form) : null;
  const primaryBusinessRowIdx = findPrimaryBusinessRowIndex(form.businessHistory);
  const showCancellationInBasic =
    isClientInactive(form.clientStatus) ||
    Boolean(
      (form.cNumberCancellationDate || '').trim() ||
        (form.eNumberCancellationDate || '').trim() ||
        (form.taxCancellationRemarks || '').trim()
    );

  const handleReactivateClick = async () => {
    if (!client) return;
    if (onRequestReactivate) {
      onRequestReactivate(client);
      return;
    }
    setReactivating(true);
    setError(null);
    try {
      await reactivateClient(client.id);
      setForm((prev) => ({ ...prev, clientStatus: 'Active', dateOfResigned: '' }));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reactivate client.');
    } finally {
      setReactivating(false);
    }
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
              <div className="flex items-center gap-2">
                <h2 className="font-display font-bold text-base text-slate-900 truncate">
                  {isReadOnly
                    ? `Client Profile — ${client?.clientName || ''}`
                    : isEdit
                    ? `Edit Client — ${client?.clientId}`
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
            {isEdit && client && hasFullOperationalAccess && !isInactive && onRequestInactivate && (
              <button
                type="button"
                onClick={() => onRequestInactivate(client)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-md transition-colors"
              >
                <UserX className="w-3.5 h-3.5" />
                Inactivate (Resigned)
              </button>
            )}
            {isEdit && client && hasFullOperationalAccess && isInactive && (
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
              { id: 'details', label: 'Client Details (40 Fields)' },
              { id: 'business-history', label: `Business History (${form.businessHistory.length})` },
              { id: 'related-persons', label: `Related Persons (${form.relatedPersons.length})` },
              {
                id: 'partnership-partners',
                label: `Partnership Partners (${form.partnershipPartners.length})`,
              },
              { id: 'ya-monitoring', label: `YA Monitoring (${consolidatedYaRows.length})` },
            ] as const
          ).map((t) => {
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
                {/* 6 Organized Core Sub-Tabs */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-1.5 flex items-center gap-1 overflow-x-auto">
                  {DETAILS_SUB_TABS.map((sub) => {
                    const isActive = detailsSubTab === sub.id;
                    const subLabel =
                      sub.id === 'corporate-dates' && isSociety
                        ? '2. Society Dates & Operational'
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
                          onChange={(e) => setField('category', e.target.value as ClientCategory)}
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
                          {!canEditStatus && (role === 'Staff' || role === 'Reviewer') && (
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

                {/* Sub-Tab 2: Corporate / Society Dates & Operational */}
                {detailsSubTab === 'corporate-dates' && (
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
                        {isSociety
                          ? 'Financial year end, 1st & 2nd basis period YA tracking, assigned Tax PIC, and engagement setup.'
                          : 'Financial year end, 1st & 2nd basis period YA tracking, assigned Tax PIC, and SME profile.'}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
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
                      {!isSociety && (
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
                        <button
                          type="button"
                          onClick={() => setTab('business-history')}
                          className={`font-medium hover:underline ${
                            highlightBusinessHistoryTab ? 'text-amber-700 font-semibold' : 'text-teal-700'
                          }`}
                        >
                          Business History ({form.businessHistory.length})
                        </button>
                        <span>·</span>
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

                    {/* Collapsible Contact & Email Toggle Control (Hidden by Default, Two-Way Synced with Section 6) */}
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowSection5Contact((prev) => !prev)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                            showSection5Contact
                              ? 'bg-teal-50 text-teal-800 border-teal-300 hover:bg-teal-100/70'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <Phone className="w-3.5 h-3.5 text-teal-700" />
                          <span>
                            {showSection5Contact
                              ? 'Hide Contact & Email'
                              : 'Show Contact & Email'}
                          </span>
                          {hasSavedContactDetails && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-teal-500 shrink-0"
                              title="Saved contact details on file"
                            />
                          )}
                          {showSection5Contact ? (
                            <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </button>

                        {!showSection5Contact && hasSavedContactDetails && (
                          <button
                            type="button"
                            onClick={() => setShowSection5Contact(true)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 hover:bg-teal-50/70 border border-slate-200 hover:border-teal-200 text-[11px] text-slate-600 hover:text-teal-800 transition-colors max-w-full"
                            title="Click to quick-edit Contact & Email fields"
                          >
                            <span className="truncate max-w-[340px]">
                              {[form.phone, form.email, form.secondaryPhone]
                                .map((s) => (s || '').trim())
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                            <span className="text-[10px] font-semibold text-teal-700 shrink-0">
                              Quick Edit
                            </span>
                          </button>
                        )}
                      </div>

                      {showSection5Contact && (
                        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-slate-800">
                              Quick Contact &amp; Email Details
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] text-teal-700 font-medium">
                              <Link2 className="w-3 h-3" />
                              Synced two-way with Section 6 (Contact &amp; Other Info)
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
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
                              <label className={labelCls}>Personal / Primary Email</label>
                              <input
                                type="email"
                                maxLength={160}
                                disabled={isReadOnly}
                                value={form.email}
                                onChange={(e) => setField('email', e.target.value)}
                                placeholder="name@email.com"
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>
                                Secondary / Office Contact No.{' '}
                                <span className="text-[10px] text-slate-400 font-normal">
                                  (Optional)
                                </span>
                              </label>
                              <input
                                type="text"
                                maxLength={60}
                                disabled={isReadOnly}
                                value={form.secondaryPhone ?? ''}
                                onChange={(e) => setField('secondaryPhone', e.target.value)}
                                placeholder="+60 3-XXXX XXXX"
                                className={`${inputCls} font-mono`}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Individual Income Type Selector + Default Form Indicator */}
                    {isIndividual && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <label className="text-xs font-semibold text-slate-800">
                              Income Type (Multi-Select)
                            </label>
                            <p className="text-[11px] text-slate-500">
                              Controls visible profile sections and auto-preselects Form BE, Form B, or Form M during job creation.
                            </p>
                          </div>
                          {defaultIndividualFormType && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${
                                defaultIndividualFormType === 'Form M'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : defaultIndividualFormType === 'Form B'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-sky-50 text-sky-700 border-sky-200'
                              }`}
                            >
                              Default Return: {defaultIndividualFormType}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {INDIVIDUAL_INCOME_TYPES.map((opt) => {
                            const active = selectedIncomeTypes.includes(opt);
                            const activeStyle =
                              opt === 'Non-Resident (Form M)'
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
                          <label className={labelCls}>IC / Passport No. (Person No.)</label>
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
                          <button
                            type="button"
                            onClick={() => setTab('business-history')}
                            className="text-[11px] font-medium text-teal-700 hover:underline"
                          >
                            Open Business History Tab →
                          </button>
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
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                      <div>
                        <label className={labelCls}>Contact Person</label>
                        <input
                          type="text"
                          maxLength={120}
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
                      <div className="sm:col-span-2 lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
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
                    const idx = DETAILS_SUB_TABS.findIndex((s) => s.id === detailsSubTab);
                    const prev = idx > 0 ? DETAILS_SUB_TABS[idx - 1] : null;
                    const next = idx < DETAILS_SUB_TABS.length - 1 ? DETAILS_SUB_TABS[idx + 1] : null;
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
                          Section {idx + 1} of {DETAILS_SUB_TABS.length}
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
            {tab === 'business-history' && (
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
              </div>
            )}

            {/* TAB 3: Related Persons */}
            {tab === 'related-persons' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">Related Persons</h3>
                    <p className="text-[11px] text-slate-500">
                      Directors, major shareholders, spouses, or key finance contacts.
                    </p>
                  </div>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={addRelatedPerson}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md"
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
                          <th className="px-2.5 py-2 text-left font-semibold">Full Name</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Person No. (IC)</th>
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
            )}

            {/* TAB 4: Partnership Partners */}
            {tab === 'partnership-partners' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">Partnership Partners</h3>
                    <p className="text-[11px] text-slate-500">
                      Form P / LLP partner profit-sharing ratios, TINs, and admission/exit dates.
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
                          <th className="px-2.5 py-2 text-left font-semibold">Partner Name</th>
                          <th className="px-2.5 py-2 text-left font-semibold">IC / Company No.</th>
                          <th className="px-2.5 py-2 text-left font-semibold">TIN</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Profit Share (%)</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Join Date</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Exit Date</th>
                          <th className="px-2.5 py-2 text-left font-semibold">Status</th>
                          {!isReadOnly && <th className="px-2 py-2 w-10" />}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {form.partnershipPartners.map((item, idx) => (
                          <tr key={item.id}>
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
                            <td className="p-1.5">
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
            {tab === 'ya-monitoring' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">
                      Multi-Year Compliance Schedule (Form C · CP204 · Form E)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Auto-linked by Client ID across Corporate Jobs, CP204 Monitoring, and Form E,
                      with manual historical rows for prior tax agent transfer years.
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
                              placeholder="e.g. 2023"
                              className={`${inputCls} font-mono`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Form C Due Date</label>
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
                            <label className={labelCls}>Form C Submitted Date</label>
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
                            <label className={labelCls}>Form C Status</label>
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
                            <label className={labelCls}>Less: CP204 Payment (RM)</label>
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
                            <label className={labelCls}>Add: Under Estimate Penalty (RM)</label>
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
                              placeholder="e.g. Filed by previous tax agent ABC Tax Services; CP204 revised in 9th month"
                              className={inputCls}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                {consolidatedYaRows.length === 0 ? (
                  <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                    No linked Form C, CP204, Form E, or manual historical YA records found for this
                    client yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                            YA &amp; Sequence
                          </th>
                          <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                            Form C &amp; MITRS
                          </th>
                          <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                            CP204 / CP204A Est.
                          </th>
                          <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                            Balance Tax &amp; s.107C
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
                                  {row.yaSequence && (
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

                              {/* 2. Form C & MITRS */}
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <div className="space-y-1">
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
                                    <span className="text-[11px] text-slate-500">Form C Sub:</span>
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
                                    {row.mitrsStatus && (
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

                              {/* 3. CP204 / CP204A Estimate */}
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                {row.cp204Mode === 'amount' && row.cp204Estimate !== null ? (
                                  <div className="flex flex-col items-end gap-0.5">
                                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                                      {formatCurrencyRM(row.cp204Estimate)}
                                    </span>
                                    {row.cp204Label && (
                                      <span className="text-[10px] text-slate-500">
                                        {row.cp204Label}
                                      </span>
                                    )}
                                  </div>
                                ) : row.cp204Mode === 'sme-exempt' ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 leading-none">
                                    {row.cp204Label || 'SME Exempt'}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200 leading-none">
                                    N/A
                                  </span>
                                )}
                              </td>

                              {/* 4. Balance Tax & Section 107C Variance Check */}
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
                                      <span className="font-mono tabular-nums text-[10px] text-teal-700">
                                        Less CP204: {formatCurrencyRM(row.cp204Payment)}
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
                                        title={`Section 107C(10) Underestimation Risk: CP204 Estimate ${formatCurrencyRM(
                                          row.cp204Estimate ?? 0
                                        )} vs Total Tax ${formatCurrencyRM(
                                          row.totalTax ?? 0
                                        )} (${row.variancePct ?? '>30'}% variance)`}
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
                                      title="Synced automatically from Jobs & CP204 modules"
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
                    Section 107C(10) check flags amber <strong className="text-amber-700">&gt;30% Var</strong>{' '}
                    when (Total Tax − CP204 Estimate) / Total Tax exceeds 30%.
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
              {isEdit && client?.updatedBy ? `Last updated by ${client.updatedBy}` : 'All changes sync immediately to Cloud Firestore'}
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
