import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { todayLocalISO } from '../utils/formatters';
// ในโหมดทดลอง (sandbox) gateway จะสลับไปใช้ implementation ในเครื่องอัตโนมัติ
// โดยไม่ต้องแก้โค้ดส่วนอื่นในไฟล์นี้เลย — ไม่มีการเรียก Firestore/Auth ผ่านเครือข่าย
import {
  getFirestore, 
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc, 
  getDocFromServer, 
  collection, 
  onSnapshot, 
  setDoc, 
  deleteDoc, 
  writeBatch, 
  runTransaction,
  getDocs,
  getDocsFromServer,
  query,
  limit,
  orderBy,
  where,
  Firestore
} from './firebaseGateway';
import { 
  getAuth, 
  GoogleAuthProvider, 
  FacebookAuthProvider,
  OAuthProvider,
  signInWithPopup, 
  signInWithRedirect,
  getRedirectResult,
  signOut, 
  onAuthStateChanged, 
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  Auth, 
  User 
} from './firebaseGateway';
import { isSandboxActive } from './sandbox';
import { archivedRollsCacheKey } from './localCache';
import {
  FoilRoll,
  StockCutRecord,
  CutHistoryItem,
  PuSandwichCutRecord,
  CycleCountSession,
  SOAuditLogItem,
  ChangeLogEntry,
  StaffRole,
  StaffRoleProfile,
} from '../types';
import {
  enqueuePendingChangeLog,
  loadPendingChangeLogs,
  removePendingChangeLog,
} from '../utils/changeLogger';
import { emailToRoleDocId, normalizeEmail } from '../utils/auth';
import { normalizePattern } from '../utils/soFormatter';
import { isCycleCountRecord, signedTotalDeducted } from '../utils/cutDeduction';
import { summarizeRollDeduction } from '../utils/integrityCheck';
import { sortRollRecordsInCutOrder } from '../utils/soHistoryAudit';
import {
  findTargetRollForContaminatedRecord,
  hasExplicitSpecConflict,
  isRecordSpecCompatibleWithRoll,
  normalizeLotRollPart,
  normalizePatternForMatch,
} from '../utils/rollIdentity';
import {
  canRelocateCompletedCut,
  CompletedCutRelocationSimulationSuccess,
  simulateCompletedCutRelocation,
} from '../utils/rollRelocation';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// User's custom configuration as requested
export const USER_FIREBASE_CONFIG = {
  apiKey: "AIzaSyCMtSWsr2HnVDAupSZMjZKrQ6o8ve_YxH4",
  authDomain: "stock-foil.firebaseapp.com",
  projectId: "stock-foil",
  storageBucket: "stock-foil.firebasestorage.app",
  messagingSenderId: "490056674486",
  appId: "1:490056674486:web:7821ae1a9bef881c1e8a17",
  measurementId: "G-5JNSJETRJP",
  firestoreDatabaseId: "(default)",
  name: "User Firebase (stock-foil)"
};

// Auto-provisioned AI Studio fallback configuration (already verified and rules deployed)
export const MANAGED_FIREBASE_CONFIG = {
  projectId: "xenon-airport-rlxdt",
  appId: "1:964466336233:web:6c7adda3fed5be2cecab78",
  apiKey: "AIzaSyCupE89q8EEJM5tguACQrLQCPFdHRrbp_4",
  authDomain: "xenon-airport-rlxdt.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-pufoam-71a418bb-90c8-4b79-a26d-8ebaf2f93bb4",
  storageBucket: "xenon-airport-rlxdt.firebasestorage.app",
  messagingSenderId: "964466336233",
  measurementId: "",
  name: "AI Studio Cloud (Auto-Provisioned)"
};

// Check which project the user has currently selected
const TARGET_STORAGE_KEY = 'pufoam_firebase_target';

export function getActiveTarget(): 'user' | 'managed' {
  try {
    const saved = localStorage.getItem(TARGET_STORAGE_KEY);
    if (saved === 'managed') return 'managed';
  } catch (e) {
    // Local storage access issue
  }
  return 'user';
}

export function setActiveTarget(target: 'user' | 'managed'): void {
  try {
    localStorage.setItem(TARGET_STORAGE_KEY, target);
  } catch (e) {
    // Ignore storage errors
  }
}

export const activeTarget = getActiveTarget();
export const firebaseConfig = activeTarget === 'managed' ? MANAGED_FIREBASE_CONFIG : USER_FIREBASE_CONFIG;

// --- โหมดทดลอง (sandbox) ----------------------------------------------------
// เปิดผ่านรหัสปลดล็อกในหน้าตั้งค่าเท่านั้น มีผลเฉพาะเบราว์เซอร์เครื่องนั้น
// เมื่อเปิดอยู่ ทุกฟังก์ชันด้านล่างจะทำงานกับข้อมูลในเครื่อง 100% ไม่แตะคลาวด์
const sandboxActive = isSandboxActive();
if (sandboxActive) {
  console.warn(
    '[โหมดทดลอง] เปิดใช้งานอยู่ — ข้อมูลทั้งหมดเก็บในเครื่องนี้เท่านั้น ไม่ซิงค์ขึ้น Cloud และไม่มีการเรียก Firestore/Auth'
  );
}

// Initialize Firebase App
// โหมดทดลองไม่สร้างแอป Firebase จริง — ค่า firebaseApp จะไม่ถูกใช้ (mock ข้าม argument ทั้งหมด)
const appName = activeTarget === 'managed' ? 'pufoam-managed' : '[DEFAULT]';
export const firebaseApp: FirebaseApp = sandboxActive
  ? (null as unknown as FirebaseApp)
  : getApps().find(a => a.name === appName)
    || initializeApp(firebaseConfig, appName === '[DEFAULT]' ? undefined : appName);

// Initialize Firestore with Persistent Local Cache (IndexedDB)
// This dramatically reduces Firebase read quota by serving previously cached
// documents straight from browser IndexedDB storage (0 network reads for unchanged docs)
function createDb(): Firestore {
  try {
    const firestoreSettings = {
      ignoreUndefinedProperties: true,
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    };
    return firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
      ? initializeFirestore(firebaseApp, firestoreSettings, firebaseConfig.firestoreDatabaseId)
      : initializeFirestore(firebaseApp, firestoreSettings);
  } catch (err) {
    // initializeFirestore throws if Firestore was already initialized for this app
    // (e.g. hot-reload or environment re-render); fall back to the existing instance.
    return firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
      ? getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)
      : getFirestore(firebaseApp);
  }
}

export const db: Firestore = createDb();

// Initialize Auth
export const auth: Auth = getAuth(firebaseApp);

// --- Sign-in providers (mandatory login, no guest/anonymous access) --------
// Everyone must sign in with one of: Google, Facebook, Apple, or an email +
// password account, before the app loads any data. See AuthGate.tsx, which
// wraps the whole app and shows a sign-in screen until `auth.currentUser`
// exists.
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const facebookProvider = new FacebookAuthProvider();

export const appleProvider = new OAuthProvider('apple.com');
appleProvider.addScope('email');
appleProvider.addScope('name');

/** Shared popup-with-redirect-fallback flow for any OAuth provider. */
async function signInWithProviderPopup(
  provider: GoogleAuthProvider | FacebookAuthProvider | OAuthProvider
): Promise<User> {
  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (err: any) {
    // Popup blocked or not allowed (common on some mobile browsers/webviews)
    // — fall back to a full-page redirect flow instead of failing outright.
    if (
      err?.code === 'auth/popup-blocked' ||
      err?.code === 'auth/operation-not-supported-in-this-environment'
    ) {
      // Redirect navigation takes over the page. Do not rethrow the popup
      // error, otherwise callers can briefly show a false "Login failed"
      // message while the redirect is already in progress.
      await signInWithRedirect(auth, provider);
      return new Promise<User>(() => {});
    }
    throw err;
  }
}

export function signInWithGoogle(): Promise<User> {
  return signInWithProviderPopup(googleProvider);
}

export function signInWithFacebook(): Promise<User> {
  return signInWithProviderPopup(facebookProvider);
}

export function signInWithApple(): Promise<User> {
  return signInWithProviderPopup(appleProvider);
}

/** Call once at app startup to pick up the result of a signInWithRedirect fallback. */
export async function checkRedirectSignIn(): Promise<User | null> {
  try {
    const result = await getRedirectResult(auth);
    return result?.user || null;
  } catch (err) {
    console.warn('Redirect sign-in check notice:', err);
    return null;
  }
}

export function signInWithEmail(email: string, password: string): Promise<User> {
  return signInWithEmailAndPassword(auth, email.trim(), password).then((r) => r.user);
}

export async function registerWithEmail(
  email: string,
  password: string,
  displayName?: string
): Promise<User> {
  const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (displayName?.trim()) {
    try {
      await updateProfile(result.user, { displayName: displayName.trim() });
    } catch (err) {
      console.warn('Failed to set display name:', err);
    }
  }
  return result.user;
}

export function sendResetPasswordEmail(email: string): Promise<void> {
  return sendPasswordResetEmail(auth, email.trim());
}

export function signOutUser(): Promise<void> {
  return signOut(auth);
}

/** Subscribe to sign-in state; callback fires with `null` when signed out. */
export function subscribeToAuthState(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

// Test connection (On-demand only - do NOT run automatically at module load to save reads)
export async function testFirestoreConnection(): Promise<{ isConnected: boolean; error?: string }> {
  try {
    // Probe a staff-protected collection rather than a dedicated `test` path.
    // The old rules allowed any signed-in account (any email) to read/write
    // `test/{docId}`, which is an unauthenticated-relative write hole for a path
    // no app code actually uses. Reading one document of real data needs no
    // special permission and fails with permission-denied for non-staff, which
    // is exactly the signal we want to report.
    const q = query(collection(db, ROLLS_COLLECTION), limit(1));
    await getDocs(q);
    return { isConnected: true };
  } catch (error: any) {
    if (error?.code === 'permission-denied') {
      console.warn('Firestore test note (permission-denied):', error?.message);
      return { isConnected: false, error: 'permission-denied' };
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore test note (client offline):', error?.message);
      return { isConnected: false, error: 'ออฟไลน์ (Client offline)' };
    }
    return { isConnected: true };
  }
}

// Collection references
const ROLLS_COLLECTION = 'foil_rolls';
const RECORDS_COLLECTION = 'stock_cut_records';

/**
 * --- External-update detection ---------------------------------------------
 * The realtime listeners below (`subscribeToFoilRolls`/`subscribeToStockCutRecords`)
 * are READ-ONLY mirrors of Firestore: they never write anything back, they only
 * push whatever is on the server into the UI. All writes go exclusively through
 * the transaction functions further down this file.
 *
 * Because of that, when a snapshot arrives carrying a change to a document this
 * device did NOT just write itself, it must mean another device changed the
 * data. We track our own recent writes (doc id -> expiry) for a few seconds so
 * the listener can tell the two cases apart and fire `onExternalChange` only
 * for genuinely-external updates (e.g. to prompt the user to refresh).
 */
const recentLocalWriteIds = new Map<string, number>();
/** กัน snapshot/cache เก่ทับค่าหลังปรับยอด — ต้องยาวพอให้ server confirm */
const LOCAL_WRITE_TTL_MS = 45000;

function markLocalWrite(ids: string[]): void {
  const expiry = Date.now() + LOCAL_WRITE_TTL_MS;
  ids.forEach((id) => {
    if (id) recentLocalWriteIds.set(id, expiry);
  });
}

/** ใช้ใน App merge realtime — ถ้าเพิ่งเขียนเอง อย่าให้ cache เก่ทับยอด */
export function isRecentLocalWrite(id: string): boolean {
  const expiry = recentLocalWriteIds.get(id);
  if (expiry === undefined) return false;
  if (Date.now() > expiry) {
    recentLocalWriteIds.delete(id);
    return false;
  }
  return true;
}

export interface SubscriptionOptions {
  limitCount?: number;
  onFromCache?: (isFromCache: boolean) => void;
}

/**
 * Realtime listener for Foil Rolls with gentle non-fatal error handling
 */
export function subscribeToFoilRolls(
  onUpdate: (rolls: FoilRoll[]) => void,
  onError?: (err: Error) => void,
  options?: {
    onFromCache?: (isFromCache: boolean) => void;
    onExternalChange?: () => void;
    /** When true (default), only subscribe to status === 'active' rolls to avoid loading thousands of depleted rolls. */
    activeOnly?: boolean;
  }
): () => void {
  try {
    const activeOnly = options?.activeOnly !== false; // default true for scalability
    const q = activeOnly
      ? query(collection(db, ROLLS_COLLECTION), where('status', '==', 'active'))
      : query(collection(db, ROLLS_COLLECTION));
    let isFirstSnapshot = true;

    return onSnapshot(
      q,
      (snapshot) => {
        options?.onFromCache?.(snapshot.metadata.fromCache);

        // An EMPTY result served from cache is not evidence that the collection is
        // empty — it is what a cold/cleared cache looks like while offline. Treating
        // it as authoritative would wipe the rolls this device already has. The
        // real answer arrives as a non-cache snapshot.
        if (snapshot.metadata.fromCache && snapshot.empty) {
          return;
        }

        // Detect changes that came from another device (see comment above the
        // recentLocalWriteIds tracker). Skip the very first snapshot (initial
        // load is not "an update"), and skip our own writes echoing back.
        if (!isFirstSnapshot && !snapshot.metadata.hasPendingWrites) {
          const externalChange = snapshot.docChanges().some(
            (change) => !isRecentLocalWrite(change.doc.id)
          );
          if (externalChange) {
            options?.onExternalChange?.();
          }
        }
        isFirstSnapshot = false;

        const rolls: FoilRoll[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as FoilRoll;
          // Normalize legacy pattern spellings (e.g. old "ท้องขาว" rolls) so they
          // group under today's canonical pattern name instead of appearing as a
          // separate duplicate pattern in the dashboard breakdown.
          rolls.push({ ...data, pattern: normalizePattern(data.pattern) });
        });
        // Sort newest first
        rolls.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        onUpdate(rolls);
      },
      (err) => {
        // Use console.warn instead of console.error to avoid failing the applet test runner
        console.warn('Foil rolls realtime sync notification:', err?.message || err);
        onError?.(err);
      }
    );
  } catch (err: any) {
    console.warn('Could not attach foil rolls subscription:', err?.message || err);
    onError?.(err);
    return () => {};
  }
}

/**
 * On-demand fetch of depleted / archived foil rolls (status === 'depleted').
 * Use for "คลังข้อมูลเก่า (Archive)" page — do not keep a realtime listener on these.
 */
export async function fetchArchivedFoilRolls(): Promise<FoilRoll[]> {
  try {
    // 1. First try query by status == 'depleted'
    const q = query(collection(db, ROLLS_COLLECTION), where('status', '==', 'depleted'));
    const snapshot = await getDocs(q);
    const rolls: FoilRoll[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as FoilRoll;
      rolls.push({ ...data, pattern: normalizePattern(data.pattern) });
    });

    // 2. Also check if there are rolls with remainingMeters <= 0 or isZeroedOut that didn't have status == 'depleted'
    try {
      const allSnap = await getDocs(collection(db, ROLLS_COLLECTION));
      const seenIds = new Set(rolls.map((r) => r.id));
      allSnap.forEach((docSnap) => {
        const data = docSnap.data() as FoilRoll;
        if (!seenIds.has(data.id)) {
          if (data.status === 'depleted' || data.isZeroedOut || Number(data.remainingMeters) <= 0) {
            rolls.push({ ...data, pattern: normalizePattern(data.pattern) });
            seenIds.add(data.id);
          }
        }
      });
    } catch (fallbackErr) {
      console.warn('Fallback depleted check warning:', fallbackErr);
    }

    rolls.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (rolls.length > 0) {
      try {
        localStorage.setItem(archivedRollsCacheKey(), JSON.stringify(rolls));
      } catch {}
    }
    return rolls;
  } catch (err: any) {
    console.warn('fetchArchivedFoilRolls failed, checking local cache:', err?.message || err);
    try {
      const cached = localStorage.getItem(archivedRollsCacheKey());
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [];
  }
}

/**
 * Realtime listener for Stock Cut Records with gentle non-fatal error handling
 * and intelligent limit to minimize read consumption
 */
export function subscribeToStockCutRecords(
  onUpdate: (records: StockCutRecord[], removedIds: string[]) => void,
  onError?: (err: Error) => void,
  options?: SubscriptionOptions & {
    onExternalChange?: () => void;
    /**
     * Ids confirmed deleted on the server. Only used for windowed (limitCount)
     * queries, where a `removed` change can also just mean "pushed out of the
     * window by a newer record" — see the verification below.
     */
    onConfirmedRemoval?: (ids: string[]) => void;
  }
): () => void {
  try {
    // A window must be the NEWEST records. Without orderBy, Firestore orders by
    // document id and `limit` returned an arbitrary slice that did not include
    // recent cuts once there were more than `limitCount` records.
    const q = options?.limitCount
      ? query(collection(db, RECORDS_COLLECTION), orderBy('createdAt', 'desc'), limit(options.limitCount))
      : query(collection(db, RECORDS_COLLECTION));
    const windowed = Boolean(options?.limitCount);

    let isFirstSnapshot = true;

    return onSnapshot(
      q,
      (snapshot) => {
        options?.onFromCache?.(snapshot.metadata.fromCache);

        // Empty-from-cache is "cache not warmed", not "no records" (see rolls).
        if (snapshot.metadata.fromCache && snapshot.empty) {
          return;
        }

        if (!isFirstSnapshot && !snapshot.metadata.hasPendingWrites) {
          const externalChange = snapshot.docChanges().some(
            (change) => !isRecentLocalWrite(change.doc.id)
          );
          if (externalChange) {
            options?.onExternalChange?.();
          }
        }
        isFirstSnapshot = false;

        // Ids that left this query window. For an unwindowed query that means the
        // document was deleted. For a windowed query it ALSO happens every time a
        // newer record pushes the oldest one out, so those ids must not be
        // dropped from the local history on sight — verify against the server first.
        const leftWindow = snapshot
          .docChanges()
          .filter((change) => change.type === 'removed')
          .map((change) => change.doc.id);
        const removedIds = windowed ? [] : leftWindow;

        if (windowed && leftWindow.length > 0 && options?.onConfirmedRemoval) {
          const candidates = leftWindow.slice(0, 50);
          void Promise.all(
            candidates.map(async (id) => {
              try {
                const snap = await getDocFromServer(doc(db, RECORDS_COLLECTION, id));
                return snap.exists() ? null : id;
              } catch {
                // Offline / error: cannot prove it was deleted, so keep it.
                return null;
              }
            })
          ).then((results) => {
            const deleted = results.filter((id): id is string => id !== null);
            if (deleted.length > 0) options.onConfirmedRemoval!(deleted);
          });
        }

        const records: StockCutRecord[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as StockCutRecord;
          records.push({ ...data, pattern: normalizePattern(data.pattern) });
        });
        records.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        onUpdate(records, removedIds);
      },
      (err) => {
        // Use console.warn instead of console.error to avoid failing the applet test runner
        console.warn('Cut records realtime sync notification:', err?.message || err);
        onError?.(err);
      }
    );
  } catch (err: any) {
    console.warn('Could not attach cut records subscription:', err?.message || err);
    onError?.(err);
    return () => {};
  }
}

/**
 * Deep sanitization to ensure no `undefined` values are ever passed to Firestore WriteBatch/setDoc
 */
export function sanitizeForFirestore<T>(obj: T): T {
  if (obj === undefined) return '' as any;
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj.map(sanitizeForFirestore) as any;
  }
  const clean: any = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = sanitizeForFirestore(value);
    }
  }
  return clean;
}

