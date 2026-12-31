import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  sendEmailVerification,
  signOut,
} from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  emailToStaffKey,
  googleProvider,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from '../lib/firebase';
import { clampStr, sanitizeDocId, StaffMember, StaffRole } from '../types/tpms';

const LAST_LOGIN_THROTTLE_MS = 10 * 60 * 1000;

async function recordSignInAuditLog(
  signedInUser: User | null | undefined,
  method: 'Google' | 'Email/Password'
): Promise<void> {
  if (!signedInUser?.email || !signedInUser.emailVerified) return;
  const actorEmail = clampStr(signedInUser.email.trim(), 160);
  if (actorEmail.length < 3) return;
  const actorName = clampStr(
    signedInUser.displayName || actorEmail.split('@')[0] || 'Staff',
    120
  );
  const staffKey = emailToStaffKey(actorEmail.toLowerCase());
  const logId = sanitizeDocId(
    `AUD_LOGIN_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  );
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      timestamp: serverTimestamp(),
      userEmail: actorEmail,
      userName: actorName,
      module: 'Authentication',
      action: 'SIGN_IN',
      recordId: clampStr(staffKey, 128) || 'STAFF',
      details: clampStr(`Signed in via ${method} (${actorName}, ${actorEmail})`, 1500),
    });
  } catch {
    // Non-blocking best-effort audit entry; never interrupt sign-in
  }
}

export type AuthAccessStatus =
  | 'loading'
  | 'unauthenticated'
  | 'unverified_email'
  | 'unauthorized_staff'
  | 'inactive_staff'
  | 'connection_error'
  | 'authorized';

function formatAuthErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Unable to verify staff account.';
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error;
    }
  } catch {
    // plain error string
  }
  return raw;
}

interface AuthContextValue {
  user: User | null;
  staffProfile: StaffMember | null;
  role: StaffRole | null;
  accessStatus: AuthAccessStatus;
  authError: string | null;
  isAdmin: boolean;
  isSenior: boolean;
  isManagerOrAdmin: boolean;
  canAccessAdmin: boolean;
  hasFullOperationalAccess: boolean;
  canEditClientProfile: boolean;
  isWorkingStaff: boolean;
  isReadOnly: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  logout: () => Promise<void>;
  reloadProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [staffProfile, setStaffProfile] = useState<StaffMember | null>(null);
  const [accessStatus, setAccessStatus] = useState<AuthAccessStatus>('loading');
  const [authError, setAuthError] = useState<string | null>(null);

  const resolveStaffAccess = useCallback(async (firebaseUser: User | null) => {
    setAuthError(null);

    if (!firebaseUser || !firebaseUser.email) {
      setStaffProfile(null);
      setAccessStatus('unauthenticated');
      return;
    }

    if (!firebaseUser.emailVerified) {
      setStaffProfile(null);
      setAccessStatus('unverified_email');
      return;
    }

    const normalizedEmail = firebaseUser.email.trim().toLowerCase();
    const staffKey = emailToStaffKey(normalizedEmail);
    const staffRef = doc(db, 'staff', staffKey);

    try {
      const MAX_OFFLINE_ATTEMPTS = 3;
      let snap: Awaited<ReturnType<typeof getDoc>> | null = null;
      let lastOfflineError: unknown = null;

      for (let attempt = 1; attempt <= MAX_OFFLINE_ATTEMPTS; attempt += 1) {
        try {
          snap = await getDoc(staffRef);
          lastOfflineError = null;
          break;
        } catch (err) {
          if (!isFirestoreOfflineError(err)) {
            throw err;
          }
          lastOfflineError = err;
          if (attempt < MAX_OFFLINE_ATTEMPTS) {
            await enableNetwork(db).catch(() => undefined);
            await new Promise((resolve) => setTimeout(resolve, 1200 * attempt));
            if (auth.currentUser?.uid !== firebaseUser.uid) {
              return;
            }
          }
        }
      }

      if (auth.currentUser?.uid !== firebaseUser.uid) {
        return;
      }

      if (lastOfflineError || !snap) {
        setStaffProfile(null);
        setAuthError(
          'Unable to reach the Cloud Firestore practice database right now. Check your internet connection, VPN, or firewall settings and try again.'
        );
        setAccessStatus('connection_error');
        return;
      }

      if (snap.exists()) {
        const data = snap.data() as Omit<StaffMember, 'id'>;
        const member: StaffMember = { id: snap.id, ...data };

        if (!member.active) {
          setStaffProfile(member);
          setAccessStatus('inactive_staff');
          return;
        }

        // Bind UID if missing and refresh lastLoginAt if missing or > 10 minutes old
        const lastLoginMs =
          member.lastLoginAt && typeof member.lastLoginAt.toMillis === 'function'
            ? member.lastLoginAt.toMillis()
            : 0;
        const shouldUpdateLastLogin =
          !lastLoginMs || Date.now() - lastLoginMs > LAST_LOGIN_THROTTLE_MS;
        const needsUidBind = !member.uid;

        if (needsUidBind || shouldUpdateLastLogin) {
          const patch: Record<string, unknown> = {
            updatedAt: serverTimestamp(),
          };
          if (needsUidBind) {
            patch.uid = clampStr(firebaseUser.uid, 128);
          }
          if (shouldUpdateLastLogin) {
            patch.lastLoginAt = serverTimestamp();
          }
          try {
            await updateDoc(staffRef, patch);
            if (needsUidBind) member.uid = firebaseUser.uid;
            if (shouldUpdateLastLogin) member.lastLoginAt = Timestamp.now();
          } catch {
            // Non-fatal if offline, restricted, or concurrent write
          }
        }

        setStaffProfile(member);
        setAccessStatus('authorized');
        return;
      }

      // Bootstrap primary firm Admin on first sign-in
      if (normalizedEmail === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
        const bootstrapPayload = {
          staffId: 'STF-001',
          staffName: clampStr(firebaseUser.displayName || 'Practice Administrator', 120),
          email: clampStr(normalizedEmail, 160),
          role: 'Admin' as StaffRole,
          active: true,
          department: 'Tax Practice Management',
          designation: 'Managing Partner / Admin',
          phone: '',
          uid: clampStr(firebaseUser.uid, 128),
          lastLoginAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(staffRef, bootstrapPayload);
        setStaffProfile({
          id: staffKey,
          staffId: bootstrapPayload.staffId,
          staffName: bootstrapPayload.staffName,
          email: bootstrapPayload.email,
          role: 'Admin',
          active: true,
          department: bootstrapPayload.department,
          designation: bootstrapPayload.designation,
          phone: '',
          uid: firebaseUser.uid,
          lastLoginAt: Timestamp.now(),
        });
        setAccessStatus('authorized');
        return;
      }

      setStaffProfile(null);
      setAccessStatus('unauthorized_staff');
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        setStaffProfile(null);
        setAuthError(
          'Unable to reach the Cloud Firestore practice database right now. Check your internet connection, VPN, or firewall settings and try again.'
        );
        setAccessStatus('connection_error');
        return;
      }
      handleFirestoreError(error, OperationType.GET, `staff/${staffKey}`);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAccessStatus('loading');
      void resolveStaffAccess(firebaseUser).catch((err) => {
        setAuthError(formatAuthErrorMessage(err));
        setAccessStatus('unauthenticated');
      });
    });
    return () => unsubscribe();
  }, [resolveStaffAccess]);

  useEffect(() => {
    if (accessStatus !== 'connection_error') return;
    const handleOnline = () => {
      if (auth.currentUser) {
        setAccessStatus('loading');
        void enableNetwork(db)
          .catch(() => undefined)
          .then(() => resolveStaffAccess(auth.currentUser))
          .catch((err) => {
            setAuthError(formatAuthErrorMessage(err));
            setAccessStatus('unauthenticated');
          });
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [accessStatus, resolveStaffAccess]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      void recordSignInAuditLog(cred.user, 'Google');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
      throw err;
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    setAuthError(null);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      void recordSignInAuditLog(cred.user, 'Email/Password');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setAuthError(
          'Email/Password sign-in is not yet enabled in this Firebase project. Enable Email/Password under Firebase Console → Authentication → Sign-in method, or use Google Sign-In.'
        );
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setAuthError('Invalid email or password. Please verify your credentials and try again.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
      }
      throw err;
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (auth.currentUser) {
      await sendEmailVerification(auth.currentUser);
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
    setStaffProfile(null);
    setAccessStatus('unauthenticated');
  }, []);

  const reloadProfile = useCallback(async () => {
    if (auth.currentUser) {
      setAccessStatus('loading');
      await enableNetwork(db).catch(() => undefined);
      try {
        await auth.currentUser.reload();
      } catch {
        // Proceed to retry Firestore lookup even if auth token reload is skipped
      }
      try {
        await resolveStaffAccess(auth.currentUser);
      } catch (err) {
        setAuthError(formatAuthErrorMessage(err));
        setAccessStatus('unauthenticated');
      }
    }
  }, [resolveStaffAccess]);

  const role: StaffRole | null = staffProfile?.active ? staffProfile.role : null;
  const isAdmin = role === 'Admin';
  const isSenior = role === 'Senior';
  const isManagerOrAdmin = role === 'Admin' || role === 'Manager-HOD';
  const canAccessAdmin = role === 'Admin' || role === 'Manager-HOD';
  const hasFullOperationalAccess =
    role === 'Admin' || role === 'Manager-HOD' || role === 'Senior';
  const canEditClientProfile =
    role === 'Admin' ||
    role === 'Manager-HOD' ||
    role === 'Senior' ||
    role === 'Reviewer';
  const isWorkingStaff =
    role === 'Admin' ||
    role === 'Manager-HOD' ||
    role === 'Senior' ||
    role === 'Reviewer' ||
    role === 'Staff';
  const isReadOnly = role === 'Report Viewer';

  return (
    <AuthContext.Provider
      value={{
        user,
        staffProfile,
        role,
        accessStatus,
        authError,
        isAdmin,
        isSenior,
        isManagerOrAdmin,
        canAccessAdmin,
        hasFullOperationalAccess,
        canEditClientProfile,
        isWorkingStaff,
        isReadOnly,
        signInWithGoogle,
        signInWithEmail,
        resendVerificationEmail,
        logout,
        reloadProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
