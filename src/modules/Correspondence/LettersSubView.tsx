import React, { useMemo, useState } from 'react';
import {
  FileText,
  Upload,
  Printer,
  Download,
  ExternalLink,
  Check,
  X,
  Pencil,
  Paperclip,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownLeft,
  FileSpreadsheet,
  Layers,
} from 'lucide-react';
import {
  ClientRecord,
  ColumnDef,
  CORRESPONDENCE_ACTION_STATUSES,
  CORRESPONDENCE_LETTER_TYPES,
  CorrespondenceActionStatus,
  CorrespondenceRecord,
  LetterDirection,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { RegisterToolbar } from '../../components/RegisterToolbar';
import { StatusPill } from '../../components/StatusPill';
import { RemarksPreviewCell } from '../../components/RemarksPreviewCell';
import { ExcelColumnFilter } from '../../components/ExcelColumnFilter';
import {
  ActiveFilterChip,
  ActiveFilterChipsBar,
  buildExcelColumnFilterChips,
} from '../../components/ActiveFilterChipsBar';
import { useColumnVisibility, usePinnedColumnOffsets } from '../../hooks/useColumnVisibility';
import { useExcelTableFilters } from '../../hooks/useExcelTableFilters';
import { buildDynamicSelectOptions } from '../../lib/settingsDropdown';
import {
  exportFormalTaxLetterPdf,
  exportToCsv,
  exportToExcel,
  FormalTaxLetterPayload,
  printFormalTaxLetter,
  printRegisterHtml,
} from '../../lib/exportUtils';
import { formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  findClientRecordForRow,
  getClientAttentionHintByLookup,
  getClientNameHighlightClassByLookup,
  isExcludedComplianceClientStatus,
} from '../../lib/jobUtils';
import {
  dataUrlToBlob,
  deleteLetterFileFromVault,
  downloadBlobFile,
  formatFileSize,
  getLetterFileFromVault,
} from '../../lib/letterFileStore';
import { showToast } from '../../lib/toast';
import { ClientModal } from '../ClientMaster/ClientModal';
import { formatClientFyeDisplay, loadFirmLetterheadConfig } from './letterTemplates';
import { GenerateLetterModal } from './GenerateLetterModal';
import { UploadLetterModal } from './UploadLetterModal';
import { BatchGenerateLettersModal } from './BatchGenerateLettersModal';

const LETTERS_COLUMNS: ColumnDef[] = [
  { key: 'correspondenceId', label: 'Ref / ID', defaultVisible: true },
  { key: 'direction', label: 'Direction', defaultVisible: true },
  { key: 'clientName', label: 'Client Name', defaultVisible: true },
  { key: 'letterType', label: 'Letter Type', defaultVisible: true },
  { key: 'letterSubject', label: 'Subject & Document', defaultVisible: true },
  { key: 'dateReceived', label: 'Letter Date', defaultVisible: true },
  { key: 'yaJob', label: 'YA / Linked Job', defaultVisible: true },
  { key: 'pic', label: 'PIC', defaultVisible: true },
  { key: 'actionStatus', label: 'Status', defaultVisible: true },
  { key: 'remarks', label: 'Remarks', defaultVisible: false },
];

const LETTERS_COL_WIDTHS: Record<string, string> = {
  correspondenceId: 'w-[130px] min-w-[130px]',
  direction: 'min-w-[115px]',
  clientName: 'min-w-[220px]',
  letterType: 'min-w-[155px]',
  letterSubject: 'min-w-[280px]',
  dateReceived: 'min-w-[110px]',
  yaJob: 'min-w-[135px]',
  pic: 'min-w-[120px]',
  actionStatus: 'min-w-[130px]',
  remarks: 'min-w-[200px]',
};

const LETTERS_COL_FALLBACK_WIDTHS: Record<string, number> = {
  correspondenceId: 130,
  direction: 115,
  clientName: 220,
  letterType: 155,
  letterSubject: 280,
  dateReceived: 110,
  yaJob: 135,
  pic: 120,
  actionStatus: 130,
  remarks: 200,
};

const CLOSED_STATUSES = new Set<CorrespondenceActionStatus>([
  'Completed',
  'No Action Required',
  'Cancelled',
]);

/**
 * Resolves effective direction for any correspondence record so legacy records
 * without `letterDirection` classify cleanly as Uploaded/Incoming unless they
 * contain generated template/body data.
 */
function resolveLetterDirection(r: CorrespondenceRecord): LetterDirection {
  if (r.letterDirection === 'Generated' || r.letterDirection === 'Uploaded') {
    return r.letterDirection;
  }
  if (r.letterTemplateKey || r.letterBody) return 'Generated';
  return 'Uploaded';
}

function getActionStatusColor(st: CorrespondenceActionStatus): string {
  switch (st) {
    case 'Completed':
      return '#047857';
    case 'In Progress':
      return '#0369a1';
    case 'Pending':
      return '#d97706';
    case 'No Action Required':
      return '#64748b';
    case 'Cancelled':
      return '#94a3b8';
  }
}

export const LettersSubView: React.FC = () => {
  const { isReadOnly, hasFullOperationalAccess } = useAuth();
  const {
    clients,
    correspondenceRecords,
    settings,
    deleteCorrespondence,
    getSettingsByGroup,
  } = useData();

  const [search, setSearch] = useState('');
  const [letterTypeFilter, setLetterTypeFilter] = useState('');
  const [directionFilter, setDirectionFilter] = useState<'' | LetterDirection>('Generated');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [generateModalOpen, setGenerateModalOpen] = useState(false);
  const [editingGenerated, setEditingGenerated] = useState<CorrespondenceRecord | null>(null);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [editingUploaded, setEditingUploaded] = useState<CorrespondenceRecord | null>(null);
  const [profileClient, setProfileClient] = useState<ClientRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);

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
  } = useColumnVisibility('letters', LETTERS_COLUMNS, ['correspondenceId', 'clientName']);

  const { headerRowRef, getHeaderStickyProps, getCellStickyProps } = usePinnedColumnOffsets(
    pinnedActiveKeys,
    LETTERS_COL_FALLBACK_WIDTHS
  );

  const kpis = useMemo(() => {
    let generated = 0;
    let uploaded = 0;
    let pending = 0;
    for (const r of correspondenceRecords) {
      const dir = resolveLetterDirection(r);
      if (dir === 'Generated') generated += 1;
      else uploaded += 1;
      if (!CLOSED_STATUSES.has(r.actionStatus)) pending += 1;
    }
    return {
      total: correspondenceRecords.length,
      generated,
      uploaded,
      pending,
    };
  }, [correspondenceRecords]);

  const letterTypeOptions = useMemo(
    () =>
      buildDynamicSelectOptions(
        getSettingsByGroup('LETTER_TYPE'),
        CORRESPONDENCE_LETTER_TYPES,
        letterTypeFilter
      ),
    [getSettingsByGroup, letterTypeFilter]
  );

  const filteredLetters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return correspondenceRecords.filter((r) => {
      const dir = resolveLetterDirection(r);
      if (directionFilter && dir !== directionFilter) return false;
      if (letterTypeFilter && r.letterType !== letterTypeFilter) return false;
      if (statusFilter && r.actionStatus !== statusFilter) return false;
      if (dateFrom && (!r.dateReceived || r.dateReceived < dateFrom)) return false;
      if (dateTo && (!r.dateReceived || r.dateReceived > dateTo)) return false;

      if (q) {
        const hay = [
          r.correspondenceId,
          r.clientId,
          r.clientName,
          r.letterReferenceNo,
          r.letterSubject,
          r.letterType,
          r.letterTemplateName,
          r.uploadedFileName,
          r.category,
          r.ya,
          r.jobId,
          r.pic,
          r.remarks,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    correspondenceRecords,
    directionFilter,
    letterTypeFilter,
    statusFilter,
    dateFrom,
    dateTo,
    search,
  ]);

  const valueGetters = useMemo(
    () => ({
      correspondenceId: (r: CorrespondenceRecord) => r.correspondenceId,
      direction: (r: CorrespondenceRecord) => resolveLetterDirection(r),
      clientName: (r: CorrespondenceRecord) => r.clientName,
      letterType: (r: CorrespondenceRecord) => r.letterType,
      letterSubject: (r: CorrespondenceRecord) => r.letterSubject,
      dateReceived: (r: CorrespondenceRecord) => formatDateDDMMYYYY(r.dateReceived),
      yaJob: (r: CorrespondenceRecord) =>
        [r.ya ? `YA ${r.ya}` : '', r.jobId].filter(Boolean).join(' · ') || '—',
      pic: (r: CorrespondenceRecord) => r.pic || '',
      actionStatus: (r: CorrespondenceRecord) => r.actionStatus,
      remarks: (r: CorrespondenceRecord) => r.remarks || '',
    }),
    []
  );

  const excel = useExcelTableFilters(filteredLetters, valueGetters);
  const displayedLetters = excel.rows;

  const hasActiveFilters = Boolean(
    search.trim() ||
      letterTypeFilter ||
      directionFilter ||
      statusFilter ||
      dateFrom ||
      dateTo ||
      excel.hasActiveColumnFilters
  );

  const handleResetFilters = () => {
    setSearch('');
    setLetterTypeFilter('');
    setDirectionFilter('');
    setStatusFilter('');
    setDateFrom('');
    setDateTo('');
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
    if (directionFilter) {
      chips.push({
        id: 'direction',
        label: `Direction: ${directionFilter}`,
        tone: directionFilter === 'Generated' ? 'teal' : undefined,
        onClear: () => setDirectionFilter(''),
      });
    }
    if (letterTypeFilter) {
      chips.push({
        id: 'letterType',
        label: `Letter Type: ${letterTypeFilter}`,
        onClear: () => setLetterTypeFilter(''),
      });
    }
    if (statusFilter) {
      chips.push({
        id: 'status',
        label: `Status: ${statusFilter}`,
        onClear: () => setStatusFilter(''),
      });
    }
    if (dateFrom || dateTo) {
      chips.push({
        id: 'dateRange',
        label: `Date: ${dateFrom ? formatDateDDMMYYYY(dateFrom) : 'Start'} to ${
          dateTo ? formatDateDDMMYYYY(dateTo) : 'Today'
        }`,
        onClear: () => {
          setDateFrom('');
          setDateTo('');
        },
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
    directionFilter,
    letterTypeFilter,
    statusFilter,
    dateFrom,
    dateTo,
    excel.columnFilters,
    excel.setColumnFilter,
    excel.sortState,
    excel.setColumnSort,
    orderedColumns,
  ]);

  const handleOpenClientProfile = (clientId?: string, clientName?: string) => {
    const matched = findClientRecordForRow(clients, { clientId, clientName });
    if (matched) {
      setProfileClient(matched);
    } else {
      showToast('Client profile not found in Client Master.', 'warning', 2500);
    }
  };

  const buildPayloadFromRecord = (r: CorrespondenceRecord): FormalTaxLetterPayload => {
    const matchedClient = findClientRecordForRow(clients, {
      clientId: r.clientId,
      clientName: r.clientName,
    });
    return {
      referenceNo: r.letterReferenceNo || r.correspondenceId,
      correspondenceId: r.correspondenceId,
      letterDateLabel: formatDateDDMMYYYY(r.dateReceived),
      clientName: r.clientName,
      clientId: r.clientId,
      tin: matchedClient?.tin || '',
      companyNo: matchedClient?.companyNo || '',
      fye: formatClientFyeDisplay(matchedClient?.fye),
      ya: r.ya || '-',
      pic: (r.pic || matchedClient?.taxPic || '').trim(),
      templateName: r.letterTemplateName || r.letterType,
      recipientName: r.recipientName || r.clientName,
      recipientAddress:
        r.recipientAddress ||
        matchedClient?.correspondenceAddress ||
        matchedClient?.registeredAddress ||
        '',
      subject: r.letterSubject,
      body: r.letterBody || r.detailedInformation || '',
      includeLetterhead: true,
      letterhead: loadFirmLetterheadConfig(),
    };
  };

  const handleDownloadUploadedFile = async (r: CorrespondenceRecord) => {
    if (r.uploadedFileDataUrl) {
      const blob = dataUrlToBlob(r.uploadedFileDataUrl);
      if (blob) {
        downloadBlobFile(blob, r.uploadedFileName || `${r.correspondenceId}.pdf`);
        return;
      }
    }
    if (r.uploadedFileStorageKey) {
      const stored = await getLetterFileFromVault(r.uploadedFileStorageKey);
      if (stored?.blob) {
        downloadBlobFile(stored.blob, stored.name || r.uploadedFileName || `${r.correspondenceId}.pdf`);
        return;
      }
    }
    if (r.attachmentUrl) {
      const a = document.createElement('a');
      a.href = r.attachmentUrl;
      a.target = '_blank';
      a.rel = 'noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    showToast(
      'File binary is stored on the original upload browser. Re-upload or add a Drive URL in Edit.',
      'warning',
      3800
    );
  };

  const handleEditRecord = (r: CorrespondenceRecord) => {
    const dir = resolveLetterDirection(r);
    if (dir === 'Generated') {
      setEditingGenerated(r);
      setGenerateModalOpen(true);
    } else {
      setEditingUploaded(r);
      setUploadModalOpen(true);
    }
  };

  const handleConfirmDelete = async (r: CorrespondenceRecord) => {
    setDeletingId(r.id);
    try {
      if (r.uploadedFileStorageKey) {
        await deleteLetterFileFromVault(r.uploadedFileStorageKey);
      }
      await deleteCorrespondence(r.id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const buildRegisterExport = () => {
    const cols = activeColumns.map((c) => ({ key: c.key, label: c.label }));
    const rows = displayedLetters.map((r) => ({
      correspondenceId: r.letterReferenceNo
        ? `${r.correspondenceId} (${r.letterReferenceNo})`
        : r.correspondenceId,
      direction: resolveLetterDirection(r),
      clientName: `${r.clientName} (${r.clientId})`,
      letterType: r.letterTemplateName ? `${r.letterType} — ${r.letterTemplateName}` : r.letterType,
      letterSubject: r.uploadedFileName
        ? `${r.letterSubject} [File: ${r.uploadedFileName}]`
        : r.letterSubject,
      dateReceived: formatDateDDMMYYYY(r.dateReceived),
      yaJob: [r.ya ? `YA ${r.ya}` : '', r.jobId].filter(Boolean).join(' · ') || '—',
      pic: r.pic || '—',
      actionStatus: r.actionStatus,
      remarks: r.remarks || '',
    }));
    return { cols, rows };
  };

  return (
    <div className="space-y-3.5">
      {/* Clickable Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setDirectionFilter('');
            setStatusFilter('');
          }}
          className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
            directionFilter === '' && statusFilter === ''
              ? 'border-teal-600 ring-1 ring-teal-600/20'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Total Letters</div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-slate-900">
            {kpis.total.toLocaleString()}
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setDirectionFilter((prev) => (prev === 'Generated' ? '' : 'Generated'))
          }
          className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
            directionFilter === 'Generated'
              ? 'border-teal-600 ring-1 ring-teal-600/20 bg-teal-50/40'
              : 'border-slate-200 hover:border-teal-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Generated (Outgoing)</div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-teal-700">
            {kpis.generated.toLocaleString()}
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setDirectionFilter((prev) => (prev === 'Uploaded' ? '' : 'Uploaded'))
          }
          className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
            directionFilter === 'Uploaded'
              ? 'border-indigo-500 ring-1 ring-indigo-500/20 bg-indigo-50/40'
              : 'border-slate-200 hover:border-indigo-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">
            Uploaded (Incoming / Signed)
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-indigo-700">
            {kpis.uploaded.toLocaleString()}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'Pending' ? '' : 'Pending'))}
          className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
            statusFilter === 'Pending'
              ? 'border-amber-500 ring-1 ring-amber-500/20 bg-amber-50/40'
              : 'border-slate-200 hover:border-amber-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Open / Pending Action</div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-amber-700">
            {kpis.pending.toLocaleString()}
          </div>
        </button>
      </div>

      {/* Toolbar & Filters */}
      <RegisterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search client, Ref No., subject, template, filename, or PIC..."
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
        onExportExcel={() => {
          const { cols, rows } = buildRegisterExport();
          exportToExcel(`TPMS_Letters_${todayStr}`, 'Letters', cols, rows);
        }}
        onExportCsv={() => {
          const { cols, rows } = buildRegisterExport();
          exportToCsv(`TPMS_Letters_${todayStr}`, cols, rows);
        }}
        onPrint={() => {
          const { cols, rows } = buildRegisterExport();
          printRegisterHtml(
            'Letters Register',
            `${displayedLetters.length} letter(s) | Generated: ${kpis.generated} | Uploaded: ${kpis.uploaded}`,
            cols,
            rows,
            false
          );
        }}
        onSavePdf={() => {
          const { cols, rows } = buildRegisterExport();
          printRegisterHtml(
            'Letters Register',
            `${displayedLetters.length} letter(s) | Generated: ${kpis.generated} | Uploaded: ${kpis.uploaded}`,
            cols,
            rows,
            true
          );
        }}
        exportMenuItems={[
          {
            key: 'excel',
            label: 'Export Excel (.xlsx)',
            icon: <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />,
            onClick: () => {
              const { cols, rows } = buildRegisterExport();
              exportToExcel(`TPMS_Letters_${todayStr}`, 'Letters', cols, rows);
            },
          },
          {
            key: 'csv',
            label: 'Export CSV (.csv)',
            icon: <FileText className="w-3.5 h-3.5 text-sky-700 shrink-0" />,
            onClick: () => {
              const { cols, rows } = buildRegisterExport();
              exportToCsv(`TPMS_Letters_${todayStr}`, cols, rows);
            },
          },
          {
            key: 'pdf',
            label: 'Save Register PDF (.pdf)',
            icon: <FileText className="w-3.5 h-3.5 text-rose-700 shrink-0" />,
            onClick: () => {
              const { cols, rows } = buildRegisterExport();
              printRegisterHtml(
                'Letters Register',
                `${displayedLetters.length} letter(s)`,
                cols,
                rows,
                true
              );
            },
          },
        ]}
        recordCount={displayedLetters.length}
        totalCount={correspondenceRecords.length}
        primaryAction={
          !isReadOnly ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setEditingUploaded(null);
                  setUploadModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Letter
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingGenerated(null);
                  setGenerateModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                Generate Letter
              </button>
              <button
                type="button"
                onClick={() => setBatchModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-300 hover:bg-teal-100 rounded-md whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" />
                Batch Generate
              </button>
            </div>
          ) : undefined
        }
        filters={
          <>
            <select
              value={directionFilter}
              onChange={(e) => setDirectionFilter(e.target.value as '' | LetterDirection)}
              className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Directions</option>
              <option value="Generated">Generated (Outgoing)</option>
              <option value="Uploaded">Uploaded (Incoming / Signed)</option>
            </select>

            <select
              value={letterTypeFilter}
              onChange={(e) => setLetterTypeFilter(e.target.value)}
              className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Letter Types</option>
              {letterTypeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Statuses</option>
              {CORRESPONDENCE_ACTION_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center gap-1 text-xs text-slate-600">
              <span className="text-[11px] font-medium text-slate-500">From</span>
              <input
                type="date"
                aria-label="Letter Date From"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700 font-mono"
              />
            </div>

            <div className="inline-flex items-center gap-1 text-xs text-slate-600">
              <span className="text-[11px] font-medium text-slate-500">To</span>
              <input
                type="date"
                aria-label="Letter Date To"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700 font-mono"
              />
            </div>
          </>
        }
      />

      <ActiveFilterChipsBar chips={activeFilterChips} onClearAll={handleResetFilters} />

      {/* Sticky Letters Register Table */}
      <div className="max-h-[calc(100vh-110px)] overflow-auto relative bg-white border border-slate-200 rounded-lg">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-20 bg-slate-50 shadow-sm border-b border-slate-200 text-slate-700">
            <tr ref={headerRowRef}>
              {activeColumns.map((col) => {
                const stickyTh = getHeaderStickyProps(col.key);
                return (
                  <th
                    key={col.key}
                    data-pinned-col={stickyTh['data-pinned-col']}
                    style={stickyTh.style}
                    className={`px-3 py-2 text-left text-xs font-semibold whitespace-nowrap border-b border-slate-200 ${
                      LETTERS_COL_WIDTHS[col.key] || 'min-w-[120px]'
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
              <th className="sticky top-0 right-0 z-30 bg-slate-50 px-3 py-2 text-right text-xs font-semibold whitespace-nowrap border-b border-l border-slate-200 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] min-w-[155px] no-print">
                Actions
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {displayedLetters.length === 0 ? (
              <tr>
                <td
                  colSpan={activeColumns.length + 1}
                  className="px-4 py-12 text-center text-slate-500"
                >
                  {correspondenceRecords.length === 0
                    ? 'No letters logged yet. Click "Generate Letter" or "Upload Letter" above to begin.'
                    : 'No letters match the current filters.'}
                </td>
              </tr>
            ) : (
              displayedLetters.map((r) => {
                const dir = resolveLetterDirection(r);
                const isGenerated = dir === 'Generated';
                const hasUploadedBinary = Boolean(
                  r.uploadedFileDataUrl || r.uploadedFileStorageKey || r.uploadedFileName
                );
                const matchedClient = findClientRecordForRow(clients, {
                  clientId: r.clientId,
                  clientName: r.clientName,
                });
                const isInactiveClient = Boolean(
                  matchedClient && isExcludedComplianceClientStatus(matchedClient.clientStatus)
                );

                return (
                  <tr
                    key={r.id}
                    onDoubleClick={(e) => {
                      if ((e.target as HTMLElement)?.closest('a, button, input, select, textarea')) {
                        return;
                      }
                      handleEditRecord(r);
                    }}
                    className="group hover:bg-slate-50 align-top"
                  >
                    {activeColumns.map((col) => {
                      const key = col.key;
                      const stickyTd = getCellStickyProps(key);
                      const colWidth = LETTERS_COL_WIDTHS[key] || 'min-w-[120px]';
                      const wrapTd = (cls: string, content: React.ReactNode) => (
                        <td
                          key={key}
                          style={stickyTd.style}
                          className={`${cls} ${colWidth} ${stickyTd.className}`}
                        >
                          {content}
                        </td>
                      );

                      switch (key) {
                        case 'correspondenceId':
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            <div>
                              <div className="font-mono font-semibold text-slate-800">
                                {r.correspondenceId}
                              </div>
                              {r.letterReferenceNo && (
                                <div
                                  className="text-[10px] font-mono text-slate-500 truncate max-w-[120px]"
                                  title={r.letterReferenceNo}
                                >
                                  {r.letterReferenceNo}
                                </div>
                              )}
                            </div>
                          );

                        case 'direction':
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            isGenerated ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-800 border border-teal-200">
                                <ArrowUpRight className="w-3 h-3" />
                                Generated
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                                <ArrowDownLeft className="w-3 h-3" />
                                Uploaded
                              </span>
                            )
                          );

                        case 'clientName': {
                          const lookup = { clientId: r.clientId, clientName: r.clientName };
                          const nameCls = getClientNameHighlightClassByLookup(
                            clients,
                            lookup,
                            settings
                          );
                          const hint = getClientAttentionHintByLookup(clients, lookup, settings);

                          return wrapTd(
                            'px-3 py-2',
                            <div className="flex items-start justify-between gap-1.5">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenClientProfile(r.clientId, r.clientName)
                                    }
                                    className={`text-left font-medium leading-snug hover:underline cursor-pointer truncate ${nameCls}`}
                                    title={
                                      hint
                                        ? `${r.clientName} — ${hint} (Click to open Client Profile)`
                                        : `${r.clientName} — Click to open Client Profile`
                                    }
                                  >
                                    {r.clientName}
                                  </button>
                                  {isInactiveClient && (
                                    <span
                                      title={hint || `Client status: ${matchedClient?.clientStatus}`}
                                      className="inline-flex items-center text-amber-600 shrink-0"
                                    >
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
                                  <span>{r.clientId}</span>
                                  {matchedClient?.tin && (
                                    <span className="text-slate-400">· {matchedClient.tin}</span>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleEditRecord(r);
                                }}
                                className="shrink-0 p-1 rounded text-slate-400 hover:text-teal-700 hover:bg-teal-50 transition-colors no-print"
                                title={isReadOnly ? 'View Letter' : 'Edit Letter'}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        }

                        case 'letterType':
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            <div className="space-y-0.5">
                              <StatusPill group="LETTER_TYPE" value={r.letterType} />
                              {r.letterTemplateName && (
                                <div className="text-[10px] text-slate-500 truncate max-w-[165px]">
                                  {r.letterTemplateName}
                                </div>
                              )}
                            </div>
                          );

                        case 'letterSubject':
                          return wrapTd(
                            'px-3 py-2 max-w-[320px]',
                            <div className="space-y-1">
                              <RemarksPreviewCell
                                text={r.letterSubject}
                                recordTitle={r.clientName}
                                recordId={r.correspondenceId || r.clientId}
                                fieldLabel={isGenerated ? 'Generated Letter Details' : 'Uploaded Letter Details'}
                                textClassName="font-medium text-slate-900"
                                extraSections={[
                                  { label: 'Reference No.', content: r.letterReferenceNo },
                                  { label: 'Recipient', content: r.recipientName },
                                  {
                                    label: isGenerated ? 'Letter Body' : 'Detailed Information',
                                    content: r.letterBody || r.detailedInformation,
                                  },
                                ]}
                              />
                              <div className="flex flex-wrap items-center gap-1.5">
                                {r.uploadedFileName && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDownloadUploadedFile(r)}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[10px] font-medium text-indigo-700 hover:bg-indigo-100 max-w-[230px]"
                                    title={`Download ${r.uploadedFileName}`}
                                  >
                                    <Paperclip className="w-3 h-3 shrink-0" />
                                    <span className="truncate">{r.uploadedFileName}</span>
                                    {r.uploadedFileSize ? (
                                      <span className="font-mono text-indigo-500 shrink-0">
                                        ({formatFileSize(r.uploadedFileSize)})
                                      </span>
                                    ) : null}
                                  </button>
                                )}
                                {r.attachmentUrl && (
                                  <a
                                    href={r.attachmentUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-medium text-teal-700 hover:bg-teal-50"
                                    title="Open external document URL"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    Link
                                  </a>
                                )}
                              </div>
                            </div>
                          );

                        case 'dateReceived':
                          return wrapTd(
                            'px-3 py-2 font-mono text-slate-700 whitespace-nowrap',
                            formatDateDDMMYYYY(r.dateReceived)
                          );

                        case 'yaJob':
                          return wrapTd(
                            'px-3 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap',
                            <div>
                              <div>{r.ya ? `YA ${r.ya}` : '—'}</div>
                              {r.jobId && (
                                <div className="text-[10px] text-teal-700">{r.jobId}</div>
                              )}
                            </div>
                          );

                        case 'pic':
                          return wrapTd(
                            'px-3 py-2 text-slate-700 whitespace-nowrap',
                            r.pic || '—'
                          );

                        case 'actionStatus':
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            <StatusPill
                              group="CORRESPONDENCE_STATUS"
                              value={r.actionStatus}
                              customColor={getActionStatusColor(r.actionStatus)}
                            />
                          );

                        case 'remarks':
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            <RemarksPreviewCell
                              text={r.remarks}
                              recordTitle={r.clientName}
                              recordId={r.correspondenceId || r.clientId}
                              fieldLabel="Letter Remarks"
                            />
                          );

                        default:
                          return wrapTd('px-3 py-2 text-slate-500 whitespace-nowrap', '—');
                      }
                    })}

                    {/* Sticky Actions Column */}
                    <td className="sticky right-0 z-10 bg-white group-hover:bg-slate-50 border-l border-slate-100 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] px-3 py-2 text-right whitespace-nowrap no-print">
                      {confirmDeleteId === r.id ? (
                        <div className="inline-flex items-center gap-1">
                          <span className="text-[11px] text-rose-700 font-medium mr-1">
                            Delete?
                          </span>
                          <button
                            type="button"
                            disabled={deletingId === r.id}
                            onClick={() => void handleConfirmDelete(r)}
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
                        <div className="inline-flex items-center gap-1.5">
                          {isGenerated && (
                            <>
                              <button
                                type="button"
                                onClick={() => printFormalTaxLetter(buildPayloadFromRecord(r))}
                                className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                                title="Print Letter"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void exportFormalTaxLetterPdf(buildPayloadFromRecord(r))
                                }
                                className="p-1 rounded text-rose-600 hover:text-rose-800 hover:bg-rose-50"
                                title="Export Letter PDF"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {!isGenerated && (hasUploadedBinary || r.attachmentUrl) && (
                            <button
                              type="button"
                              onClick={() => void handleDownloadUploadedFile(r)}
                              className="p-1 rounded text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50"
                              title="Download / Open Uploaded Letter"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleEditRecord(r)}
                            className="text-xs font-medium text-teal-700 hover:underline"
                          >
                            {isReadOnly ? 'View' : 'Edit'}
                          </button>
                          {hasFullOperationalAccess && (
                            <>
                              <span className="text-slate-300">·</span>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(r.id)}
                                className="text-xs font-medium text-rose-600 hover:text-rose-800 hover:underline"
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

      {/* Workflow Modals */}
      <GenerateLetterModal
        open={generateModalOpen}
        editing={editingGenerated}
        onClose={() => {
          setGenerateModalOpen(false);
          setEditingGenerated(null);
        }}
      />

      <UploadLetterModal
        open={uploadModalOpen}
        editing={editingUploaded}
        onClose={() => {
          setUploadModalOpen(false);
          setEditingUploaded(null);
        }}
      />

      <BatchGenerateLettersModal
        open={batchModalOpen}
        onClose={() => setBatchModalOpen(false)}
      />

      <ClientModal
        open={Boolean(profileClient)}
        client={profileClient}
        onClose={() => setProfileClient(null)}
      />
    </div>
  );
};