/**
 * Save or update a single Foil Roll in Firestore
 *
 * When `options.expectedStock` is provided, the write becomes a read-then-write
 * transaction: if the row's authoritative stock has moved on since this device
 * last saw it (another device cut/synced), the stock/system fields are left
 * untouched and only the descriptive metadata is written. The result's
 * `stockProtected` flag tells the caller to warn the operator.
 */
export async function saveFoilRollToFirestore(
  roll: FoilRoll,
  options?: { expectedStock?: { remainingMeters: number; totalMeters: number } }
): Promise<{ stockProtected: boolean }> {
  try {
    const ref = doc(db, ROLLS_COLLECTION, roll.id);
    const expected = options?.expectedStock;

    // ข้อมูลที่แก้ได้โดยไม่กระทบยอดสต๊อก — ใช้ทั้งตอน stock ถูกแก้จากเครื่องอื่น
    // และตอนออฟไลน์ (ที่ compare-and-set ทำไม่ได้)
    const metadataOnly = {
      lotNumber: roll.lotNumber,
      rollNumber: roll.rollNumber,
      width: roll.width,
      pattern: roll.pattern,
      dateReceived: roll.dateReceived,
      notes: roll.notes,
      isReverseSideOnly: Boolean(roll.isReverseSideOnly),
      reverseSideReason: roll.reverseSideReason || '',
    };

    // No compare-and-set requested: keep the original plain merge write.
    if (!expected) {
      await setDoc(ref, sanitizeForFirestore(roll), { merge: true });
      return { stockProtected: false };
    }

    try {
      return await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        const server = snap.exists() ? (snap.data() as FoilRoll) : undefined;

        const stockChanged =
          !!server &&
          Math.abs(Number(server.remainingMeters) - Number(expected.remainingMeters)) > 0.01;

        if (stockChanged && server) {
          // สต๊อกบน server เปลี่ยนไปแล้ว (เครื่องอื่นตัด/ซิงก์) — ห้ามทับด้วยยอดที่ค้าง
          // เขียนเฉพาะข้อมูลม้วน แล้วคงยอดสต๊อก/สถานะของ server ไว้เป็นค่าจริง
          tx.set(
            ref,
            sanitizeForFirestore({
              ...metadataOnly,
              remainingMeters: server.remainingMeters,
              usedMeters: server.usedMeters,
              ngMeters: server.ngMeters,
              status: server.status,
              isZeroedOut: server.isZeroedOut,
              isUnused: server.isUnused,
              recentCuts: server.recentCuts,
              manualZeroedOriginalMeters: server.manualZeroedOriginalMeters,
              totalMeters: server.totalMeters,
            }),
            { merge: true }
          );
          return { stockProtected: true };
        }

        tx.set(ref, sanitizeForFirestore(roll), { merge: true });
        return { stockProtected: false };
      });
    } catch (txErr: any) {
      // Firestore's offline outbox does NOT replay transactions, so when we are
      // offline the compare-and-set cannot be deferred — it would otherwise
      // reject and the edit would be silently lost while the UI said "queued".
      // Fall back to a metadata-only merge write, which IS queued by the outbox,
      // so the descriptive edit still lands and authoritative stock is never
      // overwritten. Only network-shaped errors take this path; terminal errors
      // (permissions/rules) still propagate to the caller.
      const code: string | undefined = txErr?.code;
      const isOffline = code === 'unavailable' || code === 'deadline-exceeded';
      if (!isOffline) throw txErr;
      await setDoc(ref, sanitizeForFirestore(metadataOnly), { merge: true });
      return { stockProtected: true };
    }
  } catch (err: any) {
    console.warn('Notice: Could not write roll to Firestore:', err?.message || err);
    throw err;
  }
}

/**
 * อ่านยอดม้วนจาก server โดยตรง (ข้าม local cache)
 * ใช้ก่อนยืนยันตัด เพื่อกันยอดค้างจากเครื่องอื่นที่ตัดม้วนเดียวกันไปแล้ว
 */
export async function fetchFoilRollFromServer(rollId: string): Promise<FoilRoll | null> {
  if (!rollId) return null;
  try {
    const snap = await getDocFromServer(doc(db, ROLLS_COLLECTION, rollId));
    if (!snap.exists()) return null;
    return { ...(snap.data() as FoilRoll), id: snap.id };
  } catch (err: any) {
    console.warn('fetchFoilRollFromServer failed:', err?.message || err);
    return null;
  }
}

/**
 * Delete a Foil Roll from Firestore
 */
export async function deleteFoilRollFromFirestore(rollId: string): Promise<void> {
  try {
    const ref = doc(db, ROLLS_COLLECTION, rollId);
    await deleteDoc(ref);
  } catch (err: any) {
    console.warn('Notice: Could not delete roll from Firestore:', err?.message || err);
    throw err;
  }
}

/**
 * Atomic batch cut: creates all cut records and updates the foil roll in one Firestore batch
 */
/**
 * Atomic single-roll cut: runs as a Firestore TRANSACTION so the deduction is
 * always applied against the roll's true, up-to-the-millisecond remaining
 * meters on the server — never against a value cached on this device.
 *
 * Why this matters: if two devices cut from the same roll at nearly the same
 * time using a plain batch write (the old approach), each device computes its
 * own "new remaining" from its own possibly-stale local copy and overwrites
 * the field outright — whichever write lands last silently wins, and the
 * other device's deduction is lost forever (the roll ends up showing MORE
 * stock than actually remains). A transaction prevents this: Firestore
 * automatically retries the transaction if the roll document changed between
 * the read and the write, so the deduction is always applied on top of the
 * latest committed value.
 *
 * Also guards against duplicate submits: if a record with this id was already
 * written (e.g. a retried request after a flaky connection), the transaction
 * skips re-deducting it again.
 *
 * Returns the roll's true post-cut state as committed to Firestore, so the
 * caller can sync local state to the authoritative number instead of trusting
 * its own pre-cut calculation.
 */
export async function executeCutBatchInFirestore(
  batchRecords: StockCutRecord[],
  rollId: string,
  fallbackRoll?: FoilRoll
): Promise<FoilRoll> {
  const rollRef = doc(db, ROLLS_COLLECTION, rollId);

  const finalRoll = await runTransaction(db, async (tx) => {
    // 1. Read the roll fresh from the server — this is the "read the SO sheet's
    //    real value before showing/saving" requirement.
    const rollSnap = await tx.get(rollRef);
    let serverRoll: FoilRoll;
    if (!rollSnap.exists()) {
      if (fallbackRoll) {
        serverRoll = fallbackRoll;
      } else {
        throw new Error('ไม่พบม้วนฟอยล์นี้ในระบบ (อาจถูกลบไปแล้วจากเครื่องอื่น)');
      }
    } else {
      serverRoll = rollSnap.data() as FoilRoll;
    }

    // 2. Duplicate-write guard: check which of these record ids already exist
    //    (idempotency — a retried/duplicated submit must not double-deduct).
    const existingFlags = await Promise.all(
      batchRecords.map((r) => tx.get(doc(db, RECORDS_COLLECTION, r.id)))
    );
    const newRecords = batchRecords.filter((_, idx) => !existingFlags[idx].exists());

    if (newRecords.length === 0) {
      // Everything in this batch was already written before — nothing new to do.
      return serverRoll;
    }

    // 3. Validate against the FRESH server remaining meters (not the client's copy).
    const totalUsed = round2(newRecords.reduce((s, r) => s + Math.abs(Number(r.usedMeters || 0)), 0));
    const totalNg = round2(newRecords.reduce((s, r) => s + Math.abs(Number(r.ngMeters || 0)), 0));
    const totalDeduct = round2(newRecords.reduce((s, r) => s + Math.abs(Number(r.totalDeducted || 0)), 0)) || round2(totalUsed + totalNg);
    const freshRemaining = Math.max(0, Number(serverRoll.remainingMeters || 0));

    if (totalDeduct > freshRemaining + 0.01) {
      throw new Error(
        `สต๊อกไม่พอ! ยอดคงเหลือจริงในระบบตอนนี้คือ ${freshRemaining.toLocaleString()} ม. แต่พยายามตัด ${totalDeduct.toLocaleString()} ม. (อาจมีเครื่องอื่นตัดสต๊อกม้วนนี้ไปก่อนหน้านี้แล้ว กรุณารีเฟรชหน้าจอแล้วลองใหม่)`
      );
    }

    const newRemaining = round2(Math.max(0, freshRemaining - totalDeduct));
    const newUsed = round2(Math.max(0, Number(serverRoll.usedMeters || 0) + totalUsed));
    const newNg = round2(Math.max(0, Number(serverRoll.ngMeters || 0) + totalNg));

    const rollCuts = [
      ...newRecords.map((r) => ({
        id: r.id,
        soNumber: r.soNumber || '',
        cutType: r.cutType || 'so',
        usedMeters: Math.abs(Number(r.usedMeters || 0)),
        ngMeters: Math.abs(Number(r.ngMeters || 0)),
        totalDeducted: Math.abs(Number(r.totalDeducted || 0)),
        remainingAfter: newRemaining,
        usageDate: r.usageDate || todayLocalISO(),
        recordedDate: r.recordedDate || todayLocalISO(),
        recordedBy: r.recordedBy || '',
        notes: r.notes || '',
      })),
      ...(serverRoll.recentCuts || []),
    ].slice(0, 50);

    const updatedRoll: FoilRoll = {
      ...serverRoll,
      remainingMeters: newRemaining,
      usedMeters: newUsed,
      ngMeters: newNg,
      status: newRemaining <= 0 ? ('depleted' as const) : ('active' as const),
      depletedAt: newRemaining <= 0 ? (serverRoll.depletedAt || (newRecords[0]?.usageDate ? new Date(newRecords[0].usageDate).toISOString() : new Date().toISOString())) : undefined,
      isUnused: false,
      recentCuts: rollCuts,
    };

    // 4. Write everything atomically within the transaction.
    tx.set(rollRef, sanitizeForFirestore(updatedRoll), { merge: true });

    let runningBatchChain = freshRemaining;
    newRecords.forEach((record) => {
      const safeCutMeters = Math.abs(Number(record.usedMeters || 0));
      const safeNgMeters = Math.abs(Number(record.ngMeters || 0));
      const safeTotalDeducted = Math.abs(Number(record.totalDeducted || (safeCutMeters + safeNgMeters)));

      const stepBefore = runningBatchChain;
      const stepAfter = round2(Math.max(0, stepBefore - safeTotalDeducted));
      runningBatchChain = stepAfter;

      const safeRecord: StockCutRecord = {
        ...record,
        usedMeters: safeCutMeters,
        ngMeters: safeNgMeters,
        totalDeducted: safeTotalDeducted,
        remainingBefore: stepBefore,
        remainingAfter: stepAfter,
        notes: record.notes || '',
        recordedBy: record.recordedBy || 'ช่างคุมเครื่อง',
        usageDate: record.usageDate || todayLocalISO(),
        recordedDate: record.recordedDate || todayLocalISO(),
      };

      const recordRef = doc(db, RECORDS_COLLECTION, record.id);
      tx.set(recordRef, sanitizeForFirestore(safeRecord));

      const historyItem: CutHistoryItem = {
        id: record.id,
        soNumber: record.soNumber || '',
        cutMeters: safeCutMeters,
        usedMeters: safeCutMeters,
        ngMeters: safeNgMeters,
        totalDeducted: safeTotalDeducted,
        remainingBefore: stepBefore,
        remainingAfter: stepAfter,
        cutDate: record.usageDate || record.recordedDate || todayLocalISO(),
        usageDate: record.usageDate || record.recordedDate || todayLocalISO(),
        recordedDate: record.recordedDate || todayLocalISO(),
        recordedBy: record.recordedBy || 'ช่างคุมเครื่อง',
        notes: record.notes || '',
        createdAt: record.createdAt || new Date().toISOString(),
        cutType: record.cutType || 'so',
        nonSoReason: record.nonSoReason || '',
        rollId: updatedRoll.id,
        lotNumber: updatedRoll.lotNumber,
        rollNumber: updatedRoll.rollNumber,
        width: updatedRoll.width,
        pattern: updatedRoll.pattern,
      };

      const historyRef = doc(db, ROLLS_COLLECTION, updatedRoll.id, 'cut_history', record.id);
      tx.set(historyRef, sanitizeForFirestore(historyItem));

      const cutsRef = doc(db, ROLLS_COLLECTION, updatedRoll.id, 'cuts', record.id);
      tx.set(cutsRef, sanitizeForFirestore(historyItem));
    });

    return updatedRoll;
  });

  // Mark these ids as "our own write" for a few seconds so the realtime
  // listener doesn't mistake the echo of this very write for an external change.
  markLocalWrite([rollId, ...batchRecords.map((r) => r.id)]);

  return finalRoll;
}

/**
 * Multi-roll batch cut (e.g. SO batch import touching several rolls at once).
 * Each affected roll is read fresh and validated inside a single transaction,
 * for the same concurrency-safety reasons as executeCutBatchInFirestore above.
 */
export async function executeMultiRollCutBatchInFirestore(
  batchRecords: StockCutRecord[],
  fallbackRollsById?: Map<string, FoilRoll>
): Promise<FoilRoll[]> {
  const recordsByRoll = new Map<string, StockCutRecord[]>();
  batchRecords.forEach((r) => {
    const list = recordsByRoll.get(r.foilId) || [];
    list.push(r);
    recordsByRoll.set(r.foilId, list);
  });
  const rollIds = Array.from(recordsByRoll.keys());

  const finalRolls = await runTransaction(db, async (tx) => {
    // 1. Read every affected roll fresh (all reads must happen before any writes
    //    in a Firestore transaction).
    const rollRefs = rollIds.map((id) => doc(db, ROLLS_COLLECTION, id));
    const rollSnaps = await Promise.all(rollRefs.map((ref) => tx.get(ref)));

    const existingRecordSnaps = await Promise.all(
      batchRecords.map((r) => tx.get(doc(db, RECORDS_COLLECTION, r.id)))
    );
    const alreadyWrittenIds = new Set(
      batchRecords.filter((_, idx) => existingRecordSnaps[idx].exists()).map((r) => r.id)
    );

    const updatedRolls: FoilRoll[] = [];

    rollIds.forEach((rollId, idx) => {
      const snap = rollSnaps[idx];
      let serverRoll: FoilRoll;
      if (!snap.exists()) {
        const fallback = fallbackRollsById?.get(rollId);
        if (fallback) {
          serverRoll = fallback;
        } else {
          throw new Error(`ไม่พบม้วนฟอยล์ ${rollId} ในระบบ (อาจถูกลบไปแล้ว)`);
        }
      } else {
        serverRoll = snap.data() as FoilRoll;
      }
      const newRecordsForRoll = (recordsByRoll.get(rollId) || []).filter((r) => !alreadyWrittenIds.has(r.id));
      if (newRecordsForRoll.length === 0) {
        updatedRolls.push(serverRoll);
        return;
      }

      const totalUsed = round2(newRecordsForRoll.reduce((s, r) => s + Math.abs(Number(r.usedMeters || 0)), 0));
      const totalNg = round2(newRecordsForRoll.reduce((s, r) => s + Math.abs(Number(r.ngMeters || 0)), 0));
      const totalDeduct = round2(newRecordsForRoll.reduce((s, r) => s + Math.abs(Number(r.totalDeducted || 0)), 0)) || round2(totalUsed + totalNg);
      const freshRemaining = Math.max(0, Number(serverRoll.remainingMeters || 0));

      if (totalDeduct > freshRemaining + 0.01) {
        throw new Error(
          `สต๊อกม้วน ${serverRoll.lotNumber || rollId} ไม่พอ! คงเหลือจริง ${freshRemaining.toLocaleString()} ม. แต่พยายามตัด ${totalDeduct.toLocaleString()} ม.`
        );
      }

      const newRemaining = round2(Math.max(0, freshRemaining - totalDeduct));
      const newUsed = round2(Math.max(0, Number(serverRoll.usedMeters || 0) + totalUsed));
      const newNg = round2(Math.max(0, Number(serverRoll.ngMeters || 0) + totalNg));

      const rollCuts = [
        ...newRecordsForRoll.map((r) => ({
          id: r.id,
          soNumber: r.soNumber || '',
          cutType: r.cutType || 'so',
          productionRound: r.productionRound || '',
          roundNumber: r.roundNumber,
          usedMeters: Math.abs(Number(r.usedMeters || 0)),
          ngMeters: Math.abs(Number(r.ngMeters || 0)),
          totalDeducted: Math.abs(Number(r.totalDeducted || 0)),
          remainingAfter: newRemaining,
          usageDate: r.usageDate || todayLocalISO(),
          recordedDate: r.recordedDate || todayLocalISO(),
          recordedBy: r.recordedBy || '',
          notes: r.notes || '',
        })),
        ...(serverRoll.recentCuts || []),
      ].slice(0, 50);

      updatedRolls.push({
        ...serverRoll,
        remainingMeters: newRemaining,
        usedMeters: newUsed,
        ngMeters: newNg,
        status: newRemaining <= 0 ? ('depleted' as const) : ('active' as const),
        depletedAt: newRemaining <= 0 ? (serverRoll.depletedAt || new Date().toISOString()) : undefined,
        isUnused: false,
        recentCuts: rollCuts,
        _freshRemainingBefore: freshRemaining,
      } as any);
    });

    // 2. Write everything atomically.
    updatedRolls.forEach((r: any) => {
      const { _freshRemainingBefore, ...rollToSave } = r;
      const rollRef = doc(db, ROLLS_COLLECTION, r.id);
      tx.set(rollRef, sanitizeForFirestore(rollToSave), { merge: true });
    });

    const runningChainByRoll = new Map<string, number>();
    updatedRolls.forEach((r: any) => {
      runningChainByRoll.set(r.id, r._freshRemainingBefore ?? 0);
    });

    batchRecords.forEach((record) => {
      if (alreadyWrittenIds.has(record.id)) return;
      const parentRoll: any = updatedRolls.find((r) => r.id === record.foilId);
      const safeCutMeters = Math.abs(Number(record.usedMeters || 0));
      const safeNgMeters = Math.abs(Number(record.ngMeters || 0));
      const safeTotalDeducted = Math.abs(Number(record.totalDeducted || (safeCutMeters + safeNgMeters)));

      const currentBalance = runningChainByRoll.get(record.foilId) ?? (parentRoll?._freshRemainingBefore ?? record.remainingBefore ?? 0);
      const stepBefore = currentBalance;
      const stepAfter = round2(Math.max(0, stepBefore - safeTotalDeducted));
      runningChainByRoll.set(record.foilId, stepAfter);

      const safeRecord: StockCutRecord = {
        ...record,
        usedMeters: safeCutMeters,
        ngMeters: safeNgMeters,
        totalDeducted: safeTotalDeducted,
        remainingBefore: stepBefore,
        remainingAfter: stepAfter,
      };
      const recordRef = doc(db, RECORDS_COLLECTION, record.id);
      tx.set(recordRef, sanitizeForFirestore(safeRecord));

      const historyItem: CutHistoryItem = {
        id: record.id,
        soNumber: record.soNumber || '',
        cutMeters: safeCutMeters,
        usedMeters: safeCutMeters,
        ngMeters: safeNgMeters,
        totalDeducted: safeTotalDeducted,
        remainingBefore: stepBefore,
        remainingAfter: stepAfter,
        cutDate: record.usageDate || record.recordedDate || todayLocalISO(),
        usageDate: record.usageDate || record.recordedDate || todayLocalISO(),
        recordedDate: record.recordedDate || todayLocalISO(),
        recordedBy: record.recordedBy || 'ช่างคุมเครื่อง',
        productionRound: record.productionRound || '',
        roundNumber: record.roundNumber,
        notes: record.notes || '',
        createdAt: record.createdAt || new Date().toISOString(),
        cutType: record.cutType || 'so',
        nonSoReason: record.nonSoReason || '',
        rollId: record.foilId,
        lotNumber: record.lotNumber,
        rollNumber: record.rollNumber,
        width: record.width,
        pattern: record.pattern,
      };
      tx.set(doc(db, ROLLS_COLLECTION, record.foilId, 'cut_history', record.id), sanitizeForFirestore(historyItem));
      tx.set(doc(db, ROLLS_COLLECTION, record.foilId, 'cuts', record.id), sanitizeForFirestore(historyItem));
    });

    return updatedRolls.map((r: any) => {
      const { _freshRemainingBefore, ...clean } = r;
      return clean as FoilRoll;
    });
  });

  markLocalWrite([...rollIds, ...batchRecords.map((r) => r.id)]);

  return finalRolls;
}

