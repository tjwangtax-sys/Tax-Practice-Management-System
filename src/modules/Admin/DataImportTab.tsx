import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { doc, getDoc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import {
  Upload,
  FileSpreadsheet,
  FileJson,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Download,
  Play,
  RotateCcw,
  ShieldAlert,
  Layers,
  ChevronDown,
  ChevronUp,
  Loader2,
  Eye,
  DatabaseBackup,
} from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import {
  buildClientMasterBackupRow,
  exportMultiSheetExcel,
  MultiSheetExportTab,
} from '../../lib/exportUtils';
import { showToast } from '../../lib/toast';
import {
  ClientRecord,
  Cp204Instalment,
  Cp204Record,
  Cp204Revision,
  StaffMember,
  StaffRole,
  WorkDoneFeeAllocation,
} from '../../types/tpms';
import { normalizeClientIdKey } from '../../lib/jobUtils';
import { computeCp204CurrentEstimatedTax, generateNextSequentialId } from '../CP204/cp204Utils';
import {
  buildCp204ClientYaKey,
  buildSeededPrimaryBusinessHistoryEntry,
  detectImportTargetFromFilename,
  downloadBlankTemplate,
  downloadFullCombinedBlankTemplate,
  FULL_IMPORT_ORDER,
  getTargetDefinition,
  IMPORT_TARGETS,
  ImportModeKey,
  ImportTargetKey,
  parseAndValidateRow,
  ParsedImportRow,
  sanitizeDocId,
  sanitizeFirestorePayload,
  TEMPLATE_SHEET_NAMES,
} from './importSchemas';

const BATCH_CHUNK_SIZE = 400;
const FALLBACK_SUB_CHUNK_SIZE = 25;

interface WriteOp {
  docId: string;
  rowNumber: number;
  isUpdate: boolean;
  data: Record<string, unknown>;
}

function describePayloadDiagnostics(data: Record<string, unknown>): string {
  const keys = Object.keys(data);
  const notes: string[] = [];
  for (const k of keys) {
    const v = data[k];
    if (v === undefined) {
      notes.push(`${k}=undefined`);
    } else if (typeof v === 'number' && !Number.isFinite(v)) {
      notes.push(`${k}=${String(v)}`);
    } else if (Array.isArray(v)) {
      notes.push(`${k}=array(${v.length})`);
    } else if (typeof v === 'string' && v.length > 200) {
      notes.push(`${k}=str(${v.length})`);
    }
  }
  const keySummary = keys.length > 12 ? `${keys.slice(0, 12).join(', ')} (+${keys.length - 12} more)` : keys.join(', ');
  return notes.length > 0 ? `Keys: ${keySummary} | Notable: ${notes.slice(0, 6).join(', ')}` : `Keys: ${keySummary}`;
}

interface UploadedSheetEntry {
  sourceName: string;
  rows: Record<string, unknown>[];
  detectedTarget: ImportTargetKey | null;
}

interface ValidatedSheetPlan {
  sourceName: string;
  target: ImportTargetKey | null;
  orderIndex: number;
  totalRows: number;
  validRows: ParsedImportRow[];
  invalidRows: ParsedImportRow[];
  validatedRows: ParsedImportRow[];
  newCount: number;
  updateCount: number;
}

interface CollectionRunResult {
  sourceName: string;
  target: ImportTargetKey;
  label: string;
  collection: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'skipped';
  done: number;
  total: number;
  created: number;
  updated: number;
  skipped: number;
  errors: string[];
}

interface RuntimeParentCp204 {
  id: string;
  cp204Id: string;
  originalEstimatedTax: number;
  revisions: Cp204Revision[];
  instalments: Cp204Instalment[];
}

interface ResolvedCp204ParentRef {
  docId: string;
  cp204Id: string;
  clientId: string;
  clientName: string;
  ya: string;
  revisions: Cp204Revision[];
}

interface RuntimeParentWorkDone {
  id: string;
  feeAllocations: WorkDoneFeeAllocation[];
}

function getOrderIndex(target: ImportTargetKey | null): number {
  if (!target) return 999;
  const idx = FULL_IMPORT_ORDER.indexOf(target);
  return idx === -1 ? 999 : idx;
}

export const DataImportTab: React.FC = () => {
  const { canAccessAdmin, user } = useAuth();
  const {
    clients,
    jobs,
    cp204Records,
    taxPayments,
    correspondenceRecords,
    workDoneRecords,
    calendarEvents,
    staff,
    settings,
    history,
    writeAuditLog,
  } = useData();

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<ImportModeKey>('full_combined');
  const [fileName, setFileName] = useState('');
  const [uploadedSheets, setUploadedSheets] = useState<UploadedSheetEntry[]>([]);
  const [targetOverrides, setTargetOverrides] = useState<Record<string, ImportTargetKey | ''>>({});
  const [previewSheetName, setPreviewSheetName] = useState<string>('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [showInvalidDetails, setShowInvalidDetails] = useState(false);

  // Execution state
  const [committing, setCommitting] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [activeStepInfo, setActiveStepInfo] = useState<{
    stepIndex: number;
    totalSteps: number;
    label: string;
    done: number;
    total: number;
  } | null>(null);
  const [runResults, setRunResults] = useState<CollectionRunResult[]>([]);

  // Existing document IDs per collection (from live DataContext state)
  const existingDocIdsByCollection = useMemo(() => {
    return {
      clients: new Set(clients.map((c) => c.id)),
      jobs: new Set(jobs.map((j) => j.id)),
      cp204: new Set(cp204Records.map((c) => c.id)),
      taxPayments: new Set(taxPayments.map((p) => p.id)),
      correspondence: new Set(correspondenceRecords.map((c) => c.id)),
      workDone: new Set(workDoneRecords.map((w) => w.id)),
      calendarEvents: new Set(calendarEvents.map((e) => e.id)),
      staff: new Set(staff.map((s) => s.id)),
      settings: new Set(settings.map((s) => s.id)),
      history: new Set(history.map((h) => h.id)),
    } as Record<string, Set<string>>;
  }, [
    clients,
    jobs,
    cp204Records,
    taxPayments,
    correspondenceRecords,
    workDoneRecords,
    calendarEvents,
    staff,
    settings,
    history,
  ]);

  // Existing Client lookups by Firestore doc ID and normalized Client ID (in-memory, zero extra Firestore queries)
  const { existingClientByDocId, existingClientByNormId } = useMemo(() => {
    const byDocId = new Map<string, ClientRecord>();
    const byNormId = new Map<string, ClientRecord>();
    for (const c of clients) {
      byDocId.set(c.id, c);
      const key = normalizeClientIdKey(c.clientId);
      if (key && !byNormId.has(key)) byNormId.set(key, c);
    }
    return { existingClientByDocId: byDocId, existingClientByNormId: byNormId };
  }, [clients]);

  // Reconciles Client Master rows on merge/upsert so partial uploads (e.g. only Client ID,
  // Client Name, and MyTax Appointment) NEVER overwrite omitted fields with blank strings or
  // defaults, while preserving existing businessHistory / schedules and showing preserved values
  // in the Pre-Import Preview.
  const reconcileClientRow = useMemo(() => {
    return (parsed: ParsedImportRow): ParsedImportRow => {
      if (!parsed.valid) return parsed;
      const rawClientId = String(parsed.payload.clientId ?? '').trim();
      const rawClientName = String(parsed.payload.clientName ?? '').trim();
      const existing =
        existingClientByDocId.get(parsed.docId) ??
        (rawClientId ? existingClientByNormId.get(normalizeClientIdKey(rawClientId)) : undefined);
      if (!existing) {
        if (!rawClientName) {
          return {
            ...parsed,
            valid: false,
            reason: 'Missing required Client Name',
            payload: {},
            preview: { clientId: rawClientId },
          };
        }
        return parsed;
      }

      const present = parsed.matchMeta?.presentColumns;
      const existingRecord = existing as unknown as Record<string, unknown>;
      const nextPayload: Record<string, unknown> = {};

      const candidateKeys = new Set<string>([
        ...Object.keys(parsed.payload),
        'clientId',
        'clientName',
        'companyNo',
        'tin',
        'fye',
        'taxPic',
        'category',
        'clientStatus',
        'smeStatus',
        'taxAgent',
        'myTaxAppointment',
        'eInvoiceStatus',
        'sstRegistered',
        'sstNo',
        'email',
        'ccEmail',
        'phone',
        'secondaryPhone',
        'contactPerson',
        'dateOfIncorporation',
        'dateOfCommencementBusiness',
        'dateOfEngagement',
        'dateOfResigned',
        'lastAgmDate',
        'cNumberCancellationDate',
        'eNumberCancellationDate',
        'taxCancellationRemarks',
        'auditor',
        'account',
        'eNumber',
        'specialRemarks',
        'personNo',
        'relationship',
        'engagementStatus',
        'taxPaymentService',
        'businessName',
        'businessType',
        'businessSsmNo',
        'businessENumber',
        'businessStartDate',
        'businessStatus',
        'firstYa',
        'firstYA',
        'firstYaStatus',
        'secondYa',
        'secondYaStatus',
        'groupId',
        'companySecretary',
        'registeredAddress',
        'correspondenceAddress',
        'oldRegNo',
        'principalActivity',
        'principalActivity1',
        'msicCode1',
        'principalActivity2',
        'msicCode2',
        'principalActivity3',
        'msicCode3',
        'feeBillingNotes',
        'eInvoiceImplDate',
        'maritalStatus',
        'spouseName',
        'spouseTin',
        'employerDetails',
        'businessHistory',
        'relatedPersons',
        'partnershipPartners',
        'yaMonitoring',
      ]);

      for (const key of candidateKeys) {
        if (key === 'businessHistory') continue; // Reconciled explicitly below

        const isColumnPresent = !present || present.has(key);
        if (isColumnPresent) {
          if (Object.prototype.hasOwnProperty.call(parsed.payload, key)) {
            nextPayload[key] = parsed.payload[key];
          } else if (present) {
            nextPayload[key] = '';
          }
        } else if (existingRecord[key] !== undefined) {
          nextPayload[key] = existingRecord[key];
        }
      }

      // Guarantee required identifiers never become blank on an existing record
      if (!String(nextPayload.clientId ?? '').trim()) {
        nextPayload.clientId = existing.clientId;
      }
      if (!String(nextPayload.clientName ?? '').trim()) {
        nextPayload.clientName = existing.clientName;
      }

      const hasExplicitHistory = Boolean(parsed.matchMeta?.hasExplicitBusinessHistory);
      const existingHistory = Array.isArray(existing.businessHistory)
        ? existing.businessHistory
        : [];

      if (hasExplicitHistory && (!present || present.has('businessHistory'))) {
        nextPayload.businessHistory = parsed.payload.businessHistory;
      } else if (existingHistory.length > 0) {
        nextPayload.businessHistory = existingHistory;
      } else {
        const mergedSeed = buildSeededPrimaryBusinessHistoryEntry({
          category: String(nextPayload.category || existing.category || ''),
          businessName: String(nextPayload.businessName || existing.businessName || ''),
          businessType: String(nextPayload.businessType || existing.businessType || ''),
          businessSsmNo: String(nextPayload.businessSsmNo || existing.businessSsmNo || ''),
          businessENumber: String(nextPayload.businessENumber || existing.businessENumber || ''),
          businessStartDate: String(
            nextPayload.businessStartDate || existing.businessStartDate || ''
          ),
          businessStatus: String(nextPayload.businessStatus || existing.businessStatus || ''),
        });
        if (mergedSeed) {
          nextPayload.businessHistory = [mergedSeed];
        } else if (existing.businessHistory !== undefined) {
          nextPayload.businessHistory = existingHistory;
        }
      }

      const finalClientId = String(nextPayload.clientId || existing.clientId || '');
      const finalClientName = String(nextPayload.clientName || existing.clientName || '');
      const finalCategory = String(nextPayload.category || existing.category || 'Corporate');
      const finalTin = String(nextPayload.tin ?? '');
      const finalFye = String(nextPayload.fye ?? '');
      const finalTaxPic = String(nextPayload.taxPic ?? '');
      const finalClientStatus = String(
        nextPayload.clientStatus || existing.clientStatus || 'Active'
      );

      const updatedFieldKeys = present
        ? Array.from(present).filter(
            (k) =>
              k !== 'clientId' &&
              k !== 'clientName' &&
              !(k === 'firstYA' && present.has('firstYa')) &&
              !(k === 'principalActivity' && present.has('principalActivity1'))
          )
        : [];
      const note = present
        ? updatedFieldKeys.length > 0
          ? `Updates existing (${updatedFieldKeys.length} field${
              updatedFieldKeys.length === 1 ? '' : 's'
            } · omitted fields preserved)`
          : 'Updates existing (omitted fields preserved)'
        : parsed.note;

      return {
        ...parsed,
        docId: existing.id,
        note,
        payload: nextPayload,
        preview: {
          ...parsed.preview,
          clientId: finalClientId || '—',
          clientName: finalClientName || '—',
          category: finalCategory || '—',
          tin: finalTin || '—',
          fye: finalFye || '—',
          taxPic: finalTaxPic || '—',
          clientStatus: finalClientStatus || '—',
        },
      };
    };
  }, [existingClientByDocId, existingClientByNormId]);

  // Existing CP204 lookup maps: match by CP204 ID first, then fall back to normalized Client ID + YA
  const { existingCp204ByDocOrId, existingCp204ByClientYa, existingCp204IdsList } = useMemo(() => {
    const byDocOrId = new Map<string, Cp204Record>();
    const byClientYa = new Map<string, Cp204Record>();
    const idsList: string[] = [];
    for (const rec of cp204Records) {
      byDocOrId.set(rec.id, rec);
      if (rec.cp204Id) {
        idsList.push(rec.cp204Id);
        byDocOrId.set(sanitizeDocId(rec.cp204Id, 'CP204'), rec);
        byDocOrId.set(rec.cp204Id.trim().toUpperCase(), rec);
      }
      const key = buildCp204ClientYaKey(rec.clientId, rec.ya);
      if (key && !byClientYa.has(key)) {
        byClientYa.set(key, rec);
      }
    }
    return {
      existingCp204ByDocOrId: byDocOrId,
      existingCp204ByClientYa: byClientYa,
      existingCp204IdsList: idsList,
    };
  }, [cp204Records]);

  const existingWorkDoneIds = useMemo(() => {
    const set = new Set<string>();
    for (const rec of workDoneRecords) {
      set.add(rec.id);
      set.add(sanitizeDocId(rec.workDoneId, 'WD'));
    }
    return set;
  }, [workDoneRecords]);

  // Existing Staff lookup maps so imports merge into existing Firestore docs by staffId/email
  const { existingStaffByStaffId, existingStaffByEmail } = useMemo(() => {
    const byStaffId = new Map<string, StaffMember>();
    const byEmail = new Map<string, StaffMember>();
    for (const s of staff) {
      const code = (s.staffId || '').trim().toUpperCase();
      if (code && !byStaffId.has(code)) byStaffId.set(code, s);
      const em = (s.email || '').trim().toLowerCase();
      if (em && !byEmail.has(em)) byEmail.set(em, s);
    }
    return { existingStaffByStaffId: byStaffId, existingStaffByEmail: byEmail };
  }, [staff]);

  const reconcileStaffRow = useMemo(() => {
    return (parsed: ParsedImportRow): ParsedImportRow => {
      if (!parsed.valid) return parsed;
      const staffId = String(parsed.payload.staffId ?? '').trim();
      const upperId = staffId.toUpperCase();
      const importedEmail = String(parsed.payload.email ?? '').trim().toLowerCase();
      const existing =
        existingStaffByStaffId.get(upperId) ??
        (importedEmail ? existingStaffByEmail.get(importedEmail) : undefined);

      if (!existing) {
        return {
          ...parsed,
          note: importedEmail ? undefined : 'Pending Google email (can be added later)',
        };
      }

      const existingEmailLower = (existing.email || '').trim().toLowerCase();
      const isProtectedAdmin =
        existing.role === 'Admin' &&
        (upperId === 'ADM' || upperId === 'EC' || existingEmailLower === 'tjwang.tax@gmail.com');

      const finalEmail = importedEmail || existingEmailLower;
      const finalRole: StaffRole = isProtectedAdmin
        ? 'Admin'
        : ((parsed.payload.role as StaffRole) || 'Staff');
      const finalActive =
        existingEmailLower === 'tjwang.tax@gmail.com' ? true : Boolean(parsed.payload.active);

      const noteParts = [`Merges existing doc (${existing.id})`];
      if (!importedEmail && existingEmailLower) {
        noteParts.push(`keeps ${existingEmailLower}`);
      }
      if (isProtectedAdmin) {
        noteParts.push('Admin role preserved');
      }

      return {
        ...parsed,
        docId: existing.id,
        note: noteParts.join(' · '),
        payload: {
          ...parsed.payload,
          email: finalEmail,
          role: finalRole,
          active: finalActive,
        },
        preview: {
          ...parsed.preview,
          email: finalEmail || '(Pending Email)',
          role: finalRole,
          active: finalActive ? 'Active' : 'Inactive',
        },
      };
    };
  }, [existingStaffByStaffId, existingStaffByEmail]);

  // Reconciles CP204 Master rows: matches existing Firestore records by CP204 ID first,
  // then falls back to normalized Client ID + YA (and deduplicates within the same upload)
  // so re-uploading an original Excel sheet updates rows in place and never creates duplicates.
  const reconcileCp204SheetRows = useMemo(() => {
    return (
      rawRows: Record<string, unknown>[],
      sharedByDocOrId?: Map<string, ResolvedCp204ParentRef>,
      sharedByClientYa?: Map<string, ResolvedCp204ParentRef>,
      sharedAllocatedIds?: string[]
    ): ParsedImportRow[] => {
      const allocatedIds = sharedAllocatedIds ?? [...existingCp204IdsList];
      const inFileByClientYa = new Map<string, ResolvedCp204ParentRef>();

      const registerParentRef = (ref: ResolvedCp204ParentRef, clientYaKey: string) => {
        if (clientYaKey) inFileByClientYa.set(clientYaKey, ref);
        if (sharedByDocOrId) {
          sharedByDocOrId.set(ref.docId, ref);
          sharedByDocOrId.set(sanitizeDocId(ref.cp204Id, 'CP204'), ref);
          sharedByDocOrId.set(ref.cp204Id.trim().toUpperCase(), ref);
        }
        if (sharedByClientYa && clientYaKey) {
          sharedByClientYa.set(clientYaKey, ref);
        }
      };

      return rawRows.map((raw, idx) => {
        const parsed = parseAndValidateRow('cp204', raw, idx + 1);
        if (!parsed.valid) return parsed;

        const rawCp204Id = String(parsed.payload.cp204Id ?? '').trim();
        const rawClientId = String(parsed.payload.clientId ?? '').trim();
        const rawClientName = String(parsed.payload.clientName ?? '').trim();
        const rawYa = String(parsed.payload.ya ?? '').trim();
        const clientYaKey =
          parsed.matchMeta?.clientYaKey || buildCp204ClientYaKey(rawClientId, rawYa);
        const present = new Set(parsed.matchMeta?.presentFields ?? []);

        // 1. Match existing Firestore CP204 record by CP204 ID first
        let matchedExisting: Cp204Record | undefined;
        let matchedByFallback = false;
        if (rawCp204Id) {
          matchedExisting =
            existingCp204ByDocOrId.get(sanitizeDocId(rawCp204Id, 'CP204')) ??
            existingCp204ByDocOrId.get(rawCp204Id.toUpperCase()) ??
            existingCp204ByDocOrId.get(rawCp204Id);
        }

        // 2. Fallback to normalized Client ID + YA (if CP204 ID is blank or didn't match)
        if (!matchedExisting && clientYaKey) {
          matchedExisting = existingCp204ByClientYa.get(clientYaKey);
          if (matchedExisting) matchedByFallback = true;
        }

        if (matchedExisting) {
          const resolvedDocId = matchedExisting.id;
          const resolvedCp204Id = matchedExisting.cp204Id || matchedExisting.id;
          const resolvedClientId = rawClientId || matchedExisting.clientId;
          const resolvedClientName = rawClientName || matchedExisting.clientName;
          const resolvedYa = rawYa || matchedExisting.ya;

          const finalOrigEst = present.has('originalEstimatedTax')
            ? Number(parsed.payload.originalEstimatedTax ?? 0) || 0
            : matchedExisting.originalEstimatedTax ?? 0;

          const effectiveRevisions = Array.isArray(parsed.payload.revisions)
            ? (parsed.payload.revisions as Cp204Revision[])
            : matchedExisting.revisions ?? [];

          const finalCurrEst = present.has('currentEstimatedTax')
            ? Number(parsed.payload.currentEstimatedTax ?? 0) || 0
            : computeCp204CurrentEstimatedTax(finalOrigEst, effectiveRevisions);

          const finalStatus = present.has('status')
            ? String(parsed.payload.status ?? 'In Progress')
            : matchedExisting.status || 'In Progress';

          const mergedPayload: Record<string, unknown> = {
            ...parsed.payload,
            cp204Id: resolvedCp204Id,
            clientId: resolvedClientId,
            clientName: resolvedClientName,
            ya: resolvedYa,
            fye: present.has('fye')
              ? parsed.payload.fye
              : matchedExisting.fye || '',
            basisPeriodStart: present.has('basisPeriodStart')
              ? parsed.payload.basisPeriodStart
              : matchedExisting.basisPeriodStart || '',
            basisPeriodEnd: present.has('basisPeriodEnd')
              ? parsed.payload.basisPeriodEnd
              : matchedExisting.basisPeriodEnd || '',
            originalEstimatedTax: finalOrigEst,
            originalSubmissionDate: present.has('originalSubmissionDate')
              ? parsed.payload.originalSubmissionDate
              : matchedExisting.originalSubmissionDate || '',
            currentEstimatedTax: finalCurrEst,
            statutoryCp204DueDate: present.has('statutoryCp204DueDate')
              ? parsed.payload.statutoryCp204DueDate
              : matchedExisting.statutoryCp204DueDate || '',
            pic: present.has('pic') ? parsed.payload.pic : matchedExisting.pic || '',
            reviewer: present.has('reviewer')
              ? parsed.payload.reviewer
              : matchedExisting.reviewer || '',
            status: finalStatus,
            acknowledgementUrl: present.has('acknowledgementUrl')
              ? parsed.payload.acknowledgementUrl
              : matchedExisting.acknowledgementUrl || '',
            remarks: present.has('remarks')
              ? parsed.payload.remarks
              : matchedExisting.remarks || '',
          };

          const resolvedKey =
            buildCp204ClientYaKey(resolvedClientId, resolvedYa) || clientYaKey;
          registerParentRef(
            {
              docId: resolvedDocId,
              cp204Id: resolvedCp204Id,
              clientId: resolvedClientId,
              clientName: resolvedClientName,
              ya: resolvedYa,
              revisions: effectiveRevisions,
            },
            resolvedKey
          );

          const note = matchedByFallback
            ? !rawCp204Id
              ? `Matched existing by Client ID + YA → ${resolvedCp204Id}`
              : `Matched existing ${resolvedCp204Id} by Client ID + YA (prevents duplicate)`
            : `Updates existing ${resolvedCp204Id}`;

          return {
            ...parsed,
            docId: resolvedDocId,
            note,
            payload: mergedPayload,
            preview: {
              ...parsed.preview,
              cp204Id: resolvedCp204Id,
              clientName: resolvedClientName,
              ya: resolvedYa,
              originalEstimatedTax: finalOrigEst,
              currentEstimatedTax: finalCurrEst,
              status: finalStatus,
            },
          };
        }

        // 3. New CP204 record (not yet in Firestore) — also deduplicate within the same upload by Client ID + YA
        const priorInFile = clientYaKey ? inFileByClientYa.get(clientYaKey) : undefined;
        const matchedClient = rawClientId
          ? existingClientByNormId.get(normalizeClientIdKey(rawClientId))
          : undefined;
        const resolvedClientName =
          rawClientName || priorInFile?.clientName || matchedClient?.clientName || '';

        if (!rawClientId || !resolvedClientName || !rawYa) {
          return {
            ...parsed,
            valid: false,
            reason:
              'New CP204 record requires Client ID, Client Name (or matching Client Master ID), and YA',
          };
        }

        let resolvedCp204Id: string;
        let resolvedDocId: string;
        let note: string | undefined;

        if (priorInFile) {
          resolvedCp204Id = priorInFile.cp204Id;
          resolvedDocId = priorInFile.docId;
          note = `Deduplicated with earlier row in file (${resolvedCp204Id})`;
        } else if (rawCp204Id) {
          resolvedCp204Id = rawCp204Id;
          resolvedDocId = sanitizeDocId(rawCp204Id, 'CP204');
          allocatedIds.push(resolvedCp204Id);
        } else {
          resolvedCp204Id = generateNextSequentialId('CP204', allocatedIds);
          resolvedDocId = sanitizeDocId(resolvedCp204Id, 'CP204');
          allocatedIds.push(resolvedCp204Id);
          note = `New Company + YA → auto-assigned ${resolvedCp204Id}`;
        }

        registerParentRef(
          {
            docId: resolvedDocId,
            cp204Id: resolvedCp204Id,
            clientId: rawClientId,
            clientName: resolvedClientName,
            ya: rawYa,
            revisions: Array.isArray(parsed.payload.revisions)
              ? (parsed.payload.revisions as Cp204Revision[])
              : [],
          },
          clientYaKey
        );

        return {
          ...parsed,
          docId: resolvedDocId,
          note,
          payload: {
            ...parsed.payload,
            cp204Id: resolvedCp204Id,
            clientName: resolvedClientName,
          },
          preview: {
            ...parsed.preview,
            cp204Id: resolvedCp204Id,
            clientName: resolvedClientName,
          },
        };
      });
    };
  }, [
    existingCp204ByDocOrId,
    existingCp204ByClientYa,
    existingCp204IdsList,
    existingClientByNormId,
  ]);

  // Reconciles CP204A Revisions and CP204 Instalments rows against parent CP204 records:
  // matches by CP204 ID first, then falls back to normalized Client ID + YA (and Month for CP204A).
  const reconcileCp204ChildRow = useMemo(() => {
    return (
      targetKey: 'cp204_revisions' | 'cp204_instalments',
      parsed: ParsedImportRow,
      parentByDocOrId: Map<string, ResolvedCp204ParentRef>,
      parentByClientYa: Map<string, ResolvedCp204ParentRef>
    ): ParsedImportRow => {
      if (!parsed.valid) return parsed;

      const rawCp204Id = String(parsed.payload.cp204Id ?? '').trim();
      const rawClientId = String(parsed.payload.clientId ?? '').trim();
      const rawYa = String(parsed.payload.ya ?? '').trim();
      const clientYaKey =
        parsed.matchMeta?.clientYaKey || buildCp204ClientYaKey(rawClientId, rawYa);

      let matchedParent: ResolvedCp204ParentRef | undefined;
      let matchedByFallback = false;

      // 1. Match parent by CP204 ID first
      if (rawCp204Id) {
        matchedParent =
          parentByDocOrId.get(sanitizeDocId(rawCp204Id, 'CP204')) ??
          parentByDocOrId.get(rawCp204Id.toUpperCase()) ??
          parentByDocOrId.get(rawCp204Id);
      }

      // 2. Fallback to normalized Client ID + YA when CP204 ID is blank or unmatched
      if (!matchedParent && clientYaKey) {
        matchedParent = parentByClientYa.get(clientYaKey);
        if (matchedParent) matchedByFallback = true;
      }

      if (!matchedParent) {
        const refLabel = rawCp204Id
          ? `CP204 ID "${rawCp204Id}"`
          : `Client ID "${rawClientId || '—'}" + YA "${rawYa || '—'}"`;
        return {
          ...parsed,
          valid: false,
          reason: `Parent CP204 record (${refLabel}) not found — import CP204 Master first`,
        };
      }

      if (targetKey === 'cp204_revisions') {
        const importedRev = parsed.payload.revision as Cp204Revision;
        const present = new Set(parsed.matchMeta?.presentFields ?? []);
        const existingMonthRev = matchedParent.revisions.find(
          (r) => r.revisionMonth === importedRev.revisionMonth
        );

        const finalPrev = present.has('previousEstimatedTax')
          ? importedRev.previousEstimatedTax
          : existingMonthRev?.previousEstimatedTax ?? importedRev.previousEstimatedTax;
        const finalProp = present.has('proposedEstimatedTax')
          ? importedRev.proposedEstimatedTax
          : existingMonthRev?.proposedEstimatedTax ?? importedRev.proposedEstimatedTax;

        const mergedRev: Cp204Revision = {
          revisionId: parsed.matchMeta?.hasExplicitRevisionId
            ? importedRev.revisionId
            : existingMonthRev?.revisionId || `${matchedParent.docId}-R${importedRev.revisionMonth}`,
          revisionMonth: importedRev.revisionMonth,
          previousEstimatedTax: finalPrev,
          proposedEstimatedTax: finalProp,
          variance: Math.round((finalProp - finalPrev) * 100) / 100,
          reason: present.has('reason') ? importedRev.reason : existingMonthRev?.reason ?? '',
          reviewStatus: present.has('reviewStatus')
            ? importedRev.reviewStatus
            : existingMonthRev?.reviewStatus ?? importedRev.reviewStatus,
          pic: present.has('pic') ? importedRev.pic : existingMonthRev?.pic ?? '',
          reviewer: present.has('reviewer')
            ? importedRev.reviewer
            : existingMonthRev?.reviewer ?? '',
          submissionDeadline: present.has('submissionDeadline')
            ? importedRev.submissionDeadline
            : existingMonthRev?.submissionDeadline ?? '',
          submissionDate: present.has('submissionDate')
            ? importedRev.submissionDate
            : existingMonthRev?.submissionDate ?? '',
          acknowledgementUrl: present.has('acknowledgementUrl')
            ? importedRev.acknowledgementUrl
            : existingMonthRev?.acknowledgementUrl ?? '',
          remarks: present.has('remarks') ? importedRev.remarks : existingMonthRev?.remarks ?? '',
        };

        const actionLabel = existingMonthRev
          ? `updates ${mergedRev.revisionMonth}th Month`
          : `adds ${mergedRev.revisionMonth}th Month`;
        const note = matchedByFallback
          ? `Matched ${matchedParent.cp204Id} by Client ID + YA · ${actionLabel}`
          : existingMonthRev
          ? `Updates existing ${mergedRev.revisionMonth}th Month on ${matchedParent.cp204Id}`
          : undefined;

        return {
          ...parsed,
          docId: `${matchedParent.docId}_M${mergedRev.revisionMonth}`,
          parentDocId: matchedParent.docId,
          note,
          payload: {
            ...parsed.payload,
            cp204Id: matchedParent.cp204Id,
            revision: mergedRev,
          },
          preview: {
            ...parsed.preview,
            cp204Id: matchedParent.cp204Id,
            proposedEstimatedTax: mergedRev.proposedEstimatedTax,
            submissionDate: mergedRev.submissionDate || '—',
            reviewStatus: mergedRev.reviewStatus,
          },
        };
      }

      // cp204_instalments
      const inst = parsed.payload.instalment as Cp204Instalment;
      const note = matchedByFallback
        ? `Matched ${matchedParent.cp204Id} by Client ID + YA`
        : undefined;
      return {
        ...parsed,
        docId: `${matchedParent.docId}_I${inst.instalmentNo}`,
        parentDocId: matchedParent.docId,
        note,
        payload: {
          ...parsed.payload,
          cp204Id: matchedParent.cp204Id,
          instalment: {
            ...inst,
            instalmentId:
              inst.instalmentId && !inst.instalmentId.startsWith('CP204-I')
                ? inst.instalmentId
                : `${matchedParent.docId}-I${String(inst.instalmentNo).padStart(2, '0')}`,
          },
        },
        preview: {
          ...parsed.preview,
          cp204Id: matchedParent.cp204Id,
        },
      };
    };
  }, []);

  // Resolve effective target for each uploaded sheet
  const resolvedSheets = useMemo(() => {
    return uploadedSheets.map((sheet) => {
      let target: ImportTargetKey | null;
      if (mode !== 'full_combined') {
        target = sheet.detectedTarget;
      } else if (Object.prototype.hasOwnProperty.call(targetOverrides, sheet.sourceName)) {
        const ov = targetOverrides[sheet.sourceName];
        target = ov === '' ? null : ov;
      } else {
        target = sheet.detectedTarget;
      }
      return { ...sheet, target };
    });
  }, [uploadedSheets, mode, targetOverrides]);

  // In single-collection mode, select the matching sheet from a combined upload (or fallback to explicit/only sheet)
  const activeSingleSheet = useMemo<UploadedSheetEntry | null>(() => {
    if (mode === 'full_combined' || uploadedSheets.length === 0) return null;
    if (uploadedSheets.length === 1) return uploadedSheets[0];
    const explicit = uploadedSheets.find((s) => s.sourceName === previewSheetName);
    if (explicit) return explicit;
    const exactMatch = uploadedSheets.find((s) => s.detectedTarget === mode);
    return exactMatch ?? uploadedSheets[0];
  }, [mode, uploadedSheets, previewSheetName]);

  // Build validated plans for Full Combined mode (with cross-sheet parent awareness!)
  const combinedPlans = useMemo<ValidatedSheetPlan[]>(() => {
    if (mode !== 'full_combined' || resolvedSheets.length === 0) return [];

    // Seed parent CP204 lookup maps from live Firestore records
    const pendingCp204ByDocOrId = new Map<string, ResolvedCp204ParentRef>();
    const pendingCp204ByClientYa = new Map<string, ResolvedCp204ParentRef>();
    for (const rec of cp204Records) {
      const ref: ResolvedCp204ParentRef = {
        docId: rec.id,
        cp204Id: rec.cp204Id || rec.id,
        clientId: rec.clientId,
        clientName: rec.clientName,
        ya: rec.ya,
        revisions: rec.revisions ?? [],
      };
      pendingCp204ByDocOrId.set(rec.id, ref);
      if (rec.cp204Id) {
        pendingCp204ByDocOrId.set(sanitizeDocId(rec.cp204Id, 'CP204'), ref);
        pendingCp204ByDocOrId.set(rec.cp204Id.trim().toUpperCase(), ref);
      }
      const key = buildCp204ClientYaKey(rec.clientId, rec.ya);
      if (key && !pendingCp204ByClientYa.has(key)) {
        pendingCp204ByClientYa.set(key, ref);
      }
    }

    const pendingWorkDoneIds = new Set<string>(existingWorkDoneIds);
    const preReconciledCp204Sheets = new Map<string, ParsedImportRow[]>();
    const sharedAllocatedCp204Ids = [...existingCp204IdsList];

    // First pass: reconcile CP204 Master & collect Work Done parent IDs from the SAME upload
    for (const s of resolvedSheets) {
      if (s.target === 'cp204') {
        const reconciled = reconcileCp204SheetRows(
          s.rows,
          pendingCp204ByDocOrId,
          pendingCp204ByClientYa,
          sharedAllocatedCp204Ids
        );
        preReconciledCp204Sheets.set(s.sourceName, reconciled);
      } else if (s.target === 'workDone') {
        s.rows.forEach((raw, idx) => {
          const parsed = parseAndValidateRow('workDone', raw, idx + 1);
          if (parsed.valid && parsed.docId) pendingWorkDoneIds.add(parsed.docId);
        });
      }
    }

    // Second pass: validate every sheet in strict dependency order
    const plans: ValidatedSheetPlan[] = resolvedSheets.map((sheet) => {
      if (!sheet.target) {
        return {
          sourceName: sheet.sourceName,
          target: null,
          orderIndex: 999,
          totalRows: sheet.rows.length,
          validRows: [],
          invalidRows: [],
          validatedRows: [],
          newCount: 0,
          updateCount: 0,
        };
      }

      const targetKey = sheet.target;
      const def = getTargetDefinition(targetKey);
      const existingSet = existingDocIdsByCollection[def.collection] ?? new Set<string>();

      const validatedRows =
        targetKey === 'cp204' && preReconciledCp204Sheets.has(sheet.sourceName)
          ? preReconciledCp204Sheets.get(sheet.sourceName)!
          : sheet.rows.map((raw, idx) => {
              let parsed = parseAndValidateRow(targetKey, raw, idx + 1);
              if (!parsed.valid) return parsed;

              if (targetKey === 'clients') {
                parsed = reconcileClientRow(parsed);
              } else if (targetKey === 'staff') {
                parsed = reconcileStaffRow(parsed);
              } else if (targetKey === 'cp204_revisions' || targetKey === 'cp204_instalments') {
                parsed = reconcileCp204ChildRow(
                  targetKey,
                  parsed,
                  pendingCp204ByDocOrId,
                  pendingCp204ByClientYa
                );
              } else if (targetKey === 'workDone_allocations') {
                if (!parsed.parentDocId || !pendingWorkDoneIds.has(parsed.parentDocId)) {
                  return {
                    ...parsed,
                    valid: false,
                    reason: `Parent Work Done record "${String(parsed.payload.workDoneId || '')}" not found in Firestore or in this file`,
                  };
                }
              } else if (targetKey === 'history' && existingSet.has(parsed.docId)) {
                return {
                  ...parsed,
                  valid: false,
                  reason: `History ID "${parsed.docId}" already exists (immutable audit log)`,
                };
              }

              return parsed;
            });

      const validRows = validatedRows.filter((r) => r.valid);
      const invalidRows = validatedRows.filter((r) => !r.valid);

      let newCount = 0;
      let updateCount = 0;
      if (def.isChildMerge) {
        updateCount = new Set(validRows.map((r) => r.parentDocId).filter(Boolean)).size;
      } else {
        const seen = new Set<string>();
        for (const r of validRows) {
          if (seen.has(r.docId)) continue;
          seen.add(r.docId);
          if (existingSet.has(r.docId)) updateCount += 1;
          else newCount += 1;
        }
      }

      return {
        sourceName: sheet.sourceName,
        target: targetKey,
        orderIndex: getOrderIndex(targetKey),
        totalRows: sheet.rows.length,
        validRows,
        invalidRows,
        validatedRows,
        newCount,
        updateCount,
      };
    });

    return plans.sort((a, b) => a.orderIndex - b.orderIndex);
  }, [
    mode,
    resolvedSheets,
    cp204Records,
    existingCp204IdsList,
    existingWorkDoneIds,
    existingDocIdsByCollection,
    reconcileClientRow,
    reconcileStaffRow,
    reconcileCp204SheetRows,
    reconcileCp204ChildRow,
  ]);

  // Build validated plan for Single-Collection mode
  const singlePlan = useMemo<ValidatedSheetPlan | null>(() => {
    if (mode === 'full_combined' || !activeSingleSheet) return null;
    const targetKey = mode;
    const def = getTargetDefinition(targetKey);
    const existingSet = existingDocIdsByCollection[def.collection] ?? new Set<string>();

    let validatedRows: ParsedImportRow[];
    if (targetKey === 'cp204') {
      validatedRows = reconcileCp204SheetRows(activeSingleSheet.rows);
    } else {
      const parentByDocOrId = new Map<string, ResolvedCp204ParentRef>();
      const parentByClientYa = new Map<string, ResolvedCp204ParentRef>();
      if (targetKey === 'cp204_revisions' || targetKey === 'cp204_instalments') {
        for (const rec of cp204Records) {
          const ref: ResolvedCp204ParentRef = {
            docId: rec.id,
            cp204Id: rec.cp204Id || rec.id,
            clientId: rec.clientId,
            clientName: rec.clientName,
            ya: rec.ya,
            revisions: rec.revisions ?? [],
          };
          parentByDocOrId.set(rec.id, ref);
          if (rec.cp204Id) {
            parentByDocOrId.set(sanitizeDocId(rec.cp204Id, 'CP204'), ref);
            parentByDocOrId.set(rec.cp204Id.trim().toUpperCase(), ref);
          }
          const key = buildCp204ClientYaKey(rec.clientId, rec.ya);
          if (key && !parentByClientYa.has(key)) {
            parentByClientYa.set(key, ref);
          }
        }
      }

      validatedRows = activeSingleSheet.rows.map((raw, idx) => {
        let parsed = parseAndValidateRow(targetKey, raw, idx + 1);
        if (!parsed.valid) return parsed;

        if (targetKey === 'clients') {
          parsed = reconcileClientRow(parsed);
        } else if (targetKey === 'staff') {
          parsed = reconcileStaffRow(parsed);
        } else if (targetKey === 'cp204_revisions' || targetKey === 'cp204_instalments') {
          parsed = reconcileCp204ChildRow(targetKey, parsed, parentByDocOrId, parentByClientYa);
        } else if (targetKey === 'workDone_allocations') {
          if (!parsed.parentDocId || !existingWorkDoneIds.has(parsed.parentDocId)) {
            return {
              ...parsed,
              valid: false,
              reason: `Parent Work Done record "${String(parsed.payload.workDoneId || '')}" not found — import Work Done first`,
            };
          }
        } else if (targetKey === 'history' && existingSet.has(parsed.docId)) {
          return {
            ...parsed,
            valid: false,
            reason: `History ID "${parsed.docId}" already exists (immutable audit log)`,
          };
        }

        return parsed;
      });
    }

    const validRows = validatedRows.filter((r) => r.valid);
    const invalidRows = validatedRows.filter((r) => !r.valid);

    let newCount = 0;
    let updateCount = 0;
    if (def.isChildMerge) {
      updateCount = new Set(validRows.map((r) => r.parentDocId).filter(Boolean)).size;
    } else {
      const seen = new Set<string>();
      for (const r of validRows) {
        if (seen.has(r.docId)) continue;
        seen.add(r.docId);
        if (existingSet.has(r.docId)) updateCount += 1;
        else newCount += 1;
      }
    }

    return {
      sourceName: activeSingleSheet.sourceName,
      target: targetKey,
      orderIndex: getOrderIndex(targetKey),
      totalRows: activeSingleSheet.rows.length,
      validRows,
      invalidRows,
      validatedRows,
      newCount,
      updateCount,
    };
  }, [
    mode,
    activeSingleSheet,
    cp204Records,
    existingWorkDoneIds,
    existingDocIdsByCollection,
    reconcileClientRow,
    reconcileStaffRow,
    reconcileCp204SheetRows,
    reconcileCp204ChildRow,
  ]);

  // Combined totals across all active mapped sheets
  const combinedTotals = useMemo(() => {
    const mapped = combinedPlans.filter((p) => p.target !== null);
    const totalRows = mapped.reduce((s, p) => s + p.totalRows, 0);
    const validRows = mapped.reduce((s, p) => s + p.validRows.length, 0);
    const invalidRows = mapped.reduce((s, p) => s + p.invalidRows.length, 0);
    const runnableSheets = mapped.filter((p) => p.validRows.length > 0).length;
    return {
      detectedSheets: mapped.length,
      unmatchedSheets: combinedPlans.length - mapped.length,
      totalRows,
      validRows,
      invalidRows,
      runnableSheets,
    };
  }, [combinedPlans]);

  // Active preview plan (either selected sheet in combined mode or the single plan)
  const activePreviewPlan = useMemo<ValidatedSheetPlan | null>(() => {
    if (mode !== 'full_combined') return singlePlan;
    if (combinedPlans.length === 0) return null;
    const matched = combinedPlans.find((p) => p.sourceName === previewSheetName);
    return matched ?? combinedPlans.find((p) => p.target !== null) ?? combinedPlans[0];
  }, [mode, singlePlan, combinedPlans, previewSheetName]);

  if (!canAccessAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
        <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto mb-2" />
        <h3 className="font-display font-bold text-sm text-slate-900">
          Admin / Manager-HOD Privileges Required
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          Bulk Data Import is restricted to Admin and Manager-HOD users.
        </p>
      </div>
    );
  }

  const resetFile = () => {
    setFileName('');
    setUploadedSheets([]);
    setTargetOverrides({});
    setPreviewSheetName('');
    setParseError(null);
    setRunResults([]);
    setActiveStepInfo(null);
    setShowInvalidDetails(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Multi-sheet .xlsx, combined .json ({ sheets: {...} } or { Clients: [...], Jobs: [...] }), single array .json, and .csv parser
  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setParseError(null);
    setRunResults([]);
    setActiveStepInfo(null);
    setTargetOverrides({});
    setFileName(file.name);

    const fileTargetHint = detectImportTargetFromFilename(file.name);
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

    try {
      const extracted: UploadedSheetEntry[] = [];

      if (ext === 'json') {
        const text = await file.text();
        const parsed = JSON.parse(text) as unknown;

        if (Array.isArray(parsed)) {
          const rows = parsed.filter(
            (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
          );
          extracted.push({
            sourceName: file.name.replace(/\.json$/i, ''),
            rows,
            detectedTarget: fileTargetHint,
          });
        } else if (parsed && typeof parsed === 'object') {
          const root = parsed as Record<string, unknown>;

          // Support nested container like { sheets: { Clients: [...], Jobs: [...] } } or { data: { ... } }
          let container: Record<string, unknown> = root;
          for (const nestedKey of ['sheets', 'tables', 'collections', 'data']) {
            const candidate = root[nestedKey];
            if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
              const subEntries = Object.values(candidate as Record<string, unknown>);
              if (subEntries.some((v) => Array.isArray(v))) {
                container = candidate as Record<string, unknown>;
                break;
              }
            }
          }

          // Check for single-table wrapper { rows: [...] } / { data: [...] } / { records: [...] }
          const singleWrapperKeys = ['rows', 'data', 'records', 'items'];
          const topLevelArrayKeys = Object.keys(container).filter((k) => Array.isArray(container[k]));

          if (
            topLevelArrayKeys.length === 1 &&
            singleWrapperKeys.includes(topLevelArrayKeys[0].toLowerCase())
          ) {
            const arr = container[topLevelArrayKeys[0]] as unknown[];
            const rows = arr.filter(
              (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
            );
            extracted.push({
              sourceName: file.name.replace(/\.json$/i, ''),
              rows,
              detectedTarget: fileTargetHint,
            });
          } else {
            // Combined JSON object: extract every array property
            for (const key of topLevelArrayKeys) {
              const arr = container[key] as unknown[];
              const rows = arr.filter(
                (item): item is Record<string, unknown> =>
                  Boolean(item && typeof item === 'object')
              );
              extracted.push({
                sourceName: key,
                rows,
                detectedTarget: detectImportTargetFromFilename(key) ?? (topLevelArrayKeys.length === 1 ? fileTargetHint : null),
              });
            }
          }
        }

        if (extracted.length === 0) {
          setParseError(
            'JSON file did not contain any recognizable array of records or sheet objects.'
          );
          setUploadedSheets([]);
          return;
        }
      } else if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
        const buf = await file.arrayBuffer();
        const workbook = XLSX.read(buf, { type: 'array', cellDates: true });
        if (!workbook.SheetNames.length) {
          setParseError('Workbook contains no sheets.');
          setUploadedSheets([]);
          return;
        }

        for (const sheetName of workbook.SheetNames) {
          const ws = workbook.Sheets[sheetName];
          const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
          const detected =
            detectImportTargetFromFilename(sheetName) ??
            (workbook.SheetNames.length === 1 ? fileTargetHint : null);
          extracted.push({
            sourceName: sheetName,
            rows,
            detectedTarget: detected,
          });
        }
      } else {
        setParseError('Unsupported file type. Please upload a .json, .xlsx, .xls, or .csv file.');
        setUploadedSheets([]);
        return;
      }

      setUploadedSheets(extracted);

      // Pick sensible initial preview sheet
      const firstDetected = extracted.find((e) => e.detectedTarget !== null) ?? extracted[0];
      setPreviewSheetName(firstDetected?.sourceName ?? '');

      // Auto-select target if single sheet uploaded while in a mismatched single-collection mode
      if (extracted.length === 1 && extracted[0].detectedTarget && mode !== 'full_combined') {
        setMode(extracted[0].detectedTarget);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setParseError(`Failed to parse file: ${msg}`);
      setUploadedSheets([]);
    }
  };

  // Core reusable executor for a list of ValidatedSheetPlans in strict dependency order
  const executePlans = async (plansToRun: ValidatedSheetPlan[]) => {
    if (!canAccessAdmin || committing) return;
    const runnable = plansToRun
      .filter((p): p is ValidatedSheetPlan & { target: ImportTargetKey } => p.target !== null)
      .sort((a, b) => a.orderIndex - b.orderIndex);

    if (runnable.length === 0) {
      showToast('No mapped collections ready to import.', 'warning');
      return;
    }

    const actorEmail = (auth.currentUser?.email || user?.email || '').trim();
    const collectionsWithoutCreatedBy = new Set(['staff', 'settings', 'history']);

    // Clone live state maps so parent records committed in earlier steps are immediately visible to child steps
    const runtimeExisting: Record<string, Set<string>> = {};
    for (const [k, s] of Object.entries(existingDocIdsByCollection)) {
      runtimeExisting[k] = new Set(s);
    }

    const runtimeCp204 = new Map<string, RuntimeParentCp204>();
    for (const rec of cp204Records) {
      const entry: RuntimeParentCp204 = {
        id: rec.id,
        cp204Id: rec.cp204Id || rec.id,
        originalEstimatedTax: rec.originalEstimatedTax ?? 0,
        revisions: [...(rec.revisions ?? [])],
        instalments: [...(rec.instalments ?? [])],
      };
      runtimeCp204.set(rec.id, entry);
      if (rec.cp204Id) {
        runtimeCp204.set(sanitizeDocId(rec.cp204Id, 'CP204'), entry);
      }
    }

    const runtimeWorkDone = new Map<string, RuntimeParentWorkDone>();
    for (const rec of workDoneRecords) {
      const entry: RuntimeParentWorkDone = {
        id: rec.id,
        feeAllocations: [...(rec.feeAllocations ?? [])],
      };
      runtimeWorkDone.set(rec.id, entry);
      runtimeWorkDone.set(sanitizeDocId(rec.workDoneId, 'WD'), entry);
    }

    // Initialize results list
    const initialResults: CollectionRunResult[] = runnable.map((p) => {
      const def = getTargetDefinition(p.target);
      return {
        sourceName: p.sourceName,
        target: p.target,
        label: def.label,
        collection: def.collection,
        status: p.validRows.length === 0 ? 'skipped' : 'queued',
        done: 0,
        total: p.validRows.length,
        created: 0,
        updated: 0,
        skipped: p.invalidRows.length,
        errors: [],
      };
    });

    setCommitting(true);
    setRunResults(initialResults);

    const workingResults = initialResults.map((r) => ({ ...r, errors: [...r.errors] }));
    const syncResults = () => setRunResults(workingResults.map((r) => ({ ...r, errors: [...r.errors] })));

    for (let stepIdx = 0; stepIdx < runnable.length; stepIdx++) {
      const plan = runnable[stepIdx];
      const def = getTargetDefinition(plan.target);
      const colName = def.collection;
      const res = workingResults[stepIdx];

      if (plan.validRows.length === 0) {
        res.status = 'skipped';
        syncResults();
        continue;
      }

      res.status = 'running';
      syncResults();

      const ops: WriteOp[] = [];

      if (plan.target === 'cp204_revisions') {
        const grouped = new Map<string, Cp204Revision[]>();
        const firstRowByParent = new Map<string, number>();
        for (const r of plan.validRows) {
          const parent = r.parentDocId ? runtimeCp204.get(r.parentDocId) : undefined;
          if (!parent) {
            res.skipped += 1;
            continue;
          }
          if (!firstRowByParent.has(parent.id)) firstRowByParent.set(parent.id, r.rowNumber);
          const arr = grouped.get(parent.id) ?? [];
          arr.push(r.payload.revision as Cp204Revision);
          grouped.set(parent.id, arr);
        }

        for (const [parentId, newRevs] of grouped.entries()) {
          const parent = runtimeCp204.get(parentId);
          if (!parent) continue;
          const byMonth = new Map<string, Cp204Revision>();
          for (const existing of parent.revisions) byMonth.set(existing.revisionMonth, existing);
          for (const rev of newRevs) byMonth.set(rev.revisionMonth, rev);

          const order = ['6', '9', '11'];
          const merged = Array.from(byMonth.values())
            .sort((a, b) => order.indexOf(a.revisionMonth) - order.indexOf(b.revisionMonth))
            .slice(0, 20);
          parent.revisions = merged;
          const computedCurrentTax = computeCp204CurrentEstimatedTax(
            parent.originalEstimatedTax,
            merged
          );
          ops.push({
            docId: parentId,
            rowNumber: firstRowByParent.get(parentId) ?? 0,
            isUpdate: true,
            data: sanitizeFirestorePayload({
              revisions: merged,
              currentEstimatedTax: computedCurrentTax,
              updatedBy: actorEmail,
              updatedAt: serverTimestamp(),
            }),
          });
        }
      } else if (plan.target === 'cp204_instalments') {
        const grouped = new Map<string, Cp204Instalment[]>();
        const firstRowByParent = new Map<string, number>();
        for (const r of plan.validRows) {
          const parent = r.parentDocId ? runtimeCp204.get(r.parentDocId) : undefined;
          if (!parent) {
            res.skipped += 1;
            continue;
          }
          if (!firstRowByParent.has(parent.id)) firstRowByParent.set(parent.id, r.rowNumber);
          const arr = grouped.get(parent.id) ?? [];
          arr.push(r.payload.instalment as Cp204Instalment);
          grouped.set(parent.id, arr);
        }

        for (const [parentId, newInsts] of grouped.entries()) {
          const parent = runtimeCp204.get(parentId);
          if (!parent) continue;
          const byNo = new Map<number, Cp204Instalment>();
          for (const existing of parent.instalments) byNo.set(existing.instalmentNo, existing);
          for (const inst of newInsts) byNo.set(inst.instalmentNo, inst);

          const merged = Array.from(byNo.values())
            .sort((a, b) => a.instalmentNo - b.instalmentNo)
            .slice(0, 36);
          parent.instalments = merged;
          ops.push({
            docId: parentId,
            rowNumber: firstRowByParent.get(parentId) ?? 0,
            isUpdate: true,
            data: sanitizeFirestorePayload({
              instalments: merged,
              updatedBy: actorEmail,
              updatedAt: serverTimestamp(),
            }),
          });
        }
      } else if (plan.target === 'workDone_allocations') {
        const grouped = new Map<string, WorkDoneFeeAllocation[]>();
        const firstRowByParent = new Map<string, number>();
        for (const r of plan.validRows) {
          const parent = r.parentDocId ? runtimeWorkDone.get(r.parentDocId) : undefined;
          if (!parent) {
            res.skipped += 1;
            continue;
          }
          if (!firstRowByParent.has(parent.id)) firstRowByParent.set(parent.id, r.rowNumber);
          const arr = grouped.get(parent.id) ?? [];
          arr.push(r.payload.allocation as WorkDoneFeeAllocation);
          grouped.set(parent.id, arr);
        }

        for (const [parentId, newAllocs] of grouped.entries()) {
          const parent = runtimeWorkDone.get(parentId);
          if (!parent) continue;
          const byLine = new Map<number, WorkDoneFeeAllocation>();
          for (const existing of parent.feeAllocations) byLine.set(existing.lineNo, existing);
          for (const a of newAllocs) byLine.set(a.lineNo, a);

          const merged = Array.from(byLine.values())
            .sort((a, b) => a.lineNo - b.lineNo)
            .slice(0, 50);
          parent.feeAllocations = merged;
          ops.push({
            docId: parentId,
            rowNumber: firstRowByParent.get(parentId) ?? 0,
            isUpdate: true,
            data: sanitizeFirestorePayload({
              feeAllocations: merged,
              pricingMode: 'Individual Allocation',
              updatedBy: actorEmail,
              updatedAt: serverTimestamp(),
            }),
          });
        }
      } else {
        const deduped = new Map<string, ParsedImportRow>();
        for (const r of plan.validRows) deduped.set(r.docId, r);

        const existingSet = runtimeExisting[colName] ?? new Set<string>();

        for (const [docId, r] of deduped.entries()) {
          const isUpdate = existingSet.has(docId);

          if (plan.target === 'history') {
            if (isUpdate) {
              res.skipped += 1;
              continue;
            }
            ops.push({
              docId,
              rowNumber: r.rowNumber,
              isUpdate: false,
              data: sanitizeFirestorePayload({
                ...r.payload,
                timestamp: serverTimestamp(),
              }),
            });
            continue;
          }

          const basePayload: Record<string, unknown> = {
            ...r.payload,
            updatedAt: serverTimestamp(),
          };
          if (!collectionsWithoutCreatedBy.has(colName)) {
            basePayload.updatedBy = actorEmail;
            if (!isUpdate) basePayload.createdBy = actorEmail;
          }
          if (!isUpdate) {
            basePayload.createdAt = serverTimestamp();
          }

          ops.push({
            docId,
            rowNumber: r.rowNumber,
            isUpdate,
            data: sanitizeFirestorePayload(basePayload),
          });
        }
      }

      const recordOpSuccess = (op: WriteOp, effectiveIsUpdate: boolean) => {
        if (effectiveIsUpdate) res.updated += 1;
        else res.created += 1;

        runtimeExisting[colName]?.add(op.docId);
        if (plan.target === 'cp204') {
          const prevParent = runtimeCp204.get(op.docId);
          const resolvedCp204Id = String(op.data.cp204Id ?? prevParent?.cp204Id ?? op.docId);
          const updatedParent: RuntimeParentCp204 = {
            id: op.docId,
            cp204Id: resolvedCp204Id,
            originalEstimatedTax:
              Number(op.data.originalEstimatedTax ?? prevParent?.originalEstimatedTax ?? 0) || 0,
            revisions: Array.isArray(op.data.revisions)
              ? (op.data.revisions as Cp204Revision[])
              : prevParent?.revisions ?? [],
            instalments: Array.isArray(op.data.instalments)
              ? (op.data.instalments as Cp204Instalment[])
              : prevParent?.instalments ?? [],
          };
          runtimeCp204.set(op.docId, updatedParent);
          runtimeCp204.set(sanitizeDocId(resolvedCp204Id, 'CP204'), updatedParent);
        } else if (plan.target === 'workDone' && !runtimeWorkDone.has(op.docId)) {
          const newParent: RuntimeParentWorkDone = {
            id: op.docId,
            feeAllocations: Array.isArray(op.data.feeAllocations)
              ? (op.data.feeAllocations as WorkDoneFeeAllocation[])
              : [],
          };
          runtimeWorkDone.set(op.docId, newParent);
        }
      };

      res.total = ops.length;
      res.done = 0;
      setActiveStepInfo({
        stepIndex: stepIdx + 1,
        totalSteps: runnable.length,
        label: def.label,
        done: 0,
        total: ops.length,
      });
      syncResults();

      for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
        const chunk = ops.slice(i, i + BATCH_CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          batch.set(doc(db, colName, op.docId), op.data, { merge: true });
        }

        try {
          await batch.commit();
          for (const op of chunk) {
            recordOpSuccess(op, op.isUpdate);
          }
        } catch {
          // Automatic fallback: split failed 400-doc batch into 25-doc sub-chunks,
          // then auto-heal and diagnose any individual failing document via getDoc + setDoc.
          for (let j = 0; j < chunk.length; j += FALLBACK_SUB_CHUNK_SIZE) {
            const subChunk = chunk.slice(j, j + FALLBACK_SUB_CHUNK_SIZE);
            const subBatch = writeBatch(db);
            for (const op of subChunk) {
              subBatch.set(doc(db, colName, op.docId), op.data, { merge: true });
            }

            try {
              await subBatch.commit();
              for (const op of subChunk) {
                recordOpSuccess(op, op.isUpdate);
              }
            } catch {
              // Single-document auto-heal & exact row-level failure diagnosis
              for (const op of subChunk) {
                const docRef = doc(db, colName, op.docId);
                let effectiveIsUpdate = op.isUpdate;
                let adjusted: Record<string, unknown> = sanitizeFirestorePayload({ ...op.data });

                try {
                  const snap = await getDoc(docRef);
                  effectiveIsUpdate = snap.exists();

                  if (plan.target === 'history' && effectiveIsUpdate) {
                    res.skipped += 1;
                    runtimeExisting[colName]?.add(op.docId);
                    continue;
                  }

                  if (effectiveIsUpdate) {
                    delete adjusted.createdAt;
                    delete adjusted.createdBy;
                    if (plan.target !== 'history') {
                      adjusted.updatedAt = serverTimestamp();
                      if (!collectionsWithoutCreatedBy.has(colName)) {
                        adjusted.updatedBy = actorEmail;
                      }
                    }
                  } else if (plan.target === 'history') {
                    adjusted.timestamp = serverTimestamp();
                  } else {
                    adjusted.createdAt = serverTimestamp();
                    adjusted.updatedAt = serverTimestamp();
                    if (!collectionsWithoutCreatedBy.has(colName)) {
                      adjusted.createdBy = actorEmail;
                      adjusted.updatedBy = actorEmail;
                    }
                  }

                  adjusted = sanitizeFirestorePayload(adjusted);
                  await setDoc(docRef, adjusted, { merge: true });
                  recordOpSuccess(op, effectiveIsUpdate);
                } catch (singleErr) {
                  const errMsg = singleErr instanceof Error ? singleErr.message : String(singleErr);
                  const diag = describePayloadDiagnostics(adjusted);
                  res.errors.push(
                    `Row #${op.rowNumber || '?'} · Doc "${op.docId}" (${
                      effectiveIsUpdate ? 'update' : 'create'
                    }): ${errMsg} | ${diag}`
                  );
                }
              }
            }

            res.done = Math.min(i + j + subChunk.length, ops.length);
            setActiveStepInfo({
              stepIndex: stepIdx + 1,
              totalSteps: runnable.length,
              label: def.label,
              done: res.done,
              total: ops.length,
            });
            syncResults();
          }
        }

        res.done = Math.min(i + chunk.length, ops.length);
        setActiveStepInfo({
          stepIndex: stepIdx + 1,
          totalSteps: runnable.length,
          label: def.label,
          done: res.done,
          total: ops.length,
        });
        syncResults();
      }

      res.status = res.errors.length > 0 ? 'error' : 'done';
      syncResults();
    }

    setCommitting(false);
    setActiveStepInfo(null);

    const totalCreated = workingResults.reduce((s, r) => s + r.created, 0);
    const totalUpdated = workingResults.reduce((s, r) => s + r.updated, 0);
    const totalErrors = workingResults.reduce((s, r) => s + r.errors.length, 0);

    const perCollectionSummary = workingResults
      .filter((r) => r.created > 0 || r.updated > 0 || r.errors.length > 0)
      .map(
        (r) =>
          `${r.label}: +${r.created} new, ${r.updated} updated${
            r.errors.length > 0 ? `, ${r.errors.length} err` : ''
          }`
      )
      .join(' | ');

    void writeAuditLog({
      module: 'Data Import',
      action: 'Bulk Import',
      recordId: fileName || 'DATA_IMPORT',
      details: `Imported "${fileName || 'uploaded file'}" (${totalCreated} created, ${totalUpdated} updated${
        totalErrors > 0 ? `, ${totalErrors} error(s)` : ''
      })${perCollectionSummary ? ` — ${perCollectionSummary}` : ''}`,
    });

    if (totalErrors === 0) {
      showToast(
        `Import complete: ${totalCreated} new, ${totalUpdated} updated across ${runnable.length} collection(s).`,
        'success',
        4800
      );
    } else {
      showToast(
        `Import finished with ${totalErrors} row error(s). Review the exact failing rows in the summary below.`,
        'warning',
        5500
      );
    }
  };

  const handleDownloadFullBackup = () => {
    if (exportingBackup) return;
    setExportingBackup(true);
    try {
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      const filename = `TPMS_Full_Backup_${yyyy}-${mm}-${dd}.xlsx`;

      const staffRows: Record<string, unknown>[] = staff.map((s) => ({
        'Staff ID': s.staffId || s.id,
        'Staff Name': s.staffName || '',
        Email: s.email || '',
        Role: s.role || 'Staff',
        Active: s.active ? 'Yes' : 'No',
        Department: s.department || '',
        Designation: s.designation || '',
        Phone: s.phone || '',
        'Join Date': s.joinDate || '',
        'Leave Date': s.leaveDate || '',
      }));

      const settingsRows: Record<string, unknown>[] = settings.map((s) => ({
        Group: s.group || '',
        Code: s.code || '',
        'Display Name': s.displayName || '',
        Module: s.module || '',
        'Badge Color': s.badgeColor || '#0F766E',
        Active: s.active ? 'Yes' : 'No',
        'Sort Order': s.sortOrder ?? 0,
      }));

      const clientRows: Record<string, unknown>[] = clients.map(buildClientMasterBackupRow);

      const jobHeaders = [
        ...getTargetDefinition('jobs').templateHeaders,
        'Billing Status',
        'Fee Amount',
        'Billed Amount',
        'Hours Spent',
        'Tax Payable',
        'Tax Refundable',
      ];
      const jobRows: Record<string, unknown>[] = jobs.map((j) => ({
        'Job ID': j.jobCode || j.id,
        Module: j.module || '',
        'Job Type': j.jobType || j.formType || '',
        'Client ID': j.clientId || '',
        'Client Name': j.clientName || '',
        'Group ID': j.groupId || '',
        FYE: j.fye || '',
        YA: j.ya || '',
        'Tax PIC': j.taxPic || '',
        Reviewer: j.reviewer || '',
        Status: j.status || '',
        Priority: j.priority || '',
        'Internal Deadline': j.internalDeadline || '',
        'Original Statutory Deadline': j.originalStatutoryDeadline || '',
        'SSM EOT 1': j.ssmEot1 || '',
        'SSM EOT 2': j.ssmEot2 || '',
        'SSM EOT 3': j.ssmEot3 || '',
        'LHDN EOT 1': j.lhdnEot1 || '',
        'LHDN EOT 2': j.lhdnEot2 || '',
        'LHDN EOT 3': j.lhdnEot3 || '',
        'Final Applicable Deadline': j.finalApplicableDeadline || j.dueDate || '',
        'Audit Type': j.auditType || '',
        'Audit Book-In Date': j.auditBookInDate || '',
        'Audit Report Received Date': j.auditReportReceivedDate || '',
        'Form C Status': j.formCStatus || '',
        'Form C Due Date': j.formCDueDate || '',
        'Form C Submission Date': j.formCSubmissionDate || '',
        'Form C Submission Reference': j.formCSubmissionReference || '',
        'MITRS Status': j.mitrsStatus || '',
        'MITRS Due Date': j.mitrsDueDate || '',
        'MITRS Submission Date': j.mitrsSubmissionDate || '',
        'MITRS Submission Reference': j.mitrsSubmissionReference || '',
        'Date Documents Requested': j.dateDocumentsRequested || '',
        'Date Documents Received': j.dateDocumentsReceived || '',
        'Draft Date': j.draftDate || '',
        'Review Date': j.reviewDate || '',
        'Client Confirmation Date': j.clientConfirmationDate || '',
        'YA Status': j.yaStatus || '',
        Auditor: j.auditor || '',
        'Accounts Status': j.accountsStatus || '',
        'Account Book-In Date': j.accountBookInDate || '',
        'Account Return Date': j.accountReturnDate || '',
        'Account Return Status': j.accountReturnStatus || '',
        'Submission Status': j.submissionStatus || '',
        'Submission Reference': j.submissionReference || j.eFilingAckNo || '',
        'Person No': j.personNo || '',
        'YA Sequence': j.yaSequence || '',
        'Total Tax': j.totalTax ?? '',
        'Less: CP204 Payment': j.cp204Payment ?? '',
        'Under Estimate Penalty': j.underEstimatePenalty ?? '',
        'Balance Tax Payable': j.finalTaxPayable ?? '',
        'Balance Tax Due Date': j.finalTaxPayableDate || '',
        'Form E Status': j.formEStatus || '',
        'CP8D Status': j.cp8dStatus || '',
        'Form EA Status': j.formEaStatus || '',
        'Completed Date': j.completedDate || '',
        Remarks: j.remarks || '',
        'Billing Status': j.billingStatus || '',
        'Fee Amount': j.feeAmount ?? '',
        'Billed Amount': j.billedAmount ?? '',
        'Hours Spent': j.hoursSpent ?? '',
        'Tax Payable': j.taxPayable ?? '',
        'Tax Refundable': j.taxRefundable ?? '',
      }));

      const cp204Rows: Record<string, unknown>[] = cp204Records.map((r) => ({
        'CP204 ID': r.cp204Id || r.id,
        'Client ID': r.clientId || '',
        'Client Name': r.clientName || '',
        YA: r.ya || '',
        FYE: r.fye || '',
        'Basis Period Start': r.basisPeriodStart || '',
        'Basis Period End': r.basisPeriodEnd || '',
        'Original Estimated Tax': r.originalEstimatedTax ?? 0,
        'Original Submission Date': r.originalSubmissionDate || '',
        'Current Estimated Tax': r.currentEstimatedTax ?? 0,
        'Statutory CP204 Due Date': r.statutoryCp204DueDate || '',
        PIC: r.pic || '',
        Reviewer: r.reviewer || '',
        Status: r.status || '',
        'Acknowledgement URL': r.acknowledgementUrl || '',
        Remarks: r.remarks || '',
      }));

      const cp204RevisionRows: Record<string, unknown>[] = cp204Records.flatMap((r) =>
        (r.revisions || []).map((rev) => ({
          'CP204 ID': r.cp204Id || r.id,
          'Client ID': r.clientId || '',
          YA: r.ya || '',
          'Revision Month': rev.revisionMonth,
          'Previous Estimated Tax': rev.previousEstimatedTax ?? 0,
          'Proposed Estimated Tax': rev.proposedEstimatedTax ?? 0,
          Reason: rev.reason || '',
          'Submission Status': rev.reviewStatus || '',
          PIC: rev.pic || '',
          Reviewer: rev.reviewer || '',
          'Submission Deadline': rev.submissionDeadline || '',
          'Submission Date': rev.submissionDate || '',
          'Acknowledgement URL': rev.acknowledgementUrl || '',
          Remarks: rev.remarks || '',
        }))
      );

      const cp204InstalmentRows: Record<string, unknown>[] = cp204Records.flatMap((r) =>
        (r.instalments || []).map((inst) => ({
          'CP204 ID': r.cp204Id || r.id,
          'Client ID': r.clientId || '',
          YA: r.ya || '',
          'Instalment No': inst.instalmentNo,
          'Due Date': inst.dueDate || '',
          'Amount Due': inst.amountDue ?? 0,
          'Amount Paid': inst.amountPaid ?? 0,
          'Payment Date': inst.paymentDate || '',
          'Payment Reference': inst.paymentReference || '',
          'Payment Verified': inst.paymentVerified || 'No',
          'Follow-Up Status': inst.followUpStatus || '',
          Remarks: inst.remarks || '',
        }))
      );

      const taxPaymentRows: Record<string, unknown>[] = taxPayments.map((p) => ({
        'Payment ID': p.paymentId || p.id,
        'Client ID': p.clientId || '',
        'Client Name': p.clientName || '',
        'Payment Type': p.paymentType || '',
        YA: p.ya || '',
        'Reference / Case No': p.referenceCaseNo || '',
        'Due Date': p.dueDate || '',
        'Amount Due': p.amountDue ?? 0,
        'Amount Paid': p.amountPaid ?? 0,
        'Payment Date': p.paymentDate || '',
        'Payment Reference': p.paymentReference || '',
        'Verification Status': p.verificationStatus || '',
        'Follow-Up Status': p.followUpStatus || '',
        Remarks: p.remarks || '',
      }));

      const correspondenceRows: Record<string, unknown>[] = correspondenceRecords.map((c) => ({
        'Correspondence ID': c.correspondenceId || c.id,
        'Client ID': c.clientId || '',
        'Client Name': c.clientName || '',
        YA: c.ya || '',
        'Job ID': c.jobId || '',
        'Date Received': c.dateReceived || '',
        'Method Received': c.methodReceived || '',
        Category: c.category || '',
        'Letter Type': c.letterType || '',
        'Letter Subject': c.letterSubject || '',
        'Letter Reference No': c.letterReferenceNo || '',
        'Detailed Information': c.detailedInformation || '',
        'Due Date': c.dueDate || '',
        'Action Required': c.actionRequired || '',
        PIC: c.pic || '',
        'Action Status': c.actionStatus || '',
        'Action Date': c.actionDate || '',
        Remarks: c.remarks || '',
        'Attachment URL': c.attachmentUrl || '',
      }));

      const workDoneRows: Record<string, unknown>[] = workDoneRecords.map((w) => ({
        'Work Done ID': w.workDoneId || w.id,
        'Job ID': w.jobId || '',
        'Client ID': w.clientId || '',
        'Client Name': w.clientName || '',
        YA: w.ya || '',
        'Job Type': w.jobType || '',
        PIC: w.pic || '',
        Reviewer: w.reviewer || '',
        'Job Status': w.jobStatus || '',
        'Work Done Description': w.workDoneDescription || '',
        'Pricing Mode': w.pricingMode || '',
        'Audit Fee': w.auditFee ?? '',
        'Quotation Price': w.quotationPrice ?? '',
        'Prior Year Price': w.priorYearPrice ?? '',
        'HOD Price': w.hodPrice ?? '',
        'Additional Charges': w.additionalCharges ?? 0,
        'Final Price': w.finalPrice ?? 0,
        'SST Amount': w.sstAmount ?? '',
        'Total Invoice Amount': w.totalInvoiceAmount ?? 0,
        'Work Done Status': w.workDoneStatus || '',
        'Finance Invoice Status': w.financeInvoiceStatus || '',
        'Invoice No': w.invoiceNo || '',
        'Issue Date': w.issueDate || '',
        'Cancellation Date': w.cancellationDate || '',
        'Cancellation Reason': w.cancellationReason || '',
        Remarks: w.remarks || '',
      }));

      const workDoneAllocationRows: Record<string, unknown>[] = workDoneRecords.flatMap((w) =>
        (w.feeAllocations || []).map((a) => ({
          'Work Done ID': w.workDoneId || w.id,
          'Line No': a.lineNo,
          Description: a.description || '',
          Fee: a.fee ?? 0,
        }))
      );

      const calendarRows: Record<string, unknown>[] = calendarEvents.map((e) => ({
        'Event ID': e.id,
        'Event Type': e.eventType || '',
        Title: e.title || '',
        'Start Date': e.startDate || '',
        'End Date': e.endDate || '',
        'Assigned To': e.assignedTo || '',
        'Client ID': e.clientId || '',
        'Client Name': e.clientName || '',
        Color: e.color || '',
        'Time-Off Note': e.timeOffNote || '',
        Notes: e.notes || '',
      }));

      const historyRows: Record<string, unknown>[] = history.map((h) => ({
        'History ID': h.id,
        'Job ID': h.jobId || '',
        Action: h.action || '',
        'Old Status': h.oldStatus || '',
        'New Status': h.newStatus || '',
        User: h.user || '',
        Remarks: h.remarks || '',
      }));

      const rowsByKey: Record<ImportTargetKey, { headers: string[]; rows: Record<string, unknown>[] }> = {
        staff: { headers: getTargetDefinition('staff').templateHeaders, rows: staffRows },
        settings: { headers: getTargetDefinition('settings').templateHeaders, rows: settingsRows },
        clients: { headers: getTargetDefinition('clients').templateHeaders, rows: clientRows },
        jobs: { headers: jobHeaders, rows: jobRows },
        cp204: { headers: getTargetDefinition('cp204').templateHeaders, rows: cp204Rows },
        cp204_revisions: {
          headers: getTargetDefinition('cp204_revisions').templateHeaders,
          rows: cp204RevisionRows,
        },
        cp204_instalments: {
          headers: getTargetDefinition('cp204_instalments').templateHeaders,
          rows: cp204InstalmentRows,
        },
        taxPayments: { headers: getTargetDefinition('taxPayments').templateHeaders, rows: taxPaymentRows },
        correspondence: {
          headers: getTargetDefinition('correspondence').templateHeaders,
          rows: correspondenceRows,
        },
        workDone: { headers: getTargetDefinition('workDone').templateHeaders, rows: workDoneRows },
        workDone_allocations: {
          headers: getTargetDefinition('workDone_allocations').templateHeaders,
          rows: workDoneAllocationRows,
        },
        calendarEvents: {
          headers: getTargetDefinition('calendarEvents').templateHeaders,
          rows: calendarRows,
        },
        history: { headers: getTargetDefinition('history').templateHeaders, rows: historyRows },
      };

      const tabs: MultiSheetExportTab[] = FULL_IMPORT_ORDER.map((key) => ({
        sheetName: TEMPLATE_SHEET_NAMES[key],
        headers: rowsByKey[key].headers,
        rows: rowsByKey[key].rows,
      }));

      const { sheetCount, totalRows } = exportMultiSheetExcel(filename, tabs);
      showToast(
        `Downloaded ${filename} (${totalRows.toLocaleString()} rows across ${sheetCount} tabs).`,
        'success',
        4500
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Full database backup failed: ${msg}`, 'error');
    } finally {
      setExportingBackup(false);
    }
  };

  const isFullMode = mode === 'full_combined';
  const activeTargetDef = !isFullMode ? getTargetDefinition(mode) : null;
  const previewDef = activePreviewPlan?.target ? getTargetDefinition(activePreviewPlan.target) : null;
  const previewRows = activePreviewPlan ? activePreviewPlan.validatedRows.slice(0, 10) : [];

  const activePct =
    activeStepInfo && activeStepInfo.total > 0
      ? Math.round((activeStepInfo.done / activeStepInfo.total) * 100)
      : 0;

  return (
    <div className="space-y-4">
      {/* Top Config Card: Mode Selector + File Dropzone + Template Download */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-teal-700" />
              Admin Bulk Data Importer (1-File Combined &amp; Single-Collection)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Upload a 1-file multi-sheet Excel backup (.xlsx) or combined JSON export (or any
              single-sheet Excel/JSON/CSV) to import into Firestore in dependency-ordered 400-doc
              batches.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadFullBackup}
              disabled={exportingBackup || committing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md whitespace-nowrap shadow-xs transition-colors"
              title="Export all Firestore collections into a 13-tab Excel workbook compatible with the 1-File Combined Importer"
            >
              {exportingBackup ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <DatabaseBackup className="w-3.5 h-3.5" />
              )}
              Download Full Database Backup (.xlsx)
            </button>
            <button
              type="button"
              onClick={() =>
                isFullMode ? downloadFullCombinedBlankTemplate() : downloadBlankTemplate(mode)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {isFullMode
                ? 'Download Full Combined Excel Template (13 Tabs)'
                : 'Download Blank Excel Template'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Target Firestore Collection / Import Mode
            </label>
            <select
              value={mode}
              disabled={committing}
              onChange={(e) => {
                const nextMode = e.target.value as ImportModeKey;
                setMode(nextMode);
                setRunResults([]);
                if (nextMode !== 'full_combined' && uploadedSheets.length > 0) {
                  const matched = uploadedSheets.find((s) => s.detectedTarget === nextMode);
                  if (matched) setPreviewSheetName(matched.sourceName);
                }
              }}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 font-medium"
            >
              <option value="full_combined">
                Full Combined Backup — Auto-Import All (1 File)
              </option>
              <optgroup label="Single Collection / Child Sheet Import">
                {IMPORT_TARGETS.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
            </select>
            {isFullMode ? (
              <p className="text-[11px] text-slate-500 mt-1.5">
                Auto-detects all sheets/keys in one multi-sheet <code className="font-mono">.xlsx</code> or
                combined <code className="font-mono">.json</code> file and imports in strict parent-before-child
                order (Staff → Settings → Clients → Jobs → CP204 → Payments → Correspondence → Work
                Done → Calendar → History).
              </p>
            ) : (
              <>
                <p className="text-[11px] text-slate-500 mt-1.5">{activeTargetDef?.description}</p>
                <p className="text-[10px] font-mono text-slate-400 mt-0.5">
                  Auto-detect names: {activeTargetDef?.sampleFilenames.join(', ')}
                </p>
              </>
            )}
          </div>

          {/* File Dropzone */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Upload Source File (.xlsx, .xls, .json, .csv)
            </label>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (committing) return;
                void handleFileSelected(e.dataTransfer.files?.[0]);
              }}
              onClick={() => !committing && fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-teal-600 hover:bg-teal-50/30 rounded-lg px-4 py-4 text-center cursor-pointer transition-colors"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => void handleFileSelected(e.target.files?.[0])}
              />
              <div className="flex items-center justify-center gap-2 text-slate-500 mb-1">
                <Upload className="w-4 h-4 text-teal-700" />
                <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                <FileJson className="w-4 h-4 text-amber-600" />
              </div>
              {fileName ? (
                <div className="text-xs font-semibold text-slate-900">
                  {fileName}{' '}
                  <span className="font-normal text-slate-500">
                    ({uploadedSheets.length} sheet{uploadedSheets.length === 1 ? '' : 's'} detected)
                  </span>
                </div>
              ) : (
                <div className="text-xs font-medium text-slate-700">
                  Click to choose file or drag &amp; drop here
                </div>
              )}
              <div className="text-[10px] text-slate-400 mt-0.5">
                Supports 1-file multi-sheet .xlsx, combined Apps Script .json ({'{ Clients: [...], Jobs: [...] }'}), or single-sheet .csv/.json/.xlsx
              </div>
            </div>
          </div>
        </div>

        {/* Single-collection mode selector when uploading a multi-sheet file */}
        {!isFullMode && uploadedSheets.length > 1 && (
          <div className="p-3 rounded-md bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700">
              Combined File Detected — Source Sheet for {activeTargetDef?.label}:
            </span>
            {uploadedSheets.map((sh) => {
              const selected = activeSingleSheet?.sourceName === sh.sourceName;
              return (
                <button
                  key={sh.sourceName}
                  type="button"
                  onClick={() => setPreviewSheetName(sh.sourceName)}
                  className={`px-2.5 py-1 text-xs rounded-md border font-medium ${
                    selected
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {sh.sourceName} <span className="opacity-75 font-mono">({sh.rows.length})</span>
                </button>
              );
            })}
          </div>
        )}

        {(isFullMode || mode === 'staff') && (
          <div className="p-2.5 rounded-md bg-sky-50 border border-sky-200 text-xs text-sky-900">
            <strong>Staff Import Policy:</strong> Password Hash, Password Salt, and legacy password
            columns are automatically stripped. Staff rows only require <strong>Staff ID</strong>{' '}
            and <strong>Staff Name</strong> (email may be blank until assigned). Existing staff
            records matching the same Staff ID (such as EC / ADM) are merged into their existing
            document ID so active Admin profiles are preserved without duplication.
          </div>
        )}

        {parseError && (
          <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            {parseError}
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* FULL COMBINED BACKUP MODE — DETECTED SHEETS SUMMARY & AUTO-EXECUTION  */}
      {/* ===================================================================== */}
      {isFullMode && uploadedSheets.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1 min-w-[280px]">
              <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200">
                <div className="text-[10px] uppercase font-semibold text-slate-500">
                  Detected Sheets
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                  {combinedTotals.detectedSheets}
                  {combinedTotals.unmatchedSheets > 0 && (
                    <span className="text-xs font-normal text-amber-700 ml-1">
                      (+{combinedTotals.unmatchedSheets} unmapped)
                    </span>
                  )}
                </div>
              </div>
              <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200">
                <div className="text-[10px] uppercase font-semibold text-slate-500">Total Rows</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                  {combinedTotals.totalRows}
                </div>
              </div>
              <div className="px-3 py-2 rounded-md bg-emerald-50 border border-emerald-200">
                <div className="text-[10px] uppercase font-semibold text-emerald-700">
                  Valid Ready
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-900">
                  {combinedTotals.validRows}
                </div>
              </div>
              <div className="px-3 py-2 rounded-md bg-amber-50 border border-amber-200">
                <div className="text-[10px] uppercase font-semibold text-amber-800">
                  Skipped / Invalid
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-amber-900">
                  {combinedTotals.invalidRows}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={committing}
                onClick={resetFile}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear
              </button>
              <button
                type="button"
                disabled={committing || combinedTotals.validRows === 0}
                onClick={() => void executePlans(combinedPlans)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50 whitespace-nowrap"
              >
                {committing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                {committing
                  ? `Running Full Import...`
                  : `Run Full Import (${combinedTotals.validRows} Rows across ${combinedTotals.runnableSheets} Sheet${
                      combinedTotals.runnableSheets === 1 ? '' : 's'
                    })`}
              </button>
            </div>
          </div>

          {/* Step-by-Step Progress Bar */}
          {activeStepInfo && (
            <div className="p-3 rounded-lg bg-teal-50/70 border border-teal-200 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-teal-900">
                <span>
                  Step {activeStepInfo.stepIndex} of {activeStepInfo.totalSteps}:{' '}
                  {activeStepInfo.label}
                </span>
                <span className="font-mono tabular-nums">
                  {activeStepInfo.done} / {activeStepInfo.total} docs ({activePct}%)
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-teal-100 overflow-hidden">
                <div
                  className="h-full bg-teal-700 transition-all duration-200"
                  style={{ width: `${activePct}%` }}
                />
              </div>
            </div>
          )}

          {/* Detected Sheets Summary Table (Strict Dependency Order) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-semibold text-slate-800">
                Detected Sheets Summary (Parent-Before-Child Execution Order)
              </h4>
              <span className="text-[11px] text-slate-500">
                Click &ldquo;Preview&rdquo; on any sheet to inspect its first 10 rows below
              </span>
            </div>
            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-100 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Order</th>
                    <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                      Sheet / JSON Key
                    </th>
                    <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                      Target Firestore Collection
                    </th>
                    <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap">Total</th>
                    <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap">Valid</th>
                    <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap">
                      Skipped
                    </th>
                    <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Status</th>
                    <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap">
                      Inspect
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {combinedPlans.map((plan, idx) => {
                    const result = runResults.find(
                      (r) => r.sourceName === plan.sourceName && r.target === plan.target
                    );
                    const isSelectedPreview = activePreviewPlan?.sourceName === plan.sourceName;

                    return (
                      <tr
                        key={plan.sourceName}
                        className={`${
                          isSelectedPreview ? 'bg-teal-50/50' : 'hover:bg-slate-50'
                        } ${plan.target === null ? 'opacity-70' : ''}`}
                      >
                        <td className="px-2.5 py-2 font-mono text-slate-500 whitespace-nowrap">
                          {plan.target ? `#${idx + 1}` : '—'}
                        </td>
                        <td className="px-2.5 py-2 font-semibold text-slate-900 whitespace-nowrap">
                          {plan.sourceName}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">
                          <select
                            disabled={committing}
                            value={plan.target ?? ''}
                            onChange={(e) => {
                              const val = e.target.value as ImportTargetKey | '';
                              setTargetOverrides((prev) => ({ ...prev, [plan.sourceName]: val }));
                            }}
                            className="px-2 py-1 text-xs bg-white border border-slate-200 rounded text-slate-800"
                          >
                            <option value="">— Skip / Ignore Sheet —</option>
                            {IMPORT_TARGETS.map((t) => (
                              <option key={t.key} value={t.key}>
                                {t.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {plan.totalRows}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                          {plan.validRows.length}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                          {plan.invalidRows.length}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          {result ? (
                            result.status === 'running' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-100 text-teal-800 text-[11px] font-semibold">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                {result.done}/{result.total}
                              </span>
                            ) : result.status === 'done' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                                <CheckCircle2 className="w-3 h-3" />+{result.created} new · ~
                                {result.updated} upd
                              </span>
                            ) : result.status === 'error' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[11px] font-semibold">
                                <XCircle className="w-3 h-3" />
                                {result.errors.length} err
                              </span>
                            ) : result.status === 'skipped' ? (
                              <span className="text-[11px] text-slate-400">Skipped (0 valid)</span>
                            ) : (
                              <span className="text-[11px] text-slate-500">Queued</span>
                            )
                          ) : plan.target === null ? (
                            <span className="text-[11px] text-amber-700">Unmapped (Skipped)</span>
                          ) : plan.validRows.length > 0 ? (
                            <span className="text-[11px] text-emerald-700 font-medium">
                              Ready ({plan.newCount} new / {plan.updateCount} upd)
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">Empty / No valid rows</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewSheetName(plan.sourceName);
                              setShowInvalidDetails(false);
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border ${
                              isSelectedPreview
                                ? 'bg-teal-700 text-white border-teal-700'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            <Eye className="w-3 h-3" />
                            Preview
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Final Per-Collection Summary Panel (after execution) */}
          {runResults.length > 0 && !committing && (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Final Per-Collection Import Summary
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                {runResults.map((r) => (
                  <div
                    key={`${r.sourceName}-${r.target}`}
                    className={`p-2.5 rounded border text-xs ${
                      r.errors.length > 0
                        ? 'bg-rose-50 border-rose-200 md:col-span-2 lg:col-span-3'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900 truncate">{r.label}</div>
                      {r.errors.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-semibold shrink-0">
                          {r.errors.length} failed row{r.errors.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 font-mono mt-0.5">
                      New: <strong className="text-emerald-700">{r.created}</strong> · Updated:{' '}
                      <strong className="text-teal-700">{r.updated}</strong> · Skipped:{' '}
                      <strong className="text-amber-700">{r.skipped}</strong>
                    </div>
                    {r.errors.length > 0 && (
                      <ul className="mt-1.5 max-h-44 overflow-y-auto list-disc pl-4 space-y-1 text-[10px] font-mono text-rose-800 bg-white/80 border border-rose-200 rounded p-2">
                        {r.errors.slice(0, 50).map((errLine, errIdx) => (
                          <li key={errIdx} className="break-words">
                            {errLine}
                          </li>
                        ))}
                        {r.errors.length > 50 && (
                          <li className="italic text-rose-600 list-none">
                            ...and {r.errors.length - 50} more row error(s).
                          </li>
                        )}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SINGLE-COLLECTION MODE — SUMMARY & COMMIT BAR                         */}
      {/* ===================================================================== */}
      {!isFullMode && singlePlan && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1 min-w-[280px]">
              <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200">
                <div className="text-[10px] uppercase font-semibold text-slate-500">Total Parsed</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                  {singlePlan.totalRows}
                </div>
              </div>
              <div className="px-3 py-2 rounded-md bg-emerald-50 border border-emerald-200">
                <div className="text-[10px] uppercase font-semibold text-emerald-700">
                  Valid Ready
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-900">
                  {singlePlan.validRows.length}
                </div>
              </div>
              <div className="px-3 py-2 rounded-md bg-teal-50 border border-teal-200">
                <div className="text-[10px] uppercase font-semibold text-teal-700">
                  {activeTargetDef?.isChildMerge ? 'Parents Updated' : 'New / Update'}
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-teal-900">
                  {activeTargetDef?.isChildMerge
                    ? singlePlan.updateCount
                    : `${singlePlan.newCount} / ${singlePlan.updateCount}`}
                </div>
              </div>
              <div className="px-3 py-2 rounded-md bg-amber-50 border border-amber-200">
                <div className="text-[10px] uppercase font-semibold text-amber-800">
                  Skipped / Invalid
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-amber-900">
                  {singlePlan.invalidRows.length}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={committing}
                onClick={resetFile}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear
              </button>
              <button
                type="button"
                disabled={committing || singlePlan.validRows.length === 0}
                onClick={() => void executePlans([singlePlan])}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50 whitespace-nowrap"
              >
                {committing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                {committing
                  ? `Importing (${activePct}%)...`
                  : `Commit ${singlePlan.validRows.length} Valid Row${
                      singlePlan.validRows.length === 1 ? '' : 's'
                    }`}
              </button>
            </div>
          </div>

          {activeStepInfo && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                <span>Writing Firestore batches (400 docs/batch)...</span>
                <span className="font-mono tabular-nums">
                  {activeStepInfo.done} / {activeStepInfo.total} ({activePct}%)
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-teal-600 transition-all duration-200"
                  style={{ width: `${activePct}%` }}
                />
              </div>
            </div>
          )}

          {runResults.length > 0 && !committing && (
            <div
              className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                runResults[0].errors.length === 0
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-300 text-amber-950'
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                {runResults[0].errors.length === 0 ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                )}
                Import Summary — {runResults[0].created} imported new, {runResults[0].updated}{' '}
                updated, {runResults[0].skipped} skipped, {runResults[0].errors.length} row
                error(s)
              </div>
              {runResults[0].errors.length > 0 && (
                <ul className="max-h-56 overflow-y-auto list-disc pl-5 text-[11px] font-mono text-rose-800 space-y-1 bg-white/80 border border-rose-200 rounded p-2">
                  {runResults[0].errors.slice(0, 50).map((e, idx) => (
                    <li key={idx} className="break-words">
                      {e}
                    </li>
                  ))}
                  {runResults[0].errors.length > 50 && (
                    <li className="italic text-rose-600 list-none">
                      ...and {runResults[0].errors.length - 50} more row error(s).
                    </li>
                  )}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SHARED 10-ROW PRE-IMPORT PREVIEW & INVALID REASONS FOR ACTIVE SHEET   */}
      {/* ===================================================================== */}
      {activePreviewPlan && previewDef && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          {activePreviewPlan.invalidRows.length > 0 && (
            <div className="border border-amber-200 rounded-md overflow-hidden">
              <button
                type="button"
                onClick={() => setShowInvalidDetails((v) => !v)}
                className="w-full px-3 py-2 bg-amber-50 text-amber-900 text-xs font-semibold flex items-center justify-between"
              >
                <span className="inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  {activePreviewPlan.sourceName}: {activePreviewPlan.invalidRows.length} row(s)
                  skipped due to validation rules
                </span>
                {showInvalidDetails ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
              {showInvalidDetails && (
                <div className="max-h-44 overflow-y-auto divide-y divide-amber-100 bg-white text-[11px]">
                  {activePreviewPlan.invalidRows.slice(0, 50).map((r) => (
                    <div key={r.rowNumber} className="px-3 py-1.5 flex items-center gap-3">
                      <span className="font-mono text-slate-500 w-16 shrink-0">
                        Row #{r.rowNumber}
                      </span>
                      <span className="text-rose-700">{r.reason}</span>
                    </div>
                  ))}
                  {activePreviewPlan.invalidRows.length > 50 && (
                    <div className="px-3 py-1.5 text-slate-500 italic">
                      ...and {activePreviewPlan.invalidRows.length - 50} more skipped row(s).
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-semibold text-slate-800">
                10-Row Pre-Import Preview — {activePreviewPlan.sourceName} ({previewDef.label})
              </h4>
              <span className="text-[11px] text-slate-500">
                Showing first {previewRows.length} of {activePreviewPlan.validatedRows.length} rows
              </span>
            </div>
            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-100 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Row</th>
                    <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                      Validation
                    </th>
                    <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                      Reason / Note
                    </th>
                    <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                      Doc ID
                    </th>
                    {previewDef.previewColumns.map((col) => (
                      <th
                        key={col.key}
                        className="px-2.5 py-2 text-left font-semibold whitespace-nowrap"
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4 + previewDef.previewColumns.length}
                        className="px-4 py-6 text-center text-slate-400"
                      >
                        Sheet contains no data rows.
                      </td>
                    </tr>
                  ) : (
                    previewRows.map((row) => (
                      <tr
                        key={row.rowNumber}
                        className={row.valid ? 'hover:bg-slate-50' : 'bg-rose-50/50'}
                      >
                        <td className="px-2.5 py-1.5 font-mono text-slate-500 whitespace-nowrap">
                          #{row.rowNumber}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">
                          {row.valid ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" /> Valid
                            </span>
                          ) : (
                            <span
                              title={row.reason}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-semibold"
                            >
                              <XCircle className="w-3 h-3" /> Skip
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 text-[11px] min-w-[180px] max-w-[320px]">
                          {!row.valid ? (
                            <span className="font-medium text-rose-700 leading-snug block">
                              {row.reason || 'Validation failed'}
                            </span>
                          ) : row.note ? (
                            <span className="text-teal-700 leading-snug block">{row.note}</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {row.docId || '—'}
                        </td>
                        {previewDef.previewColumns.map((col) => (
                          <td
                            key={col.key}
                            className="px-2.5 py-1.5 text-slate-800 whitespace-nowrap max-w-[200px] truncate"
                          >
                            {String(row.preview[col.key] ?? '—')}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
