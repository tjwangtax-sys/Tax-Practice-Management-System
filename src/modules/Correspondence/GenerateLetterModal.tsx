import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  AlertCircle,
  AlertTriangle,
  FileText,
  Printer,
  Download,
  Save,
  RefreshCw,
  Eye,
  Edit3,
} from 'lucide-react';
import {
  ClientRecord,
  CORRESPONDENCE_ACTION_STATUSES,
  CORRESPONDENCE_CATEGORIES,
  CORRESPONDENCE_LETTER_TYPES,
  CorrespondenceActionStatus,
  CorrespondenceCategory,
  CorrespondenceLetterType,
  CorrespondenceRecord,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { ClientSelectorField } from '../../components/ClientSelectorField';
import { useStaffOptions } from '../../hooks/useStaffOptions';
import { buildDynamicSelectOptions } from '../../lib/settingsDropdown';
import { formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  exportFormalTaxLetterPdf,
  FormalTaxLetterPayload,
  printFormalTaxLetter,
} from '../../lib/exportUtils';
import {
  getClientAttentionHintByLookup,
  isExcludedComplianceClientStatus,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import { showToast } from '../../lib/toast';
import {
  buildSuggestedLetterRefNo,
  FirmLetterheadConfig,
  formatClientFyeDisplay,
  formatRmAmount,
  getEffectiveLetterheadLogoSrc,
  getFirmMonogram,
  getLetterTemplateByKey,
  LETTER_TEMPLATES,
  loadFirmLetterheadConfig,
  stripLegacyAddressPlaceholder,
} from './letterTemplates';
import { LetterheadControlBar } from './LetterheadControlBar';

interface GenerateLetterModalProps {
  open: boolean;
  editing: CorrespondenceRecord | null;
  onClose: () => void;
  onSaved?: (correspondenceId: string) => void;
}

const inputCls =
  'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50 disabled:text-slate-500';
const labelCls = 'block text-[11px] font-medium text-slate-600 mb-1';

const TEMPLATE_GROUPS = [
  'CP204 & Compliance',
  'LHDN Audit & Appeal',
  'Client Engagement & Handover',
] as const;

export const GenerateLetterModal: React.FC<GenerateLetterModalProps> = ({
  open,
  editing,
  onClose,
  onSaved,
}) => {
  const { isReadOnly } = useAuth();
  const { clients, jobs, cp204Records, settings, saveCorrespondence, getSettingsByGroup } =
    useData();

  const [templateKey, setTemplateKey] = useState<string>(LETTER_TEMPLATES[0].key);
  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [ya, setYa] = useState(String(new Date().getFullYear()));
  const [jobId, setJobId] = useState('');
  const [pic, setPic] = useState('');
  const [letterDate, setLetterDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [referenceNo, setReferenceNo] = useState('');
  const [category, setCategory] = useState<CorrespondenceCategory>('Client');
  const [letterType, setLetterType] = useState<CorrespondenceLetterType>('Reminder');
  const [actionStatus, setActionStatus] = useState<CorrespondenceActionStatus>('Completed');
  const [recipientName, setRecipientName] = useState('');
  const [recipientAddress, setRecipientAddress] = useState('');
  const [letterSubject, setLetterSubject] = useState('');
  const [letterBody, setLetterBody] = useState('');
  const [remarks, setRemarks] = useState('');
  const [includeLetterhead, setIncludeLetterhead] = useState<boolean>(true);
  const [letterheadConfig, setLetterheadConfig] = useState<FirmLetterheadConfig>(() =>
    loadFirmLetterheadConfig()
  );
  const [previewLogoError, setPreviewLogoError] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedClient = useMemo<ClientRecord | null>(() => {
    const norm = normalizeClientIdKey(clientId);
    if (!norm) return null;
    return clients.find((c) => normalizeClientIdKey(c.clientId) === norm) ?? null;
  }, [clients, clientId]);

  const clientJobs = useMemo(() => {
    const norm = normalizeClientIdKey(clientId);
    if (!norm) return [];
    return jobs.filter((j) => normalizeClientIdKey(j.clientId) === norm);
  }, [jobs, clientId]);

  const selectedJob = useMemo(() => {
    if (!jobId) return null;
    return clientJobs.find((j) => j.jobCode === jobId || j.id === jobId) ?? null;
  }, [clientJobs, jobId]);

  const matchedCp204 = useMemo(() => {
    const norm = normalizeClientIdKey(clientId);
    if (!norm) return null;
    const clientCp = cp204Records.filter((r) => normalizeClientIdKey(r.clientId) === norm);
    if (clientCp.length === 0) return null;
    const exactYa = clientCp.find((r) => (r.ya || '').trim() === ya.trim());
    return exactYa ?? clientCp[0];
  }, [cp204Records, clientId, ya]);

  const staffOptions = useStaffOptions(pic);

  const clientWarningText = useMemo(() => {
    if (!selectedClient) return null;
    const hint = getClientAttentionHintByLookup(
      clients,
      { clientId: selectedClient.clientId, clientName: selectedClient.clientName },
      settings
    );
    if (hint) return hint;
    if (isExcludedComplianceClientStatus(selectedClient.clientStatus)) {
      return `Client status is "${selectedClient.clientStatus}" — verify before issuing letter.`;
    }
    return null;
  }, [selectedClient, clients, settings]);

  const applyTemplateToFields = (
    nextTemplateKey: string,
    nextClient: ClientRecord | null,
    nextJob: typeof selectedJob,
    nextYa: string,
    nextPic: string,
    nextDate: string,
    nextRef?: string
  ) => {
    const tpl = getLetterTemplateByKey(nextTemplateKey) || LETTER_TEMPLATES[0];
    const norm = normalizeClientIdKey(nextClient?.clientId);
    const cpMatch = norm
      ? cp204Records.find(
          (r) =>
            normalizeClientIdKey(r.clientId) === norm &&
            (r.ya || '').trim() === nextYa.trim()
        ) ?? cp204Records.find((r) => normalizeClientIdKey(r.clientId) === norm) ?? null
      : null;

    const builtRef =
      nextRef ||
      buildSuggestedLetterRefNo(tpl.key, nextClient?.clientId || 'CLIENT', nextDate);
    const rendered = tpl.build({
      client: nextClient,
      job: nextJob,
      cp204Record: cpMatch,
      ya: nextYa,
      pic: nextPic || nextJob?.taxPic || nextClient?.taxPic || '',
      letterDateIso: nextDate,
      referenceNo: builtRef,
    });

    setCategory(tpl.defaultCategory);
    setLetterType(tpl.defaultLetterType);
    setReferenceNo(builtRef);
    setRecipientName(rendered.recipientName);
    setRecipientAddress(rendered.recipientAddress);
    setLetterSubject(rendered.subject);
    setLetterBody(rendered.body);
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setViewMode('edit');
    setIncludeLetterhead(true);
    setLetterheadConfig(loadFirmLetterheadConfig());
    setPreviewLogoError(false);
    const today = new Date().toISOString().slice(0, 10);
    if (editing) {
      setTemplateKey(editing.letterTemplateKey || LETTER_TEMPLATES[0].key);
      setClientId(editing.clientId);
      setClientName(editing.clientName);
      setYa(editing.ya || String(new Date().getFullYear()));
      setJobId(editing.jobId || '');
      setPic(editing.pic || '');
      setLetterDate(editing.dateReceived || today);
      setReferenceNo(editing.letterReferenceNo || '');
      setCategory(editing.category || 'Client');
      setLetterType(editing.letterType || 'Reminder');
      setActionStatus(editing.actionStatus || 'Completed');
      setRecipientName(editing.recipientName || editing.clientName || '');
      setRecipientAddress(stripLegacyAddressPlaceholder(editing.recipientAddress));
      setLetterSubject(editing.letterSubject || '');
      setLetterBody(editing.letterBody || editing.detailedInformation || '');
      setRemarks(editing.remarks || '');
    } else {
      const defaultYa = String(new Date().getFullYear());
      const defaultTpl = LETTER_TEMPLATES[0];
      setTemplateKey(defaultTpl.key);
      setClientId('');
      setClientName('');
      setYa(defaultYa);
      setJobId('');
      setPic('');
      setLetterDate(today);
      setActionStatus('Completed');
      setRemarks('');
      applyTemplateToFields(defaultTpl.key, null, null, defaultYa, '', today);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing]);

  if (!open) return null;

  const activeTemplate = getLetterTemplateByKey(templateKey) || LETTER_TEMPLATES[0];

  const categoryOptions = buildDynamicSelectOptions(
    getSettingsByGroup('CORRESPONDENCE_CATEGORY'),
    CORRESPONDENCE_CATEGORIES,
    category
  );
  const letterTypeOptions = buildDynamicSelectOptions(
    getSettingsByGroup('LETTER_TYPE'),
    CORRESPONDENCE_LETTER_TYPES,
    letterType
  );

  const handleTemplateChange = (nextKey: string) => {
    setTemplateKey(nextKey);
    applyTemplateToFields(nextKey, selectedClient, selectedJob, ya, pic, letterDate);
  };

  const handleClientChange = (found: ClientRecord | null) => {
    if (!found) {
      setClientId('');
      setClientName('');
      setJobId('');
      return;
    }
    setClientId(found.clientId);
    setClientName(found.clientName);
    setJobId('');
    const nextPic = found.taxPic || pic;
    if (found.taxPic) setPic(found.taxPic);
    applyTemplateToFields(templateKey, found, null, ya, nextPic, letterDate);
  };

  const handleJobChange = (nextJobId: string) => {
    setJobId(nextJobId);
    const foundJob = clientJobs.find((j) => j.jobCode === nextJobId || j.id === nextJobId) ?? null;
    const nextYa = foundJob?.ya || ya;
    const nextPic = foundJob?.taxPic || pic;
    if (foundJob?.ya) setYa(foundJob.ya);
    if (foundJob?.taxPic) setPic(foundJob.taxPic);
    applyTemplateToFields(templateKey, selectedClient, foundJob, nextYa, nextPic, letterDate);
  };

  const buildLetterPayload = (): FormalTaxLetterPayload => ({
    referenceNo: referenceNo.trim() || editing?.correspondenceId || 'DRAFT',
    correspondenceId: editing?.correspondenceId,
    letterDateLabel: formatDateDDMMYYYY(letterDate),
    clientName: selectedClient?.clientName || clientName || 'Client',
    clientId: selectedClient?.clientId || clientId || '-',
    tin: selectedClient?.tin || '',
    companyNo: selectedClient?.companyNo || '',
    fye: formatClientFyeDisplay(selectedClient?.fye || selectedJob?.fye || matchedCp204?.fye),
    ya: ya || '-',
    pic: (pic || selectedClient?.taxPic || '').trim(),
    templateName: activeTemplate.name,
    recipientName: recipientName.trim() || selectedClient?.clientName || clientName || '',
    recipientAddress: stripLegacyAddressPlaceholder(recipientAddress),
    subject: letterSubject.trim() || activeTemplate.name,
    body: letterBody,
    includeLetterhead,
    letterhead: letterheadConfig,
  });

  const handleSave = async (andExportPdf: boolean) => {
    if (isReadOnly) return;
    setError(null);
    if (!clientId) {
      setError('Please select a client before saving.');
      return;
    }
    if (!letterSubject.trim()) {
      setError('Letter Subject is required.');
      return;
    }
    if (!letterBody.trim()) {
      setError('Letter Body cannot be empty.');
      return;
    }

    setSaving(true);
    try {
      const savedDocId = await saveCorrespondence(
        {
          correspondenceId: editing?.correspondenceId,
          clientId,
          clientName: selectedClient?.clientName || clientName,
          ya,
          jobId,
          dateReceived: letterDate,
          methodReceived: 'Email',
          category,
          letterType,
          letterSubject: letterSubject.trim(),
          letterReferenceNo: referenceNo.trim(),
          detailedInformation: letterBody.slice(0, 3000),
          dueDate: editing?.dueDate || '',
          actionRequired: editing?.actionRequired || '',
          pic,
          actionStatus,
          actionDate: letterDate,
          remarks: remarks.trim(),
          attachmentUrl: editing?.attachmentUrl || '',
          letterDirection: 'Generated',
          letterTemplateKey: activeTemplate.key,
          letterTemplateName: activeTemplate.name,
          recipientName: recipientName.trim(),
          recipientAddress: stripLegacyAddressPlaceholder(recipientAddress),
          letterBody,
        },
        editing?.id
      );

      if (andExportPdf) {
        await exportFormalTaxLetterPdf(buildLetterPayload());
      }
      showToast(
        editing ? 'Generated letter updated in register.' : 'Generated letter logged to register.',
        'success',
        3000
      );
      onSaved?.(savedDocId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save generated letter.');
    } finally {
      setSaving(false);
    }
  };

  const fyeDisplay = formatClientFyeDisplay(
    selectedClient?.fye || selectedJob?.fye || matchedCp204?.fye
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-teal-50 border border-teal-200 text-teal-700 shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-sm text-slate-900 truncate">
                {editing
                  ? `${isReadOnly ? 'View' : 'Edit'} Generated Letter (${editing.correspondenceId})`
                  : 'Generate Standardized Tax Letter'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Auto-fills Client Master, Job, and CP204 data into formal templates with Print &amp; PDF export
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('edit')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors ${
                  viewMode === 'edit'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Edit3 className="w-3 h-3" />
                Edit Draft
              </button>
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors ${
                  viewMode === 'preview'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Eye className="w-3 h-3" />
                Print Preview
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {clientWarningText && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Inactive / Resigned Client Warning</div>
                <div className="text-[11px] text-amber-800 mt-0.5">{clientWarningText}</div>
              </div>
            </div>
          )}

          <LetterheadControlBar
            includeLetterhead={includeLetterhead}
            onToggleInclude={setIncludeLetterhead}
            config={letterheadConfig}
            onChangeConfig={(next) => {
              setPreviewLogoError(false);
              setLetterheadConfig(next);
            }}
            disabled={saving}
          />

          {viewMode === 'edit' ? (
            <>
              {/* Template + Client Selection */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 bg-slate-50/70 border border-slate-200 rounded-lg p-3.5">
                <div className="lg:col-span-5 space-y-2">
                  <div>
                    <label className={labelCls}>
                      Letter Template <span className="text-rose-600">*</span>
                    </label>
                    <select
                      disabled={isReadOnly}
                      value={templateKey}
                      onChange={(e) => handleTemplateChange(e.target.value)}
                      className={inputCls}
                    >
                      {TEMPLATE_GROUPS.map((grp) => (
                        <optgroup key={grp} label={grp}>
                          {LETTER_TEMPLATES.filter((t) => t.group === grp).map((t) => (
                            <option key={t.key} value={t.key}>
                              {t.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-500 mt-1">{activeTemplate.description}</p>
                  </div>

                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        applyTemplateToFields(
                          templateKey,
                          selectedClient,
                          selectedJob,
                          ya,
                          pic,
                          letterDate
                        );
                        showToast('Letter fields refreshed from template.', 'info', 2000);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-teal-700 bg-white border border-teal-200 rounded-md hover:bg-teal-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Re-fill Body from Template
                    </button>
                  )}
                </div>

                <div className="lg:col-span-7 space-y-3">
                  <ClientSelectorField
                    clients={clients}
                    value={clientId}
                    onSelectClient={handleClientChange}
                    disabled={isReadOnly}
                    required
                    label="Client (Auto-fills TIN, FYE, Address & PIC)"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className={labelCls}>Linked Job (Optional)</label>
                      <select
                        disabled={isReadOnly || !clientId}
                        value={jobId}
                        onChange={(e) => handleJobChange(e.target.value)}
                        className={inputCls}
                      >
                        <option value="">— None —</option>
                        {clientJobs.map((j) => (
                          <option key={j.id} value={j.jobCode || j.id}>
                            {j.jobCode} · {j.jobType || j.module}
                            {j.ya ? ` (YA ${j.ya})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>YA</label>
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
                      <label className={labelCls}>Letter Date</label>
                      <input
                        type="date"
                        disabled={isReadOnly}
                        value={letterDate}
                        onChange={(e) => setLetterDate(e.target.value)}
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Auto-filled Company / Tax Summary Strip */}
              {selectedClient && (
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 px-3 py-2 rounded-lg bg-teal-50/50 border border-teal-200/80 text-[11px]">
                  <div className="col-span-2">
                    <span className="text-slate-500 block">Client Name</span>
                    <span className="font-semibold text-slate-900 truncate block">
                      {selectedClient.clientName}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Client ID</span>
                    <span className="font-mono font-semibold text-slate-800">
                      {selectedClient.clientId}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">TIN</span>
                    <span className="font-mono font-semibold text-slate-800">
                      {selectedClient.tin || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">FYE</span>
                    <span className="font-medium text-slate-800">{fyeDisplay}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">YA / PIC</span>
                    <span className="font-medium text-slate-800">
                      {ya || '—'} · {pic || selectedClient.taxPic || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">CP204 Est.</span>
                    <span className="font-mono font-medium text-teal-800">
                      {matchedCp204 && matchedCp204.originalEstimatedTax > 0
                        ? formatRmAmount(matchedCp204.originalEstimatedTax)
                        : '—'}
                    </span>
                  </div>
                </div>
              )}

              {/* Metadata Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="lg:col-span-2">
                  <label className={labelCls}>Reference No.</label>
                  <input
                    maxLength={100}
                    disabled={isReadOnly}
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                    placeholder="TPMS/LTR/2026/..."
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Category</label>
                  <select
                    disabled={isReadOnly}
                    value={category}
                    onChange={(e) => setCategory(e.target.value as CorrespondenceCategory)}
                    className={inputCls}
                  >
                    {categoryOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Letter Type</label>
                  <select
                    disabled={isReadOnly}
                    value={letterType}
                    onChange={(e) => setLetterType(e.target.value as CorrespondenceLetterType)}
                    className={inputCls}
                  >
                    {letterTypeOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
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

              {/* Recipient & Address — always directly editable */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Recipient / Addressee Name</label>
                  <textarea
                    rows={2}
                    maxLength={200}
                    disabled={saving}
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    placeholder="e.g. The Board of Directors&#10;Company Name Sdn. Bhd."
                    className={inputCls}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="block text-[11px] font-medium text-slate-600">
                      Recipient Address
                    </label>
                    {selectedClient &&
                      !selectedClient.correspondenceAddress?.trim() &&
                      !selectedClient.registeredAddress?.trim() &&
                      !recipientAddress.trim() && (
                        <span className="text-[10px] text-slate-400">
                          No address in Client Master (optional)
                        </span>
                      )}
                  </div>
                  <textarea
                    rows={2}
                    maxLength={600}
                    disabled={saving}
                    value={recipientAddress}
                    onChange={(e) => setRecipientAddress(e.target.value)}
                    placeholder="Optional — enter mailing address if not saved in Client Master"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls}>
                  Letter Subject <span className="text-rose-600">*</span>
                </label>
                <input
                  required
                  maxLength={200}
                  disabled={isReadOnly}
                  value={letterSubject}
                  onChange={(e) => setLetterSubject(e.target.value)}
                  className={`${inputCls} font-semibold`}
                />
              </div>

              {/* Editable Letter Body */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-medium text-slate-600">
                    Letter Body <span className="text-rose-600">*</span>
                  </label>
                  <span className="text-[10px] font-mono text-slate-400">
                    {letterBody.length.toLocaleString()} / 12,000 chars
                  </span>
                </div>
                <textarea
                  rows={12}
                  maxLength={12000}
                  disabled={isReadOnly}
                  value={letterBody}
                  onChange={(e) => setLetterBody(e.target.value)}
                  className={`${inputCls} font-sans leading-relaxed`}
                />
              </div>

              {/* Status & Internal Remarks */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3">
                  <label className={labelCls}>Action Status</label>
                  <select
                    disabled={isReadOnly}
                    value={actionStatus}
                    onChange={(e) => setActionStatus(e.target.value as CorrespondenceActionStatus)}
                    className={inputCls}
                  >
                    {CORRESPONDENCE_ACTION_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-9">
                  <label className={labelCls}>Internal Remarks (not printed on letter)</label>
                  <input
                    maxLength={2000}
                    disabled={isReadOnly}
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="e.g. Sent to director via email for signature, awaiting signed copy..."
                    className={inputCls}
                  />
                </div>
              </div>
            </>
          ) : (
            /* Live Formal Letter Print Preview */
            <div className="bg-slate-100/80 border border-slate-200 rounded-lg p-5 flex justify-center">
              {(() => {
                const lh = letterheadConfig;
                const accent = lh.accentColor || '#790D16';
                const logoSrc = getEffectiveLetterheadLogoSrc(lh);
                const telLine = [
                  lh.phone?.trim() ? `Tel: ${lh.phone.trim()}` : '',
                  lh.whatsapp?.trim() ? `WhatsApp: ${lh.whatsapp.trim()}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ');
                const webLine = [lh.email?.trim(), lh.website?.trim()].filter(Boolean).join(' · ');
                const compactFooterLine = [
                  lh.firmName?.trim(),
                  lh.department?.trim(),
                  lh.phone?.trim() ? `Tel: ${lh.phone.trim()}` : '',
                  lh.whatsapp?.trim() ? `WhatsApp: ${lh.whatsapp.trim()}` : '',
                  lh.email?.trim(),
                  lh.website?.trim(),
                ]
                  .filter(Boolean)
                  .join(' · ');
                const resolvedPreviewPic = (pic || selectedClient?.taxPic || '').trim();
                const previewFooterMeta = [
                  `Ref: ${referenceNo || '—'}`,
                  resolvedPreviewPic ? `PIC: ${resolvedPreviewPic}` : '',
                  'Private & Confidential',
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <div className="bg-white border border-slate-300 shadow-sm w-full max-w-[720px] p-8 sm:p-10 text-slate-900 space-y-5">
                    {includeLetterhead ? (
                      <div
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3"
                        style={{ borderBottom: `2px solid ${accent}` }}
                      >
                        <div className="shrink-0">
                          {logoSrc && !previewLogoError ? (
                            <img
                              src={logoSrc}
                              alt={`${lh.firmName} Logo`}
                              onError={() => setPreviewLogoError(true)}
                              className="max-h-14 max-w-[190px] object-contain"
                            />
                          ) : (
                            <div
                              className="inline-flex items-center justify-center px-3.5 py-2 rounded font-display font-bold text-sm text-white tracking-wider"
                              style={{ backgroundColor: accent }}
                            >
                              {getFirmMonogram(lh.firmName)}
                            </div>
                          )}
                        </div>
                        <div className="sm:text-right space-y-0.5">
                          <div
                            className="font-display font-bold text-base tracking-tight"
                            style={{ color: accent }}
                          >
                            {lh.firmName || 'WANG & PARTNERS PLT'}
                          </div>
                          {lh.department && (
                            <div className="text-xs font-semibold text-slate-800">
                              {lh.department}
                            </div>
                          )}
                          {lh.address && (
                            <div className="text-[10.5px] text-slate-500">{lh.address}</div>
                          )}
                          {telLine && (
                            <div className="text-[10.5px] text-slate-500">{telLine}</div>
                          )}
                          {webLine && (
                            <div className="text-[10.5px] text-slate-500">{webLine}</div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="h-20 border border-dashed border-slate-300 rounded bg-slate-50/70 flex items-center justify-center text-[11px] text-slate-400">
                        Pre-printed letterhead paper area (blank space reserved on Print / PDF)
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row sm:justify-between gap-4 text-xs">
                      <div className="space-y-0.5 max-w-sm">
                        <div className="font-bold whitespace-pre-line">
                          {recipientName || selectedClient?.clientName || ''}
                        </div>
                        {stripLegacyAddressPlaceholder(recipientAddress) && (
                          <div className="text-slate-600 whitespace-pre-line">
                            {stripLegacyAddressPlaceholder(recipientAddress)}
                          </div>
                        )}
                      </div>
                      <div className="text-[11px] space-y-1 min-w-[245px]">
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500 font-medium whitespace-nowrap">Our Ref:</span>
                          <span className="font-mono font-semibold text-right break-all">{referenceNo || '—'}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500 font-medium">Date:</span>
                          <span className="font-mono">{formatDateDDMMYYYY(letterDate)}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500 font-medium">Client ID:</span>
                          <span className="font-mono">{selectedClient?.clientId || clientId || '—'}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500 font-medium">TIN:</span>
                          <span className="font-mono">{selectedClient?.tin || '—'}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500 font-medium">FYE / YA:</span>
                          <span className="font-mono">
                            {fyeDisplay} / YA {ya || '—'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="font-bold text-xs uppercase border-b border-slate-800 pb-1.5">
                      RE: {letterSubject || '[Letter Subject]'}
                    </div>

                    <div className="text-xs leading-relaxed whitespace-pre-wrap text-slate-800 min-h-[220px]">
                      {letterBody}
                    </div>

                    {includeLetterhead ? (
                      <div
                        className="pt-2.5 space-y-0.5"
                        style={{ borderTop: `1.5px solid ${accent}` }}
                      >
                        <div
                          className="text-[10px] font-semibold"
                          style={{ color: accent }}
                        >
                          {compactFooterLine}
                        </div>
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>{previewFooterMeta}</span>
                          <span>Page 1 of 1</span>
                        </div>
                      </div>
                    ) : (
                      <div className="pt-3 flex justify-between text-[10px] text-slate-400">
                        <span>Ref: {referenceNo || '—'}</span>
                        <span>Page 1 of 1</span>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => printFormalTaxLetter(buildLetterPayload())}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              Print
            </button>
            <button
              type="button"
              onClick={() => void exportFormalTaxLetterPdf(buildLetterPayload())}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50"
            >
              <Download className="w-3.5 h-3.5" />
              Export PDF
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              {isReadOnly ? 'Close' : 'Cancel'}
            </button>
            {!isReadOnly && (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-300 hover:bg-teal-100 rounded-md disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Save to Register'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : 'Save & Export PDF'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