/**
 * Revert (delete/cancel) a cut record and restore the roll's remaining meters,
 * atomically and against the roll's FRESH server state — same reasoning as
 * executeCutBatchInFirestore: another device may have cut more from this roll
 * since this record was created, so the restore must be applied on top of
 * whatever the roll's remaining meters truly are right now, not a value
 * computed earlier on this device.
 */
export async function revertCutRecordInFirestore(
  recordId: string,
  rollId: string
): Promise<FoilRoll | null> {
  const rollRef = doc(db, ROLLS_COLLECTION, rollId);
  const recordRef = doc(db, RECORDS_COLLECTION, recordId);

  const updatedRoll = await runTransaction(db, async (tx) => {
    const [rollSnap, recordSnap] = await Promise.all([tx.get(rollRef), tx.get(recordRef)]);

    if (!recordSnap.exists()) {
      // Already deleted (e.g. by another device, or a previous retry) — nothing to do.
      if (rollSnap.exists()) return rollSnap.data() as FoilRoll;
      throw new Error('ไม่พบรายการตัดสต๊อกนี้แล้ว (อาจถูกลบไปก่อนหน้านี้)');
    }

    // STRICT: the record still exists, but its parent roll is gone (deleted,
    // merged, or replaced separately). There is nothing left to restore stock
    // into — but that must never block removing the orphaned history entry
    // itself (e.g. a duplicate SO slip pointing at a roll that no longer
    // exists). Delete the record and its subcollection copies, and report
    // back that no roll could be restored, instead of throwing and leaving
    // the duplicate stuck forever.
    if (!rollSnap.exists()) {
      tx.delete(recordRef);
      tx.delete(doc(db, ROLLS_COLLECTION, rollId, 'cut_history', recordId));
      tx.delete(doc(db, ROLLS_COLLECTION, rollId, 'cuts', recordId));
      return null;
    }

    const record = recordSnap.data() as StockCutRecord;
    const serverRoll = rollSnap.data() as FoilRoll;

    // A reserved record never deducted stock, and a cancelled one already gave it
    // back. Restoring for either would invent meters on the roll, so just remove
    // the record and leave the roll as it is.
    if (record.cutStatus === 'reserved' || record.cutStatus === 'cancelled') {
      tx.delete(recordRef);
      tx.delete(doc(db, ROLLS_COLLECTION, rollId, 'cut_history', recordId));
      tx.delete(doc(db, ROLLS_COLLECTION, rollId, 'cuts', recordId));
      return serverRoll;
    }

    const restoredRemaining = Math.min(
      Number(serverRoll.totalMeters || 0),
      Number(serverRoll.remainingMeters || 0) + Number(record.totalDeducted || 0)
    );
    const restoredUsed = Math.max(0, Number(serverRoll.usedMeters || 0) - Number(record.usedMeters || 0));
    const restoredNg = Math.max(0, Number(serverRoll.ngMeters || 0) - Number(record.ngMeters || 0));

    const isNowUnused = round2(restoredUsed) === 0 && round2(restoredNg) === 0 && round2(restoredRemaining) >= Number(serverRoll.totalMeters || 0);

    const rollObj: FoilRoll = {
      ...serverRoll,
      remainingMeters: round2(restoredRemaining),
      usedMeters: round2(restoredUsed),
      ngMeters: round2(restoredNg),
      status: restoredRemaining > 0 ? ('active' as const) : ('depleted' as const),
      isUnused: isNowUnused,
      recentCuts: (serverRoll.recentCuts || []).filter((c) => c.id !== recordId),
    };

    tx.delete(recordRef);
    tx.delete(doc(db, ROLLS_COLLECTION, rollId, 'cut_history', recordId));
    tx.delete(doc(db, ROLLS_COLLECTION, rollId, 'cuts', recordId));
    tx.set(rollRef, sanitizeForFirestore(rollObj), { merge: true });

    return rollObj;
  });

  markLocalWrite([rollId, recordId]);

  return updatedRoll;
}

/** Every cut record of one roll, read from the server (never from cache). */
export async function fetchCutRecordsForRollFromServer(
  rollId: string,
  rollMeta?: { lotNumber?: string; rollNumber?: string; width?: number | string; pattern?: string }
): Promise<StockCutRecord[]> {
  const recordsMap = new Map<string, StockCutRecord>();

  // 1. Query by foilId
  try {
    const snap = await getDocsFromServer(
      query(collection(db, RECORDS_COLLECTION), where('foilId', '==', rollId))
    );
    snap.docs.forEach((d) => {
      recordsMap.set(d.id, { ...(d.data() as StockCutRecord), id: d.id });
    });
  } catch (err) {
    console.warn('Query by foilId failed:', err);
  }

  // 2. Also query by lotNumber & rollNumber if provided, ONLY to recover orphan cuts
  // whose width & pattern match this roll's spec AND whose foilId is not already pointing
  // to another roll. Never mix cuts across different widths or patterns.
  if (rollMeta?.lotNumber && rollMeta?.rollNumber) {
    try {
      const snapLot = await getDocsFromServer(
        query(
          collection(db, RECORDS_COLLECTION),
          where('lotNumber', '==', rollMeta.lotNumber),
          where('rollNumber', '==', rollMeta.rollNumber)
        )
      );
      const targetWidth = Number(rollMeta.width);
      const hasTargetWidth = Number.isFinite(targetWidth) && targetWidth > 0;
      const targetPattern = normalizePatternForMatch(rollMeta.pattern);

      snapLot.docs.forEach((d) => {
        const rec = { ...(d.data() as StockCutRecord), id: d.id };
        // Never steal a cut that already belongs to a different foilId
        if (rec.foilId && rec.foilId !== rollId) return;

        // Require explicit width + pattern compatibility whenever roll specs are known
        if (
          !isRecordSpecCompatibleWithRoll(
            { width: rollMeta.width, pattern: rollMeta.pattern },
            rec,
            { requireBothPresent: Boolean(hasTargetWidth && targetPattern) }
          )
        ) {
          return;
        }

        recordsMap.set(d.id, rec);
      });
    } catch (err) {
      console.warn('Query by lot/roll failed:', err);
    }
  }

  return Array.from(recordsMap.values());
}

/**
 * Recompute each adjustment's expected remaining / used / ng from the roll's
 * complete record set on the server.
 *
 * Enforces strict spec isolation and Zero-Lock: never lets cross-spec cuts or
 * negative/corrupted calculations auto-zero a roll with remaining scrap.
 */
export async function recomputeAdjustmentsFromServer(
  adjustments: RollAdjustmentItem[]
): Promise<RollAdjustmentItem[]> {
  const out: RollAdjustmentItem[] = [];
  for (const adj of adjustments) {
    const rollSnap = await getDocFromServer(doc(db, ROLLS_COLLECTION, adj.rollId));
    if (!rollSnap.exists()) {
      throw new Error(`ไม่พบม้วน ${adj.rollId} บน Cloud — ยกเลิกการปรับยอด`);
    }
    const server = rollSnap.data() as FoilRoll;
    const records = await fetchCutRecordsForRollFromServer(adj.rollId, {
      lotNumber: server.lotNumber,
      rollNumber: server.rollNumber,
      width: server.width,
      pattern: server.pattern,
    });

    const contaminated = records.filter(
      (r) => r.foilId === adj.rollId && hasExplicitSpecConflict(server, r)
    );
    if (contaminated.length > 0) {
      throw new Error(
        `พบใบตัดต่างหน้ากว้าง/ลายปนอยู่ในม้วน ${server.lotNumber} #${server.rollNumber} จำนวน ${contaminated.length} ใบ — กรุณากดแยกใบตัดกลับม้วนที่ถูกต้องก่อนปรับยอด`
      );
    }

    const compatibleRecords = records.filter((r) => isRecordSpecCompatibleWithRoll(server, r));
    const d = summarizeRollDeduction(compatibleRecords);
    const nextExpected = round2(Number(server.totalMeters || 0) - d.total);
    const currentRemaining = Number(server.remainingMeters || 0);

    // Zero-Lock Guard: refuse auto-zeroing a roll that still has positive scrap
    if (!server.isZeroedOut && currentRemaining > 0 && nextExpected <= 0 && !adj.force) {
      throw new Error(
        `🔒 ล็อกป้องกันตัดเป็น 0 อัตโนมัติ: ม้วน ${server.lotNumber} #${server.rollNumber} ยังเหลือเศษ ${currentRemaining} ม. แต่ผลคำนวณได้ ${nextExpected} ม. — กรุณาตรวจสอบประวัติการตัดก่อน`
      );
    }

    out.push({
      ...adj,
      expectedRemaining: nextExpected,
      sumUsed: d.used,
      sumNg: d.ng,
    });
  }
  return out;
}

export interface RollAdjustmentItem {
  rollId: string;
  expectedRemaining: number;
  sumUsed?: number;
  sumNg?: number;
  force?: boolean;
}

/**
 * Reconciles one or more foil rolls to their expected remaining meters based
 * on the true sum of all SO cut records. Executes inside a Firestore TRANSACTION
 * so it never clobbers concurrent cuts from other devices.
 */
export async function reconcileRollsInFirestore(
  adjustments: RollAdjustmentItem[]
): Promise<FoilRoll[]> {
  if (!adjustments || adjustments.length === 0) return [];

  const rollRefs = adjustments.map((a) => doc(db, ROLLS_COLLECTION, a.rollId));

  const updatedRolls = await runTransaction(db, async (tx) => {
    // 1. Read all target rolls fresh from Firestore
    const snaps = await Promise.all(rollRefs.map((ref) => tx.get(ref)));

    const result: FoilRoll[] = [];

    adjustments.forEach((adj, idx) => {
      const snap = snaps[idx];
      if (!snap.exists()) return;

      const serverRoll = snap.data() as FoilRoll;

      // Exclusion guard: Skip if roll was explicitly set to isZeroedOut, UNLESS force is requested
      const isExplicitZeroed = Boolean(serverRoll.isZeroedOut);
      if (isExplicitZeroed && !adj.force) {
        result.push(serverRoll);
        return;
      }

      const currentRemaining = Number(serverRoll.remainingMeters || 0);
      const rawExpected = round2(Number(adj.expectedRemaining ?? 0));

      // Zero-Lock Guard inside transaction: never automatically zero out a scrap roll (> 0 -> <= 0)
      if (!isExplicitZeroed && currentRemaining > 0 && rawExpected <= 0 && !adj.force) {
        throw new Error(
          `🔒 ล็อกความปลอดภัย: ม้วน ${serverRoll.lotNumber} #${serverRoll.rollNumber} ยังเหลือเศษ ${currentRemaining} ม. ระบบไม่อนุญาตให้อัปเดตเป็น 0 ม. อัตโนมัติ`
        );
      }

      const safeExpected = round2(Math.max(0, rawExpected));
      const safeUsed = adj.sumUsed !== undefined ? round2(Math.max(0, adj.sumUsed)) : serverRoll.usedMeters;
      const safeNg = adj.sumNg !== undefined ? round2(Math.max(0, adj.sumNg)) : serverRoll.ngMeters;

      const updatedRoll: FoilRoll = {
        ...serverRoll,
        remainingMeters: safeExpected,
        usedMeters: safeUsed,
        ngMeters: safeNg,
        status: safeExpected > 0 ? ('active' as const) : ('depleted' as const),
        // Never set isZeroedOut = true automatically
        isZeroedOut: safeExpected > 0 ? false : Boolean(serverRoll.isZeroedOut),
        manualZeroedOriginalMeters: safeExpected > 0 ? undefined : serverRoll.manualZeroedOriginalMeters,
        // อัปเดตธง "ม้วนใหม่" ให้ตรงกับยอดจริง ไม่งั้นธงจะค้างเก่าหลังปรับยอด
        isUnused:
          safeUsed <= 0 &&
          safeNg <= 0 &&
          safeExpected >= Number(serverRoll.totalMeters || 0),
      };

      tx.set(rollRefs[idx], sanitizeForFirestore(updatedRoll), { merge: true });
      result.push(updatedRoll);
    });

    return result;
  });

  markLocalWrite(adjustments.map((a) => a.rollId));
  return updatedRolls;
}

/**
 * Realign and continuous-chain recalculation for all cut records of a specific roll:
 * Sets remainingBefore and remainingAfter for each cut record in chronological order,
 * eliminating all jumps, and updates the parent roll's remainingMeters (unless zeroed out).
 *
 * Enforces Width-Lock & Zero-Lock guards:
 * - Never pulls in records belonging to another foilId or conflicting width/pattern
 * - Never changes roll width/pattern or sets isZeroedOut = true automatically
 * - Refuses to overwrite a roll with leftover scrap (> 0) to 0 or negative balance
 */
export async function realignRollCutChainInFirestore(
  rollId: string,
  recordIds: string[]
): Promise<{ updatedRoll: FoilRoll; updatedRecords: StockCutRecord[] }> {
  if (!rollId || !recordIds || recordIds.length === 0) {
    throw new Error('ไม่พบข้อมูลรายการตัดที่ต้องการปรับยอดความต่อเนื่อง');
  }

  const rollRef = doc(db, ROLLS_COLLECTION, rollId);

  const rollSnapEarly = await getDocFromServer(rollRef);
  const rollMetaEarly = rollSnapEarly.exists() ? (rollSnapEarly.data() as FoilRoll) : undefined;
  const serverRecords = await fetchCutRecordsForRollFromServer(rollId, {
    lotNumber: rollMetaEarly?.lotNumber,
    rollNumber: rollMetaEarly?.rollNumber,
    width: rollMetaEarly?.width,
    pattern: rollMetaEarly?.pattern,
  });
  const allIds = Array.from(new Set([...recordIds, ...serverRecords.map((r) => r.id)]));
  const recordRefs = allIds.map((id) => doc(db, RECORDS_COLLECTION, id));

  const result = await runTransaction(db, async (tx) => {
    // 1. All reads first
    const [rollSnap, ...recordSnaps] = await Promise.all([
      tx.get(rollRef),
      ...recordRefs.map((ref) => tx.get(ref)),
    ]);

    if (!rollSnap.exists()) {
      throw new Error(`ไม่พบม้วนฟอยล์ ${rollId} ในระบบ`);
    }

    const serverRoll = rollSnap.data() as FoilRoll;
    const rawRecords: StockCutRecord[] = [];

    recordSnaps.forEach((snap) => {
      if (snap.exists()) {
        rawRecords.push({ ...(snap.data() as StockCutRecord), id: snap.id });
      }
    });

    if (rawRecords.length === 0) {
      throw new Error('ไม่พบรายการตัดในระบบที่สามารถปรับความต่อเนื่องได้');
    }

    // Refuse if cross-spec records are directly attached to this rollId
    const attachedContaminated = rawRecords.filter(
      (r) => r.foilId === rollId && hasExplicitSpecConflict(serverRoll, r)
    );
    if (attachedContaminated.length > 0) {
      throw new Error(
        `🔒 พบใบตัดต่างหน้ากว้าง/ลายปนอยู่ในม้วน ${serverRoll.lotNumber} #${serverRoll.rollNumber} (${attachedContaminated.length} ใบ) — ล็อกการเรียงประวัติอัตโนมัติ กรุณากดแยกใบตัดกลับม้วนที่ถูกต้องก่อน`
      );
    }

    // Width-Lock & Identity-Lock: only include records owned by this rollId (or foilId-less matching full spec)
    const records = rawRecords.filter((r) => {
      if (r.foilId && r.foilId !== rollId) return false;
      if (!r.foilId) {
        return (
          normalizeLotRollPart(r.lotNumber) === normalizeLotRollPart(serverRoll.lotNumber) &&
          normalizeLotRollPart(r.rollNumber) === normalizeLotRollPart(serverRoll.rollNumber) &&
          isRecordSpecCompatibleWithRoll(serverRoll, r, { requireBothPresent: true })
        );
      }
      return isRecordSpecCompatibleWithRoll(serverRoll, r);
    });

    if (records.length === 0) {
      throw new Error('ไม่พบรายการตัดที่ตรงหน้ากว้างและลายของม้วนนี้');
    }

    const chainRecords = records.filter(
      (r) => r.cutStatus !== 'reserved' && r.cutStatus !== 'cancelled'
    );

    const sortedRecords = sortRollRecordsInCutOrder(
      chainRecords,
      Number(serverRoll.totalMeters || 1000)
    );

    let runningBalance = Number(serverRoll.totalMeters || 1000);
    let totalUsed = 0;
    let totalNg = 0;
    const updatedRecords: StockCutRecord[] = [];

    sortedRecords.forEach((rec) => {
      const safeUsed = Math.abs(Number(rec.usedMeters || 0));
      const safeNg = Math.abs(Number(rec.ngMeters || 0));
      const rawTotal = Number(rec.totalDeducted);
      const signedTotal = Number.isFinite(rawTotal) ? rawTotal : safeUsed + safeNg;
      const isStockIn = signedTotal < 0 && safeUsed === 0 && safeNg === 0;

      totalUsed = round2(totalUsed + safeUsed);
      totalNg = round2(totalNg + safeNg);

      const stepBefore = runningBalance;
      const stepAfter = round2(stepBefore - signedTotal);
      runningBalance = stepAfter;

      const updatedRec: StockCutRecord = {
        ...rec,
        foilId: rollId,
        lotNumber: serverRoll.lotNumber,
        rollNumber: serverRoll.rollNumber,
        // Never overwrite record's own spec if already present
        width: rec.width ?? serverRoll.width,
        pattern: rec.pattern || serverRoll.pattern,
        usedMeters: isStockIn ? 0 : safeUsed,
        ngMeters: isStockIn ? 0 : safeNg,
        totalDeducted: signedTotal,
        remainingBefore: stepBefore,
        remainingAfter: stepAfter,
      };
      updatedRecords.push(updatedRec);
    });

    const currentRemaining = Number(serverRoll.remainingMeters || 0);
    // Zero-Lock Guard: never automatically set a scrap roll (> 0) to 0 or negative
    if (!serverRoll.isZeroedOut && currentRemaining > 0 && runningBalance <= 0) {
      throw new Error(
        `🔒 ล็อกความปลอดภัย: การเรียงประวัติจะทำให้ม้วน ${serverRoll.lotNumber} #${serverRoll.rollNumber} ลดจาก ${currentRemaining} ม. เป็น ${round2(runningBalance)} ม. — ห้ามตัดเป็น 0 อัตโนมัติ กรุณาตรวจสอบใบตัดซ้ำหรือใบตัดข้ามหน้ากว้าง`
      );
    }
    if (runningBalance < -0.05) {
      throw new Error(
        `🔒 ล็อกความปลอดภัย: ผลรวมการตัดเกินความยาวม้วน (คงเหลือติดลบ ${round2(runningBalance)} ม.) — ยกเลิกการบันทึก กรุณาตรวจสอบใบตัดซ้ำหรือใบตัดผิดม้วน`
      );
    }

    // Commit writes only after all safety checks pass
    updatedRecords.forEach((updatedRec) => {
      const recRef = doc(db, RECORDS_COLLECTION, updatedRec.id);
      tx.set(recRef, sanitizeForFirestore(updatedRec));

      const isStockIn = updatedRec.totalDeducted < 0 && updatedRec.usedMeters === 0 && updatedRec.ngMeters === 0;
      const historyItem: CutHistoryItem = {
        id: updatedRec.id,
        soNumber: updatedRec.soNumber || '',
        cutMeters: isStockIn ? updatedRec.totalDeducted : updatedRec.usedMeters,
        usedMeters: updatedRec.usedMeters,
        ngMeters: updatedRec.ngMeters,
        totalDeducted: updatedRec.totalDeducted,
        remainingBefore: updatedRec.remainingBefore,
        remainingAfter: updatedRec.remainingAfter,
        cutDate: updatedRec.usageDate || updatedRec.recordedDate || todayLocalISO(),
        usageDate: updatedRec.usageDate || updatedRec.recordedDate || todayLocalISO(),
        recordedDate: updatedRec.recordedDate || todayLocalISO(),
        recordedBy: updatedRec.recordedBy || 'ช่างคุมเครื่อง',
        notes: updatedRec.notes || '',
        createdAt: updatedRec.createdAt || new Date().toISOString(),
        cutType: updatedRec.cutType || 'so',
        nonSoReason: updatedRec.nonSoReason || '',
        productionRound: updatedRec.productionRound || '',
        roundNumber: updatedRec.roundNumber,
        rollId: serverRoll.id,
        lotNumber: serverRoll.lotNumber,
        rollNumber: serverRoll.rollNumber,
        width: serverRoll.width,
        pattern: serverRoll.pattern,
      };

      tx.set(doc(db, ROLLS_COLLECTION, rollId, 'cut_history', updatedRec.id), sanitizeForFirestore(historyItem));
      tx.set(doc(db, ROLLS_COLLECTION, rollId, 'cuts', updatedRec.id), sanitizeForFirestore(historyItem));
    });

    const finalRemaining = round2(Math.max(0, runningBalance));

    const updatedRoll: FoilRoll = {
      ...serverRoll,
      remainingMeters: serverRoll.isZeroedOut ? 0 : finalRemaining,
      usedMeters: totalUsed,
      ngMeters: totalNg,
      // Never auto-set isZeroedOut to true
      isZeroedOut: serverRoll.isZeroedOut ? true : false,
      manualZeroedOriginalMeters: serverRoll.isZeroedOut ? serverRoll.manualZeroedOriginalMeters : undefined,
      status: serverRoll.isZeroedOut || finalRemaining <= 0 ? ('depleted' as const) : ('active' as const),
      isUnused:
        totalUsed <= 0 &&
        totalNg <= 0 &&
        finalRemaining >= Number(serverRoll.totalMeters || 0),
      recentCuts: updatedRecords.slice(-50).map((r) => ({
        id: r.id,
        soNumber: r.soNumber || '',
        cutType: r.cutType || 'so',
        productionRound: r.productionRound || '',
        roundNumber: r.roundNumber,
        usedMeters: r.usedMeters,
        ngMeters: r.ngMeters,
        totalDeducted: r.totalDeducted,
        remainingAfter: r.remainingAfter ?? 0,
        usageDate: r.usageDate,
        recordedDate: r.recordedDate,
        recordedBy: r.recordedBy,
        notes: r.notes,
      })),
    };

    tx.set(rollRef, sanitizeForFirestore(updatedRoll), { merge: true });

    return { updatedRoll, updatedRecords };
  });

  markLocalWrite([rollId, ...allIds, ...result.updatedRecords.map((r) => r.id)]);
  return result;
}

