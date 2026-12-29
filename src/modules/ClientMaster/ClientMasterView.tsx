import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Building2,
  ArrowLeftRight,
  Phone,
  Briefcase,
  FileSpreadsheet,
  FileText,
  Printer,
} from 'lucide-react';
import {
  CLIENT_STATUS_OPTIONS,
  ClientCategory,
  ClientRecord,
  ColumnDef,
  FYE_MONTHS,
  NavigationFilterPreset,
  TaxJob,
  isClientInactive,
  isSocietyCategory,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { useColumnVisibility, usePinnedColumnOffsets } from '../../hooks/useColumnVisibility';
import { useExcelTableFilters } from '../../hooks/useExcelTableFilters';
import { ExcelColumnFilter } from '../../components/ExcelColumnFilter';
import {
  ActiveFilterChip,
  ActiveFilterChipsBar,
  buildExcelColumnFilterChips,
} from '../../components/ActiveFilterChipsBar';
import { RegisterToolbar } from '../../components/RegisterToolbar';
import { StatusPill } from '../../components/StatusPill';
import { RemarksPreviewCell } from '../../components/RemarksPreviewCell';
import {
  INDIVIDUAL_BUSINESS_EXPORT_COLUMNS,
  IndividualBusinessSummary,
  buildIndividualBusinessRows,
  exportIndividualClientsWithBusinessCsv,
  exportIndividualClientsWithBusinessExcel,
  exportToCsv,
  exportToExcel,
  extractClientBusinessSummary,
  printRegisterHtml,
  withClientMasterSection6Columns,
} from '../../lib/exportUtils';
import { extractFyeMonth, formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  ACTIVE_COMPLIANCE_STATUS_FILTER,
  formatFyeTwoDigit,
  getClientBusinessSearchTerms,
  getClientIncomeTypeDisplayText,
  getClientNameHighlightClass,
  getClientNameHighlightColor,
  getClientStatusAttentionHint,
  getIndividualIncomeTypeBadges,
  matchesClientStatusFilterValue,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import { showToast } from '../../lib/toast';
import { ClientModal } from './ClientModal';
import { BatchReassignPicModal } from './BatchReassignPicModal';

const CLIENT_COLUMNS: ColumnDef[] = [
  { key: 'clientId', label: 'Client ID', defaultVisible: true },
  { key: 'clientName', label: 'Client Name', defaultVisible: true },
  { key: 'category', label: 'Category', defaultVisible: true, optional: true },
  { key: 'incomeTypes', label: 'Income Type', defaultVisible: true, optional: true },
  { key: 'businessName', label: 'Business / Trade Name', defaultVisible: false, optional: true },
  {
    key: 'businessNatureSource',
    label: 'Business Nature / Source',
    defaultVisible: false,
    optional: true,
  },
  { key: 'businessSsmNo', label: 'Business SSM No.', defaultVisible: false, optional: true },
  { key: 'businessStatus', label: 'Business Status', defaultVisible: false, optional: true },
  { key: 'fyeYa', label: 'FYE / YA', defaultVisible: false, optional: true },
  { key: 'groupId', label: 'Group ID', defaultVisible: true, optional: true },
  { key: 'fye', label: 'FYE', defaultVisible: true },
  { key: 'firstYA', label: '1st YA', defaultVisible: true },
  { key: 'taxPic', label: 'TAX PIC', defaultVisible: true },
  { key: 'accountPic', label: 'Account PIC', defaultVisible: false, optional: true },
  { key: 'clientStatus', label: 'Client Status', defaultVisible: true },
  { key: 'smeStatus', label: 'SME Status', defaultVisible: false, optional: true },
  { key: 'taxPaymentService', label: 'Tax Payment Service', defaultVisible: true, optional: true },
  { key: 'taxAgent', label: 'Tax Agent', defaultVisible: false, optional: true },
  { key: 'companyNo', label: 'IC / Reg. No.', defaultVisible: true, optional: true },
  { key: 'tin', label: 'TIN', defaultVisible: true, optional: true },
  { key: 'eNumber', label: 'E Number', defaultVisible: false, optional: true },
  { key: 'myTaxAppointment', label: 'MyTax Appointment', defaultVisible: true, optional: true },
  {
    key: 'dateOfIncorporation',
    label: 'Date of Incorporation',
    defaultVisible: false,
    optional: true,
  },
  {
    key: 'dateOfCommencementBusiness',
    label: 'Date of commencement business',
    defaultVisible: false,
    optional: true,
  },
  { key: 'lastAgmDate', label: 'Last AGM Date', defaultVisible: false, optional: true },
  {
    key: 'cNumberCancellationDate',
    label: 'C Number Cancellation Date',
    defaultVisible: false,
    optional: true,
  },
  {
    key: 'eNumberCancellationDate',
    label: 'E Number Cancellation Date',
    defaultVisible: false,
    optional: true,
  },
  { key: 'companySecretary', label: 'Company Secretary', defaultVisible: false, optional: true },
  { key: 'principalActivity', label: 'Principal Activity', defaultVisible: false, optional: true },
  { key: 'msicCode', label: 'MSIC Code', defaultVisible: false, optional: true },
  { key: 'contactPerson', label: 'Contact Person', defaultVisible: false, optional: true },
  { key: 'phone', label: 'Contact No.', defaultVisible: false, optional: true },
  {
    key: 'secondaryPhone',
    label: 'Secondary / Office Contact No.',
    defaultVisible: false,
    optional: true,
  },
  { key: 'email', label: 'Email', defaultVisible: false, optional: true },
  { key: 'ccEmail', label: 'CC Email', defaultVisible: false, optional: true },
  { key: 'registeredAddress', label: 'Registered Address', defaultVisible: false, optional: true },
  {
    key: 'correspondenceAddress',
    label: 'Correspondence Address',
    defaultVisible: false,
    optional: true,
  },
  { key: 'specialRemarks', label: 'Special Remarks', defaultVisible: false, optional: true },
];

const INDIVIDUAL_BUSINESS_COLUMNS: ColumnDef[] = [
  { key: 'clientId', label: 'Client ID', defaultVisible: true },
  { key: 'clientName', label: 'Client Name', defaultVisible: true },
  { key: 'category', label: 'Category', defaultVisible: false, optional: true },
  { key: 'tin', label: 'TIN', defaultVisible: true },
  { key: 'companyNo', label: 'IC / Reg. No.', defaultVisible: true },
  { key: 'businessName', label: 'Business / Trade Name', defaultVisible: true },
  { key: 'businessNatureSource', label: 'Business Nature / Source', defaultVisible: true },
  { key: 'businessSsmNo', label: 'Business SSM No.', defaultVisible: true, optional: true },
  { key: 'businessStatus', label: 'Business Status', defaultVisible: false, optional: true },
  { key: 'fyeYa', label: 'FYE / YA', defaultVisible: true },
  { key: 'taxPic', label: 'PIC', defaultVisible: true },
  { key: 'clientStatus', label: 'Status', defaultVisible: true },
  { key: 'eNumber', label: 'E Number', defaultVisible: false, optional: true },
  { key: 'phone', label: 'Contact No.', defaultVisible: false, optional: true },
  { key: 'email', label: 'Email', defaultVisible: false, optional: true },
  { key: 'specialRemarks', label: 'Special Remarks', defaultVisible: false, optional: true },
];

const CLIENT_COL_WIDTHS: Record<string, string> = {
  clientId: 'w-[110px] min-w-[110px]',
  clientName: 'min-w-[230px]',
  category: 'min-w-[105px]',
  incomeTypes: 'min-w-[165px]',
  businessName: 'min-w-[215px]',
  businessNatureSource: 'min-w-[210px]',
  businessSsmNo: 'min-w-[155px]',
  businessStatus: 'min-w-[125px]',
  fyeYa: 'min-w-[140px]',
  groupId: 'min-w-[115px]',
  fye: 'min-w-[75px]',
  firstYA: 'min-w-[85px]',
  taxPic: 'min-w-[130px]',
  accountPic: 'min-w-[140px]',
  clientStatus: 'min-w-[130px]',
  smeStatus: 'min-w-[135px]',
  taxPaymentService: 'min-w-[150px]',
  taxAgent: 'min-w-[160px]',
  companyNo: 'min-w-[165px]',
  tin: 'min-w-[145px]',
  eNumber: 'min-w-[135px]',
  myTaxAppointment: 'min-w-[160px]',
  dateOfIncorporation: 'min-w-[145px]',
  dateOfCommencementBusiness: 'min-w-[160px]',
  lastAgmDate: 'min-w-[130px]',
  cNumberCancellationDate: 'min-w-[185px]',
  eNumberCancellationDate: 'min-w-[185px]',
  companySecretary: 'min-w-[175px]',
  principalActivity: 'min-w-[240px]',
  msicCode: 'min-w-[145px]',
  contactPerson: 'min-w-[165px]',
  phone: 'min-w-[155px]',
  secondaryPhone: 'min-w-[180px]',
  email: 'min-w-[205px]',
  ccEmail: 'min-w-[205px]',
  registeredAddress: 'min-w-[240px]',
  correspondenceAddress: 'min-w-[240px]',
  specialRemarks: 'min-w-[230px]',
};

const CLIENT_COL_FALLBACK_WIDTHS: Record<string, number> = {
  clientId: 110,
  clientName: 230,
  category: 105,
  incomeTypes: 165,
  businessName: 215,
  businessNatureSource: 210,
  businessSsmNo: 155,
  businessStatus: 125,
  fyeYa: 140,
  groupId: 115,
  fye: 75,
  firstYA: 85,
  taxPic: 130,
  accountPic: 140,
  clientStatus: 130,
  smeStatus: 135,
  taxPaymentService: 150,
  taxAgent: 160,
  companyNo: 165,
  tin: 145,
  eNumber: 135,
  myTaxAppointment: 160,
  dateOfIncorporation: 145,
  dateOfCommencementBusiness: 160,
  lastAgmDate: 130,
  cNumberCancellationDate: 185,
  eNumberCancellationDate: 185,
  companySecretary: 175,
  principalActivity: 240,
  msicCode: 145,
  contactPerson: 165,
  phone: 155,
  secondaryPhone: 180,
  email: 205,
  ccEmail: 205,
  registeredAddress: 240,
  correspondenceAddress: 240,
  specialRemarks: 230,
};

function getClientContactDisplay(c: ClientRecord): string {
  return [c.phone, c.secondaryPhone]
    .map((s) => (s ?? '').trim())
    .filter(Boolean)
    .join(' / ');
}

function getClientActivities(c: ClientRecord): string[] {
  return [c.principalActivity1 || c.principalActivity || '', c.principalActivity2 || '', c.principalActivity3 || '']
    .map((s) => s.trim())
    .filter(Boolean);
}

function getClientMsicCodes(c: ClientRecord): string[] {
  return [c.msicCode1 || '', c.msicCode2 || '', c.msicCode3 || '']
    .map((s) => s.trim())
    .filter(Boolean);
}

type ClientTab =
  | 'Corporate'
  | 'Individual'
  | 'IndividualBusiness'
  | 'Partnership'
  | 'Society'
  | 'Other'
  | 'All';

interface ClientMasterViewProps {
  initialFilter?: NavigationFilterPreset | null;
}

export const ClientMasterView: React.FC<ClientMasterViewProps> = ({ initialFilter }) => {
  const { hasFullOperationalAccess, isReadOnly, canEditClientProfile } = useAuth();
  const isClientMasterReadOnly = isReadOnly || !canEditClientProfile;
  const {
    clients,
    jobs,
    settings,
    loading,
    getSettingsByGroup,
    saveClient,
    inactivateClient,
    reactivateClient,
    deleteClient,
  } = useData();

  const [activeTab, setActiveTab] = useState<ClientTab>('Corporate');
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [fyeFilter, setFyeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [taxPaymentServiceFilter, setTaxPaymentServiceFilter] = useState('');
  const [businessSourceFilter, setBusinessSourceFilter] = useState<
    '' | 'with-business' | 'non-business'
  >('');
  const [nonCorporateScope, setNonCorporateScope] = useState<'individual' | 'non-corporate'>(
    'individual'
  );
  const [togglingPaymentId, setTogglingPaymentId] = useState<string | null>(null);

  useEffect(() => {
    if (!initialFilter) return;
    if (initialFilter.category) {
      setActiveTab(initialFilter.category);
    } else if (initialFilter.search) {
      setActiveTab('All');
    }
    if (initialFilter.search !== undefined) {
      setSearch(initialFilter.search);
    }
    if (initialFilter.fye !== undefined) {
      setFyeFilter(initialFilter.fye);
    }
    if (initialFilter.clientStatus !== undefined) {
      setStatusFilter(initialFilter.clientStatus);
    }
    if (initialFilter.reassignFromPic && hasFullOperationalAccess && canEditClientProfile) {
      setReassignInitialFromPic(initialFilter.reassignFromPic);
      setReassignModalOpen(true);
    }
  }, [initialFilter?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const [modalOpen, setModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);
  const [modalInitialSection, setModalInitialSection] = useState<number>(1);
  const [modalReadOnly, setModalReadOnly] = useState(false);
  const [reassignModalOpen, setReassignModalOpen] = useState(false);
  const [reassignInitialFromPic, setReassignInitialFromPic] = useState<string | undefined>(
    undefined
  );

  const openClientModal = (
    targetClient: ClientRecord | null,
    section = 1,
    viewOnly = false
  ) => {
    if (!targetClient && isClientMasterReadOnly) return;
    setEditingClient(targetClient);
    setModalInitialSection(section);
    setModalReadOnly(viewOnly || isClientMasterReadOnly);
    setModalOpen(true);
  };

  // Inactivate confirmation dialog state
  const [inactivatingClient, setInactivatingClient] = useState<ClientRecord | null>(null);
  const [resignDate, setResignDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [actionBusy, setActionBusy] = useState(false);

  // Delete confirmation dialog state
  const [deletingClient, setDeletingClient] = useState<ClientRecord | null>(null);

  const isIndivBizPreset = activeTab === 'IndividualBusiness';

  const standardCols = useColumnVisibility('client_master', CLIENT_COLUMNS, [
    'clientId',
    'clientName',
  ]);
  const indivBizCols = useColumnVisibility(
    'client_master_individual_business',
    INDIVIDUAL_BUSINESS_COLUMNS,
    ['clientId', 'clientName']
  );

  const visibleColumns = isIndivBizPreset
    ? indivBizCols.visibleColumns
    : standardCols.visibleColumns;
  const pinnedColumns = isIndivBizPreset ? indivBizCols.pinnedColumns : standardCols.pinnedColumns;
  const orderedColumns = isIndivBizPreset
    ? indivBizCols.orderedColumns
    : standardCols.orderedColumns;
  const activeColumns = isIndivBizPreset ? indivBizCols.activeColumns : standardCols.activeColumns;
  const pinnedActiveKeys = isIndivBizPreset
    ? indivBizCols.pinnedActiveKeys
    : standardCols.pinnedActiveKeys;
  const toggleColumn = isIndivBizPreset ? indivBizCols.toggleColumn : standardCols.toggleColumn;
  const togglePin = isIndivBizPreset ? indivBizCols.togglePin : standardCols.togglePin;
  const moveColumn = isIndivBizPreset ? indivBizCols.moveColumn : standardCols.moveColumn;
  const reorderColumn = isIndivBizPreset ? indivBizCols.reorderColumn : standardCols.reorderColumn;
  const resetColumns = isIndivBizPreset ? indivBizCols.resetColumns : standardCols.resetColumns;

  const { headerRowRef, getHeaderStickyProps, getCellStickyProps } = usePinnedColumnOffsets(
    pinnedActiveKeys,
    CLIENT_COL_FALLBACK_WIDTHS
  );

  // Pre-compute Individual & Business Info summaries from in-memory DataContext state (no extra queries)
  const businessSummaryByClientId = useMemo(() => {
    const jobsByDocId = new Map<string, TaxJob[]>();
    const jobsByCid = new Map<string, TaxJob[]>();
    for (const j of jobs) {
      if (j.clientDocId) {
        const list = jobsByDocId.get(j.clientDocId) || [];
        list.push(j);
        jobsByDocId.set(j.clientDocId, list);
      }
      const normCid = normalizeClientIdKey(j.clientId);
      if (normCid) {
        const list = jobsByCid.get(normCid) || [];
        list.push(j);
        jobsByCid.set(normCid, list);
      }
    }

    const map = new Map<string, IndividualBusinessSummary>();
    for (const c of clients) {
      const linked =
        (c.id ? jobsByDocId.get(c.id) : undefined) ||
        jobsByCid.get(normalizeClientIdKey(c.clientId)) ||
        [];
      map.set(c.id, extractClientBusinessSummary(c, linked));
    }
    return map;
  }, [clients, jobs]);

  const groupIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of clients) {
      if (c.groupId) set.add(c.groupId);
    }
    return Array.from(set).sort();
  }, [clients]);

  const statusOptions = useMemo(() => {
    const seeded = getSettingsByGroup('CLIENT_STATUS').map((s) => s.displayName);
    return seeded.length > 0 ? seeded : [...CLIENT_STATUS_OPTIONS];
  }, [getSettingsByGroup]);

  const tabCounts = useMemo(() => {
    let corp = 0;
    let indiv = 0;
    let indivWithBiz = 0;
    let partnership = 0;
    let society = 0;
    let other = 0;
    let activeCount = 0;
    for (const c of clients) {
      if (c.category === 'Corporate') corp += 1;
      else if (c.category === 'Individual') {
        indiv += 1;
        if (businessSummaryByClientId.get(c.id)?.hasBusiness) {
          indivWithBiz += 1;
        }
      } else if (c.category === 'Partnership') partnership += 1;
      else if (isSocietyCategory(c.category)) society += 1;
      else if (c.category === 'Other') other += 1;
      if (!isClientInactive(c.clientStatus, settings)) activeCount += 1;
    }
    return {
      Corporate: corp,
      Individual: indiv,
      IndividualWithBusiness: indivWithBiz,
      Partnership: partnership,
      Society: society,
      Other: other,
      All: clients.length,
      Active: activeCount,
      Inactive: clients.length - activeCount,
    };
  }, [clients, settings, businessSummaryByClientId]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter((c) => {
      const bizSummary = businessSummaryByClientId.get(c.id);
      if (activeTab === 'Corporate' && c.category !== 'Corporate') return false;
      if (activeTab === 'Individual' && c.category !== 'Individual') return false;
      if (activeTab === 'IndividualBusiness') {
        if (nonCorporateScope === 'individual' && c.category !== 'Individual') return false;
        if (nonCorporateScope === 'non-corporate' && c.category === 'Corporate') return false;
      }
      if (activeTab === 'Partnership' && c.category !== 'Partnership') return false;
      if (activeTab === 'Society' && !isSocietyCategory(c.category)) return false;
      if (activeTab === 'Other' && c.category !== 'Other') return false;
      if (groupFilter && c.groupId !== groupFilter) return false;
      if (categoryFilter) {
        if (categoryFilter === '__NON_CORPORATE__') {
          if (c.category === 'Corporate') return false;
        } else if (categoryFilter === 'Society') {
          if (!isSocietyCategory(c.category)) return false;
        } else if (c.category !== categoryFilter) {
          return false;
        }
      }
      if (businessSourceFilter === 'with-business' && !bizSummary?.hasBusiness) return false;
      if (businessSourceFilter === 'non-business' && bizSummary?.hasBusiness) return false;
      if (fyeFilter && extractFyeMonth(c.fye) !== extractFyeMonth(fyeFilter)) return false;
      if (statusFilter && !matchesClientStatusFilterValue(c.clientStatus, statusFilter)) {
        return false;
      }
      if (taxPaymentServiceFilter) {
        const currentFlag = c.taxPaymentService === 'Yes' ? 'Yes' : 'No';
        if (currentFlag !== taxPaymentServiceFilter) return false;
      }

      if (q) {
        const haystack = [
          c.clientId,
          c.clientName,
          c.companyNo,
          c.tin,
          c.eNumber,
          c.firstYA || c.firstYa,
          c.taxPic,
          c.accountPic || c.account,
          c.smeStatus,
          c.taxCancellationRemarks,
          c.phone,
          c.secondaryPhone,
          c.email,
          c.ccEmail,
          c.contactPerson,
          c.businessType,
          c.businessStatus,
          bizSummary?.businessName,
          bizSummary?.businessNatureSource,
          bizSummary?.businessSsmNo,
          bizSummary?.businessENumber,
          bizSummary?.businessStatus,
          bizSummary?.fyeYa,
          getClientIncomeTypeDisplayText(c),
          ...getClientBusinessSearchTerms(c),
          ...getClientActivities(c),
          ...getClientMsicCodes(c),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    clients,
    businessSummaryByClientId,
    activeTab,
    nonCorporateScope,
    search,
    groupFilter,
    categoryFilter,
    businessSourceFilter,
    fyeFilter,
    statusFilter,
    taxPaymentServiceFilter,
  ]);

  const clientValueGetters = useMemo(
    () => ({
      clientId: (c: ClientRecord) => c.clientId,
      clientName: (c: ClientRecord) => c.clientName,
      category: (c: ClientRecord) => c.category,
      incomeTypes: (c: ClientRecord) => getClientIncomeTypeDisplayText(c),
      businessName: (c: ClientRecord) => businessSummaryByClientId.get(c.id)?.businessName || '',
      businessNatureSource: (c: ClientRecord) =>
        businessSummaryByClientId.get(c.id)?.businessNatureSource || '',
      businessSsmNo: (c: ClientRecord) => businessSummaryByClientId.get(c.id)?.businessSsmNo || '',
      businessStatus: (c: ClientRecord) =>
        businessSummaryByClientId.get(c.id)?.businessStatus || '',
      fyeYa: (c: ClientRecord) => businessSummaryByClientId.get(c.id)?.fyeYa || '',
      groupId: (c: ClientRecord) => c.groupId,
      fye: (c: ClientRecord) => formatFyeTwoDigit(c.fye),
      firstYA: (c: ClientRecord) => c.firstYA || c.firstYa || '',
      taxPic: (c: ClientRecord) => c.taxPic,
      accountPic: (c: ClientRecord) => (c.accountPic || c.account || '').trim(),
      clientStatus: (c: ClientRecord) => c.clientStatus,
      smeStatus: (c: ClientRecord) => (c.smeStatus || '').trim(),
      taxPaymentService: (c: ClientRecord) => (c.taxPaymentService === 'Yes' ? 'Yes' : 'No'),
      taxAgent: (c: ClientRecord) => c.taxAgent,
      companyNo: (c: ClientRecord) =>
        businessSummaryByClientId.get(c.id)?.icOrRegNo || c.companyNo || '',
      tin: (c: ClientRecord) => c.tin,
      eNumber: (c: ClientRecord) =>
        businessSummaryByClientId.get(c.id)?.businessENumber || c.eNumber || '',
      myTaxAppointment: (c: ClientRecord) => c.myTaxAppointment,
      dateOfIncorporation: (c: ClientRecord) => c.dateOfIncorporation,
      dateOfCommencementBusiness: (c: ClientRecord) => c.dateOfCommencementBusiness,
      lastAgmDate: (c: ClientRecord) => c.lastAgmDate || '',
      cNumberCancellationDate: (c: ClientRecord) =>
        c.cNumberCancellationDate ? formatDateDDMMYYYY(c.cNumberCancellationDate) : '',
      eNumberCancellationDate: (c: ClientRecord) =>
        c.eNumberCancellationDate ? formatDateDDMMYYYY(c.eNumberCancellationDate) : '',
      companySecretary: (c: ClientRecord) => c.companySecretary,
      principalActivity: (c: ClientRecord) => getClientActivities(c).join(' | '),
      msicCode: (c: ClientRecord) => getClientMsicCodes(c).join(', '),
      contactPerson: (c: ClientRecord) => (c.contactPerson || '').trim(),
      phone: (c: ClientRecord) => getClientContactDisplay(c),
      secondaryPhone: (c: ClientRecord) => (c.secondaryPhone || '').trim(),
      email: (c: ClientRecord) => (c.email || '').trim(),
      ccEmail: (c: ClientRecord) => (c.ccEmail || '').trim(),
      registeredAddress: (c: ClientRecord) => (c.registeredAddress || '').trim(),
      correspondenceAddress: (c: ClientRecord) => (c.correspondenceAddress || '').trim(),
      specialRemarks: (c: ClientRecord) => c.specialRemarks,
    }),
    [businessSummaryByClientId]
  );

  const excel = useExcelTableFilters(filteredClients, clientValueGetters);
  const displayedClients = excel.rows;

  const hasActiveFilters = Boolean(
    search ||
      groupFilter ||
      categoryFilter ||
      businessSourceFilter ||
      (isIndivBizPreset && nonCorporateScope !== 'individual') ||
      fyeFilter ||
      statusFilter ||
      taxPaymentServiceFilter ||
      excel.hasActiveColumnFilters
  );

  const handleResetFilters = () => {
    setSearch('');
    setGroupFilter('');
    setCategoryFilter('');
    setBusinessSourceFilter('');
    setNonCorporateScope('individual');
    setFyeFilter('');
    setStatusFilter('');
    setTaxPaymentServiceFilter('');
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
    if (groupFilter) {
      chips.push({
        id: 'group',
        label: `Group: ${groupFilter}`,
        onClear: () => setGroupFilter(''),
      });
    }
    if (categoryFilter) {
      chips.push({
        id: 'category',
        label: `Category: ${
          categoryFilter === '__NON_CORPORATE__' ? 'All Non-Corporate' : categoryFilter
        }`,
        onClear: () => setCategoryFilter(''),
      });
    }
    if (businessSourceFilter) {
      chips.push({
        id: 'businessSource',
        label: `Business Source: ${
          businessSourceFilter === 'with-business'
            ? 'With Business (Form B)'
            : 'Non-Business (Form BE)'
        }`,
        onClear: () => setBusinessSourceFilter(''),
      });
    }
    if (isIndivBizPreset && nonCorporateScope === 'non-corporate') {
      chips.push({
        id: 'nonCorporateScope',
        label: 'Scope: All Non-Corporate',
        onClear: () => setNonCorporateScope('individual'),
      });
    }
    if (fyeFilter) {
      chips.push({
        id: 'fye',
        label: `FYE: ${fyeFilter}`,
        onClear: () => setFyeFilter(''),
      });
    }
    if (statusFilter) {
      chips.push({
        id: 'status',
        label: `Status: ${
          statusFilter === ACTIVE_COMPLIANCE_STATUS_FILTER
            ? 'Active & Re-appoint'
            : statusFilter
        }`,
        onClear: () => setStatusFilter(''),
      });
    }
    if (taxPaymentServiceFilter) {
      chips.push({
        id: 'taxPaymentService',
        label: `Tax Payment Service: ${taxPaymentServiceFilter}`,
        onClear: () => setTaxPaymentServiceFilter(''),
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
    groupFilter,
    categoryFilter,
    businessSourceFilter,
    isIndivBizPreset,
    nonCorporateScope,
    fyeFilter,
    statusFilter,
    taxPaymentServiceFilter,
    excel.columnFilters,
    excel.setColumnFilter,
    excel.sortState,
    excel.setColumnSort,
    orderedColumns,
  ]);

  const activeExportCols = activeColumns;

  const buildExportRows = () =>
    displayedClients.map((c) => {
      const isCorp = c.category === 'Corporate';
      const bizSummary = businessSummaryByClientId.get(c.id);
      return {
        clientId: c.clientId,
        clientName: c.clientName,
        category: c.category,
        incomeTypes: getClientIncomeTypeDisplayText(c),
        businessName: bizSummary?.businessName || '',
        businessNatureSource: bizSummary?.businessNatureSource || '',
        businessSsmNo: bizSummary?.businessSsmNo || '',
        businessStatus: bizSummary?.businessStatus || '',
        fyeYa: bizSummary?.fyeYa || '',
        _businessHistoryCount: Array.isArray(c.businessHistory) ? c.businessHistory.length : 0,
        groupId: c.groupId,
        fye: isCorp ? formatFyeTwoDigit(c.fye) : '',
        firstYA: isCorp ? (c.firstYA || c.firstYa || '') : '',
        taxPic: c.taxPic,
        accountPic: (c.accountPic || c.account || '').trim(),
        clientStatus: c.clientStatus,
        smeStatus: isCorp ? (c.smeStatus || '').trim() : '',
        taxPaymentService: c.taxPaymentService === 'Yes' ? 'Yes' : 'No',
        taxAgent: c.taxAgent,
        companyNo: bizSummary?.icOrRegNo || c.companyNo || '',
        tin: c.tin,
        eNumber: bizSummary?.businessENumber || c.eNumber || '',
        myTaxAppointment: c.myTaxAppointment,
        dateOfIncorporation: isCorp ? c.dateOfIncorporation : '',
        dateOfCommencementBusiness: isCorp ? c.dateOfCommencementBusiness : '',
        lastAgmDate: c.lastAgmDate || '',
        cNumberCancellationDate: c.cNumberCancellationDate
          ? formatDateDDMMYYYY(c.cNumberCancellationDate)
          : '',
        eNumberCancellationDate: c.eNumberCancellationDate
          ? formatDateDDMMYYYY(c.eNumberCancellationDate)
          : '',
        companySecretary: isCorp ? c.companySecretary : '',
        principalActivity: isCorp ? getClientActivities(c).join(' | ') : '',
        msicCode: isCorp ? getClientMsicCodes(c).join(', ') : '',
        contactPerson: (c.contactPerson || '').trim(),
        phone: (c.phone || '').trim(),
        secondaryPhone: (c.secondaryPhone || '').trim(),
        email: (c.email || '').trim(),
        ccEmail: (c.ccEmail || '').trim(),
        registeredAddress: (c.registeredAddress || '').trim(),
        correspondenceAddress: (c.correspondenceAddress || '').trim(),
        specialRemarks: c.specialRemarks,
      };
    });

  const getIndividualBusinessExportTargets = (): ClientRecord[] => {
    if (activeTab === 'Individual' || activeTab === 'IndividualBusiness') {
      return displayedClients;
    }
    const nonCorpDisplayed = displayedClients.filter((c) => c.category !== 'Corporate');
    if (nonCorpDisplayed.length > 0) return nonCorpDisplayed;
    return clients.filter((c) => c.category === 'Individual');
  };

  const handleToggleTaxPaymentService = async (c: ClientRecord) => {
    if (isClientMasterReadOnly || togglingPaymentId) return;
    const nextValue: 'Yes' | 'No' = c.taxPaymentService === 'Yes' ? 'No' : 'Yes';
    setTogglingPaymentId(c.id);
    try {
      const { id, createdBy: _cb, updatedBy: _ub, createdAt: _ca, updatedAt: _ua, ...rest } = c;
      await saveClient({ ...rest, taxPaymentService: nextValue }, id);
      showToast(
        `${c.clientName}: Tax Payment Service set to ${
          nextValue === 'Yes' ? 'Yes (Firm Handles)' : 'No (Self-Pays)'
        }.`,
        'success',
        2600
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to update Tax Payment Service.',
        'error',
        3500
      );
    } finally {
      setTogglingPaymentId(null);
    }
  };

  const handleConfirmInactivate = async () => {
    if (isClientMasterReadOnly || !hasFullOperationalAccess || !inactivatingClient) return;
    setActionBusy(true);
    try {
      await inactivateClient(inactivatingClient.id, resignDate);
      setInactivatingClient(null);
      setModalOpen(false);
    } finally {
      setActionBusy(false);
    }
  };

  const handleReactivate = async (c: ClientRecord) => {
    if (isClientMasterReadOnly || !hasFullOperationalAccess) return;
    setActionBusy(true);
    try {
      await reactivateClient(c.id);
      setModalOpen(false);
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (isClientMasterReadOnly || !hasFullOperationalAccess || !deletingClient) return;
    setActionBusy(true);
    try {
      await deleteClient(deletingClient.id);
      setDeletingClient(null);
    } finally {
      setActionBusy(false);
    }
  };

  const defaultModalCategory: ClientCategory =
    activeTab === 'Individual' || activeTab === 'IndividualBusiness'
      ? 'Individual'
      : activeTab === 'Partnership'
      ? 'Partnership'
      : activeTab === 'Society'
      ? 'Society'
      : activeTab === 'Other'
      ? 'Other'
      : 'Corporate';

  const isIndividualExportMode =
    activeTab === 'Individual' || activeTab === 'IndividualBusiness';

  const handleExportCurrentExcel = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (isIndividualExportMode) {
      exportIndividualClientsWithBusinessExcel(
        displayedClients,
        jobs,
        `TPMS_Individual_Clients_Business_Info_${today}.xlsx`
      );
      return;
    }
    exportToExcel(
      `TPMS_Client_Master_${activeTab}_${today}.xlsx`,
      `Clients_${activeTab}`,
      withClientMasterSection6Columns(activeExportCols),
      buildExportRows()
    );
  };

  const handleExportCurrentCsv = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (isIndividualExportMode) {
      exportIndividualClientsWithBusinessCsv(
        displayedClients,
        jobs,
        `TPMS_Individual_Clients_Business_Info_${today}.csv`
      );
      return;
    }
    exportToCsv(
      `TPMS_Client_Master_${activeTab}_${today}.csv`,
      withClientMasterSection6Columns(activeExportCols),
      buildExportRows()
    );
  };

  const handlePrintCurrent = (savePdf: boolean) => {
    if (isIndividualExportMode) {
      const printRows = buildIndividualBusinessRows(displayedClients, jobs, '—');
      printRegisterHtml(
        activeTab === 'IndividualBusiness' && nonCorporateScope === 'non-corporate'
          ? 'Non-Corporate Client List with Business Info'
          : 'Individual Client List with Business Info',
        `Filtered register with business info — ${displayedClients.length} records`,
        INDIVIDUAL_BUSINESS_EXPORT_COLUMNS,
        printRows,
        savePdf
      );
      return;
    }
    printRegisterHtml(
      `Client Master (${activeTab})`,
      `Filtered client register — ${displayedClients.length} records`,
      activeExportCols,
      buildExportRows(),
      savePdf
    );
  };

  return (
    <div className="space-y-4">
      {/* Module Header + Tabs */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display font-bold text-lg text-slate-900">Client Master</h2>
          <p className="text-xs text-slate-500">
            Central Malaysian corporate, individual, partnership, society, and group tax client register ·{' '}
            <span className="font-mono font-medium text-emerald-700">{tabCounts.Active} Active</span>{' '}
            ·{' '}
            <span className="font-mono text-slate-500">{tabCounts.Inactive} Inactive</span>
          </p>
        </div>

        {/* Category Tabs + Individual Business Info Preset */}
        <div className="flex flex-wrap items-center gap-2 no-print">
          <div className="inline-flex flex-wrap p-1 bg-slate-200/70 rounded-lg">
            {(
              [
                { id: 'Corporate', label: 'Corporate', count: tabCounts.Corporate },
                { id: 'Individual', label: 'Individual', count: tabCounts.Individual },
                { id: 'Partnership', label: 'Partnership', count: tabCounts.Partnership },
                { id: 'Society', label: 'Society', count: tabCounts.Society },
                { id: 'Other', label: 'Other', count: tabCounts.Other },
                { id: 'All', label: 'All Clients', count: tabCounts.All },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  activeTab === t.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}{' '}
                <span className="ml-1 font-mono text-[11px] text-slate-400">({t.count})</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              if (activeTab === 'IndividualBusiness') {
                setActiveTab('Individual');
              } else {
                setActiveTab('IndividualBusiness');
                setCategoryFilter('');
              }
            }}
            title="View Individual & non-corporate clients with Business / Trade Name, Nature / Source, SSM No., FYE / YA, and export to Excel or CSV"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
              activeTab === 'IndividualBusiness'
                ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                : 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5 shrink-0" />
            Individual + Business
            <span
              className={`font-mono text-[11px] ${
                activeTab === 'IndividualBusiness' ? 'text-teal-100' : 'text-teal-600'
              }`}
            >
              ({tabCounts.IndividualWithBusiness}/{tabCounts.Individual})
            </span>
          </button>
        </div>
      </div>

      {/* Standardized Toolbar */}
      <RegisterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={
          isIndividualExportMode
            ? 'Search Client ID, Name, IC/SSM No., TIN, Business Name, or PIC...'
            : 'Search Client ID, Name, IC/Company/SSM No., TIN, Business Name, PIC...'
        }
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
        recordCount={displayedClients.length}
        totalCount={clients.length}
        onExportExcel={handleExportCurrentExcel}
        onExportCsv={handleExportCurrentCsv}
        onPrint={() => handlePrintCurrent(false)}
        onSavePdf={() => handlePrintCurrent(true)}
        exportMenuItems={[
          {
            key: 'excel',
            label: isIndividualExportMode
              ? 'Export Individual + Business (.xlsx)'
              : 'Export Excel (.xlsx)',
            icon: <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />,
            onClick: handleExportCurrentExcel,
          },
          {
            key: 'csv',
            label: isIndividualExportMode
              ? 'Export Individual + Business (.csv)'
              : 'Export CSV (.csv)',
            icon: <FileText className="w-3.5 h-3.5 text-sky-700 shrink-0" />,
            onClick: handleExportCurrentCsv,
          },
          ...(!isIndividualExportMode
            ? [
                {
                  key: 'indiv-biz-excel',
                  label: 'Individual + Business Info (.xlsx)',
                  icon: <Briefcase className="w-3.5 h-3.5 text-teal-700 shrink-0" />,
                  onClick: () =>
                    exportIndividualClientsWithBusinessExcel(
                      getIndividualBusinessExportTargets(),
                      jobs
                    ),
                },
                {
                  key: 'indiv-biz-csv',
                  label: 'Individual + Business Info (.csv)',
                  icon: <Briefcase className="w-3.5 h-3.5 text-indigo-700 shrink-0" />,
                  onClick: () =>
                    exportIndividualClientsWithBusinessCsv(
                      getIndividualBusinessExportTargets(),
                      jobs
                    ),
                },
              ]
            : []),
          {
            key: 'print',
            label: 'Print Register',
            icon: <Printer className="w-3.5 h-3.5 text-slate-600 shrink-0" />,
            onClick: () => handlePrintCurrent(false),
          },
          {
            key: 'pdf',
            label: 'Save as PDF',
            icon: <FileText className="w-3.5 h-3.5 text-rose-700 shrink-0" />,
            onClick: () => handlePrintCurrent(true),
          },
        ]}
        filters={
          <>
            {isIndivBizPreset && (
              <select
                value={nonCorporateScope}
                onChange={(e) =>
                  setNonCorporateScope(e.target.value as 'individual' | 'non-corporate')
                }
                className="px-2.5 py-1.5 text-xs bg-teal-50 border border-teal-200 rounded-md text-teal-900 font-medium"
                title="Choose Individual taxpayers only or all non-corporate entities"
              >
                <option value="individual">Scope: Individual Only</option>
                <option value="non-corporate">Scope: All Non-Corporate</option>
              </select>
            )}

            {(isIndividualExportMode || activeTab === 'All' || activeTab === 'Other') && (
              <select
                value={businessSourceFilter}
                onChange={(e) =>
                  setBusinessSourceFilter(e.target.value as '' | 'with-business' | 'non-business')
                }
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
                title="Filter by presence of business / trade registration or Form B source"
              >
                <option value="">All Business Sources</option>
                <option value="with-business">With Business (Form B / Trade)</option>
                <option value="non-business">Non-Business (Form BE Only)</option>
              </select>
            )}

            {!isIndivBizPreset && (
              <select
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Group IDs</option>
                {groupIds.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            )}

            {!isIndivBizPreset && (
              <select
                value={categoryFilter}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setCategoryFilter(nextCat);
                  if (
                    nextCat &&
                    (nextCat === '__NON_CORPORATE__' ||
                      (activeTab === 'Corporate' && nextCat !== 'Corporate') ||
                      (activeTab === 'Individual' && nextCat !== 'Individual') ||
                      (activeTab === 'Partnership' && nextCat !== 'Partnership') ||
                      (activeTab === 'Society' && !isSocietyCategory(nextCat)) ||
                      (activeTab === 'Other' && nextCat !== 'Other'))
                  ) {
                    setActiveTab('All');
                  }
                }}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Categories</option>
                <option value="__NON_CORPORATE__">All Non-Corporate</option>
                <option value="Corporate">Corporate</option>
                <option value="Individual">Individual</option>
                <option value="Partnership">Partnership</option>
                <option value="Society">Society</option>
                <option value="Other">Other</option>
              </select>
            )}

            <select
              value={fyeFilter}
              onChange={(e) => setFyeFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 font-mono"
            >
              <option value="">All FYE (01–12)</option>
              {FYE_MONTHS.map((m) => (
                <option key={m} value={m}>
                  FYE {m}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Client Statuses</option>
              <option value={ACTIVE_COMPLIANCE_STATUS_FILTER}>
                Active Clients (Active &amp; Re-appoint)
              </option>
              {statusOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={taxPaymentServiceFilter}
              onChange={(e) => setTaxPaymentServiceFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
              title="Filter by Tax Payment Service engagement"
            >
              <option value="">All Tax Payment Service</option>
              <option value="Yes">Yes — Firm Handles Payment</option>
              <option value="No">No — Client Self-Pays</option>
            </select>
          </>
        }
        primaryAction={
          !isClientMasterReadOnly ? (
            <div className="flex items-center gap-2 shrink-0">
              {hasFullOperationalAccess && (
                <button
                  type="button"
                  onClick={() => {
                    setReassignInitialFromPic(undefined);
                    setReassignModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md transition-colors whitespace-nowrap shrink-0"
                  title="Batch reassign client portfolio from one Tax PIC to another"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  Reassign PIC
                </button>
              )}
              <button
                type="button"
                onClick={() => openClientModal(null, 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Client
              </button>
            </div>
          ) : undefined
        }
      />

      <ActiveFilterChipsBar chips={activeFilterChips} onClearAll={handleResetFilters} />

      {/* High-Density Sticky Header Table */}
      <div className="max-h-[calc(100vh-64px)] overflow-auto relative bg-white border border-slate-200 rounded-lg">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-20 bg-slate-50 shadow-sm border-b border-slate-200 text-slate-700">
            <tr ref={headerRowRef}>
              {activeExportCols.map((col) => {
                const stickyTh = getHeaderStickyProps(col.key);
                return (
                  <th
                    key={col.key}
                    data-pinned-col={stickyTh['data-pinned-col']}
                    style={stickyTh.style}
                    className={`px-3 py-2 text-left text-xs font-semibold whitespace-nowrap border-b border-slate-200 ${
                      CLIENT_COL_WIDTHS[col.key] || 'min-w-[120px]'
                    } ${stickyTh.className}`}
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
                    />
                  </th>
                );
              })}
              <th className="sticky top-0 z-20 bg-slate-50 px-3 py-2 text-right text-xs font-semibold whitespace-nowrap border-b border-slate-200 min-w-[155px] no-print">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={activeExportCols.length + 1} className="px-3 py-2.5">
                      <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : displayedClients.length === 0 ? (
                <tr>
                  <td colSpan={activeExportCols.length + 1} className="px-6 py-12 text-center">
                    <Building2 className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs font-semibold text-slate-700">No clients found</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {clients.length === 0
                        ? 'Add your first Malaysian tax client to start managing LHDN compliance.'
                        : 'Try clearing or adjusting your active filters.'}
                    </p>
                    {!isClientMasterReadOnly && clients.length === 0 && (
                      <button
                        type="button"
                        onClick={() => openClientModal(null, 1)}
                        className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add First Client
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                displayedClients.map((c) => {
                  const isInactive = isClientInactive(c.clientStatus, settings);
                  const nameHighlightColor = getClientNameHighlightColor(c.clientStatus, settings);
                  const nameHighlightClass = getClientNameHighlightClass(nameHighlightColor);
                  const attentionHint = getClientStatusAttentionHint(c.clientStatus, settings);
                  return (
                    <tr
                      key={c.id}
                      className={`group transition-colors ${
                        nameHighlightColor === 'red'
                          ? 'hover:bg-rose-50/30'
                          : nameHighlightColor === 'amber'
                          ? 'hover:bg-amber-50/40'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      {activeExportCols.map((col) => {
                        const key = col.key;
                        const stickyTd = getCellStickyProps(key);
                        const colWidth = CLIENT_COL_WIDTHS[key] || 'min-w-[120px]';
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
                          case 'clientId':
                            return wrapTd(
                              'px-3 py-2 font-mono font-medium text-slate-900 whitespace-nowrap',
                              <button
                                type="button"
                                onClick={() => openClientModal(c, 1)}
                                className="text-left font-mono font-medium hover:text-teal-700 hover:underline cursor-pointer"
                              >
                                {c.clientId}
                              </button>
                            );
                          case 'clientName': {
                            const contactPhones = getClientContactDisplay(c);
                            const contactEmail = (c.email || '').trim();
                            const hasContactInfo = Boolean(contactPhones || contactEmail);
                            const contactPreview = [
                              (c.contactPerson || '').trim(),
                              contactPhones,
                              contactEmail,
                            ]
                              .filter(Boolean)
                              .join(' · ');
                            const baseContactTooltip = contactPreview
                              ? `${contactPreview} — View Contact & Other Info (Read-Only)`
                              : 'View Contact & Other Info (Read-Only)';
                            const contactTooltip = attentionHint
                              ? `${baseContactTooltip} | ${attentionHint}`
                              : baseContactTooltip;
                            const clientNameTitle = attentionHint
                              ? `${c.clientName} — ${attentionHint}`
                              : `${c.clientName} — Click to open Client Profile`;
                            return wrapTd(
                              'px-3 py-2 font-medium',
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => openClientModal(c, 1)}
                                  title={clientNameTitle}
                                  className={`text-left font-medium hover:underline cursor-pointer min-w-0 ${nameHighlightClass}`}
                                >
                                  {c.clientName}
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openClientModal(c, 6, true);
                                  }}
                                  title={contactTooltip}
                                  aria-label={`View Contact & Other Info for ${c.clientName}`}
                                  className={`shrink-0 p-1 rounded transition-colors cursor-pointer no-print ${
                                    hasContactInfo
                                      ? 'text-teal-600 bg-teal-50/70 hover:bg-teal-100 hover:text-teal-800'
                                      : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  <Phone className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          }
                          case 'category':
                            return wrapTd(
                              'px-3 py-2 text-slate-600 whitespace-nowrap',
                              c.category
                            );
                          case 'incomeTypes': {
                            const badges = getIndividualIncomeTypeBadges(c);
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              badges.length > 0 ? (
                                <div className="inline-flex flex-wrap items-center gap-1">
                                  {badges.map((badge) => (
                                    <span
                                      key={badge.key}
                                      title={badge.fullLabel}
                                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${badge.pillClasses}`}
                                    >
                                      {badge.label}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              ),
                              badges.length > 0
                                ? badges.map((b) => b.fullLabel).join(' · ')
                                : undefined
                            );
                          }
                          case 'businessName': {
                            const biz = businessSummaryByClientId.get(c.id);
                            const nameText = biz?.businessName || '';
                            return wrapTd(
                              'px-3 py-2 text-slate-800 whitespace-nowrap',
                              nameText ? (
                                <div className="inline-flex items-center gap-1.5 max-w-[230px]">
                                  <span className="truncate font-medium">{nameText}</span>
                                  {biz && biz.businessCount > 1 && (
                                    <span className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold leading-none">
                                      {biz.businessCount}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              ),
                              nameText || undefined
                            );
                          }
                          case 'businessNatureSource': {
                            const biz = businessSummaryByClientId.get(c.id);
                            const sourceText = biz?.businessNatureSource || '';
                            const isBiz = Boolean(biz?.hasActiveBusiness || biz?.hasBusiness);
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              sourceText ? (
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${
                                    isBiz
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-sky-50 text-sky-800 border-sky-200'
                                  }`}
                                >
                                  {sourceText}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              ),
                              sourceText || undefined
                            );
                          }
                          case 'businessSsmNo': {
                            const ssmVal = businessSummaryByClientId.get(c.id)?.businessSsmNo || '';
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              ssmVal || '—',
                              ssmVal || undefined
                            );
                          }
                          case 'businessStatus': {
                            const bizSt = businessSummaryByClientId.get(c.id)?.businessStatus || '';
                            return wrapTd(
                              'px-3 py-2 text-slate-700 whitespace-nowrap',
                              bizSt || <span className="text-slate-400">—</span>
                            );
                          }
                          case 'fyeYa': {
                            const fyeYaVal = businessSummaryByClientId.get(c.id)?.fyeYa || '';
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              fyeYaVal || '—'
                            );
                          }
                          case 'groupId':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-600 whitespace-nowrap',
                              c.groupId || '—'
                            );
                          case 'fye':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              formatFyeTwoDigit(c.fye) || '—'
                            );
                          case 'firstYA':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              c.firstYA || c.firstYa || '—'
                            );
                          case 'taxPic':
                            return wrapTd(
                              'px-3 py-2 text-slate-700 whitespace-nowrap',
                              c.taxPic || '—'
                            );
                          case 'accountPic':
                            return wrapTd(
                              'px-3 py-2 text-slate-700 whitespace-nowrap',
                              (c.accountPic || c.account || '').trim() || '—'
                            );
                          case 'clientStatus':
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              <StatusPill group="CLIENT_STATUS" value={c.clientStatus} />
                            );
                          case 'smeStatus':
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              c.smeStatus ? (
                                <StatusPill group="SME_STATUS" value={c.smeStatus} />
                              ) : (
                                <span className="text-slate-400">—</span>
                              )
                            );
                          case 'taxPaymentService': {
                            const engaged = c.taxPaymentService === 'Yes';
                            const busy = togglingPaymentId === c.id;
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              !isClientMasterReadOnly ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleToggleTaxPaymentService(c);
                                  }}
                                  title={
                                    engaged
                                      ? 'Firm handles tax payment tracking — click to switch to Client Self-Pays'
                                      : 'Client self-pays — click to enable Firm Tax Payment Service'
                                  }
                                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                                    engaged
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      engaged ? 'bg-emerald-600' : 'bg-slate-400'
                                    }`}
                                  />
                                  {busy ? 'Saving...' : engaged ? 'Yes — Firm Handles' : 'No — Self-Pays'}
                                </button>
                              ) : (
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                                    engaged
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : 'bg-slate-50 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  {engaged ? 'Yes — Firm Handles' : 'No — Self-Pays'}
                                </span>
                              )
                            );
                          }
                          case 'taxAgent':
                            return wrapTd(
                              'px-3 py-2 text-slate-600 whitespace-nowrap',
                              c.taxAgent || '—'
                            );
                          case 'companyNo': {
                            const icVal =
                              businessSummaryByClientId.get(c.id)?.icOrRegNo || c.companyNo || '';
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-600 whitespace-nowrap',
                              icVal || '—'
                            );
                          }
                          case 'tin':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              c.tin || '—'
                            );
                          case 'eNumber': {
                            const eVal =
                              businessSummaryByClientId.get(c.id)?.businessENumber ||
                              c.eNumber ||
                              '';
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-600 whitespace-nowrap',
                              eVal || '—'
                            );
                          }
                          case 'myTaxAppointment':
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              <StatusPill group="MYTAX_APPOINTMENT" value={c.myTaxAppointment} />
                            );
                          case 'dateOfIncorporation':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-600 whitespace-nowrap',
                              c.dateOfIncorporation || '—'
                            );
                          case 'dateOfCommencementBusiness':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-600 whitespace-nowrap',
                              c.dateOfCommencementBusiness || '—'
                            );
                          case 'lastAgmDate':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-600 whitespace-nowrap',
                              c.lastAgmDate || '—'
                            );
                          case 'cNumberCancellationDate':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              c.cNumberCancellationDate
                                ? formatDateDDMMYYYY(c.cNumberCancellationDate)
                                : '—',
                              c.taxCancellationRemarks || undefined
                            );
                          case 'eNumberCancellationDate':
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              c.eNumberCancellationDate
                                ? formatDateDDMMYYYY(c.eNumberCancellationDate)
                                : '—',
                              c.taxCancellationRemarks || undefined
                            );
                          case 'companySecretary':
                            return wrapTd(
                              'px-3 py-2 text-slate-600 whitespace-nowrap',
                              c.companySecretary || '—'
                            );
                          case 'principalActivity': {
                            const activities = getClientActivities(c);
                            const primaryAct = activities[0] || '';
                            const extraCount = Math.max(0, activities.length - 1);
                            return wrapTd(
                              'px-3 py-2 text-slate-700 whitespace-nowrap',
                              primaryAct ? (
                                <div className="inline-flex items-center gap-1.5 max-w-[230px]">
                                  <span className="truncate">{primaryAct}</span>
                                  {extraCount > 0 && (
                                    <span className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-semibold leading-none">
                                      +{extraCount}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                '—'
                              ),
                              activities.length > 0 ? activities.join('\n') : undefined
                            );
                          }
                          case 'msicCode': {
                            const codes = getClientMsicCodes(c);
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              codes.length > 0 ? codes.join(', ') : '—'
                            );
                          }
                          case 'contactPerson': {
                            const cp = (c.contactPerson || '').trim();
                            return wrapTd(
                              'px-3 py-2 text-slate-700 whitespace-nowrap',
                              cp || '—',
                              cp || undefined
                            );
                          }
                          case 'phone': {
                            const contactText = getClientContactDisplay(c);
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              contactText || '—'
                            );
                          }
                          case 'secondaryPhone': {
                            const secPhone = (c.secondaryPhone || '').trim();
                            return wrapTd(
                              'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                              secPhone || '—'
                            );
                          }
                          case 'email': {
                            const emailVal = (c.email || '').trim();
                            return wrapTd(
                              'px-3 py-2 text-slate-700 whitespace-nowrap',
                              emailVal || '—',
                              emailVal || undefined
                            );
                          }
                          case 'ccEmail': {
                            const ccVal = (c.ccEmail || '').trim();
                            return wrapTd(
                              'px-3 py-2 text-slate-700 whitespace-nowrap',
                              ccVal || '—',
                              ccVal || undefined
                            );
                          }
                          case 'registeredAddress': {
                            const addr = (c.registeredAddress || '').trim();
                            return wrapTd(
                              'px-3 py-2 text-slate-700 max-w-[240px] truncate',
                              addr || '—',
                              addr || undefined
                            );
                          }
                          case 'correspondenceAddress': {
                            const addr = (c.correspondenceAddress || '').trim();
                            return wrapTd(
                              'px-3 py-2 text-slate-700 max-w-[240px] truncate',
                              addr || '—',
                              addr || undefined
                            );
                          }
                          case 'specialRemarks':
                            return wrapTd(
                              'px-3 py-2 whitespace-nowrap',
                              <RemarksPreviewCell
                                text={c.specialRemarks}
                                recordTitle={c.clientName}
                                recordId={c.clientId}
                                fieldLabel="Special Remarks"
                              />
                            );
                          default:
                            return wrapTd('px-3 py-2 text-slate-600 whitespace-nowrap', '—');
                        }
                      })}
                      <td className="px-3 py-2 text-xs text-right whitespace-nowrap no-print">
                        <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openClientModal(c, 1)}
                            title={isClientMasterReadOnly ? 'View client details' : 'Edit client'}
                            className="font-medium text-teal-700 hover:text-teal-900 hover:underline"
                          >
                            {isClientMasterReadOnly ? 'View' : 'Edit'}
                          </button>

                          {!isClientMasterReadOnly && hasFullOperationalAccess && !isInactive && (
                            <>
                              <span className="text-slate-300">·</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setResignDate(new Date().toISOString().slice(0, 10));
                                  setInactivatingClient(c);
                                }}
                                title="Inactivate (Resigned)"
                                className="font-medium text-amber-700 hover:text-amber-900 hover:underline"
                              >
                                Inactivate
                              </button>
                            </>
                          )}

                          {!isClientMasterReadOnly && hasFullOperationalAccess && isInactive && (
                            <>
                              <span className="text-slate-300">·</span>
                              <button
                                type="button"
                                onClick={() => void handleReactivate(c)}
                                title="Reactivate client"
                                className="font-medium text-emerald-700 hover:text-emerald-900 hover:underline"
                              >
                                Reactivate
                              </button>
                            </>
                          )}

                          {!isClientMasterReadOnly && hasFullOperationalAccess && (
                            <>
                              <span className="text-slate-300">·</span>
                              <button
                                type="button"
                                onClick={() => setDeletingClient(c)}
                                title="Delete client permanently"
                                className="font-medium text-rose-600 hover:text-rose-800 hover:underline"
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Client Modal */}
      <ClientModal
        open={modalOpen}
        client={editingClient}
        defaultCategory={defaultModalCategory}
        initialSection={modalInitialSection}
        readOnly={modalReadOnly || isClientMasterReadOnly}
        onClose={() => {
          setModalOpen(false);
          setModalInitialSection(1);
          setModalReadOnly(false);
        }}
        onRequestInactivate={(c) => {
          setResignDate(new Date().toISOString().slice(0, 10));
          setInactivatingClient(c);
        }}
        onRequestReactivate={(c) => void handleReactivate(c)}
      />

      {/* Batch Portfolio Handover (Reassign PIC) Modal */}
      <BatchReassignPicModal
        open={reassignModalOpen}
        initialFromPic={reassignInitialFromPic}
        onClose={() => {
          setReassignModalOpen(false);
          setReassignInitialFromPic(undefined);
        }}
      />

      {/* Inactivate Confirmation Modal */}
      {inactivatingClient && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 no-print">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setInactivatingClient(null)}
          />
          <div className="relative z-10 max-w-md w-full bg-white border border-slate-200 rounded-xl p-5 shadow-xl space-y-4">
            <div>
              <h3 className="font-display font-bold text-sm text-slate-900">
                Inactivate Client (Mark as RESIGNED)
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                Set <span className="font-semibold">{inactivatingClient.clientName}</span> (
                <span className="font-mono">{inactivatingClient.clientId}</span>) status to{' '}
                <span className="font-semibold text-rose-700">Resigned</span> and record the
                resignation date.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Date of Resigned *
              </label>
              <input
                type="date"
                required
                value={resignDate}
                onChange={(e) => setResignDate(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-md focus:outline-none focus:border-teal-700"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInactivatingClient(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy || !resignDate}
                onClick={() => void handleConfirmInactivate()}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md disabled:opacity-50"
              >
                {actionBusy ? 'Updating...' : 'Confirm Inactivate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Delete Confirmation Modal */}
      {deletingClient && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 no-print">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setDeletingClient(null)} />
          <div className="relative z-10 max-w-md w-full bg-white border border-slate-200 rounded-xl p-5 shadow-xl space-y-4">
            <div>
              <h3 className="font-display font-bold text-sm text-slate-900">Delete Client Record</h3>
              <p className="mt-1 text-xs text-slate-600">
                Permanently delete{' '}
                <span className="font-semibold">{deletingClient.clientName}</span> (
                <span className="font-mono">{deletingClient.clientId}</span>)? Consider using
                Inactivate instead if you need historical audit trail retention.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingClient(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md disabled:opacity-50"
              >
                {actionBusy ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
