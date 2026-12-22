import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Upload,
  FileUp,
  FileCheck2,
  AlertCircle,
  AlertTriangle,
  Save,
  Trash2,
  ExternalLink,
  Download,
} from 'lucide-react';
import {
  ClientRecord,
  CORRESPONDENCE_ACTION_STATUSES,
  CORRESPONDENCE_CATEGORIES,
  CORRESPONDENCE_LETTER_TYPES,
  CORRESPONDENCE_METHODS,
  CorrespondenceActionStatus,
  CorrespondenceCategory,
  CorrespondenceLetterType,
  CorrespondenceMethod,
  CorrespondenceRecord,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { ClientSelectorField } from '../../components/ClientSelectorField';
import { useStaffOptions } from '../../hooks/useStaffOptions';
import { buildDynamicSelectOptions } from '../../lib/settingsDropdown';
import {
  getClientAttentionHintByLookup,
  isExcludedComplianceClientStatus,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import {
  dataUrlToBlob,
  downloadBlobFile,
  formatFileSize,
  generateLetterFileStorageKey,
  getLetterFileFromVault,
  MAX_INLINE_FIRESTORE_BYTES,
  MAX_UPLOAD_LETTER_BYTES,
  readFileAsDataUrl,
  saveLetterFileToVault,
} from '../../lib/letterFileStore';
import { showToast } from '../../lib/toast';

interface UploadLetterModalProps {
  open: boolean;
  editing: CorrespondenceRecord | null;
  onClose: () => void;
  onSaved?: (correspondenceId: string) => void;
}

const inputCls =
  'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50 disabled:text-slate-500';
const labelCls = 'block text-[11px] font-medium text-slate-600 mb-1';

const ACCEPTED_EXTENSIONS = '.pdf,.doc,.docx,.png,.jpg,.jpeg,.txt';

export const UploadLetterModal: React.FC<UploadLetterModalProps> = ({
  open,
  editing,
  onClose,
  onSaved,
}) => {
  const { isReadOnly } = useAuth();
  const { clients, jobs, settings, saveCorrespondence, getSettingsByGroup } = useData();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [ya, setYa] = useState(String(new Date().getFullYear()));
  const [jobId, setJobId] = useState('');
  const [dateReceived, setDateReceived] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState('');
  const [methodReceived, setMethodReceived] = useState<CorrespondenceMethod>('Email');
  const [category, setCategory] = useState<CorrespondenceCategory>('LHDN');
  const [letterType, setLetterType] = useState<CorrespondenceLetterType>('Notice');
  const [letterReferenceNo, setLetterReferenceNo] = useState('');
  const [letterSubject, setLetterSubject] = useState('');
  const [pic, setPic] = useState('');
  const [actionStatus, setActionStatus] = useState<CorrespondenceActionStatus>('Pending');
  const [remarks, setRemarks] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');

  // File upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [existingFileName, setExistingFileName] = useState('');
  const [existingFileMime, setExistingFileMime] = useState('');
  const [existingFileSize, setExistingFileSize] = useState<number | undefined>(undefined);
  const [existingFileStorageKey, setExistingFileStorageKey] = useState('');
  const [existingFileDataUrl, setExistingFileDataUrl] = useState('');
  const [dragActive, setDragActive] = useState(false);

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
      return `Client status is "${selectedClient.clientStatus}" — verify whether action is required.`;
    }
    return null;
  }, [selectedClient, clients, settings]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSelectedFile(null);
    setDragActive(false);
    const today = new Date().toISOString().slice(0, 10);
    if (editing) {
      setClientId(editing.clientId);
      setClientName(editing.clientName);
      setYa(editing.ya || '');
      setJobId(editing.jobId || '');
      setDateReceived(editing.dateReceived || today);
      setDueDate(editing.dueDate || '');
      setMethodReceived(editing.methodReceived || 'Email');
      setCategory(editing.category || 'LHDN');
      setLetterType(editing.letterType || 'Notice');
      setLetterReferenceNo(editing.letterReferenceNo || '');
      setLetterSubject(editing.letterSubject || '');
      setPic(editing.pic || '');
      setActionStatus(editing.actionStatus || 'Pending');
      setRemarks(editing.remarks || '');
      setAttachmentUrl(editing.attachmentUrl || '');
      setExistingFileName(editing.uploadedFileName || '');
      setExistingFileMime(editing.uploadedFileMime || '');
      setExistingFileSize(editing.uploadedFileSize);
      setExistingFileStorageKey(editing.uploadedFileStorageKey || '');
      setExistingFileDataUrl(editing.uploadedFileDataUrl || '');
    } else {
      setClientId('');
      setClientName('');
      setYa(String(new Date().getFullYear()));
      setJobId('');
      setDateReceived(today);
      setDueDate('');
      setMethodReceived('Email');
      setCategory('LHDN');
      setLetterType('Notice');
      setLetterReferenceNo('');
      setLetterSubject('');
      setPic('');
      setActionStatus('Pending');
      setRemarks('');
      setAttachmentUrl('');
      setExistingFileName('');
      setExistingFileMime('');
      setExistingFileSize(undefined);
      setExistingFileStorageKey('');
      setExistingFileDataUrl('');
    }
  }, [open, editing]);

  if (!open) return null;

  const methodOptions = buildDynamicSelectOptions(
    getSettingsByGroup('METHOD_RECEIVED'),
    CORRESPONDENCE_METHODS,
    methodReceived
  );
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

  const handleSelectFile = (file: File | null) => {
    setError(null);
    if (!file) return;
    if (file.size > MAX_UPLOAD_LETTER_BYTES) {
      setError(
        `File exceeds maximum 10 MB limit (${formatFileSize(file.size)}). Please compress the PDF or paste a Google Drive URL below.`
      );
      return;
    }
    setSelectedFile(file);
    if (!letterSubject.trim()) {
      const base = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
      if (base) setLetterSubject(base.slice(0, 180));
    }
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
    if (found.taxPic) setPic(found.taxPic);
  };

  const handleDownloadExisting = async () => {
    if (selectedFile) {
      downloadBlobFile(selectedFile, selectedFile.name);
      return;
    }
    if (existingFileDataUrl) {
      const blob = dataUrlToBlob(existingFileDataUrl);
      if (blob) {
        downloadBlobFile(blob, existingFileName || 'uploaded-letter.pdf');
        return;
      }
    }
    if (existingFileStorageKey) {
      const stored = await getLetterFileFromVault(existingFileStorageKey);
      if (stored?.blob) {
        downloadBlobFile(stored.blob, stored.name || existingFileName || 'uploaded-letter.pdf');
        return;
      }
    }
    showToast(
      'File binary is stored on the original upload browser. Use the external URL if available or re-upload the file.',
      'warning',
      4000
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    setError(null);

    if (!clientId) {
      setError('Please select a client.');
      return;
    }
    if (!dateReceived) {
      setError('Letter Date / Date Received is required.');
      return;
    }
    if (!letterSubject.trim()) {
      setError('Letter Subject is required.');
      return;
    }
    if (!selectedFile && !existingFileName && !attachmentUrl.trim()) {
      setError('Please upload a PDF/document file or provide an external document URL.');
      return;
    }

    setSaving(true);
    try {
      let nextFileName = existingFileName;
      let nextFileMime = existingFileMime;
      let nextFileSize = existingFileSize;
      let nextStorageKey = existingFileStorageKey;
      let nextDataUrl = existingFileDataUrl;

      if (selectedFile) {
        nextFileName = selectedFile.name;
        nextFileMime = selectedFile.type || 'application/pdf';
        nextFileSize = selectedFile.size;
        nextStorageKey = generateLetterFileStorageKey(clientId);
        await saveLetterFileToVault(nextStorageKey, selectedFile);

        if (selectedFile.size <= MAX_INLINE_FIRESTORE_BYTES) {
          const dataUrl = await readFileAsDataUrl(selectedFile);
          nextDataUrl = dataUrl.length <= 490_000 ? dataUrl : '';
        } else {
          nextDataUrl = '';
        }
      }

      const savedDocId = await saveCorrespondence(
        {
          correspondenceId: editing?.correspondenceId,
          clientId,
          clientName: selectedClient?.clientName || clientName,
          ya,
          jobId,
          dateReceived,
          methodReceived,
          category,
          letterType,
          letterSubject: letterSubject.trim(),
          letterReferenceNo: letterReferenceNo.trim(),
          detailedInformation: editing?.detailedInformation || '',
          dueDate,
          actionRequired: editing?.actionRequired || '',
          pic,
          actionStatus,
          actionDate: editing?.actionDate || '',
          remarks: remarks.trim(),
          attachmentUrl: attachmentUrl.trim(),
          letterDirection: 'Uploaded',
          uploadedFileName: nextFileName,
          uploadedFileMime: nextFileMime,
          uploadedFileSize: nextFileSize,
          uploadedFileStorageKey: nextStorageKey,
          uploadedFileDataUrl: nextDataUrl,
        },
        editing?.id
      );

      showToast(
        editing ? 'Uploaded letter record updated.' : 'Letter uploaded and logged to register.',
        'success',
        3000
      );
      onSaved?.(savedDocId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save uploaded letter.');
    } finally {
      setSaving(false);
    }
  };

  const activeFileName = selectedFile?.name || existingFileName;
  const activeFileSize = selectedFile?.size ?? existingFileSize;
  const activeFileIsInlineSynced = selectedFile
    ? selectedFile.size <= MAX_INLINE_FIRESTORE_BYTES
    : Boolean(existingFileDataUrl);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700 shrink-0">
              <Upload className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-sm text-slate-900 truncate">
                {editing
                  ? `${isReadOnly ? 'View' : 'Edit'} Uploaded Letter (${editing.correspondenceId})`
                  : 'Upload Incoming / Signed Letter'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Attach PDF or document scans with metadata, linked Job/YA, and automatic audit logging
              </p>
            </div>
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

            {clientWarningText && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Inactive / Resigned Client Warning</div>
                  <div className="text-[11px] text-amber-800 mt-0.5">{clientWarningText}</div>
                </div>
              </div>
            )}

            {/* File Dropzone */}
            <div>
              <label className={labelCls}>Upload Letter File (PDF / DOCX / Image, max 10 MB)</label>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_EXTENSIONS}
                disabled={isReadOnly}
                onChange={(e) => {
                  handleSelectFile(e.target.files?.[0] ?? null);
                  e.target.value = '';
                }}
                className="hidden"
              />

              {activeFileName ? (
                <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-indigo-50/60 border border-indigo-200">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileCheck2 className="w-5 h-5 text-indigo-700 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {activeFileName}
                      </div>
                      <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
                        {activeFileSize !== undefined && (
                          <span className="font-mono">{formatFileSize(activeFileSize)}</span>
                        )}
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-medium ${
                            activeFileIsInlineSynced
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {activeFileIsInlineSynced
                            ? 'Cloud-synced attachment'
                            : 'Stored in local browser vault (add Drive link for cross-device)'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleDownloadExisting()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-indigo-700 bg-white border border-indigo-200 rounded-md hover:bg-indigo-50"
                    >
                      <Download className="w-3 h-3" />
                      Download
                    </button>
                    {!isReadOnly && (
                      <>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFile(null);
                            setExistingFileName('');
                            setExistingFileMime('');
                            setExistingFileSize(undefined);
                            setExistingFileStorageKey('');
                            setExistingFileDataUrl('');
                          }}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded"
                          title="Remove file"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!isReadOnly) setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    if (isReadOnly) return;
                    const dropped = e.dataTransfer.files?.[0] ?? null;
                    handleSelectFile(dropped);
                  }}
                  onClick={() => !isReadOnly && fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-lg p-5 text-center transition-colors ${
                    isReadOnly
                      ? 'bg-slate-50 border-slate-200 cursor-default'
                      : dragActive
                      ? 'bg-indigo-50 border-indigo-400 cursor-pointer'
                      : 'bg-slate-50/70 border-slate-300 hover:border-teal-500 hover:bg-teal-50/30 cursor-pointer'
                  }`}
                >
                  <FileUp className="w-6 h-6 text-slate-400 mx-auto mb-1.5" />
                  <p className="text-xs font-medium text-slate-700">
                    Click to select a PDF/document or drag &amp; drop here
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Supports PDF, DOC, DOCX, PNG, JPG, TXT (up to 10 MB; files ≤ 350 KB sync directly in Firestore)
                  </p>
                </div>
              )}
            </div>

            {/* Client + YA + Linked Job */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-6">
                <ClientSelectorField
                  clients={clients}
                  value={clientId}
                  onSelectClient={handleClientChange}
                  disabled={isReadOnly}
                  required
                  label="Client"
                />
              </div>
              <div className="md:col-span-2">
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
              <div className="md:col-span-4">
                <label className={labelCls}>Linked Job (Optional)</label>
                <select
                  disabled={isReadOnly || !clientId}
                  value={jobId}
                  onChange={(e) => setJobId(e.target.value)}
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
            </div>

            {/* Classification & Dates */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={labelCls}>
                  Letter Date / Received <span className="text-rose-600">*</span>
                </label>
                <input
                  type="date"
                  required
                  disabled={isReadOnly}
                  value={dateReceived}
                  onChange={(e) => setDateReceived(e.target.value)}
                  className={`${inputCls} font-mono`}
                />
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
                <label className={labelCls}>Source Category</label>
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
                <label className={labelCls}>Method Received</label>
                <select
                  disabled={isReadOnly}
                  value={methodReceived}
                  onChange={(e) => setMethodReceived(e.target.value as CorrespondenceMethod)}
                  className={inputCls}
                >
                  {methodOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Subject & Ref */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7">
                <label className={labelCls}>
                  Letter Subject <span className="text-rose-600">*</span>
                </label>
                <input
                  required
                  maxLength={200}
                  disabled={isReadOnly}
                  value={letterSubject}
                  onChange={(e) => setLetterSubject(e.target.value)}
                  placeholder="e.g. Signed Engagement Letter YA 2026 / LHDN Section 78 Notice"
                  className={inputCls}
                />
              </div>
              <div className="sm:col-span-5">
                <label className={labelCls}>Reference No.</label>
                <input
                  maxLength={100}
                  disabled={isReadOnly}
                  value={letterReferenceNo}
                  onChange={(e) => setLetterReferenceNo(e.target.value)}
                  placeholder="e.g. LHDN.KL/2026/88412"
                  className={`${inputCls} font-mono`}
                />
              </div>
            </div>

            {/* Due Date, PIC, Status */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={labelCls}>Response Due Date (Optional)</label>
                <input
                  type="date"
                  disabled={isReadOnly}
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className={`${inputCls} font-mono`}
                />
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
              <div>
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
            </div>

            {/* External URL + Remarks */}
            <div>
              <label className={labelCls}>External Document Link (Optional — Google Drive / SharePoint URL)</label>
              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  maxLength={500}
                  disabled={isReadOnly}
                  value={attachmentUrl}
                  onChange={(e) => setAttachmentUrl(e.target.value)}
                  placeholder="https://drive.google.com/..."
                  className={inputCls}
                />
                {attachmentUrl && (
                  <a
                    href={attachmentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1.5 rounded border border-slate-200 text-teal-700 hover:bg-teal-50 shrink-0"
                    title="Open external document"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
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
                placeholder="Notes on signed letter, delivery confirmation, or follow-up action..."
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
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Uploading...' : editing ? 'Save Changes' : 'Upload & Log Letter'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