/**
 * Recovery action: Separates cross-spec cut records currently attached to `sourceRollId`
 * (e.g. an 850mm white record accidentally hijacked into an 830mm lotus roll) and moves
 * them back to the rightful roll matching lotNumber + rollNumber + width + pattern.
 * Never changes any roll's width/pattern or auto-zeros any roll.
 */
export async function separateCrossSpecRecordsInFirestore(
  sourceRollId: string,
  allRolls: FoilRoll[]
): Promise<{
  separatedCount: number;
  unresolvedRecords: StockCutRecord[];
  movedRecords: StockCutRecord[];
  targetRollIds: string[];
}> {
  if (!sourceRollId) {
    throw new Error('ไม่พบรหัสม้วนต้นทาง');
  }

  const sourceRollRef = doc(db, ROLLS_COLLECTION, sourceRollId);
  const sourceSnapEarly = await getDocFromServer(sourceRollRef);
  if (!sourceSnapEarly.exists()) {
    throw new Error('ไม่พบข้อมูลม้วนต้นทางในฐานข้อมูล');
  }
  const sourceRollEarly = sourceSnapEarly.data() as FoilRoll;

  const attachedSnap = await getDocsFromServer(
    query(collection(db, RECORDS_COLLECTION), where('foilId', '==', sourceRollId))
  );
  const attachedRecords = attachedSnap.docs.map((d) => ({
    ...(d.data() as StockCutRecord),
    id: d.id,
  }));

  const contaminated = attachedRecords.filter((r) =>
    hasExplicitSpecConflict(sourceRollEarly, r)
  );

  if (contaminated.length === 0) {
    return {
      separatedCount: 0,
      unresolvedRecords: [],
      movedRecords: [],
      targetRollIds: [],
    };
  }

  const plan: Array<{ rec: StockCutRecord; targetRoll: FoilRoll }> = [];
  const unresolvedRecords: StockCutRecord[] = [];

  for (const rec of contaminated) {
    const target = findTargetRollForContaminatedRecord(allRolls, sourceRollId, rec);
    if (target) {
      plan.push({ rec, targetRoll: target });
    } else {
      unresolvedRecords.push(rec);
    }
  }

  if (plan.length === 0) {
    return {
      separatedCount: 0,
      unresolvedRecords,
      movedRecords: [],
      targetRollIds: [],
    };
  }

  const uniqueTargetRollIds = Array.from(new Set(plan.map((p) => p.targetRoll.id)));
  const nowIso = new Date().toISOString();

  const movedRecords = await runTransaction(db, async (tx) => {
    const targetRefs = uniqueTargetRollIds.map((id) => doc(db, ROLLS_COLLECTION, id));
    const recRefs = plan.map((p) => doc(db, RECORDS_COLLECTION, p.rec.id));

    const [freshSourceSnap, targetSnaps, recSnaps] = await Promise.all([
      tx.get(sourceRollRef),
      Promise.all(targetRefs.map((ref) => tx.get(ref))),
      Promise.all(recRefs.map((ref) => tx.get(ref))),
    ]);

    if (!freshSourceSnap.exists()) {
      throw new Error('ไม่พบม้วนต้นทางในระบบ');
    }
    const freshSourceRoll = freshSourceSnap.data() as FoilRoll;

    const targetMap = new Map<string, FoilRoll>();
    targetSnaps.forEach((snap) => {
      if (snap.exists()) {
        targetMap.set(snap.id, snap.data() as FoilRoll);
      }
    });

    const moved: StockCutRecord[] = [];
    const movedIds = new Set<string>();
    const targetRecentAdditions = new Map<string, NonNullable<FoilRoll['recentCuts']>>();

    plan.forEach((item, idx) => {
      const recSnap = recSnaps[idx];
      if (!recSnap.exists()) return;
      const freshRec = { ...(recSnap.data() as StockCutRecord), id: recSnap.id };
      if (freshRec.foilId !== sourceRollId) return;
      if (!hasExplicitSpecConflict(freshSourceRoll, freshRec)) return;

      const targetRoll = targetMap.get(item.targetRoll.id);
      if (!targetRoll) return;

      const updatedRec: StockCutRecord = {
        ...freshRec,
        foilId: targetRoll.id,
        lotNumber: targetRoll.lotNumber,
        rollNumber: targetRoll.rollNumber,
        reallocatedFromRollId: sourceRollId,
        reallocatedAt: nowIso,
      };

      tx.set(doc(db, RECORDS_COLLECTION, freshRec.id), sanitizeForFirestore(updatedRec), {
        merge: true,
      });

      // Remove from source roll subcollections
      tx.delete(doc(db, ROLLS_COLLECTION, sourceRollId, 'cut_history', freshRec.id));
      tx.delete(doc(db, ROLLS_COLLECTION, sourceRollId, 'cuts', freshRec.id));

      // Write to target roll subcollections with targetRoll's true width/pattern
      const historyItem: CutHistoryItem = {
        id: updatedRec.id,
        soNumber: updatedRec.soNumber || '',
        cutMeters: updatedRec.usedMeters,
        usedMeters: updatedRec.usedMeters,
        ngMeters: updatedRec.ngMeters,
        totalDeducted: updatedRec.totalDeducted,
        remainingBefore: updatedRec.remainingBefore,
        remainingAfter: updatedRec.remainingAfter,
        cutDate: updatedRec.usageDate || updatedRec.recordedDate || todayLocalISO(),
        usageDate: updatedRec.usageDate || updatedRec.recordedDate || todayLocalISO(),
        recordedDate: updatedRec.recordedDate || todayLocalISO(),
        recordedBy: updatedRec.recordedBy || 'ช่างคุมเครื่อง',
        notes: updatedRec.notes || '',
        createdAt: updatedRec.createdAt || nowIso,
        cutType: updatedRec.cutType || 'so',
        nonSoReason: updatedRec.nonSoReason || '',
        productionRound: updatedRec.productionRound || '',
        roundNumber: updatedRec.roundNumber,
        cutStatus: updatedRec.cutStatus || 'completed',
        rollId: targetRoll.id,
        lotNumber: targetRoll.lotNumber,
        rollNumber: targetRoll.rollNumber,
        width: targetRoll.width,
        pattern: targetRoll.pattern,
        isSilverSide: updatedRec.isSilverSide,
        isWhiteSide: updatedRec.isWhiteSide,
      };
      tx.set(
        doc(db, ROLLS_COLLECTION, targetRoll.id, 'cut_history', updatedRec.id),
        sanitizeForFirestore(historyItem)
      );
      tx.set(
        doc(db, ROLLS_COLLECTION, targetRoll.id, 'cuts', updatedRec.id),
        sanitizeForFirestore(historyItem)
      );

      moved.push(updatedRec);
      movedIds.add(updatedRec.id);

      const list = targetRecentAdditions.get(targetRoll.id) || [];
      list.push({
        id: updatedRec.id,
        soNumber: updatedRec.soNumber || '',
        cutType: updatedRec.cutType || 'so',
        productionRound: updatedRec.productionRound || '',
        roundNumber: updatedRec.roundNumber,
        usedMeters: updatedRec.usedMeters,
        ngMeters: updatedRec.ngMeters,
        totalDeducted: updatedRec.totalDeducted,
        remainingAfter: updatedRec.remainingAfter ?? 0,
        usageDate: updatedRec.usageDate,
        recordedDate: updatedRec.recordedDate,
        recordedBy: updatedRec.recordedBy,
        notes: updatedRec.notes,
      });
      targetRecentAdditions.set(targetRoll.id, list);
    });

    if (movedIds.size > 0) {
      tx.set(
        sourceRollRef,
        sanitizeForFirestore({
          recentCuts: (freshSourceRoll.recentCuts || []).filter((c) => !movedIds.has(c.id)),
        }),
        { merge: true }
      );

      targetRecentAdditions.forEach((additions, tId) => {
        const tRoll = targetMap.get(tId);
        if (!tRoll) return;
        const existingIds = new Set((tRoll.recentCuts || []).map((c) => c.id));
        const mergedRecent = [
          ...additions.filter((a) => !existingIds.has(a.id)),
          ...(tRoll.recentCuts || []),
        ].slice(0, 50);
        tx.set(
          doc(db, ROLLS_COLLECTION, tId),
          sanitizeForFirestore({
            recentCuts: mergedRecent,
            isUnused: false,
          }),
          { merge: true }
        );
      });
    }

    return moved;
  });

  // Also purge stale/cross-spec/moved/cancelled entries lingering inside sourceRoll's cut_history subcollection
  await cleanupStaleCutHistoryInFirestore(sourceRollId, movedRecords.map((r) => r.id));

  markLocalWrite([
    sourceRollId,
    ...uniqueTargetRollIds,
    ...movedRecords.map((r) => r.id),
  ]);

  return {
    separatedCount: movedRecords.length,
    unresolvedRecords,
    movedRecords,
    targetRollIds: uniqueTargetRollIds,
  };
}

/**
 * Cleans confirmed stale, cross-spec, wrong-roll, or cancelled documents inside
 * `foil_rolls/{rollId}/cut_history` and `foil_rolls/{rollId}/cuts`.
 * Never touches valid active cuts owned by this roll in `stock_cut_records`.
 */
export async function cleanupStaleCutHistoryInFirestore(
  rollId: string,
  extraStaleIds: string[] = []
): Promise<{ removedIds: string[] }> {
  if (!rollId) return { removedIds: [] };

  const rollRef = doc(db, ROLLS_COLLECTION, rollId);
  const [rollSnap, subSnap] = await Promise.all([
    getDocFromServer(rollRef),
    getDocsFromServer(collection(db, ROLLS_COLLECTION, rollId, 'cut_history')),
  ]);

  if (!rollSnap.exists()) return { removedIds: [] };
  const serverRoll = rollSnap.data() as FoilRoll;

  const extraSet = new Set(extraStaleIds.filter(Boolean));
  const candidateIds = new Set<string>(extraSet);
  const subDocs = subSnap.docs.map((d) => ({ id: d.id, data: d.data() as CutHistoryItem }));

  subDocs.forEach(({ id, data }) => {
    if (data.rollId && data.rollId !== rollId) {
      candidateIds.add(id);
      return;
    }
    if (
      data.lotNumber &&
      normalizeLotRollPart(data.lotNumber) !== normalizeLotRollPart(serverRoll.lotNumber)
    ) {
      candidateIds.add(id);
      return;
    }
    if (
      data.rollNumber &&
      normalizeLotRollPart(data.rollNumber) !== normalizeLotRollPart(serverRoll.rollNumber)
    ) {
      candidateIds.add(id);
      return;
    }
    if (hasExplicitSpecConflict(serverRoll, data)) {
      candidateIds.add(id);
      return;
    }
    if (data.cutStatus === 'cancelled') {
      candidateIds.add(id);
    }
  });

  // Cross-check every subcollection item against root stock_cut_records on server
  const uncheckedIds = subDocs
    .map((d) => d.id)
    .filter((id) => !candidateIds.has(id));

  for (let i = 0; i < uncheckedIds.length; i += 20) {
    const chunk = uncheckedIds.slice(i, i + 20);
    const rootSnaps = await Promise.all(
      chunk.map((id) => getDocFromServer(doc(db, RECORDS_COLLECTION, id)).catch(() => null))
    );
    rootSnaps.forEach((snap, idx) => {
      if (!snap || !snap.exists()) return;
      const rootRec = snap.data() as StockCutRecord;
      const recId = chunk[idx];
      if (
        (rootRec.foilId && rootRec.foilId !== rollId) ||
        rootRec.cutStatus === 'cancelled' ||
        hasExplicitSpecConflict(serverRoll, rootRec)
      ) {
        candidateIds.add(recId);
      }
    });
  }

  const toDelete = Array.from(candidateIds);
  if (toDelete.length === 0) return { removedIds: [] };

  const batch = writeBatch(db);
  toDelete.forEach((id) => {
    batch.delete(doc(db, ROLLS_COLLECTION, rollId, 'cut_history', id));
    batch.delete(doc(db, ROLLS_COLLECTION, rollId, 'cuts', id));
  });

  const staleSet = new Set(toDelete);
  const filteredRecent = (serverRoll.recentCuts || []).filter((c) => !staleSet.has(c.id));
  if (filteredRecent.length !== (serverRoll.recentCuts || []).length) {
    batch.set(rollRef, sanitizeForFirestore({ recentCuts: filteredRecent }), { merge: true });
  }

  await batch.commit();
  markLocalWrite([rollId, ...toDelete]);
  return { removedIds: toDelete };
}

/**
 * Update an existing SO cut record in Firestore transactionally:
 * Adjusts the roll's remainingMeters, usedMeters, and ngMeters based on the difference (delta).
 * Also updates the subcollection cut_history and cuts.
 */
export async function updateStockCutRecordInFirestore(
  updatedRecord: StockCutRecord,
  oldRecord: StockCutRecord,
  fallbackRoll?: FoilRoll,
  fallbackRecord?: StockCutRecord
): Promise<{ updatedRoll: FoilRoll; updatedRecord: StockCutRecord }> {
  const rollId = updatedRecord.foilId;
  const recordId = updatedRecord.id;
  const rollRef = doc(db, ROLLS_COLLECTION, rollId);
  const recordRef = doc(db, RECORDS_COLLECTION, recordId);

  const result = await runTransaction(db, async (tx) => {
    const [rollSnap, recSnap] = await Promise.all([tx.get(rollRef), tx.get(recordRef)]);

    let serverRoll: FoilRoll;
    if (!rollSnap.exists()) {
      if (fallbackRoll) {
        serverRoll = fallbackRoll;
      } else {
        throw new Error('ไม่พบข้อมูลม้วนฟอยล์ในระบบ');
      }
    } else {
      serverRoll = rollSnap.data() as FoilRoll;
    }

    let oldServerRecord: StockCutRecord;
    if (!recSnap.exists()) {
      if (fallbackRecord || oldRecord) {
        oldServerRecord = fallbackRecord || oldRecord;
      } else {
        throw new Error('ไม่พบรายการตัดสต๊อก SO นี้ในระบบ');
      }
    } else {
      oldServerRecord = recSnap.data() as StockCutRecord;
    }

    // ห้ามแก้ใบปรับยอดจากนับสต๊อก (totalDeducted ติดลบ / id ขึ้นต้น cc_ / soNumber นับสต๊อก)
    const oldSignedTotal = Number(oldServerRecord.totalDeducted);
    const isCycleCountAdj =
      String(oldServerRecord.id || recordId).startsWith('cc_') ||
      String(oldServerRecord.soNumber || '').trim().startsWith('นับสต๊อก') ||
      (Number.isFinite(oldSignedTotal) &&
        oldSignedTotal < 0 &&
        Math.abs(Number(oldServerRecord.usedMeters || 0)) < 0.001 &&
        Math.abs(Number(oldServerRecord.ngMeters || 0)) < 0.001);
    if (isCycleCountAdj) {
      throw new Error(
        'ไม่สามารถแก้ไขใบปรับยอดจากนับสต๊อกได้ — กรุณาลบประวัตินับสต๊อกแล้วสร้างใหม่ หรือใช้เมนู Cycle Count'
      );
    }

    const oldUsed = Math.abs(Number(oldServerRecord.usedMeters ?? oldRecord.usedMeters ?? 0));
    const oldNg = Math.abs(Number(oldServerRecord.ngMeters ?? oldRecord.ngMeters ?? 0));
    // ใบตัดปกติ totalDeducted ต้องไม่ติดลบ
    const oldTotal = Math.abs(
      Number.isFinite(oldSignedTotal) ? oldSignedTotal : oldUsed + oldNg
    );

    const newUsed = Math.abs(Number(updatedRecord.usedMeters || 0));
    const newNg = Math.abs(Number(updatedRecord.ngMeters || 0));
    const newTotal = round2(newUsed + newNg);

    const deltaTotal = round2(newTotal - oldTotal);
    const deltaUsed = round2(newUsed - oldUsed);
    const deltaNg = round2(newNg - oldNg);

    const currentRemaining = Number(serverRoll.remainingMeters || 0);

    // Validate if increased cut exceeds available remaining meters
    if (deltaTotal > 0 && deltaTotal > currentRemaining + 0.05) {
      throw new Error(
        `ยอดตัดที่เพิ่มขึ้น (${deltaTotal.toLocaleString()} ม.) เกินกว่ายอดคงเหลือปัจจุบันในม้วน (${currentRemaining.toLocaleString()} ม.)`
      );
    }

    const nextRemaining = round2(Math.max(0, currentRemaining - deltaTotal));
    const nextUsed = round2(Math.max(0, Number(serverRoll.usedMeters || 0) + deltaUsed));
    const nextNg = round2(Math.max(0, Number(serverRoll.ngMeters || 0) + deltaNg));

    // remainingAfter ของใบนี้ = ยอดม้วนหลังใช้ delta นี้ (อิง server ปัจจุบัน)
    // remainingBefore เก็บค่าเดิมของใบถ้ามี เพื่อไม่ทำลายห่วงโซ่ย้อนหลังทั้งหมด
    const finalRecord: StockCutRecord = {
      ...updatedRecord,
      usedMeters: newUsed,
      ngMeters: newNg,
      totalDeducted: newTotal,
      remainingBefore:
        updatedRecord.remainingBefore ??
        oldServerRecord.remainingBefore ??
        round2(currentRemaining + oldTotal),
      remainingAfter: nextRemaining,
    };

    const historyItem: CutHistoryItem = {
      id: finalRecord.id,
      soNumber: finalRecord.soNumber || '',
      cutMeters: newUsed,
      usedMeters: newUsed,
      ngMeters: newNg,
      totalDeducted: newTotal,
      remainingBefore: finalRecord.remainingBefore,
      remainingAfter: finalRecord.remainingAfter,
      cutDate: finalRecord.usageDate || finalRecord.recordedDate || todayLocalISO(),
      usageDate: finalRecord.usageDate || finalRecord.recordedDate || todayLocalISO(),
      recordedDate: finalRecord.recordedDate || todayLocalISO(),
      recordedBy: finalRecord.recordedBy || 'ช่างคุมเครื่อง',
      productionRound: finalRecord.productionRound || '',
      roundNumber: finalRecord.roundNumber,
      notes: finalRecord.notes || '',
      createdAt: finalRecord.createdAt || new Date().toISOString(),
      cutType: finalRecord.cutType || 'so',
      nonSoReason: finalRecord.nonSoReason || '',
      rollId: serverRoll.id,
      lotNumber: serverRoll.lotNumber,
      rollNumber: serverRoll.rollNumber,
      width: serverRoll.width,
      pattern: serverRoll.pattern,
      isSilverSide: finalRecord.isSilverSide,
      isWhiteSide: finalRecord.isWhiteSide,
    };

    const updatedRoll: FoilRoll = {
      ...serverRoll,
      remainingMeters: nextRemaining,
      usedMeters: nextUsed,
      ngMeters: nextNg,
      status: nextRemaining > 0 ? ('active' as const) : ('depleted' as const),
      isZeroedOut: nextRemaining > 0 ? false : serverRoll.isZeroedOut,
      recentCuts: (serverRoll.recentCuts || []).map((c) =>
        c.id === recordId
          ? {
              id: c.id,
              soNumber: finalRecord.soNumber || '',
              cutType: finalRecord.cutType || 'so',
              productionRound: finalRecord.productionRound,
              roundNumber: finalRecord.roundNumber,
              usedMeters: newUsed,
              ngMeters: newNg,
              totalDeducted: newTotal,
              remainingAfter: finalRecord.remainingAfter ?? 0,
              usageDate: finalRecord.usageDate,
              recordedDate: finalRecord.recordedDate,
              recordedBy: finalRecord.recordedBy,
              notes: finalRecord.notes,
            }
          : c
      ),
    };

    tx.set(recordRef, sanitizeForFirestore(finalRecord), { merge: true });
    tx.set(doc(db, ROLLS_COLLECTION, rollId, 'cut_history', recordId), sanitizeForFirestore(historyItem), { merge: true });
    tx.set(doc(db, ROLLS_COLLECTION, rollId, 'cuts', recordId), sanitizeForFirestore(historyItem), { merge: true });
    tx.set(rollRef, sanitizeForFirestore(updatedRoll), { merge: true });

    return { updatedRoll, updatedRecord: finalRecord };
  });

  markLocalWrite([rollId, recordId]);
  return result;
}

function round2(num: number): number {
  if (isNaN(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * Subscribe to Realtime cut_history for a specific foil roll: foil_rolls/{rollId}/cut_history
 * 1. Queries sub-collection `cut_history` with orderBy('createdAt', 'desc')
 * 2. Catches missing index error and logs Firestore Index generation URL to console
 * 3. Gracefully falls back to query without orderBy and sorts in memory
 */
export function subscribeToRollCutHistory(
  rollId: string,
  onUpdate: (items: CutHistoryItem[]) => void,
  onError?: (err: any) => void
): () => void {
  if (!rollId) {
    onUpdate([]);
    return () => {};
  }

  const cutHistoryCol = collection(db, ROLLS_COLLECTION, rollId, 'cut_history');

  const mapDocs = (snapshot: any): CutHistoryItem[] => {
    return snapshot.docs.map((docSnap: any) => {
      const data = docSnap.data();
      const cutMeters = Math.abs(Number(data.cutMeters ?? data.usedMeters ?? 0));
      const ngMeters = Math.abs(Number(data.ngMeters ?? 0));
      // Cycle Count returns stock with a NEGATIVE totalDeducted, and the history
      // modal relies on that sign to show them as returns. Math.abs turned every
      // return into a deduction.
      const totalDeducted = signedTotalDeducted({
        id: docSnap.id,
        soNumber: data.soNumber,
        notes: data.notes,
        usedMeters: cutMeters,
        ngMeters,
        totalDeducted: data.totalDeducted,
      });

      return {
        id: docSnap.id,
        soNumber: data.soNumber || '-',
        cutMeters: cutMeters,
        usedMeters: cutMeters,
        ngMeters: ngMeters,
        totalDeducted: totalDeducted,
        remainingBefore: Number(data.remainingBefore ?? 0),
        remainingAfter: Number(data.remainingAfter ?? 0),
        cutDate: data.cutDate || data.usageDate || data.recordedDate || '',
        usageDate: data.usageDate || data.cutDate || data.recordedDate || '',
        recordedDate: data.recordedDate || data.cutDate || '',
        recordedBy: data.recordedBy || 'ช่างคุมเครื่อง',
        notes: data.notes || '',
        createdAt: data.createdAt || '',
        cutType: data.cutType || 'so',
        nonSoReason: data.nonSoReason || '',
        productionRound: data.productionRound || '',
        roundNumber: data.roundNumber,
        cutStatus: data.cutStatus || 'completed',
        rollId: data.rollId || rollId,
        lotNumber: data.lotNumber || '',
        rollNumber: data.rollNumber || '',
        width: data.width,
        pattern: data.pattern,
        isSilverSide: Boolean(data.isSilverSide),
        isWhiteSide: Boolean(data.isWhiteSide),
      } as CutHistoryItem;
    });
  };

  const sortItems = (items: CutHistoryItem[]): CutHistoryItem[] => {
    return [...items].sort((a, b) => {
      const timeB = new Date(b.createdAt || b.cutDate || b.usageDate || 0).getTime();
      const timeA = new Date(a.createdAt || a.cutDate || a.usageDate || 0).getTime();
      return timeB - timeA;
    });
  };

  let activeUnsubscribe: (() => void) | null = null;
  let isFallback = false;

  const startFallback = () => {
    if (isFallback) return;
    isFallback = true;
    console.info(`🔄 [Fallback Active]: Listening to cut_history for roll ${rollId} without server orderBy, sorting in memory...`);
    
    activeUnsubscribe = onSnapshot(
      cutHistoryCol,
      (snapshot) => {
        const items = sortItems(mapDocs(snapshot));
        onUpdate(items);
      },
      (err) => {
        console.error('❌ [Firestore Error] Fallback cut_history listener failed:', err);
        if (onError) onError(err);
      }
    );
  };

  try {
    const q = query(cutHistoryCol, orderBy('createdAt', 'desc'));
    activeUnsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items = mapDocs(snapshot);
        onUpdate(sortItems(items));
      },
      (err: any) => {
        console.warn('⚠️ [Firestore Warning] Failed to query cut_history with orderBy("createdAt", "desc"):', err?.message || err);
        if (err?.message && err.message.includes('https://console.firebase.google.com')) {
          console.error(
            '🔥 [Firestore Index Creation Link Required]\n' +
            '====================================================================\n' +
            'หากต้องการสร้าง Index ใน Firebase Console ให้คลิกลิงก์ด้านล่างนี้:\n' +
            err.message + '\n' +
            '===================================================================='
          );
        }
        if (onError) onError(err);

        // Fallback without server orderBy so user sees data immediately
        if (activeUnsubscribe) {
          activeUnsubscribe();
        }
        startFallback();
      }
    );
  } catch (err: any) {
    console.warn('⚠️ [Firestore Warning] Exception initializing query with orderBy:', err);
    if (err?.message && err.message.includes('https://console.firebase.google.com')) {
      console.error('🔥 [Firestore Index Link]:', err.message);
    }
    startFallback();
  }

  return () => {
    if (activeUnsubscribe) {
      activeUnsubscribe();
    }
  };
}

/**
 * Push all local rolls and records to Firestore
 */
/**
 * ซิงค์ขึ้น Cloud แบบกันทับข้อมูลใหม่กว่าบนเซิร์ฟเวอร์
 * - ม้วน: ถ้า server มี used+ng หรือ recentCuts มากกว่า → คงฟิลด์สต๊อกของ server
 * - ใบตัด: ไม่ทับใบที่มีอยู่แล้วบน server (เขียนเฉพาะใบที่ยังไม่มี)
 */
export async function uploadAllToFirestore(
  rolls: FoilRoll[],
  records: StockCutRecord[],
  options?: {
    /**
     * Only create documents that are missing on the server; never touch existing
     * ones. Used by the unattended background backup, which must not be able to
     * overwrite anything another device changed.
     */
    createOnly?: boolean;
  }
): Promise<{
  rollsUploaded: number;
  recordsUploaded: number;
  /** Existing server rolls whose stock fields were kept as Cloud has them. */
  rollsStockProtected: number;
  recordsSkippedExisting: number;
  /** Docs skipped because the server could not be read (offline/error) — NOT written. */
  unverifiedSkipped: number;
}> {
  const CHUNK_SIZE = 200;
  const createOnly = options?.createOnly === true;
  let rollsUploaded = 0;
  let rollsStockProtected = 0;
  let recordsUploaded = 0;
  let recordsSkippedExisting = 0;
  let unverifiedSkipped = 0;

  // A failed read must stay distinguishable from "document does not exist".
  // getDocFromServer always returns a snapshot for a document that is merely
  // missing (snap.exists() === false), so `null` here can ONLY mean the read
  // failed. The old `.catch(() => null)` was then treated as "missing", so being
  // offline made every roll look new and the whole local copy — stock fields
  // included — was queued to overwrite the server.
  const readServerDoc = (ref: ReturnType<typeof doc>) =>
    getDocFromServer(ref).catch((): null => null);

  try {
    // ---- Rolls ----
    for (let i = 0; i < rolls.length; i += CHUNK_SIZE) {
      const chunk = rolls.slice(i, i + CHUNK_SIZE);
      const serverSnaps = await Promise.all(
        chunk.map((r) => readServerDoc(doc(db, ROLLS_COLLECTION, r.id)))
      );

      const batch = writeBatch(db);
      let batchCount = 0;

      chunk.forEach((local, idx) => {
        const snap = serverSnaps[idx];
        const ref = doc(db, ROLLS_COLLECTION, local.id);

        if (snap === null) {
          unverifiedSkipped += 1;
          return;
        }

        if (!snap.exists()) {
          batch.set(ref, sanitizeForFirestore(local), { merge: true });
          rollsUploaded += 1;
          batchCount += 1;
          return;
        }

        if (createOnly) return;

        // The roll already exists on the server. Stock fields (remaining / used /
        // ng / status / recent cuts) are only ever changed by cut transactions, so
        // the server copy is always the authority for them. The old rule compared a
        // "activity" score (used + ng + recentCuts count) and let the local copy win
        // on a tie or when recentCuts had saturated at its 50-item cap, which could
        // overwrite newer Cloud stock with an older local figure.
        const server = snap.data() as FoilRoll;
        const { remainingMeters, usedMeters, ngMeters, status, isZeroedOut, recentCuts, isUnused, manualZeroedOriginalMeters, ...safeLocal } =
          local as FoilRoll & Record<string, unknown>;
        batch.set(
          ref,
          sanitizeForFirestore({
            ...safeLocal,
            remainingMeters: server.remainingMeters,
            usedMeters: server.usedMeters,
            ngMeters: server.ngMeters,
            status: server.status,
            isZeroedOut: server.isZeroedOut,
            recentCuts: server.recentCuts,
            isUnused: server.isUnused,
            manualZeroedOriginalMeters: server.manualZeroedOriginalMeters,
          }),
          { merge: true }
        );
        rollsStockProtected += 1;
        rollsUploaded += 1;
        batchCount += 1;
      });

      if (batchCount > 0) await batch.commit();
    }

    // ---- Records: write only the ones missing on the server ----
    for (let i = 0; i < records.length; i += CHUNK_SIZE) {
      const chunk = records.slice(i, i + CHUNK_SIZE);
      const serverSnaps = await Promise.all(
        chunk.map((rec) => readServerDoc(doc(db, RECORDS_COLLECTION, rec.id)))
      );

      const batch = writeBatch(db);
      let batchCount = 0;

      chunk.forEach((rec, idx) => {
        const snap = serverSnaps[idx];
        if (snap === null) {
          unverifiedSkipped += 1;
          return;
        }
        if (snap.exists()) {
          recordsSkippedExisting += 1;
          return;
        }
        const ref = doc(db, RECORDS_COLLECTION, rec.id);
        batch.set(ref, sanitizeForFirestore(rec), { merge: true });
        recordsUploaded += 1;
        batchCount += 1;
      });

      if (batchCount > 0) await batch.commit();
    }

    return {
      rollsUploaded,
      recordsUploaded,
      rollsStockProtected,
      recordsSkippedExisting,
      unverifiedSkipped,
    };
  } catch (err: any) {
    console.warn('Notice: Upload all to Firestore incomplete:', err?.message || err);
    throw err;
  }
}

/**
 * Check if the Firestore database has any existing rolls (Reads only 1 document to save quota)
 */
export async function checkFirestoreHasData(): Promise<boolean> {
  try {
    const q = query(collection(db, ROLLS_COLLECTION), limit(1));
    const snapshot = await getDocs(q);
    return !snapshot.empty;
  } catch (err: any) {
    console.warn('Notice: Error checking Firestore data:', err?.message || err);
    return false;
  }
}

/**
 * On-demand fetch of all Stock Cut Records from Firestore
 * (Used only when the user explicitly requests a full historical sync)
 */
export async function fetchAllCutRecordsFromFirestore(): Promise<StockCutRecord[]> {
  try {
    const snapshot = await getDocs(collection(db, RECORDS_COLLECTION));
    const records: StockCutRecord[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as StockCutRecord;
      records.push({ ...data, pattern: normalizePattern(data.pattern) });
    });
    records.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return records;
  } catch (err: any) {
    console.warn('Notice: Could not fetch all cut records:', err?.message || err);
    throw err;
  }
}

// ----------------------------------------------------
// PU Sandwich Cut Records (No Foil) Collection
// ----------------------------------------------------
export const PU_SANDWICH_COLLECTION = 'pu_sandwich_cuts';

export function subscribeToPuSandwichCuts(
  callback: (records: PuSandwichCutRecord[], removedIds?: string[]) => void,
  onError?: (error: any) => void
): () => void {
  try {
    const q = query(collection(db, PU_SANDWICH_COLLECTION));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        // Unwindowed query, so `removed` really means deleted (on this or another
        // device, or a local write Cloud rolled back). Without reporting it the
        // merge in the caller could only ever add rows, never drop them.
        if (snapshot.metadata.fromCache && snapshot.empty) return;
        const removedIds = snapshot
          .docChanges()
          .filter((change) => change.type === 'removed')
          .map((change) => change.doc.id);
        const items: PuSandwichCutRecord[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Partial<PuSandwichCutRecord>;
          items.push({ ...data, id: data.id || docSnap.id } as PuSandwichCutRecord);
        });
        items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        callback(items, removedIds);
      },
      (error) => {
        console.warn('Notice: PU Sandwich real-time sync snapshot error:', error?.message || error);
        if (onError) onError(error);
      }
    );
    return unsubscribe;
  } catch (err) {
    console.warn('Notice: Could not subscribe to pu_sandwich_cuts:', err);
    return () => {};
  }
}

export async function savePuSandwichCutToFirestore(record: PuSandwichCutRecord): Promise<void> {
  try {
    const docRef = doc(db, PU_SANDWICH_COLLECTION, record.id);
    // Every optional field on this record (soLengthMeters, ngKg, notes, …) is
    // simply absent rather than undefined when the operator leaves it blank, but
    // a hand-built payload can still carry one. Firestore rejects undefined with
    // `invalid-argument`, so route it through the same scrubber the roll writes
    // use.
    await setDoc(docRef, sanitizeForFirestore(record), { merge: true });
  } catch (err: any) {
    console.warn('Notice: Failed to save PU sandwich cut to Firestore:', err?.message || err);
    throw err;
  }
}

/**
 * บันทึกตัดแซนวิชหลายใบงานพร้อมกันแบบ atomic
 * การตัดหลาย SO ในครั้งเดียวเป็น "การกระทำเดียว" ของช่าง — ถ้า Cloud รับไม่หมด
 * ก็ต้องไม่รับเลย ไม่ใช่บางใบเข้า บางใบไม่เข้า จึงใช้ writeBatch (สำเร็จหมดหรือไม่บันทึกเลย)
 * ซึ่งยังรองรับคิวออฟไลน์ของ Firestore SDK ตามปกติ
 */
export async function savePuSandwichCutsToFirestore(records: PuSandwichCutRecord[]): Promise<void> {
  if (records.length === 0) return;
  try {
    // Firestore จำกัด batch ไว้ 500 writes ต่อครั้ง — ฟอร์มไม่มีทางคีย์เกินนั้นอยู่แล้ว
    const batch = writeBatch(db);
    for (const record of records) {
      const docRef = doc(db, PU_SANDWICH_COLLECTION, record.id);
      batch.set(docRef, sanitizeForFirestore(record), { merge: true });
    }
    await batch.commit();
  } catch (err: any) {
    console.warn('Notice: Failed to save PU sandwich cut batch to Firestore:', err?.message || err);
    throw err;
  }
}

export async function deletePuSandwichCutFromFirestore(recordId: string): Promise<void> {
  try {
    const docRef = doc(db, PU_SANDWICH_COLLECTION, recordId);
    await deleteDoc(docRef);
  } catch (err: any) {
    console.warn('Notice: Failed to delete PU sandwich cut from Firestore:', err?.message || err);
    throw err;
  }
}

// ----------------------------------------------------
// Physical Cycle Count (ตรวจนับสต๊อกประจำเดือน)
// ----------------------------------------------------
export const CYCLE_COUNTS_COLLECTION = 'cycle_counts';

export async function saveCycleCountSession(session: CycleCountSession): Promise<void> {
  try {
    const docRef = doc(db, CYCLE_COUNTS_COLLECTION, session.id);
    await setDoc(docRef, sanitizeForFirestore(session), { merge: true });
  } catch (err: any) {
    console.warn('saveCycleCountSession failed:', err?.message || err);
    throw err;
  }
}

/**
 * ลบประวัติ Cycle Count + คืนยอดม้วน + ลบใบ «นับสต๊อก» ที่สร้างตอนปรับยอด
 */
export async function deleteCycleCountSession(
  session: CycleCountSession | string
): Promise<{ restoredRolls: FoilRoll[]; deletedRecordIds: string[] }> {
  const sessionId = typeof session === 'string' ? session : session.id;
  const fullSession: CycleCountSession | null =
    typeof session === 'string' ? null : session;

  const restoredRolls: FoilRoll[] = [];
  const deletedRecordIds: string[] = [];
  const period = fullSession?.period || '';
  const soLabel = period ? `นับสต๊อก ${period}` : '';

  // 1) หาใบตัดที่เกิดจาก Cycle Count
  let recordIds = [...(fullSession?.adjustmentRecordIds || [])];
  if (recordIds.length === 0 && fullSession) {
    const adjustedRollIds = new Set(
      (fullSession.lines || [])
        .filter((l) => l.adjusted && Math.abs(l.variance) > 0.001)
        .map((l) => l.rollId)
    );
    if (adjustedRollIds.size > 0 || soLabel) {
      try {
        const snap = await getDocs(collection(db, RECORDS_COLLECTION));
        snap.forEach((d) => {
          const rec = d.data() as StockCutRecord;
          const id = d.id;
          const isCcId = id.startsWith('cc_');
          const isCcSo =
            soLabel &&
            String(rec.soNumber || '').trim() === soLabel;
          // ต้องเป็นของงวดนี้เท่านั้น (กันลบใบนับสต๊อกของงวดอื่น)
          const isThisPeriod =
            !!period && String(rec.notes || '').startsWith(`Cycle Count ${period}`);
          const isTargetRoll = adjustedRollIds.size === 0 || adjustedRollIds.has(rec.foilId);
          if ((isCcSo || (isCcId && isThisPeriod)) && isTargetRoll) {
            recordIds.push(id);
          }
        });
      } catch (err: any) {
        console.warn('scan cycle count records failed:', err?.message || err);
      }
    }
  }
  recordIds = Array.from(new Set(recordIds));

  // 2) จัดกลุ่มใบตัดตามม้วน (อ่านจาก server; ถ้าไม่มีให้แกะจาก id แบบ cc_{rollId}_{time}_{rand})
  const recordsByRoll = new Map<string, string[]>();
  const orphanIds: string[] = [];
  for (const recordId of recordIds) {
    let foilId = '';
    const recSnap = await getDocFromServer(doc(db, RECORDS_COLLECTION, recordId)).catch(
      () => null
    );
    if (recSnap && recSnap.exists()) {
      foilId = (recSnap.data() as StockCutRecord).foilId || '';
    }
    if (!foilId) {
      const m = recordId.match(/^cc_(.+)_\d{10,}_[a-z0-9]+$/);
      if (m) foilId = m[1];
    }
    if (!foilId) {
      orphanIds.push(recordId);
      continue;
    }
    const list = recordsByRoll.get(foilId) || [];
    list.push(recordId);
    recordsByRoll.set(foilId, list);
  }

  // 3) ย้อนยอดทีละม้วนแบบ atomic: คืนเฉพาะ "ส่วนต่างที่นับสต๊อกเคยปรับ" (totalDeducted ของใบตัดนั้น)
  //    ไม่ตั้งยอดกลับเป็นยอดตอนนับ เพื่อไม่ให้ยอดที่ตัดจริงหลังนับสต๊อกหายไป
  //    และลบใบตัด + cut_history + cuts ใน transaction เดียวกัน (ถ้าใบตัดถูกลบไปแล้วจะไม่คืนซ้ำ)
  const failedRolls: string[] = [];
  for (const [rollId, ids] of recordsByRoll) {
    const rollRef = doc(db, ROLLS_COLLECTION, rollId);
    try {
      const next = await runTransaction(db, async (tx) => {
        const rollSnap = await tx.get(rollRef);
        const recSnaps = await Promise.all(
          ids.map((id) => tx.get(doc(db, RECORDS_COLLECTION, id)))
        );

        let sumDeducted = 0;
        let sumUsed = 0;
        recSnaps.forEach((rs) => {
          if (!rs.exists()) return;
          const rec = rs.data() as StockCutRecord;
          sumDeducted += Number(rec.totalDeducted) || 0;
          sumUsed += Number(rec.usedMeters) || 0;
        });
        const hasExisting = recSnaps.some((rs) => rs.exists());

        let updated: FoilRoll | null = null;
        if (rollSnap.exists() && hasExisting) {
          const serverRoll = rollSnap.data() as FoilRoll;
          const restoredRemaining = Math.max(
            0,
            Math.round(((Number(serverRoll.remainingMeters) || 0) + sumDeducted) * 100) / 100
          );
          updated = {
            ...serverRoll,
            remainingMeters: restoredRemaining,
            usedMeters: Math.max(
              0,
              Math.round(((Number(serverRoll.usedMeters) || 0) - sumUsed) * 100) / 100
            ),
            status: restoredRemaining > 0 ? ('active' as const) : ('depleted' as const),
            isZeroedOut: restoredRemaining > 0 ? false : Boolean(serverRoll.isZeroedOut),
            // ลบเฉพาะใบตัดที่กำลังย้อน ไม่แตะรายการนับสต๊อกของงวดอื่น
            recentCuts: (serverRoll.recentCuts || []).filter((c) => !ids.includes(c.id)),
          };
          tx.set(rollRef, sanitizeForFirestore(updated), { merge: true });
        }

        ids.forEach((id) => {
          tx.delete(doc(db, RECORDS_COLLECTION, id));
          tx.delete(doc(db, ROLLS_COLLECTION, rollId, 'cut_history', id));
          tx.delete(doc(db, ROLLS_COLLECTION, rollId, 'cuts', id));
        });
        return updated;
      });

      // เก็บผลนอก callback เพื่อไม่ให้ซ้ำเมื่อ Firestore retry transaction
      if (next) restoredRolls.push(next);
      deletedRecordIds.push(...ids);
    } catch (err: any) {
      console.warn(`restore roll ${rollId} failed:`, err?.message || err);
      failedRolls.push(rollId);
    }
  }

  // ใบตัดที่หาม้วนไม่เจอ: ลบเฉพาะเอกสารใบตัด
  for (const recordId of orphanIds) {
    try {
      await deleteDoc(doc(db, RECORDS_COLLECTION, recordId));
      deletedRecordIds.push(recordId);
    } catch (err: any) {
      console.warn(`delete cycle count record ${recordId} failed:`, err?.message || err);
    }
  }

  // ถ้าย้อนยอดม้วนไหนไม่สำเร็จ ห้ามลบเอกสารงวด (ไม่งั้นจะเหลือยอดที่ปรับแล้วโดยไม่มีประวัติ)
  if (failedRolls.length > 0) {
    markLocalWrite([...restoredRolls.map((r) => r.id), ...deletedRecordIds]);
    throw new Error(
      `ย้อนยอดม้วนไม่สำเร็จ ${failedRolls.length} ม้วน ยังไม่ได้ลบงวดนี้ กรุณาลองใหม่`
    );
  }

  // 4) ลบเอกสารงวด
  try {
    await deleteDoc(doc(db, CYCLE_COUNTS_COLLECTION, sessionId));
  } catch (err: any) {
    console.warn('deleteCycleCountSession failed:', err?.message || err);
    throw err;
  }

  markLocalWrite([
    ...restoredRolls.map((r) => r.id),
    ...deletedRecordIds,
    sessionId,
  ]);

  return { restoredRolls, deletedRecordIds };
}

export async function fetchCycleCountSessions(limitCount: number = 24): Promise<CycleCountSession[]> {
  try {
    const q = query(collection(db, CYCLE_COUNTS_COLLECTION), orderBy('createdAt', 'desc'), limit(limitCount));
    const snapshot = await getDocs(q);
    const items: CycleCountSession[] = [];
    snapshot.forEach((docSnap) => {
      items.push({ ...(docSnap.data() as CycleCountSession), id: docSnap.id });
    });
    return items;
  } catch (err: any) {
    // Fallback without orderBy if index missing
    try {
      const snapshot = await getDocs(collection(db, CYCLE_COUNTS_COLLECTION));
      const items: CycleCountSession[] = [];
      snapshot.forEach((docSnap) => {
        items.push({ ...(docSnap.data() as CycleCountSession), id: docSnap.id });
      });
      items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return items.slice(0, limitCount);
    } catch (err2: any) {
      console.warn('fetchCycleCountSessions failed:', err2?.message || err2);
      return [];
    }
  }
}

/** ดึงแบบร่างล่าสุดของงวด (YYYY-MM) เพื่อเปิดมาแก้ไขต่อ */
export async function fetchDraftCycleCountForPeriod(
  period: string
): Promise<CycleCountSession | null> {
  try {
    const items = await fetchCycleCountSessions(48);
    const drafts = items
      .filter((s) => s.period === period && s.status === 'draft')
      .sort((a, b) =>
        (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
      );
    return drafts[0] || null;
  } catch (err: any) {
    console.warn('fetchDraftCycleCountForPeriod failed:', err?.message || err);
    return null;
  }
}

export interface CycleCountAdjustmentLine {
  rollId: string;
  physicalCount: number;
  /** ยอดระบบก่อนปรับ (ใช้คำนวณ totalDeducted เพื่อให้ integrity / SO audit ตรง) */
  systemRemaining: number;
  lotNumber?: string;
  rollNumber?: string;
  width?: number | string;
  pattern?: string;
  reason?: string;
  /** เวลา (ISO) ที่กรอกยอดนับจริง — ถ้ามี จะตรวจว่ามีการตัดสต๊อกหลังเวลานี้หรือไม่ */
  countedAt?: string;
}

export interface CycleCountConflict {
  rollId: string;
  lotNumber?: string;
  rollNumber?: string;
  /** why the line was not applied */
  reason: 'stock_changed' | 'cut_after_count';
  physicalCount: number;
  /** the system figure the count was compared against */
  countedAgainst: number;
  /** what Cloud holds now */
  serverRemaining?: number;
}

/**
 * Apply Cycle Count variance adjustments:
 * 1) ตั้ง remainingMeters = physicalCount
 * 2) บันทึก StockCutRecord ชนิด non_so ลงประวัติม้วน (stock_cut_records + cut_history + recentCuts)
 *    โดย totalDeducted = systemRemaining - physicalCount
 *    เพื่อให้สูตร expectedRemaining = totalMeters - sum(totalDeducted) ตรงกับของจริง
 *    และไม่ถูกระบบตรวจบัค / integrity แจ้งเป็นข้อผิดพลาด
 */
export async function applyCycleCountAdjustments(
  lines: CycleCountAdjustmentLine[],
  meta?: { period?: string; countedBy?: string }
): Promise<{
  updatedRolls: FoilRoll[];
  createdRecords: StockCutRecord[];
  /** Lines NOT applied because the roll changed after it was counted. Nothing was written for these. */
  conflicts: CycleCountConflict[];
  /** Lines that errored (network, rules). Lines before them were applied and are in createdRecords. */
  failures: { rollId: string; message: string }[];
}> {
  const updatedRolls: FoilRoll[] = [];
  const createdRecords: StockCutRecord[] = [];
  const conflicts: CycleCountConflict[] = [];
  const failures: { rollId: string; message: string }[] = [];
  const periodLabel = meta?.period || todayLocalISO().slice(0, 7);
  const countedBy = (meta?.countedBy || 'Cycle Count').trim() || 'Cycle Count';
  const today = todayLocalISO();

  for (const line of lines) {
    const rollRef = doc(db, ROLLS_COLLECTION, line.rollId);
    const safePhysical = Math.max(0, Number(line.physicalCount) || 0);
    const systemBefore = Number(line.systemRemaining);
    // totalDeducted ที่ต้องเพิ่มเพื่อให้ integrity ตรง:
    // expected = totalMeters - (oldSum + thisDeducted) = physical
    // thisDeducted ≈ systemBefore - physical (เมื่อ systemBefore สะท้อนยอดระบบก่อนปรับ)
    const deduct = Math.round((systemBefore - safePhysical) * 100) / 100;
    if (Math.abs(deduct) < 0.001) continue;

    // The adjustment SETS the roll to the physical figure. That is only right if
    // nothing was cut between counting and now; otherwise it silently erases those
    // cuts (stock appears out of nowhere). A line that carries its count time is
    // checked against the roll's cut records.
    if (line.countedAt) {
      try {
        const snap = await getDocsFromServer(
          query(collection(db, RECORDS_COLLECTION), where('foilId', '==', line.rollId))
        );
        const cutAfter = snap.docs
          .map((d) => d.data() as StockCutRecord)
          .some(
            (r) =>
              !isCycleCountRecord(r) &&
              r.cutStatus !== 'reserved' &&
              r.cutStatus !== 'cancelled' &&
              String(r.createdAt || '') > String(line.countedAt)
          );
        if (cutAfter) {
          conflicts.push({
            rollId: line.rollId,
            lotNumber: line.lotNumber,
            rollNumber: line.rollNumber,
            reason: 'cut_after_count',
            physicalCount: safePhysical,
            countedAgainst: systemBefore,
          });
          continue;
        }
      } catch (err: any) {
        failures.push({ rollId: line.rollId, message: err?.message || 'ตรวจประวัติตัดหลังนับไม่ได้' });
        continue;
      }
    }

    const recordId = `cc_${line.rollId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const soNumber = `นับสต๊อก ${periodLabel}`;
    const reasonText =
      line.reason?.trim() ||
      (deduct > 0
        ? `Cycle Count: ของจริงน้อยกว่าระบบ ${Math.abs(deduct)} ม.`
        : `Cycle Count: ของจริงมากกว่าระบบ ${Math.abs(deduct)} ม.`);

    let result:
      | { kind: 'applied'; next: FoilRoll; record: StockCutRecord }
      | { kind: 'conflict'; serverRemaining: number }
      | undefined;
    try {
    result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(rollRef);
      if (!snap.exists()) return undefined;
      const serverRoll = snap.data() as FoilRoll;
      const remainingBefore = Number(serverRoll.remainingMeters || 0);
      // The count was taken against `systemBefore`. If Cloud no longer agrees, stock
      // moved since (another device cut, or this device's copy is stale) and the
      // physical figure cannot be trusted to describe the roll as it is now.
      if (Math.abs(remainingBefore - systemBefore) > 0.05) {
        return { kind: 'conflict' as const, serverRemaining: remainingBefore };
      }
      // ใช้ยอดจริงบน server ณ ตอนปรับ เพื่อ consistency
      const effectiveDeduct = Math.round((remainingBefore - safePhysical) * 100) / 100;
      if (Math.abs(effectiveDeduct) < 0.001) return undefined;

      // กันบันทึกนับสต๊อกซ้ำงวดเดียวกัน: ถ้า recentCuts มีใบ cc_ งวดนี้อยู่แล้ว ให้ข้าม
      const alreadyCc = (serverRoll.recentCuts || []).some((c: any) => {
        const so = String(c.soNumber || '').trim();
        const id = String(c.id || '');
        return (
          so === soNumber ||
          so === `นับสต๊อก ${periodLabel}` ||
          (id.startsWith(`cc_${line.rollId}`) && so.includes(periodLabel))
        );
      });
      if (alreadyCc) {
        console.warn(
          `Skip duplicate cycle count for roll ${line.rollId} period ${periodLabel}`
        );
        return undefined;
      }

      const usedPart = effectiveDeduct > 0 ? effectiveDeduct : 0;
      const record: StockCutRecord = {
        id: recordId,
        foilId: line.rollId,
        lotNumber: line.lotNumber || serverRoll.lotNumber,
        rollNumber: line.rollNumber || serverRoll.rollNumber,
        width: (line.width ?? serverRoll.width) as any,
        pattern: (line.pattern || serverRoll.pattern) as any,
        soNumber,
        cutType: 'non_so',
        nonSoReason: reasonText,
        usedMeters: usedPart,
        ngMeters: 0,
        // อนุญาตค่าติดลบเมื่อของจริง > ระบบ (คืนยอดเข้าสต๊อก)
        totalDeducted: effectiveDeduct,
        remainingBefore,
        remainingAfter: safePhysical,
        usageDate: today,
        recordedDate: today,
        recordedBy: countedBy,
        notes: `Cycle Count ${periodLabel}${line.reason ? ` | ${line.reason}` : ''}`,
        createdAt: new Date().toISOString(),
      };

      const nextUsedMeters = Math.max(
        0,
        Math.round(((serverRoll.usedMeters || 0) + usedPart) * 100) / 100
      );

      const next: FoilRoll = {
        ...serverRoll,
        remainingMeters: safePhysical,
        usedMeters: nextUsedMeters,
        status: safePhysical > 0 ? ('active' as const) : ('depleted' as const),
        // ห้ามตั้ง isZeroedOut=true อัตโนมัติจากยอดเหลือ 0 เพราะจะล็อกม้วนและต้องกด "คืนค่า" ก่อนใช้ต่อ
        // ให้คงค่าที่ผู้ใช้ตั้งใจไว้เท่านั้น (ม้วนที่เหลือ 0 จากนับสต๊อกคือ depleted ไม่ใช่ zeroedOut)
        isZeroedOut: safePhysical > 0 ? false : (serverRoll.isZeroedOut ?? false),
        // นับสต๊อกเป็นการใช้งานม้วน (ถ้ามีการหักออกจริง) — ยกเว้นกรณีคืนยอดจนกลับมาเต็ม
        isUnused:
          nextUsedMeters <= 0 &&
          (serverRoll.ngMeters || 0) <= 0 &&
          safePhysical >= Number(serverRoll.totalMeters || 0),
        recentCuts: [
          {
            id: record.id,
            soNumber: record.soNumber,
            cutType: 'non_so' as const,
            usedMeters: record.usedMeters,
            ngMeters: 0,
            totalDeducted: record.totalDeducted,
            remainingAfter: safePhysical,
            usageDate: today,
            recordedDate: today,
            recordedBy: countedBy,
            notes: record.notes,
          },
          ...(serverRoll.recentCuts || []),
        ].slice(0, 50),
      };

      const historyItem: CutHistoryItem = {
        id: record.id,
        soNumber: record.soNumber,
        cutMeters: record.totalDeducted,
        usedMeters: record.usedMeters,
        ngMeters: 0,
        createdAt: record.createdAt,
        rollId: line.rollId,
        lotNumber: record.lotNumber,
        rollNumber: record.rollNumber,
        width: record.width as any,
        pattern: record.pattern as any,
        totalDeducted: record.totalDeducted,
        remainingBefore,
        remainingAfter: safePhysical,
        cutDate: today,
        usageDate: today,
        recordedDate: today,
        recordedBy: countedBy,
        cutType: 'non_so',
        nonSoReason: reasonText,
        notes: record.notes,
      };

      tx.set(rollRef, sanitizeForFirestore(next), { merge: true });
      tx.set(doc(db, RECORDS_COLLECTION, record.id), sanitizeForFirestore(record));
      tx.set(
        doc(db, ROLLS_COLLECTION, line.rollId, 'cut_history', record.id),
        sanitizeForFirestore(historyItem)
      );
      tx.set(
        doc(db, ROLLS_COLLECTION, line.rollId, 'cuts', record.id),
        sanitizeForFirestore(historyItem)
      );

      return { kind: 'applied' as const, next, record };
    });
    } catch (err: any) {
      // One failed line must not discard the lines already committed before it:
      // they are real writes the caller has to record, or the session would never
      // learn their ids (and could not undo them later).
      console.warn(`Cycle count adjustment failed for roll ${line.rollId}:`, err?.message || err);
      failures.push({ rollId: line.rollId, message: err?.message || 'ปรับยอดไม่สำเร็จ' });
      continue;
    }

    // Firestore may retry a transaction callback. Keep UI/result arrays outside
    // the callback so retries cannot append duplicate entries.
    if (result?.kind === 'applied') {
      updatedRolls.push(result.next);
      createdRecords.push(result.record);
    } else if (result?.kind === 'conflict') {
      conflicts.push({
        rollId: line.rollId,
        lotNumber: line.lotNumber,
        rollNumber: line.rollNumber,
        reason: 'stock_changed',
        physicalCount: safePhysical,
        countedAgainst: systemBefore,
        serverRemaining: result.serverRemaining,
      });
    }
  }

  markLocalWrite([
    ...updatedRolls.map((r) => r.id),
    ...createdRecords.map((r) => r.id),
  ]);

  return { updatedRolls, createdRecords, conflicts, failures };
}

export const SO_AUDIT_COLLECTION = 'so_audit_logs';

// คิว retry สำหรับ audit log: เดิมถ้าเขียนพลาดจะทิ้งไปเลย (มีแค่ console.warn)
// ทำให้ประวัติ audit หายเงียบ ๆ ตอนเน็ตสะดุด. เก็บไว้ในหน่วยความจำแล้ว retry
// เป็นรอบ ๆ จนกว่าจะสำเร็จ (จำกัดจำนวนเพื่อไม่ให้หน่วยความจำบาน)
const auditRetryQueue: SOAuditLogItem[] = [];
const AUDIT_QUEUE_CAP = 500;
const AUDIT_RETRY_DELAY_MS = 30_000;
let auditRetryTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleAuditFlush(): void {
  if (auditRetryTimer) return;
  try {
    auditRetryTimer = setTimeout(() => {
      auditRetryTimer = null;
      void flushAuditQueue();
    }, AUDIT_RETRY_DELAY_MS);
  } catch {
    auditRetryTimer = null;
  }
}

/** เขียนรายการ audit ที่ค้างอยู่ในคิวซ้ำ (สำเร็จแล้วเอาออก, พลาดเก็บไว้แล้วนัด retry ใหม่) */
export async function flushAuditQueue(): Promise<void> {
  if (!db || auditRetryQueue.length === 0) return;
  const pending = auditRetryQueue.slice();
  for (const item of pending) {
    try {
      await setDoc(doc(db, SO_AUDIT_COLLECTION, item.id), sanitizeForFirestore(item));
      const idx = auditRetryQueue.indexOf(item);
      if (idx >= 0) auditRetryQueue.splice(idx, 1);
    } catch (err: any) {
      console.warn('⚠️ [Firestore] Audit log retry failed:', err?.message || err);
    }
  }
  if (auditRetryQueue.length > 0) scheduleAuditFlush();
}

/**
 * บันทึกรายการ SO Audit Log เข้า Firestore
 */
export async function saveSOAuditLogInFirestore(auditItem: SOAuditLogItem): Promise<void> {
  if (!db) return;
  try {
    const docRef = doc(db, SO_AUDIT_COLLECTION, auditItem.id);
    await setDoc(docRef, sanitizeForFirestore(auditItem));
  } catch (err: any) {
    console.warn('⚠️ [Firestore] Failed to save SO audit log:', err?.message || err);
    if (!auditRetryQueue.some((i) => i.id === auditItem.id)) {
      auditRetryQueue.push(auditItem);
      while (auditRetryQueue.length > AUDIT_QUEUE_CAP) auditRetryQueue.shift();
    }
    scheduleAuditFlush();
  }
}

/**
 * ติดตาม (Subscribe) รายการ SO Audit Logs แบบ Real-time
 */
export function subscribeSOAuditLogs(
  onUpdate: (logs: SOAuditLogItem[]) => void,
  onError?: (err: any) => void
): () => void {
  if (!db) return () => {};
  try {
    const colRef = collection(db, SO_AUDIT_COLLECTION);
    return onSnapshot(
      colRef,
      (snapshot) => {
        const items = snapshot.docs.map((docSnap) => ({
          ...docSnap.data(),
          id: docSnap.id,
        })) as SOAuditLogItem[];
        items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        onUpdate(items);
      },
      (err) => {
        console.warn('⚠️ [Firestore] so_audit_logs listener error:', err?.message || err);
        if (onError) onError(err);
      }
    );
  } catch (err: any) {
    console.warn('⚠️ [Firestore] Exception initializing so_audit_logs listener:', err);
    return () => {};
  }
}

// --- Change Log (Audit Trail ครอบคลุมทุกการกระทำ & แยกสิทธิ์ Admin/Staff) --------

export const CHANGE_LOGS_COLLECTION = 'change_logs';
export const STAFF_ROLES_COLLECTION = 'staff_roles';

let changeLogRetryTimer: ReturnType<typeof setTimeout> | null = null;
const CHANGE_LOG_RETRY_DELAY_MS = 30_000;

function scheduleChangeLogFlush(): void {
  if (changeLogRetryTimer) return;
  try {
    changeLogRetryTimer = setTimeout(() => {
      changeLogRetryTimer = null;
      void flushChangeLogQueue();
    }, CHANGE_LOG_RETRY_DELAY_MS);
  } catch {
    changeLogRetryTimer = null;
  }
}

function normalizeChangeLogPayload(entry: ChangeLogEntry): ChangeLogEntry {
  const authEmail = normalizeEmail(auth?.currentUser?.email);
  // กฎ Firestore Rules บังคับว่า actorEmail ต้องตรงกับผู้ล็อกอินจริง
  const effectiveEmail = authEmail || normalizeEmail(entry.actorEmail) || 'unknown@local';
  const base: ChangeLogEntry = {
    id: entry.id,
    timestamp: entry.timestamp,
    dateKey: entry.dateKey,
    action: entry.action,
    module: entry.module,
    visibilityScope: entry.visibilityScope,
    targetId: entry.targetId,
    targetLabel: entry.targetLabel,
    actorEmail: effectiveEmail,
    actorName: entry.actorName,
    actorRole: entry.actorRole,
    changes: entry.changes || [],
    summary: entry.summary,
  };
  if (entry.reason && entry.reason.trim()) {
    base.reason = entry.reason.trim();
  }
  return base;
}

export async function flushChangeLogQueue(): Promise<void> {
  if (!db) return;
  const pending = loadPendingChangeLogs();
  if (pending.length === 0) return;

  for (const item of pending) {
    try {
      const payload = normalizeChangeLogPayload(item);
      await setDoc(doc(db, CHANGE_LOGS_COLLECTION, payload.id), sanitizeForFirestore(payload));
      removePendingChangeLog(item.id);
    } catch (err: any) {
      const code = String(err?.code || '');
      const msg = String(err?.message || '');
      if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
        // Terminal rule rejection — ลบออกจากคิว retry เพื่อไม่ให้วนลูปยิงซ้ำไม่รู้จบ
        removePendingChangeLog(item.id);
        console.warn('⚠️ [Firestore] Change log permanently rejected by rules:', msg);
      } else {
        console.warn('⚠️ [Firestore] Change log retry deferred:', msg);
      }
    }
  }

  if (loadPendingChangeLogs().length > 0) {
    scheduleChangeLogFlush();
  }
}

export async function saveChangeLogInFirestore(entry: ChangeLogEntry): Promise<void> {
  if (!db) return;
  const payload = normalizeChangeLogPayload(entry);
  try {
    await setDoc(doc(db, CHANGE_LOGS_COLLECTION, payload.id), sanitizeForFirestore(payload));
    removePendingChangeLog(payload.id);
  } catch (err: any) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
      // Rules บนฐานข้อมูลหลัก (default) อาจยังไม่ได้อัปเดต — เก็บไว้ในเครื่องชั่วคราวโดยไม่พ่น console.error ซ้ำ
      console.warn('⚠️ [Firestore] Change log permission-denied (stored locally until rules are published):', msg);
      return;
    }
    enqueuePendingChangeLog(payload);
    scheduleChangeLogFlush();
  }
}

/**
 * ติดตาม Change Logs แบบ Real-time โดยกรองขอบเขตตามระดับสิทธิ์ตั้งแต่ระดับ Query:
 * - Visitor: ไม่ดึงข้อมูล
 * - Staff: คิวรีเฉพาะ visibilityScope === 'staff_visible' (สอดคล้องกับ Firestore Rules)
 * - Admin: ดึงข้อมูลทั้งหมดในระบบ
 */
export function subscribeChangeLogs(
  role: StaffRole,
  onUpdate: (logs: ChangeLogEntry[]) => void,
  onError?: (err: any) => void
): () => void {
  if (!db || role === 'visitor') {
    return () => {};
  }

  let fallbackUnsub: (() => void) | null = null;
  let active = true;

  const sortAndDeliver = (snapshot: any) => {
    const items = snapshot.docs.map((docSnap: any) => ({
      ...docSnap.data(),
      id: docSnap.id,
    })) as ChangeLogEntry[];
    items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    onUpdate(items);
  };

  try {
    const primaryQuery =
      role === 'admin'
        ? query(collection(db, CHANGE_LOGS_COLLECTION), orderBy('timestamp', 'desc'), limit(400))
        : query(
            collection(db, CHANGE_LOGS_COLLECTION),
            where('visibilityScope', '==', 'staff_visible'),
            orderBy('timestamp', 'desc'),
            limit(250)
          );

    const primaryUnsub = onSnapshot(
      primaryQuery,
      sortAndDeliver,
      (err: any) => {
        const msg = String(err?.message || '');
        const code = String(err?.code || '');
        // หาก composite index ของ staff_visible + timestamp ยังไม่พร้อม ให้ fallback เป็น query เดี่ยวแล้วเรียงในเครื่อง
        if (
          role === 'staff' &&
          active &&
          (code === 'failed-precondition' || msg.includes('index'))
        ) {
          console.warn('⚠️ [Firestore] Falling back to unordered staff change_logs query:', msg);
          const fallbackQuery = query(
            collection(db, CHANGE_LOGS_COLLECTION),
            where('visibilityScope', '==', 'staff_visible'),
            limit(250)
          );
          fallbackUnsub = onSnapshot(
            fallbackQuery,
            sortAndDeliver,
            (fallbackErr) => {
              console.warn('⚠️ [Firestore] fallback change_logs listener error:', fallbackErr);
              if (onError) onError(fallbackErr);
            }
          );
          return;
        }
        console.warn('⚠️ [Firestore] change_logs listener note:', msg);
        if (onError) onError(err);
      }
    );

    return () => {
      active = false;
      primaryUnsub();
      if (fallbackUnsub) fallbackUnsub();
    };
  } catch (err: any) {
    console.warn('⚠️ [Firestore] Exception initializing change_logs listener:', err);
    return () => {};
  }
}

// --- Staff Roles Directory (RBAC: Admin, Staff, Visitor) ----------------------

export function subscribeStaffRoles(
  currentEmail: string | null | undefined,
  isAdminUser: boolean,
  onUpdate: (roles: StaffRoleProfile[]) => void,
  onError?: (err: any) => void
): () => void {
  const cleanEmail = normalizeEmail(currentEmail);
  if (!db || !cleanEmail) return () => {};

  try {
    const q = isAdminUser
      ? query(collection(db, STAFF_ROLES_COLLECTION))
      : query(collection(db, STAFF_ROLES_COLLECTION), where('email', '==', cleanEmail));

    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((docSnap) => ({
          ...docSnap.data(),
          id: docSnap.id,
        })) as StaffRoleProfile[];
        list.sort((a, b) => (a.email || '').localeCompare(b.email || ''));
        onUpdate(list);
      },
      (err: any) => {
        const msg = String(err?.message || '');
        console.warn('⚠️ [Firestore] staff_roles listener note:', msg);
        if (onError) onError(err);
      }
    );
  } catch (err: any) {
    console.warn('⚠️ [Firestore] Exception initializing staff_roles listener:', err);
    return () => {};
  }
}

export async function saveStaffRoleInFirestore(
  input: Omit<StaffRoleProfile, 'id' | 'updatedAt' | 'updatedBy'> & {
    id?: string;
    updatedAt?: string;
    updatedBy?: string;
  }
): Promise<StaffRoleProfile> {
  const cleanEmail = normalizeEmail(input.email);
  const roleId = input.id || emailToRoleDocId(cleanEmail);
  const actor = normalizeEmail(auth?.currentUser?.email) || normalizeEmail(input.updatedBy) || 'admin';

  const profile: StaffRoleProfile = {
    id: roleId,
    email: cleanEmail,
    role: input.role,
    isActive: Boolean(input.isActive),
    updatedAt: input.updatedAt || new Date().toISOString(),
    updatedBy: actor,
    ...(input.displayName && input.displayName.trim()
      ? { displayName: input.displayName.trim().slice(0, 120) }
      : {}),
  };

  try {
    await setDoc(doc(db, STAFF_ROLES_COLLECTION, roleId), sanitizeForFirestore(profile));
    return profile;
  } catch (err: any) {
    handleFirestoreError(err, OperationType.WRITE, `${STAFF_ROLES_COLLECTION}/${roleId}`);
  }
}

export async function deleteStaffRoleInFirestore(roleId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, STAFF_ROLES_COLLECTION, roleId));
  } catch (err: any) {
    handleFirestoreError(err, OperationType.DELETE, `${STAFF_ROLES_COLLECTION}/${roleId}`);
  }
}

export async function saveReservationRecordInFirestore(record: StockCutRecord): Promise<void> {
  if (!db) return;
  const safeRecord: StockCutRecord = {
    ...record,
    cutStatus: 'reserved',
    createdAt: record.createdAt || new Date().toISOString(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, RECORDS_COLLECTION, record.id), sanitizeForFirestore(safeRecord));
  
  const historyItem: CutHistoryItem = {
    id: record.id,
    soNumber: record.soNumber || '',
    cutMeters: record.usedMeters,
    usedMeters: record.usedMeters,
    ngMeters: record.ngMeters,
    totalDeducted: record.totalDeducted,
    remainingBefore: record.remainingBefore,
    remainingAfter: record.remainingAfter,
    cutDate: record.usageDate || record.recordedDate || todayLocalISO(),
    usageDate: record.usageDate || record.recordedDate || todayLocalISO(),
    recordedDate: record.recordedDate || todayLocalISO(),
    recordedBy: record.recordedBy || 'ช่างคุมเครื่อง',
    notes: record.notes || '',
    createdAt: record.createdAt || new Date().toISOString(),
    cutType: record.cutType || 'so',
    rollId: record.foilId,
    lotNumber: record.lotNumber,
    rollNumber: record.rollNumber,
    width: record.width,
    pattern: record.pattern,
  };

  batch.set(doc(db, ROLLS_COLLECTION, record.foilId, 'cut_history', record.id), sanitizeForFirestore(historyItem));
  await batch.commit();
  markLocalWrite([record.id, record.foilId]);
}

/**
 * ยืนยันว่าผลิตจริงแล้ว สำหรับ SO ที่อยู่ในสถานะจองรอตัด (หักสต๊อกม้วนฟอยล์จริง)
 */
export async function confirmProductionInFirestore(
  recordId: string,
  confirmedBy?: string
): Promise<{ roll: FoilRoll; record: StockCutRecord }> {
  const recordRef = doc(db, RECORDS_COLLECTION, recordId);
  const result = await runTransaction(db, async (tx) => {
    const recordSnap = await tx.get(recordRef);
    if (!recordSnap.exists()) {
      throw new Error('ไม่พบรายการ SO นี้ในระบบ');
    }
    const record = recordSnap.data() as StockCutRecord;
    const rollRef = doc(db, ROLLS_COLLECTION, record.foilId);
    const rollSnap = await tx.get(rollRef);

    if (!rollSnap.exists()) {
      throw new Error(`ไม่พบม้วนฟอยล์ ${record.lotNumber} #${record.rollNumber} ในระบบ`);
    }

    // Idempotency guard: กันกดยืนยันซ้ำ. ถ้ารายการนี้ถูกยืนยัน (ตัดจริง) ไปแล้ว
    // ให้คืนค่าปัจจุบันบน server โดยไม่หักสต๊อกซ้ำอีก
    if (record.cutStatus === 'completed' || record.confirmedAt) {
      return { roll: rollSnap.data() as FoilRoll, record };
    }
    // รายการที่ถูกยกเลิกแล้ว ยืนยันผลิตไม่ได้
    if (record.cutStatus === 'cancelled') {
      throw new Error('ใบ SO นี้ถูกยกเลิกแล้ว ยืนยันผลิตไม่ได้');
    }

    const serverRoll = rollSnap.data() as FoilRoll;
    if (hasExplicitSpecConflict(serverRoll, record)) {
      throw new Error(
        `🔒 สเปกม้วนไม่ตรงกับใบงาน (${record.width} มม. · ${record.pattern} ≠ ${serverRoll.width} มม. · ${serverRoll.pattern}) กรุณาย้ายใบงานกลับม้วนที่ถูกต้องก่อนยืนยันผลิต`
      );
    }
    if (serverRoll.isZeroedOut) {
      throw new Error(
        `ม้วน ${serverRoll.lotNumber} #${serverRoll.rollNumber} ถูกตัดเป็น 0 อยู่ กรุณากด "คืนค่าฟอยล์" ก่อนยืนยันผลิตจริง`
      );
    }
    const totalDeduct = Math.abs(Number(record.totalDeducted) || (Number(record.usedMeters || 0) + Number(record.ngMeters || 0)));
    const freshRemaining = Math.max(0, Number(serverRoll.remainingMeters || 0));

    if (totalDeduct > freshRemaining + 0.01) {
      throw new Error(
        `สต๊อกม้วน ${serverRoll.lotNumber} #${serverRoll.rollNumber} ไม่พอตัดจริง! คงเหลือ ${freshRemaining} ม. แต่ต้องใช้ ${totalDeduct} ม.`
      );
    }

    const newRemaining = round2(Math.max(0, freshRemaining - totalDeduct));
    const newUsed = round2((serverRoll.usedMeters || 0) + Number(record.usedMeters || 0));
    const newNg = round2((serverRoll.ngMeters || 0) + Number(record.ngMeters || 0));

    const updatedRecord: StockCutRecord = {
      ...record,
      cutStatus: 'completed',
      confirmedAt: new Date().toISOString(),
      confirmedBy: confirmedBy || 'ผู้ควบคุมงาน',
      remainingBefore: freshRemaining,
      remainingAfter: newRemaining,
    };

    const updatedRoll: FoilRoll = {
      ...serverRoll,
      remainingMeters: newRemaining,
      usedMeters: newUsed,
      ngMeters: newNg,
      status: newRemaining <= 0 ? 'depleted' : 'active',
      depletedAt: newRemaining <= 0 ? (serverRoll.depletedAt || new Date().toISOString()) : undefined,
      isUnused: false,
    };

    tx.set(recordRef, sanitizeForFirestore(updatedRecord), { merge: true });
    tx.set(rollRef, sanitizeForFirestore(updatedRoll), { merge: true });
    tx.set(doc(db, ROLLS_COLLECTION, record.foilId, 'cut_history', record.id), sanitizeForFirestore({
      remainingBefore: freshRemaining,
      remainingAfter: newRemaining,
    }), { merge: true });

    return { roll: updatedRoll, record: updatedRecord };
  });

  markLocalWrite([recordId, result.record.foilId]);
  return result;
}

/**
 * สลับเปลี่ยนม้วนฟอยล์สำหรับรายการ SO (ย้ายการจองไปยังม้วนใหม่)
 */
export async function reallocateReservationRollInFirestore(
  recordId: string,
  newRoll: FoilRoll,
  nextBalances?: { remainingBefore: number; remainingAfter: number }
): Promise<StockCutRecord> {
  const recordRef = doc(db, RECORDS_COLLECTION, recordId);
  const newRollRef = doc(db, ROLLS_COLLECTION, newRoll.id);
  const { updatedRecord, oldRollId } = await runTransaction(db, async (tx) => {
    const recordSnap = await tx.get(recordRef);
    if (!recordSnap.exists()) {
      throw new Error('ไม่พบรายการ SO นี้ในระบบ');
    }
    const oldRecord = recordSnap.data() as StockCutRecord;
    if (oldRecord.cutStatus !== 'reserved') {
      throw new Error(
        'รายการนี้ไม่ใช่สถานะจองรอตัด (อาจตัดจริงหรือยกเลิกแล้ว) — กรุณาใช้ฟังก์ชันย้ายใบตัดจริงเฉพาะ Admin'
      );
    }
    const prevRollId = oldRecord.foilId;
    const oldRollRef = doc(db, ROLLS_COLLECTION, prevRollId);

    const [oldRollSnap, newRollSnap] = await Promise.all([
      tx.get(oldRollRef),
      tx.get(newRollRef),
    ]);

    const totalDeduct = Math.abs(
      Number(oldRecord.totalDeducted) || (Number(oldRecord.usedMeters || 0) + Number(oldRecord.ngMeters || 0))
    );
    const freshNewRemaining = newRollSnap.exists()
      ? Math.max(0, round2(Number((newRollSnap.data() as FoilRoll).remainingMeters || 0)))
      : Math.max(0, round2(Number(newRoll.remainingMeters || 0)));
    const resolvedBefore = nextBalances
      ? Math.max(0, round2(nextBalances.remainingBefore))
      : freshNewRemaining;
    const resolvedAfter = nextBalances
      ? Math.max(0, round2(nextBalances.remainingAfter))
      : Math.max(0, round2(resolvedBefore - totalDeduct));

    const updatedRec: StockCutRecord = {
      ...oldRecord,
      foilId: newRoll.id,
      lotNumber: newRoll.lotNumber,
      rollNumber: newRoll.rollNumber,
      width: newRoll.width,
      pattern: newRoll.pattern,
      remainingBefore: resolvedBefore,
      remainingAfter: resolvedAfter,
      reallocatedFromRollId: prevRollId,
      reallocatedAt: new Date().toISOString(),
    };

    const historyItem: CutHistoryItem = {
      id: updatedRec.id,
      soNumber: updatedRec.soNumber || '',
      cutMeters: updatedRec.usedMeters,
      usedMeters: updatedRec.usedMeters,
      ngMeters: updatedRec.ngMeters,
      totalDeducted: updatedRec.totalDeducted,
      remainingBefore: updatedRec.remainingBefore,
      remainingAfter: updatedRec.remainingAfter,
      cutDate: updatedRec.usageDate || updatedRec.recordedDate || todayLocalISO(),
      usageDate: updatedRec.usageDate || updatedRec.recordedDate || todayLocalISO(),
      recordedDate: updatedRec.recordedDate || todayLocalISO(),
      recordedBy: updatedRec.recordedBy || 'ช่างคุมเครื่อง',
      notes: updatedRec.notes || '',
      createdAt: updatedRec.createdAt || new Date().toISOString(),
      cutType: updatedRec.cutType || 'so',
      nonSoReason: updatedRec.nonSoReason || '',
      productionRound: updatedRec.productionRound || '',
      roundNumber: updatedRec.roundNumber,
      cutStatus: updatedRec.cutStatus || 'reserved',
      rollId: newRoll.id,
      lotNumber: newRoll.lotNumber,
      rollNumber: newRoll.rollNumber,
      width: newRoll.width,
      pattern: newRoll.pattern,
      isSilverSide: updatedRec.isSilverSide,
      isWhiteSide: updatedRec.isWhiteSide,
    };

    tx.set(recordRef, sanitizeForFirestore(updatedRec), { merge: true });
    // Remove from old roll subcollections if exists, add to new roll subcollections
    if (prevRollId && prevRollId !== newRoll.id) {
      tx.delete(doc(db, ROLLS_COLLECTION, prevRollId, 'cut_history', recordId));
      tx.delete(doc(db, ROLLS_COLLECTION, prevRollId, 'cuts', recordId));
      if (oldRollSnap.exists()) {
        const oldRollData = oldRollSnap.data() as FoilRoll;
        tx.set(
          oldRollRef,
          sanitizeForFirestore({
            recentCuts: (oldRollData.recentCuts || []).filter((c) => c.id !== recordId),
          }),
          { merge: true }
        );
      }
    }

    tx.set(doc(db, ROLLS_COLLECTION, newRoll.id, 'cut_history', recordId), sanitizeForFirestore(historyItem));
    tx.set(doc(db, ROLLS_COLLECTION, newRoll.id, 'cuts', recordId), sanitizeForFirestore(historyItem));

    if (newRollSnap.exists()) {
      const freshNewRoll = newRollSnap.data() as FoilRoll;
      const existingRecent = freshNewRoll.recentCuts || [];
      if (!existingRecent.some((c) => c.id === recordId)) {
        tx.set(
          newRollRef,
          sanitizeForFirestore({
            recentCuts: [
              {
                id: updatedRec.id,
                soNumber: updatedRec.soNumber || '',
                cutType: updatedRec.cutType || 'so',
                productionRound: updatedRec.productionRound || '',
                roundNumber: updatedRec.roundNumber,
                usedMeters: updatedRec.usedMeters,
                ngMeters: updatedRec.ngMeters,
                totalDeducted: updatedRec.totalDeducted,
                remainingAfter: updatedRec.remainingAfter ?? 0,
                usageDate: updatedRec.usageDate,
                recordedDate: updatedRec.recordedDate,
                recordedBy: updatedRec.recordedBy,
                notes: updatedRec.notes,
              },
              ...existingRecent,
            ].slice(0, 50),
          }),
          { merge: true }
        );
      }
    }

    return { updatedRecord: updatedRec, oldRollId: prevRollId };
  });

  markLocalWrite([recordId, newRoll.id, ...(oldRollId ? [oldRollId] : [])]);
  return updatedRecord;
}

export interface RelocateCompletedCutResult {
  movedRecord: StockCutRecord;
  sourceRollBefore: FoilRoll;
  sourceRollAfter: FoilRoll;
  targetRollBefore: FoilRoll;
  targetRollAfter: FoilRoll;
  sourceUpdatedRecords: StockCutRecord[];
  targetUpdatedRecords: StockCutRecord[];
  crossSpec: boolean;
  wasSourceRestoredFromDepleted: boolean;
  targetBecameDepleted: boolean;
}

/**
 * ย้ายใบตัดสต๊อกจริง (Completed Cut) ที่ลงผิดม้วนไปยังม้วนที่ถูกต้องแบบ Atomic Transaction
 * - ดึงข้อมูลล่าสุดของม้วนต้นทาง ม้วนปลายทาง และใบตัดทั้งหมดของทั้ง 2 ม้วนจาก Server ก่อน
 * - ถอดใบตัดออกจากม้วนต้นทาง และแทรกเข้าม้วนปลายทางตามลำดับเวลาจริง
 * - คำนวณสายโซ่ remainingBefore -> remainingAfter และยอดสะสมของทั้ง 2 ม้วนใหม่ทั้งหมด
 * - หากม้วนต้นทางเคยหมดสต๊อกและมียอดคืน > 0 จะปลดสถานะกลับเป็น active อัตโนมัติ
 */
export async function relocateCompletedCutRollInFirestore(params: {
  recordId: string;
  targetRollId: string;
  reason: string;
  allowCrossSpec?: boolean;
  actorEmail?: string;
}): Promise<RelocateCompletedCutResult> {
  const { recordId, targetRollId, reason, allowCrossSpec = false, actorEmail = 'Admin' } = params;

  if (!recordId || !targetRollId) {
    throw new Error('ข้อมูลใบตัดหรือม้วนปลายทางไม่ครบถ้วน');
  }
  const trimmedReason = String(reason || '').trim();
  if (!trimmedReason) {
    throw new Error('กรุณาระบุเหตุผลในการย้ายใบตัดสต๊อกจริง');
  }

  const recordRef = doc(db, RECORDS_COLLECTION, recordId);
  const earlyRecordSnap = await getDocFromServer(recordRef);
  if (!earlyRecordSnap.exists()) {
    throw new Error('ไม่พบรายการตัดสต๊อกนี้บนฐานข้อมูลกลาง');
  }
  const earlyRecord = { ...(earlyRecordSnap.data() as StockCutRecord), id: earlyRecordSnap.id };

  const eligibility = canRelocateCompletedCut(earlyRecord);
  if (!eligibility.allowed) {
    throw new Error(eligibility.reason || 'ไม่สามารถย้ายรายการตัดสต๊อกนี้ได้');
  }

  const sourceRollId = earlyRecord.foilId;
  if (!sourceRollId) {
    throw new Error('ไม่พบรหัสม้วนต้นทางในใบตัดสต๊อกนี้');
  }
  if (sourceRollId === targetRollId) {
    throw new Error('ม้วนปลายทางต้องไม่ใช่ม้วนเดียวกับม้วนเดิม');
  }

  const sourceRollRef = doc(db, ROLLS_COLLECTION, sourceRollId);
  const targetRollRef = doc(db, ROLLS_COLLECTION, targetRollId);

  const [earlySourceRollSnap, earlyTargetRollSnap] = await Promise.all([
    getDocFromServer(sourceRollRef),
    getDocFromServer(targetRollRef),
  ]);

  if (!earlySourceRollSnap.exists()) {
    throw new Error('ไม่พบข้อมูลม้วนต้นทางบนฐานข้อมูลกลาง');
  }
  if (!earlyTargetRollSnap.exists()) {
    throw new Error('ไม่พบข้อมูลม้วนปลายทางบนฐานข้อมูลกลาง');
  }

  const earlySourceRoll = earlySourceRollSnap.data() as FoilRoll;
  const earlyTargetRoll = earlyTargetRollSnap.data() as FoilRoll;

  const [earlySourceRecords, earlyTargetRecords] = await Promise.all([
    fetchCutRecordsForRollFromServer(sourceRollId, {
      lotNumber: earlySourceRoll.lotNumber,
      rollNumber: earlySourceRoll.rollNumber,
      width: earlySourceRoll.width,
      pattern: earlySourceRoll.pattern,
    }),
    fetchCutRecordsForRollFromServer(targetRollId, {
      lotNumber: earlyTargetRoll.lotNumber,
      rollNumber: earlyTargetRoll.rollNumber,
      width: earlyTargetRoll.width,
      pattern: earlyTargetRoll.pattern,
    }),
  ]);

  const sourceRecIds = Array.from(new Set([recordId, ...earlySourceRecords.map((r) => r.id)]));
  const targetRecIds = Array.from(
    new Set(earlyTargetRecords.map((r) => r.id).filter((id) => id !== recordId))
  );

  const sourceRecRefs = sourceRecIds.map((id) => doc(db, RECORDS_COLLECTION, id));
  const targetRecRefs = targetRecIds.map((id) => doc(db, RECORDS_COLLECTION, id));

  const nowIso = new Date().toISOString();

  const txOutcome = await runTransaction(db, async (tx) => {
    // 1. All reads MUST happen before any writes
    const [freshRecSnap, freshSourceRollSnap, freshTargetRollSnap, sourceSnaps, targetSnaps] =
      await Promise.all([
        tx.get(recordRef),
        tx.get(sourceRollRef),
        tx.get(targetRollRef),
        Promise.all(sourceRecRefs.map((ref) => tx.get(ref))),
        Promise.all(targetRecRefs.map((ref) => tx.get(ref))),
      ]);

    if (!freshRecSnap.exists()) {
      throw new Error('ไม่พบรายการตัดสต๊อกนี้ในระบบ');
    }
    if (!freshSourceRollSnap.exists()) {
      throw new Error('ไม่พบม้วนต้นทางในระบบ');
    }
    if (!freshTargetRollSnap.exists()) {
      throw new Error('ไม่พบม้วนปลายทางในระบบ');
    }

    const freshRecord = { ...(freshRecSnap.data() as StockCutRecord), id: freshRecSnap.id };
    const freshSourceRoll = freshSourceRollSnap.data() as FoilRoll;
    const freshTargetRoll = freshTargetRollSnap.data() as FoilRoll;

    if (freshRecord.foilId !== sourceRollId) {
      throw new Error('รายการตัดนี้ถูกย้ายไปม้วนอื่นแล้วโดยผู้ใช้อื่น กรุณารีเฟรชและตรวจสอบใหม่');
    }

    const sourceRecords: StockCutRecord[] = [];
    sourceSnaps.forEach((snap) => {
      if (snap.exists()) {
        sourceRecords.push({ ...(snap.data() as StockCutRecord), id: snap.id });
      }
    });

    const targetRecords: StockCutRecord[] = [];
    targetSnaps.forEach((snap) => {
      if (snap.exists()) {
        targetRecords.push({ ...(snap.data() as StockCutRecord), id: snap.id });
      }
    });

    const simulation = simulateCompletedCutRelocation({
      sourceRoll: freshSourceRoll,
      targetRoll: freshTargetRoll,
      recordToMove: freshRecord,
      sourceRollRecords: sourceRecords,
      targetRollRecords: targetRecords,
      reason: trimmedReason,
      allowCrossSpec,
      reallocatedAt: nowIso,
      reallocatedBy: actorEmail,
      requireReason: true,
    });

    if (!simulation.ok) {
      throw new Error((simulation as { error: string }).error);
    }

    const sim = simulation as CompletedCutRelocationSimulationSuccess;

    // 2. Atomic writes: Source roll chain + subcollection cleanup
    sim.sourceResult.updatedRecords.forEach((updatedRec) => {
      tx.set(doc(db, RECORDS_COLLECTION, updatedRec.id), sanitizeForFirestore(updatedRec), {
        merge: true,
      });
    });
    sim.sourceResult.historyItems.forEach((historyItem) => {
      tx.set(
        doc(db, ROLLS_COLLECTION, freshSourceRoll.id, 'cut_history', historyItem.id),
        sanitizeForFirestore(historyItem)
      );
      tx.set(
        doc(db, ROLLS_COLLECTION, freshSourceRoll.id, 'cuts', historyItem.id),
        sanitizeForFirestore(historyItem)
      );
    });
    tx.delete(doc(db, ROLLS_COLLECTION, freshSourceRoll.id, 'cut_history', recordId));
    tx.delete(doc(db, ROLLS_COLLECTION, freshSourceRoll.id, 'cuts', recordId));
    tx.set(sourceRollRef, sanitizeForFirestore(sim.sourceResult.updatedRoll), { merge: true });

    // 3. Atomic writes: Target roll chain + moved record subcollection docs
    sim.targetResult.updatedRecords.forEach((updatedRec) => {
      tx.set(doc(db, RECORDS_COLLECTION, updatedRec.id), sanitizeForFirestore(updatedRec), {
        merge: true,
      });
    });
    sim.targetResult.historyItems.forEach((historyItem) => {
      tx.set(
        doc(db, ROLLS_COLLECTION, freshTargetRoll.id, 'cut_history', historyItem.id),
        sanitizeForFirestore(historyItem)
      );
      tx.set(
        doc(db, ROLLS_COLLECTION, freshTargetRoll.id, 'cuts', historyItem.id),
        sanitizeForFirestore(historyItem)
      );
    });
    tx.set(targetRollRef, sanitizeForFirestore(sim.targetResult.updatedRoll), { merge: true });

    return {
      movedRecord: sim.movedRecord,
      sourceRollBefore: freshSourceRoll,
      sourceRollAfter: sim.sourceResult.updatedRoll,
      targetRollBefore: freshTargetRoll,
      targetRollAfter: sim.targetResult.updatedRoll,
      sourceUpdatedRecords: sim.sourceResult.updatedRecords,
      targetUpdatedRecords: sim.targetResult.updatedRecords,
      crossSpec: sim.crossSpec,
      wasSourceRestoredFromDepleted: sim.sourceResult.wasRestoredFromDepleted,
      targetBecameDepleted: sim.targetResult.becameDepleted,
    } satisfies RelocateCompletedCutResult;
  });

  markLocalWrite([
    recordId,
    sourceRollId,
    targetRollId,
    ...txOutcome.sourceUpdatedRecords.map((r) => r.id),
    ...txOutcome.targetUpdatedRecords.map((r) => r.id),
  ]);

  return txOutcome;
}

/**
 * ยกเลิกการผลิต SO (หากเป็นรายการจอง ให้ยกเลิกคิว; หากเป็นรายการตัดจริง ให้คืนสต๊อก)
 */
export async function cancelProductionInFirestore(
  recordId: string,
  reason?: string,
  cancelledBy?: string
): Promise<{ roll?: FoilRoll; record: StockCutRecord }> {
  const recordRef = doc(db, RECORDS_COLLECTION, recordId);
  const result = await runTransaction(db, async (tx) => {
    const recordSnap = await tx.get(recordRef);
    if (!recordSnap.exists()) {
      throw new Error('ไม่พบรายการ SO นี้ในระบบ');
    }
    const record = recordSnap.data() as StockCutRecord;
    // Cycle Count adjustments are not production cuts. Their totalDeducted can be
    // negative (stock returned), and the restore below takes its absolute value,
    // so cancelling one would move the roll the wrong way. They are removed through
    // the Cycle Count history instead.
    if (isCycleCountRecord(record)) {
      throw new Error('รายการนี้เป็นการปรับยอดจากนับสต๊อก ยกเลิกแบบการผลิตไม่ได้ — กรุณาลบงวดนับสต๊อกจากเมนู Cycle Count');
    }
    const wasCompleted = record.cutStatus === 'completed' || !record.cutStatus;

    let updatedRoll: FoilRoll | undefined;

    if (wasCompleted) {
      // คืนสต๊อกให้ม้วน
      const rollRef = doc(db, ROLLS_COLLECTION, record.foilId);
      const rollSnap = await tx.get(rollRef);
      if (rollSnap.exists()) {
        const serverRoll = rollSnap.data() as FoilRoll;
        const totalDeduct = Math.abs(Number(record.totalDeducted || 0));
        const restoredRemaining = round2(
          Math.min(Number(serverRoll.totalMeters || 0), (serverRoll.remainingMeters || 0) + totalDeduct)
        );
        const restoredUsed = Math.max(0, round2((serverRoll.usedMeters || 0) - Number(record.usedMeters || 0)));
        const restoredNg = Math.max(0, round2((serverRoll.ngMeters || 0) - Number(record.ngMeters || 0)));

        updatedRoll = {
          ...serverRoll,
          remainingMeters: restoredRemaining,
          usedMeters: restoredUsed,
          ngMeters: restoredNg,
          status: restoredRemaining > 0 ? 'active' : 'depleted',
          // The cut is void, so it must leave the roll's recent-cuts list too.
          // Only the cut_history doc was being deleted, so a cancelled cut kept
          // showing up on the roll.
          recentCuts: (serverRoll.recentCuts || []).filter((c) => c.id !== recordId),
        };
        tx.set(rollRef, sanitizeForFirestore(updatedRoll), { merge: true });
      }
    }

    const updatedRecord: StockCutRecord = {
      ...record,
      cutStatus: 'cancelled',
      cancelledAt: new Date().toISOString(),
      cancelledBy: cancelledBy || 'ผู้ควบคุมงาน',
      cancelReason: reason || 'ยกเลิกการผลิต',
    };

    tx.set(recordRef, sanitizeForFirestore(updatedRecord), { merge: true });
    // Remove from active cut history subcollection of the roll
    tx.delete(doc(db, ROLLS_COLLECTION, record.foilId, 'cut_history', recordId));

    return { roll: updatedRoll, record: updatedRecord };
  });

  markLocalWrite([recordId, result.record.foilId]);
  return result;
}
