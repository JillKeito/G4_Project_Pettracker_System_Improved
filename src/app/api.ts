import { deleteApp, FirebaseApp, initializeApp } from 'firebase/app';
import {
  ActionCodeSettings,
  applyActionCode,
  Auth,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  User as FirebaseUser,
  verifyPasswordResetCode,
} from 'firebase/auth';
import {
  collection,
  doc,
  DocumentData,
  DocumentSnapshot,
  Firestore,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  WriteBatch,
} from 'firebase/firestore';
import { firebaseConfig, isFirebaseConfigured } from '../environments/firebase.config';
import {
  canTransition,
  csvCell,
  DOCUMENT_TYPES,
  generateDefaultPassword,
  isDate,
  isEmail,
  isValidServiceType,
  isValidStatus,
  isWeightKg,
  matchesRequirement,
  MAX_DOCUMENT_BYTES,
  passwordProblem,
  sniffMime,
} from './rules';

type Row = any;
type Role = 'owner' | 'staff' | 'admin';
export type Profile = {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  must_change_password: boolean;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const fail = (status: number, message: string): never => {
  throw new ApiError(status, message);
};

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const today = () => stamp(new Date()).slice(0, 10);
const plain = (value: unknown): unknown => {
  if (value instanceof Timestamp) return stamp(value.toDate());
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
};
const norm = (snap: DocumentSnapshot<DocumentData>): Row => ({ id: snap.id, ...(plain(snap.data() ?? {}) as object) });
const byNewest = (a: Row, b: Row) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
/** Case/space-insensitive key used to detect double entries. */
const norm_ = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const pending = ['request_submitted', 'request_confirmed', 'documents_pending', 'documents_under_review', 'corrections_required'];
const ongoing = ['picked_up', 'in_transit', 'arrived', 'released'];

/**
 * Client-side data layer. It keeps the same call(path, method, body, form, query) shape the
 * screens were written against, but talks to Firebase Authentication and Cloud Firestore.
 * All real enforcement of "who may read or write what" lives in firestore.rules (server side).
 */
export class PetTrackApi {
  private app?: FirebaseApp;
  private auth!: Auth;
  private db!: Firestore;
  private profile: Profile | null = null;

  private init() {
    if (this.app) return;
    if (!isFirebaseConfigured) {
      fail(503, 'Firebase is not configured yet. Paste your project settings into src/environments/firebase.config.ts.');
    }
    this.app = initializeApp(firebaseConfig);
    this.auth = getAuth(this.app);
    this.db = getFirestore(this.app);
  }

  get configured() {
    return isFirebaseConfigured;
  }

  /**
   * Real-time Firestore subscription keeping Owner, Staff, and Admin Rehoming Boards
   * live-synchronized across tabs/accounts whenever listings, applications, or transfers change.
   */
  subscribeRehoming(onChange: () => void): () => void {
    if (!isFirebaseConfigured) return () => {};
    this.init();
    const user = this.profile;
    if (!user) return () => {};

    let disposed = false;
    let ready = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const appUnsubs = new Map<string, () => void>();

    const trigger = () => {
      if (disposed || !ready) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!disposed) onChange();
      }, 160);
    };

    const unsubListings = onSnapshot(
      collection(this.db, 'rehoming_listings'),
      (snap) => {
        const seen = new Set<string>();
        for (const d of snap.docs) {
          if (d.data()['request_id'] === '__removed__') continue;
          seen.add(d.id);
          if (!appUnsubs.has(d.id)) {
            const canSeeAll = user.role === 'staff' || user.role === 'admin' || d.data()['owner_id'] === user.id;
            const appCol = collection(this.db, 'rehoming_listings', d.id, 'applications');
            const q = canSeeAll ? appCol : query(appCol, where('applicant_id', '==', user.id));
            const u = onSnapshot(
              q,
              () => trigger(),
              () => undefined,
            );
            appUnsubs.set(d.id, u);
          }
        }
        for (const [lid, u] of appUnsubs) {
          if (!seen.has(lid)) {
            u();
            appUnsubs.delete(lid);
          }
        }
        trigger();
      },
      () => undefined,
    );

    const reqUnsubs: Array<() => void> = [];
    const reqCol = collection(this.db, 'requests');
    if (user.role === 'admin') {
      reqUnsubs.push(onSnapshot(reqCol, () => trigger(), () => undefined));
    } else if (user.role === 'owner') {
      reqUnsubs.push(
        onSnapshot(query(reqCol, where('owner_id', '==', user.id)), () => trigger(), () => undefined),
      );
    } else {
      reqUnsubs.push(
        onSnapshot(query(reqCol, where('assigned_staff_id', '==', null)), () => trigger(), () => undefined),
        onSnapshot(query(reqCol, where('assigned_staff_id', '==', user.id)), () => trigger(), () => undefined),
      );
    }

    // Ignore initial snapshot burst since loadView() performs the initial fetch.
    const readyTimer = setTimeout(() => {
      ready = true;
    }, 350);

    return () => {
      disposed = true;
      clearTimeout(readyTimer);
      if (timer) clearTimeout(timer);
      unsubListings();
      for (const u of reqUnsubs) u();
      for (const u of appUnsubs.values()) u();
      appUnsubs.clear();
    };
  }

  async call(path: string, method = 'GET', body?: Row, form?: FormData, params: Record<string, string> = {}): Promise<Row> {
    this.init();
    try {
      return await this.route(path, method.toUpperCase(), body ?? {}, form, params);
    } catch (e: any) {
      if (e instanceof ApiError) throw e;
      const code = String(e?.code ?? '');
      if (code === 'permission-denied' || code === 'firestore/permission-denied') {
        throw new ApiError(403, 'You do not have permission to perform this action.');
      }
      if (code === 'unavailable' || code === 'auth/network-request-failed') {
        throw new ApiError(503, 'Cannot reach Firebase. Check your internet connection and try again.');
      }
      if (code === 'resource-exhausted') {
        throw new ApiError(429, 'The free Firebase quota for today has been used up. Try again tomorrow.');
      }
      console.error('[PetTrack]', e);
      throw new ApiError(500, 'Something went wrong. Please try again.');
    }
  }

  // ----------------------------------------------------------------------------------------
  private async route(path: string, method: string, b: Row, form: FormData | undefined, q: Record<string, string>): Promise<Row> {
    let m: RegExpMatchArray | null;
    if (path === '/me' && method === 'GET') return this.me();
    if (path === '/login' && method === 'POST') return this.login(b);
    if (path === '/register' && method === 'POST') return this.register(b);
    if (path === '/password/reset' && method === 'POST') return this.forgotPassword(b);
    if (path === '/email/resend-verification' && method === 'POST') return this.resendVerification();
    if (path === '/email/resend-password-setup' && method === 'POST') return this.resendPasswordSetup();
    if (path === '/email/check-verification' && method === 'POST') return this.checkVerification();
    if (path === '/email/apply-action' && method === 'POST') return this.applyEmailAction(b);
    if (path === '/email/confirm-password-reset' && method === 'POST') return this.confirmEmailPasswordReset(b);
    if (path === '/logout' && method === 'POST') {
      await this.audit('logout', 'user', this.profile?.id);
      this.profile = null;
      await signOut(this.auth);
      return { ok: true };
    }
    const user = this.need();
    if (user.must_change_password && path !== '/password/reset-self') {
      fail(403, 'Set your private password using the link sent to your email before continuing.');
    }

    if (path === '/password/reset-self' && method === 'POST') return this.resetOwnPassword(user, b);
    if (path === '/profile' && method === 'PUT') return this.saveProfile(user, b);
    if (path === '/dashboard' && method === 'GET') return this.dashboard(user);
    if (path === '/admin/health' && method === 'GET') {
      this.role(user, 'admin');
      return { status: 'ok', database: 'connected', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, php: 'Firebase (Auth + Firestore)' };
    }

    // ---- users (admin)
    if (path === '/users' && method === 'GET') return this.listUsers(user, q);
    if (path === '/users' && method === 'POST') return this.createUser(user, b);
    if ((m = path.match(/^\/users\/([^/]+)\/(activate|deactivate)$/)) && method === 'POST') return this.setActive(user, m[1], m[2] === 'activate');
    if ((m = path.match(/^\/users\/([^/]+)\/reset-password$/)) && method === 'POST') return this.resetPassword(user, m[1]);
    if ((m = path.match(/^\/users\/([^/]+)$/)) && method === 'PUT') return this.updateUser(user, m[1], b);

    // ---- pets
    if (path === '/pets' && method === 'GET') return this.listPets(user);
    if (path === '/pets' && method === 'POST') return this.savePet(user, null, b);
    if ((m = path.match(/^\/pets\/([^/]+)\/vaccinations$/)) && method === 'POST') return this.addVaccination(user, m[1], b);
    if ((m = path.match(/^\/pets\/([^/]+)\/photo$/)) && method === 'POST') return this.petPhoto(user, m[1], form);
    if ((m = path.match(/^\/pets\/([^/]+)\/photo$/)) && method === 'DELETE') return this.removePetPhoto(user, m[1]);
    if ((m = path.match(/^\/pets\/([^/]+)\/vaccinations\/([^/]+)$/)) && method === 'DELETE') return this.removeVaccination(user, m[1], m[2]);
    if ((m = path.match(/^\/pets\/([^/]+)$/)) && method === 'GET') return this.getPet(user, m[1]);
    if ((m = path.match(/^\/pets\/([^/]+)$/)) && method === 'PUT') return this.savePet(user, m[1], b);

    // ---- requests
    if (path === '/requests' && method === 'GET') return { items: (await this.visibleRequests(user)).sort(byNewest) };
    if (path === '/requests' && method === 'POST') return this.createRequest(user, b);
    if ((m = path.match(/^\/requests\/([^/]+)\/assignment$/)) && method === 'POST') return this.assign(user, m[1], b);
    if ((m = path.match(/^\/requests\/([^/]+)\/cancel$/)) && method === 'POST') return this.cancel(user, m[1]);
    if ((m = path.match(/^\/requests\/([^/]+)\/status$/)) && method === 'POST') return this.changeStatus(user, m[1], b);
    if ((m = path.match(/^\/requests\/([^/]+)\/handover$/)) && method === 'POST') return this.recordHandover(user, m[1], b);
    if ((m = path.match(/^\/requests\/([^/]+)\/documents$/)) && method === 'POST') return this.upload(user, m[1], form);
    if ((m = path.match(/^\/documents\/([^/]+)$/)) && method === 'DELETE') return this.removeDocument(user, m[1]);
    if ((m = path.match(/^\/requests\/([^/]+)$/)) && method === 'GET') return this.requestDetail(user, m[1]);

    // ---- rehoming listings & adoption applications
    if (path === '/rehoming' && method === 'GET') return this.listRehoming(user);
    if (path === '/rehoming' && method === 'POST') return this.createRehomingListing(user, b);
    if ((m = path.match(/^\/rehoming\/([^/]+)$/)) && method === 'DELETE') return this.removeRehomingListing(user, m[1]);
    if ((m = path.match(/^\/rehoming\/([^/]+)\/apply$/)) && method === 'POST') return this.applyForRehoming(user, m[1], b);
    if ((m = path.match(/^\/rehoming\/([^/]+)\/applications\/([^/]+)\/decision$/)) && method === 'POST') {
      return this.decideRehomingApplication(user, m[1], m[2], b);
    }

    // ---- documents
    if (path === '/documents' && method === 'GET') return this.listDocuments(user);
    if ((m = path.match(/^\/documents\/([^/]+)\/review$/)) && method === 'POST') return this.review(user, m[1], b);

    // ---- requirements (admins manage; owners/staff read active requirements)
    if (path === '/requirements' && method === 'GET') {
      const items = (await getDocs(collection(this.db, 'requirements'))).docs.map(norm);
      const visible = user.role !== 'admin' || q['active'] === '1' ? items.filter((r) => r['active'] === true) : items;
      return { items: visible.sort((a, c) => Number(c.active) - Number(a.active) || String(a.name).localeCompare(String(c.name))) };
    }
    if (path === '/requirements' && method === 'POST') return this.saveRequirement(user, null, b);
    if ((m = path.match(/^\/requirements\/([^/]+)\/status$/)) && method === 'POST') return this.toggleRequirement(user, m[1], b);
    if ((m = path.match(/^\/requirements\/([^/]+)$/)) && method === 'PUT') return this.saveRequirement(user, m[1], b);

    // ---- schedules (staff manages; owner views own)
    if (path === '/schedules' && method === 'GET') {
      this.role(user, 'staff', 'owner');
      return { items: (await this.listSchedules(user)).sort((a, c) => String(a.pickup_at).localeCompare(String(c.pickup_at))) };
    }
    if (path === '/schedules' && method === 'POST') return this.createSchedule(user, b);
    if ((m = path.match(/^\/schedules\/([^/]+)$/)) && method === 'GET') {
      this.role(user, 'staff', 'owner');
      return this.scheduleDetail(user, m[1]);
    }
    if ((m = path.match(/^\/schedules\/([^/]+)$/)) && method === 'PUT') return this.updateSchedule(user, m[1], b);

    // ---- notifications, audit, reports
    if (path === '/notifications' && method === 'GET') {
      const snap = await getDocs(query(collection(this.db, 'notifications'), where('user_id', '==', user.id)));
      return { items: snap.docs.map(norm).sort(byNewest).slice(0, 100) };
    }
    if ((m = path.match(/^\/notifications\/([^/]+)\/read$/)) && method === 'POST') {
      const batch = writeBatch(this.db);
      batch.update(doc(this.db, 'notifications', m[1]), { read_at: serverTimestamp() });
      await batch.commit();
      return { ok: true };
    }
    if (path === '/audit' && method === 'GET') {
      this.role(user, 'admin');
      const snap = await getDocs(query(collection(this.db, 'audit_logs'), orderBy('created_at', 'desc'), limit(300)));
      return { items: snap.docs.map(norm) };
    }
    if (path === '/reports/requests' && method === 'GET') {
      this.role(user, 'admin');
      return { items: (await this.reportRows(q)).slice(0, 1000) };
    }
    if (path === '/reports/stats' && method === 'GET') return this.reportStats(user);
    fail(404, 'Page or action not found.');
    return {};
  }

  // ---------------------------------------------------------------------------- helpers
  private need(): Profile {
    if (!this.profile) fail(401, 'Please sign in to continue.');
    return this.profile!;
  }
  private role(user: Profile, ...roles: Role[]) {
    if (!roles.includes(user.role)) {
      void this.audit('access_denied', 'route', undefined, 'denied', { role: user.role, required: roles });
      fail(403, 'You do not have permission to perform this action.');
    }
  }
  private publicUser(p: Profile) {
    return { id: p.id, name: p.name, email: p.email, role: p.role, must_change_password: p.must_change_password };
  }
  private async loadProfile(fb: FirebaseUser): Promise<Profile | null> {
    const snap = await getDoc(doc(this.db, 'users', fb.uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return { id: fb.uid, name: d['name'], email: d['email'], role: d['role'], active: d['active'] === true, must_change_password: d['must_change_password'] === true };
  }
  private audit(action: string, type = '', id?: string | null, outcome = 'success', meta: Row = {}, batch?: WriteBatch) {
    if (!this.profile) return Promise.resolve();
    const entry = {
      actor_user_id: this.profile.id,
      actor_name: this.profile.name,
      action,
      record_type: type,
      record_id: id ?? null,
      outcome,
      metadata_json: JSON.stringify(meta).slice(0, 1000),
      created_at: serverTimestamp(),
    };
    const ref = doc(collection(this.db, 'audit_logs'));
    if (batch) {
      batch.set(ref, entry);
      return Promise.resolve();
    }
    return setDoc(ref, entry).catch((e) => console.error('[PetTrack audit]', e));
  }
  private notify(batch: WriteBatch, userId: string | null | undefined, title: string, message: string, type = '', id = '') {
    if (!userId) return;
    batch.set(doc(collection(this.db, 'notifications')), {
      user_id: userId,
      created_by: this.profile!.id,
      title: title.slice(0, 200),
      message: message.slice(0, 1000),
      record_type: type,
      record_id: id,
      read_at: null,
      created_at: serverTimestamp(),
    });
  }

  // ------------------------------------------------------------------------------- auth
  /** Builds a safe continue URL pointing back to PetTrack so clicking the email link returns to the app. */
  private emailActionSettings(tag: 'verified' | 'passwordReset'): ActionCodeSettings | undefined {
    if (typeof window === 'undefined' || !window.location?.origin?.startsWith('http')) return undefined;
    return { url: `${window.location.origin}/?emailAction=${tag}` };
  }

  private async dispatchVerificationEmail(fb: FirebaseUser) {
    const settings = this.emailActionSettings('verified');
    if (settings) {
      try {
        await sendEmailVerification(fb, settings);
        return;
      } catch (e: any) {
        if (e?.code !== 'auth/unauthorized-continue-uri' && e?.code !== 'auth/invalid-continue-uri') throw e;
      }
    }
    await sendEmailVerification(fb);
  }

  private async dispatchPasswordResetEmail(email: string) {
    const settings = this.emailActionSettings('passwordReset');
    if (settings) {
      try {
        await sendPasswordResetEmail(this.auth, email, settings);
        return;
      } catch (e: any) {
        if (e?.code !== 'auth/unauthorized-continue-uri' && e?.code !== 'auth/invalid-continue-uri') throw e;
      }
    }
    await sendPasswordResetEmail(this.auth, email);
  }

  /**
   * When an admin-created account (staff/admin) completes the Firebase password-reset email in Gmail,
   * Firebase updates the password AND automatically sets emailVerified = true. Clear the temporary
   * must_change_password flag in Firestore so they aren't asked to change it a second time in-app.
   */
  private async clearPasswordFlagIfEmailVerified(profile: Profile) {
    if (!profile.must_change_password) return;
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'users', profile.id), { must_change_password: false });
    void this.audit('password_changed_via_email', 'user', profile.id, 'success', { email_verified: true }, batch);
    await batch.commit().catch((e) => console.error('[PetTrack clear must_change_password]', e));
    profile.must_change_password = false;
  }

  private async completeVerifiedSignIn(fb: FirebaseUser, recordInitialWelcome = false) {
    // Force-refresh the ID token so Firestore rules immediately see email_verified == true.
    await fb.getIdToken(true);
    const profile = await this.loadProfile(fb);
    if (!profile || !profile.active) {
      await signOut(this.auth);
      fail(
        401,
        profile
          ? 'This account has been deactivated. Contact your administrator.'
          : 'This account is not set up for PetTrack. Contact your administrator.',
      );
    }
    this.profile = profile;
    await this.clearPasswordFlagIfEmailVerified(profile!);
    if (recordInitialWelcome && profile!.role === 'owner') {
      const existing = await getDocs(
        query(collection(this.db, 'notifications'), where('user_id', '==', profile!.id), limit(1)),
      ).catch(() => null);
      const batch = writeBatch(this.db);
      if (existing && existing.empty) {
        void this.audit('account_registered', 'user', profile!.id, 'success', { role: 'owner', self_service: true, email_verified: true }, batch);
        this.notify(
          batch,
          profile!.id,
          'Welcome to PetTrack',
          'Your email is verified and your account is ready. Add your pet profile to start a relocation request.',
          'user',
          profile!.id,
        );
      }
      void this.audit('email_verified', 'user', profile!.id, 'success', {}, batch);
      void this.audit('login_succeeded', 'user', profile!.id, 'success', { email_verified: true }, batch);
      await batch.commit().catch((e) => console.error(e));
    } else {
      await this.audit('login_succeeded', 'user', profile!.id, 'success', { email_verified: true });
    }
    return { verified: true, user: this.publicUser(profile!), csrf: '' };
  }

  private async me() {
    await this.auth.authStateReady();
    const fb = this.auth.currentUser;
    if (!fb) return { user: null, csrf: '', signup_enabled: true };
    await fb.reload().catch(() => undefined);
    const profile = await this.loadProfile(fb);
    if (!profile || !profile.active) {
      await signOut(this.auth);
      return { user: null, csrf: '', signup_enabled: true };
    }
    if (!fb.emailVerified) {
      this.profile = null;
      return {
        user: null,
        email_verification_required: true,
        must_change_password: profile.must_change_password,
        email: profile.email,
        name: profile.name,
        csrf: '',
        signup_enabled: true,
      };
    }
    await fb.getIdToken(true).catch(() => undefined);
    this.profile = profile;
    await this.clearPasswordFlagIfEmailVerified(profile);
    return { user: this.publicUser(profile), csrf: '', signup_enabled: true };
  }

  private async login(b: Row) {
    const email = text(b['email'], 190).toLowerCase();
    const password = String(b['password'] ?? '');
    if (!isEmail(email) || !password) fail(401, 'Email or password is incorrect.');
    let cred;
    try {
      cred = await signInWithEmailAndPassword(this.auth, email, password);
    } catch (e: any) {
      if (e?.code === 'auth/too-many-requests') fail(429, 'Too many failed attempts. Try again in a few minutes.');
      if (e?.code === 'auth/network-request-failed') fail(503, 'Cannot reach Firebase. Check your internet connection.');
      return fail(401, 'Email or password is incorrect.'); // same message for unknown email and wrong password
    }
    await cred.user.reload().catch(() => undefined);
    const profile = await this.loadProfile(cred.user);
    if (!profile || !profile.active) {
      await signOut(this.auth);
      fail(401, profile ? 'This account has been deactivated. Contact your administrator.' : 'This account is not set up for PetTrack. Contact your administrator.');
    }
    if (!cred.user.emailVerified) {
      this.profile = null;
      return {
        user: null,
        email_verification_required: true,
        must_change_password: profile!.must_change_password,
        email: profile!.email,
        name: profile!.name,
        csrf: '',
      };
    }
    await cred.user.getIdToken(true).catch(() => undefined);
    this.profile = profile;
    await this.clearPasswordFlagIfEmailVerified(profile!);
    await this.audit('login_succeeded', 'user', profile!.id, 'success', { email_verified: true });
    return { user: this.publicUser(profile!), csrf: '' };
  }

  private async register(b: Row) {
    if (text(b['website'], 50) !== '') fail(422, 'Sign-up could not be completed.'); // honeypot
    const name = text(b['name'], 120);
    const email = text(b['email'], 190).toLowerCase();
    const password = String(b['password'] ?? '');
    if (name.length < 2 || !isEmail(email)) fail(422, 'Enter your full name and a valid email address.');
    if (b['password_confirm'] !== undefined && b['password_confirm'] !== password) fail(422, 'The two passwords do not match.');
    const problem = passwordProblem(password, email, name);
    if (problem) fail(422, problem);
    let cred;
    try {
      cred = await createUserWithEmailAndPassword(this.auth, email, password);
    } catch (e: any) {
      if (e?.code === 'auth/email-already-in-use') fail(409, 'That email address is already registered. Try signing in instead.');
      if (e?.code === 'auth/weak-password') fail(422, 'That password is too weak. Follow the password rules shown.');
      if (e?.code === 'auth/operation-not-allowed') fail(503, 'Email/password sign-in is not enabled in your Firebase project yet.');
      if (e?.code === 'auth/too-many-requests') fail(429, 'Too many attempts. Try again later.');
      throw e;
    }
    try {
      // Set Firebase Auth displayName so Firebase emails greet the user by name (%DISPLAY_NAME%) instead of just "Hello,".
      await updateProfile(cred.user, { displayName: name }).catch(() => undefined);
      // Always an OWNER account. firestore.rules rejects any other role on self-created profiles.
      await setDoc(doc(this.db, 'users', cred.user.uid), {
        name, email, role: 'owner', active: true, must_change_password: false, created_at: serverTimestamp(),
      });
    } catch (e) {
      await cred.user.delete().catch(() => undefined);
      throw e;
    }
    let verificationEmailSent = false;
    let verificationEmailError: string | null = null;
    try {
      await this.dispatchVerificationEmail(cred.user);
      verificationEmailSent = true;
    } catch (e: any) {
      verificationEmailError =
        e?.code === 'auth/too-many-requests'
          ? 'Too many verification emails were sent recently. Wait a minute, then click Resend verification email.'
          : 'Your account was created, but we could not send the verification email yet. Click Resend verification email below.';
    }
    // Hold the user out of the portal until they click the verification link in their real inbox.
    this.profile = null;
    return {
      user: null,
      email_verification_required: true,
      email,
      name,
      verification_email_sent: verificationEmailSent,
      verification_email_error: verificationEmailError,
      csrf: '',
    };
  }

  private async resendVerification() {
    const fb = this.auth.currentUser;
    if (!fb) fail(401, 'Your session expired. Sign in again to resend the verification email.');
    await fb!.reload();
    if (fb!.emailVerified) {
      return this.completeVerifiedSignIn(fb!, true);
    }
    try {
      await this.dispatchVerificationEmail(fb!);
    } catch (e: any) {
      if (e?.code === 'auth/too-many-requests') {
        fail(429, 'A verification email was just sent. Please wait a minute before requesting another.');
      }
      if (e?.code === 'auth/network-request-failed') {
        fail(503, 'Cannot reach Firebase. Check your internet connection.');
      }
      throw e;
    }
    return { ok: true, verified: false, email: fb!.email ?? '' };
  }

  private async resendPasswordSetup() {
    const fb = this.auth.currentUser;
    if (!fb || !fb.email) fail(401, 'Your session expired. Sign in again or use Forgot password on the sign-in screen.');
    try {
      await this.dispatchPasswordResetEmail(fb!.email!);
    } catch (e: any) {
      if (e?.code === 'auth/too-many-requests') {
        fail(429, 'A password setup email was just sent. Please wait a minute before requesting another.');
      }
      if (e?.code === 'auth/network-request-failed') {
        fail(503, 'Cannot reach Firebase. Check your internet connection.');
      }
      throw e;
    }
    return { ok: true, email: fb!.email };
  }

  private async checkVerification() {
    const fb = this.auth.currentUser;
    if (!fb) fail(401, 'Your session expired. Please sign in again.');
    await fb!.reload();
    if (!fb!.emailVerified) {
      return { verified: false, email: fb!.email ?? '' };
    }
    return this.completeVerifiedSignIn(fb!, true);
  }

  /** Directly completes a Firebase email link (?mode=verifyEmail or ?mode=resetPassword with oobCode). */
  private async applyEmailAction(b: Row) {
    const mode = String(b['mode'] ?? '');
    const code = String(b['oobCode'] ?? '').trim();
    if (!code) fail(422, 'This email link is missing its verification code.');
    if (mode === 'verifyEmail') {
      try {
        await applyActionCode(this.auth, code);
      } catch (e: any) {
        if (e?.code === 'auth/expired-action-code') fail(410, 'This verification link has expired. Request a new verification email.');
        if (e?.code === 'auth/invalid-action-code') fail(400, 'This verification link was already used or is invalid. Try signing in.');
        throw e;
      }
      await this.auth.authStateReady();
      const fb = this.auth.currentUser;
      if (fb) {
        await fb.reload().catch(() => undefined);
        if (fb.emailVerified) {
          return this.completeVerifiedSignIn(fb, true);
        }
      }
      return { verified: true, user: null, csrf: '' };
    }
    if (mode === 'resetPassword') {
      try {
        const email = await verifyPasswordResetCode(this.auth, code);
        return { mode: 'resetPassword', email, oobCode: code };
      } catch (e: any) {
        if (e?.code === 'auth/expired-action-code') fail(410, 'This password link has expired. Request a new link.');
        if (e?.code === 'auth/invalid-action-code') fail(400, 'This password link was already used or is invalid.');
        throw e;
      }
    }
    fail(400, 'Unsupported email action.');
    return {};
  }

  private async confirmEmailPasswordReset(b: Row) {
    const code = String(b['oobCode'] ?? '').trim();
    const email = String(b['email'] ?? '').trim().toLowerCase();
    const next = String(b['new_password'] ?? '');
    if (!code || !next) fail(422, 'Enter a strong new password to complete your password update.');
    const problem = passwordProblem(next, email);
    if (problem) fail(422, problem);
    try {
      await confirmPasswordReset(this.auth, code, next);
    } catch (e: any) {
      if (e?.code === 'auth/expired-action-code') fail(410, 'This password link has expired. Request a new link.');
      if (e?.code === 'auth/invalid-action-code') fail(400, 'This password link was already used or is invalid.');
      if (e?.code === 'auth/weak-password') fail(422, 'That password is too weak. Follow the password rules shown.');
      throw e;
    }
    return { ok: true, email };
  }

  /** Unauthenticated password reset via email (for staff, owners, and admins on the sign-in screen). */
  private async forgotPassword(b: Row) {
    const email = text(b['email'], 190).toLowerCase();
    if (!isEmail(email)) fail(422, 'Enter a valid email address.');
    try {
      await this.dispatchPasswordResetEmail(email);
    } catch (e: any) {
      if (e?.code === 'auth/too-many-requests') fail(429, 'Too many reset requests. Please try again in a few minutes.');
      if (e?.code === 'auth/network-request-failed') fail(503, 'Cannot reach Firebase. Check your internet connection.');
      // Do not leak whether an email exists in the system for user-not-found errors.
      if (e?.code !== 'auth/user-not-found') throw e;
    }
    return { ok: true, email };
  }

  /** Authenticated email-verified password change (verifies current password when required, then emails a secure link). */
  private async resetOwnPassword(user: Profile, b: Row = {}) {
    const requireCurrent = b['require_current'] === true;
    const current = String(b['current_password'] ?? '');
    if (requireCurrent) {
      const fb = this.auth.currentUser;
      if (!fb || !current) fail(422, 'Enter your current password to send a password change verification link.');
      try {
        await reauthenticateWithCredential(fb!, EmailAuthProvider.credential(user.email, current));
      } catch (e: any) {
        if (e?.code === 'auth/too-many-requests') {
          fail(429, 'Too many incorrect attempts. Please try again in a few minutes.');
        }
        await this.audit('password_change_email_denied', 'user', user.id, 'denied');
        fail(422, 'Your current password is incorrect. Try again or use "Forgot password?" on the sign-in screen.');
      }
    }
    try {
      await this.dispatchPasswordResetEmail(user.email);
    } catch (e: any) {
      if (e?.code === 'auth/too-many-requests') {
        fail(429, 'A password change link was just sent. Please wait a minute before requesting another.');
      }
      if (e?.code === 'auth/network-request-failed') {
        fail(503, 'Cannot reach Firebase. Check your internet connection.');
      }
      throw e;
    }
    await this.audit('password_change_email_sent', 'user', user.id, 'success', { verified_current_password: requireCurrent });
    return { ok: true, email: user.email };
  }

  private async saveProfile(user: Profile, b: Row) {
    const name = text(b['name'], 120);
    if (name.length < 2) fail(422, 'Enter a valid name.');
    if (text(b['email'], 190).toLowerCase() !== user.email) fail(422, 'Your sign-in email cannot be changed here. Create a new account or ask an administrator.');
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'users', user.id), { name });
    void this.audit('profile_updated', 'user', user.id, 'success', {}, batch);
    await batch.commit();
    user.name = name;
    return { ok: true, user: this.publicUser(user) };
  }

  // ------------------------------------------------------------------------------ users
  private async listUsers(user: Profile, q: Record<string, string>) {
    this.role(user, 'admin');
    let items = (await getDocs(collection(this.db, 'users'))).docs.map(norm);
    if (q['role']) items = items.filter((u) => u['role'] === q['role']);
    if (q['active'] === '1' || q['active'] === '0') items = items.filter((u) => (u['active'] === true) === (q['active'] === '1'));
    return { items: items.sort(byNewest).slice(0, Number(q['limit'] ?? 50)), page: 1, limit: Number(q['limit'] ?? 50) };
  }

  private async createUser(user: Profile, b: Row) {
    this.role(user, 'admin');
    const name = text(b['name'], 120);
    const email = text(b['email'], 190).toLowerCase();
    const role = String(b['role'] ?? '') as Role;
    const rawPassword = String(b['password'] ?? '').trim();
    const password = rawPassword || generateDefaultPassword('PT');
    if (name.length < 2 || !isEmail(email) || !['owner', 'staff', 'admin'].includes(role)) {
      fail(422, 'Enter a valid name, email, and role.');
    }
    const problem = passwordProblem(password, email, name);
    if (problem) fail(422, problem);
    // A second, throw-away app instance creates the sign-in without logging the administrator out.
    const second = initializeApp(firebaseConfig, 'account-creator-' + Date.now());
    try {
      const secondAuth = getAuth(second);
      let cred;
      try {
        cred = await createUserWithEmailAndPassword(secondAuth, email, password);
      } catch (e: any) {
        if (e?.code === 'auth/email-already-in-use') fail(409, 'That email address is already in use.');
        throw e;
      }
      await updateProfile(cred.user, { displayName: name }).catch(() => undefined);
      const batch = writeBatch(this.db);
      batch.set(doc(this.db, 'users', cred.user.uid), {
        name,
        email,
        role,
        active: true,
        must_change_password: true,
        created_at: serverTimestamp(),
      });
      void this.audit('account_created', 'user', cred.user.uid, 'success', { role, email_dispatch: true }, batch);
      await batch.commit();
      await signOut(secondAuth);

      // Always email the password setup/change link so the new staff/user verifies their real email and sets a private password.
      let emailSent = false;
      let emailError = '';
      try {
        await this.dispatchPasswordResetEmail(email);
        emailSent = true;
        await this.audit('account_welcome_email_sent', 'user', cred.user.uid, 'success', { role });
      } catch (err: any) {
        emailError = err?.message || 'Could not dispatch password setup email automatically.';
      }
      return {
        id: cred.user.uid,
        name,
        email,
        role,
        default_password: password,
        email_sent: emailSent,
        email_error: emailError || null,
      };
    } finally {
      await deleteApp(second);
    }
  }

  private async activeAdmins(): Promise<number> {
    const snap = await getDocs(query(collection(this.db, 'users'), where('role', '==', 'admin')));
    return snap.docs.filter((d) => d.data()['active'] === true).length;
  }

  private async setActive(user: Profile, id: string, active: boolean) {
    this.role(user, 'admin');
    const target = await getDoc(doc(this.db, 'users', id));
    if (!target.exists()) fail(404, 'Account not found.');
    if (!active && target.data()!['role'] === 'admin' && target.data()!['active'] === true && (await this.activeAdmins()) <= 1) {
      fail(409, 'The last active administrator cannot be deactivated.');
    }
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'users', id), { active });
    void this.audit(active ? 'account_activated' : 'account_deactivated', 'user', id, 'success', {}, batch);
    await batch.commit();
    return { ok: true };
  }

  private async updateUser(user: Profile, id: string, b: Row) {
    this.role(user, 'admin');
    const name = text(b['name'], 120);
    const role = String(b['role'] ?? '') as Role;
    if (name.length < 2 || !['owner', 'staff', 'admin'].includes(role)) fail(422, 'Enter a valid name and role.');
    const target = await getDoc(doc(this.db, 'users', id));
    if (!target.exists()) fail(404, 'Account not found.');
    const old = target.data()!;
    if (text(b['email'], 190).toLowerCase() !== old['email']) fail(422, 'Sign-in emails cannot be changed. Create a new account instead.');
    if (old['role'] === 'admin' && old['active'] === true && role !== 'admin' && (await this.activeAdmins()) <= 1) {
      fail(409, 'The last active administrator cannot be demoted.');
    }
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'users', id), { name, role });
    void this.audit('account_updated', 'user', id, 'success', { old_role: old['role'], new_role: role }, batch);
    await batch.commit();
    return { ok: true };
  }

  private async resetPassword(user: Profile, id: string) {
    this.role(user, 'admin');
    const target = await getDoc(doc(this.db, 'users', id));
    if (!target.exists()) fail(404, 'Account not found.');
    await this.dispatchPasswordResetEmail(target.data()!['email']);
    await this.audit('password_reset_email_sent', 'user', id);
    return { ok: true };
  }

  // ------------------------------------------------------------------------------- pets
  private async ownedPet(user: Profile, id: string): Promise<Row> {
    const snap = await getDoc(doc(this.db, 'pets', id)).catch(() => null);
    if (!snap || !snap.exists()) return fail(404, 'Pet profile not found.');
    const pet = norm(snap);
    if (user.role === 'owner' && pet['owner_id'] !== user.id) fail(404, 'Pet profile not found.');
    if (user.role === 'staff') fail(403, 'You do not have permission to view pet profiles.');
    return pet;
  }

  private async listPets(user: Profile) {
    if (user.role === 'staff') fail(403, 'You do not have permission to view pet profiles.');
    const col = collection(this.db, 'pets');
    const snap = await getDocs(user.role === 'owner' ? query(col, where('owner_id', '==', user.id)) : col);
    return { items: snap.docs.map(norm).sort(byNewest) };
  }

  private petFields(b: Row) {
    const name = text(b['name'], 120);
    const species = String(b['species'] ?? '');
    if (!name || name.length > 100 || !['Dog', 'Cat', 'Bird', 'Other'].includes(species)) fail(422, 'Enter a pet name and supported species.');
    const speciesOther = species === 'Other' ? text(b['species_other'], 60) : '';
    if (species === 'Other' && speciesOther.length < 2) fail(422, 'Specify the type of pet when "Other" is selected.');
    const birth = text(b['birth_date'], 10);
    if (birth !== '' && (!isDate(birth) || birth > today())) fail(422, 'Enter a valid birth date that is not in the future.');
    const weight = b['weight_kg'];
    if (weight !== null && weight !== undefined && weight !== '' && !isWeightKg(weight)) fail(422, 'Enter a weight between 0 and 500 kg.');
    return {
      name,
      species,
      species_other: speciesOther || null,
      breed: text(b['breed'], 100),
      sex: ['Female', 'Male'].includes(b['sex']) ? b['sex'] : null,
      birth_date: birth || null,
      color: text(b['color'], 100),
      weight_kg: weight === null || weight === undefined || weight === '' ? null : Number(weight),
      spayed_neutered: !!b['spayed_neutered'],
      is_brachycephalic: !!b['is_brachycephalic'],
      temperament: text(b['temperament'], 80) || null,
      prior_air_travel: !!b['prior_air_travel'],
      health_notes: text(b['health_notes'], 3000),
    };
  }

  private async savePet(user: Profile, id: string | null, b: Row) {
    this.role(user, 'owner');
    const fields = this.petFields(b);
    const ownPets = (await getDocs(query(collection(this.db, 'pets'), where('owner_id', '==', user.id)))).docs.map(norm);
    const sameName = ownPets.find((p) => p['id'] !== id && norm_(p['name']) === norm_(fields['name']) && norm_(p['species']) === norm_(fields['species']) && norm_(p['species_other']) === norm_(fields['species_other']));
    if (sameName) fail(409, `You already have a ${fields['species']} named ${fields['name']}. Use a different name or edit the existing profile.`);
    const batch = writeBatch(this.db);
    if (id) {
      await this.ownedPet(user, id);
      batch.update(doc(this.db, 'pets', id), fields);
      void this.audit('pet_updated', 'pet', id, 'success', {}, batch);
      await batch.commit();
      return { ok: true };
    }
    const ref = doc(collection(this.db, 'pets'));
    batch.set(ref, { ...fields, owner_id: user.id, owner_name: user.name, photo_key: null, photo_data: null, created_at: serverTimestamp() });
    void this.audit('pet_created', 'pet', ref.id, 'success', {}, batch);
    await batch.commit();
    return { id: ref.id };
  }

  private async getPet(user: Profile, id: string) {
    const pet = await this.ownedPet(user, id);
    const vaccinations = (await getDocs(collection(this.db, 'pets', id, 'vaccinations'))).docs.map(norm);
    vaccinations.sort((a, c) => String(c['administered_on'] ?? '').localeCompare(String(a['administered_on'] ?? '')));
    return { pet, vaccinations };
  }

  private async addVaccination(user: Profile, id: string, b: Row) {
    this.role(user, 'owner');
    await this.ownedPet(user, id);
    const vaccine = text(b['vaccine_name'], 200);
    if (!vaccine || vaccine.length > 150) fail(422, 'Enter a vaccine name.');
    const given = text(b['administered_on'], 10);
    const expires = text(b['expires_on'], 10);
    if (!given || !expires) fail(422, 'Enter the vaccine name, the date it was given, and its expiry date.');
    for (const d of [given, expires]) if (!isDate(d)) fail(422, 'Enter valid vaccination dates.');
    if (expires < given) fail(422, 'The vaccine expiry date cannot be before it was given.');
    const existingVax = (await getDocs(collection(this.db, 'pets', id, 'vaccinations'))).docs.map(norm);
    if (existingVax.some((v) => norm_(v['vaccine_name']) === norm_(vaccine) && String(v['administered_on'] ?? '') === given)) {
      fail(409, `${vaccine} given on ${given} is already recorded for this pet.`);
    }
    const ref = doc(collection(this.db, 'pets', id, 'vaccinations'));
    const batch = writeBatch(this.db);
    batch.set(ref, { vaccine_name: vaccine, administered_on: given || null, expires_on: expires || null, notes: text(b['notes'], 500), created_at: serverTimestamp() });
    void this.audit('vaccination_added', 'pet_vaccination', ref.id, 'success', {}, batch);
    await batch.commit();
    return { id: ref.id };
  }

  /** Photos are shrunk in the browser to a small JPEG and kept on the pet profile (no Cloud Storage on the free plan). */
  private async petPhoto(user: Profile, id: string, form?: FormData) {
    this.role(user, 'owner');
    await this.ownedPet(user, id);
    const file = form?.get('file');
    if (!(file instanceof File) || file.size < 1 || file.size > 8 * 1024 * 1024) fail(422, 'Choose a pet photo under 8 MB.');
    const bytes = new Uint8Array(await (file as File).arrayBuffer());
    const mime = sniffMime(bytes);
    if (mime !== 'image/jpeg' && mime !== 'image/png') fail(422, 'Pet photos must be JPG or PNG.');
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mime! }));
    const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    if (dataUrl.length > 60000) fail(422, 'That photo is too detailed. Try a smaller picture.');
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'pets', id), { photo_data: dataUrl, photo_key: 'inline' });
    void this.audit('pet_photo_uploaded', 'pet', id, 'success', {}, batch);
    await batch.commit();
    return { ok: true };
  }

  private async removePetPhoto(user: Profile, id: string) {
    this.role(user, 'owner');
    await this.ownedPet(user, id);
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'pets', id), { photo_data: null, photo_key: null });
    void this.audit('pet_photo_removed', 'pet', id, 'success', {}, batch);
    await batch.commit();
    return { ok: true };
  }

  private async removeVaccination(user: Profile, petId: string, vaccinationId: string) {
    this.role(user, 'owner');
    await this.ownedPet(user, petId);
    const ref = doc(this.db, 'pets', petId, 'vaccinations', vaccinationId);
    const snap = await getDoc(ref).catch(() => null);
    if (!snap || !snap.exists()) fail(404, 'Vaccination record not found.');
    const batch = writeBatch(this.db);
    batch.delete(ref);
    void this.audit('vaccination_removed', 'pet_vaccination', vaccinationId, 'success', {}, batch);
    await batch.commit();
    return { ok: true };
  }

  // ---------------------------------------------------------------------------- requests
  private async visibleRequests(user: Profile): Promise<Row[]> {
    if (user.role === 'owner') {
      await this.ensureOwnerRehomingRequests(user).catch(() => undefined);
    }
    const col = collection(this.db, 'requests');
    if (user.role === 'owner') return (await getDocs(query(col, where('owner_id', '==', user.id)))).docs.map(norm);
    if (user.role === 'admin') return (await getDocs(col)).docs.map(norm);
    const [mine, open] = await Promise.all([
      getDocs(query(col, where('assigned_staff_id', '==', user.id))),
      getDocs(query(col, where('assigned_staff_id', '==', null))),
    ]);
    return [...mine.docs, ...open.docs].map(norm);
  }

  private async ownedRequest(user: Profile, id: string): Promise<Row> {
    const snap = await getDoc(doc(this.db, 'requests', id)).catch(() => null);
    if (!snap || !snap.exists()) return fail(404, 'Relocation request not found.');
    const r = norm(snap);
    if (user.role === 'owner' && r['owner_id'] !== user.id) fail(404, 'Relocation request not found.');
    if (user.role === 'staff' && r['assigned_staff_id'] && r['assigned_staff_id'] !== user.id) fail(404, 'Relocation request not found.');
    return r;
  }

  private matches(rule: Row, origin: string, destination: string, type: string, serviceType = 'relocation') {
    return matchesRequirement(rule, origin, destination, type, serviceType);
  }

  private async createRequest(user: Profile, b: Row) {
    this.role(user, 'owner');
    const pet = await this.ownedPet(user, String(b['pet_id'] ?? '')).catch(() => null);
    if (!pet) fail(422, 'Choose one of your pet profiles.');
    const serviceType = String(b['service_type'] ?? 'relocation');
    if (!isValidServiceType(serviceType)) fail(422, 'Choose either Relocation or Rehoming.');
    const from = text(b['origin_city'], 200), fp = text(b['origin_province'], 200);
    const to = text(b['destination_city'], 200), tp = text(b['destination_province'], 200);
    const date = String(b['requested_date'] ?? '');
    const type = String(b['relocation_type'] ?? 'ground');
    const en = text(b['emergency_contact_name'], 200), ep = text(b['emergency_contact_phone'], 100);
    const rehomingReason = text(b['rehoming_reason'], 500);
    const adopterName = text(b['adopter_name'], 120);
    const adopterEmail = text(b['adopter_email'], 190).toLowerCase();
    const adopterPhone = text(b['adopter_phone'], 40);
    const adopterNotes = text(b['adopter_notes'], 1000);
    if (!from || from.length > 120 || !fp || fp.length > 120 || !to || to.length > 120 || !tp || tp.length > 120 || !['ground', 'air', 'sea', 'other'].includes(type) || !isDate(date) || date < today() || en.length > 120 || ep.length > 40) {
      fail(422, 'Enter valid Philippine route details, transport type, and a date that is not in the past.');
    }
    if (serviceType === 'rehoming' && (!rehomingReason || !adopterName)) {
      fail(422, 'For a rehoming request, enter the rehoming reason and the receiving adopter’s full name.');
    }
    if (adopterEmail && !isEmail(adopterEmail)) {
      fail(422, 'Enter a valid receiving adopter email address.');
    }
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    const activeDup = (await this.visibleRequests(user)).find(
      (r) => r['pet_id'] === pet['id'] && (r['service_type'] ?? 'relocation') === serviceType && !['completed', 'cancelled'].includes(String(r['status'])),
    );
    if (activeDup) fail(409, `${pet['name']} already has an active ${serviceType} request (${activeDup['reference_no']}). Cancel or finish it before filing another.`);
    const prefix = serviceType === 'rehoming' ? 'PTH' : 'PTR';
    const ref = `${prefix}-${today().slice(2).replaceAll('-', '')}-${rand}`;
    const rules = (await getDocs(collection(this.db, 'requirements'))).docs.map(norm).filter((r) => this.matches(r, fp, tp, type, serviceType));
    const vaccinations = (await getDocs(collection(this.db, 'pets', pet['id'], 'vaccinations'))).docs.map(norm).slice(0, 30);
    const requestRef = doc(collection(this.db, 'requests'));
    const combinedWeightRaw = b['combined_weight_kg'];
    if (combinedWeightRaw !== null && combinedWeightRaw !== undefined && combinedWeightRaw !== '' && !isWeightKg(combinedWeightRaw)) {
      fail(422, 'Enter a valid combined pet and crate weight (kg).');
    }
    const serviceMode = ['door_to_door', 'airport_to_airport', 'direct_handover'].includes(b['service_mode'])
      ? String(b['service_mode'])
      : 'door_to_door';
    const crateType = ['hard_sided', 'soft_sided', 'needs_assistance'].includes(b['crate_type'])
      ? String(b['crate_type'])
      : null;
    // If this is a rehoming request and the pet has an open listing on the Rehoming Board, close it automatically.
    let matchedListingId: string | null = null;
    if (serviceType === 'rehoming') {
      const openListingsSnap = await getDocs(
        query(collection(this.db, 'rehoming_listings'), where('owner_id', '==', user.id)),
      ).catch(() => null);
      const openListing = openListingsSnap?.docs
        .map(norm)
        .find((l) => l['pet_id'] === pet['id'] && l['status'] === 'open' && l['request_id'] !== '__removed__');
      if (openListing) {
        matchedListingId = String(openListing['id']);
      }
    }

    const batch = writeBatch(this.db);
    batch.set(requestRef, {
      reference_no: ref,
      service_type: serviceType,
      service_mode: serviceMode,
      listing_id: matchedListingId,
      pet_id: pet['id'],
      pet_name: pet['name'],
      species: pet['species'],
      species_other: pet['species_other'] ?? null,
      breed: pet['breed'] ?? '',
      sex: pet['sex'] ?? null,
      birth_date: pet['birth_date'] ?? null,
      color: pet['color'] ?? '',
      weight_kg: pet['weight_kg'] ?? null,
      spayed_neutered: !!pet['spayed_neutered'],
      is_brachycephalic: !!pet['is_brachycephalic'],
      temperament: pet['temperament'] ?? null,
      prior_air_travel: !!pet['prior_air_travel'],
      health_notes: pet['health_notes'] ?? '',
      owner_id: user.id,
      owner_name: user.name,
      assigned_staff_id: null,
      assigned_staff_name: null,
      origin_city: from, origin_province: fp, destination_city: to, destination_province: tp,
      relocation_type: type,
      owner_travelling: !!b['owner_travelling'],
      flexible_date: !!b['flexible_date'],
      preferred_airline: text(b['preferred_airline'], 80) || null,
      flight_no: text(b['flight_no'], 40) || null,
      crate_type: crateType,
      crate_dimensions_cm: text(b['crate_dimensions_cm'], 60) || null,
      combined_weight_kg: combinedWeightRaw === null || combinedWeightRaw === undefined || combinedWeightRaw === '' ? null : Number(combinedWeightRaw),
      pickup_address: text(b['pickup_address'], 250),
      dropoff_address: text(b['dropoff_address'], 250),
      receiver_name: text(b['receiver_name'], 120) || null,
      receiver_phone: text(b['receiver_phone'], 40) || null,
      receiver_relationship: text(b['receiver_relationship'], 60) || null,
      emergency_contact_name: en || null,
      emergency_contact_phone: ep || null,
      rehoming_reason: serviceType === 'rehoming' ? rehomingReason : null,
      adopter_name: serviceType === 'rehoming' ? adopterName : null,
      adopter_email: serviceType === 'rehoming' ? (adopterEmail || null) : null,
      adopter_phone: serviceType === 'rehoming' ? (adopterPhone || null) : null,
      adopter_notes: serviceType === 'rehoming' ? (adopterNotes || null) : null,
      requested_date: date,
      preferred_time: text(b['preferred_time'], 20) || null,
      notes: text(b['notes'], 2000),
      status: 'request_submitted',
      assessment: null,
      handover: null,
      vaccinations: vaccinations.map((v) => ({ vaccine_name: v['vaccine_name'], administered_on: v['administered_on'] ?? null, expires_on: v['expires_on'] ?? null })),
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    const createdChecklist: Array<{ id: string; requirement_id: string | null }> = [];
    for (const r of rules) {
      const checkRef = doc(collection(this.db, 'requests', requestRef.id, 'checklist'));
      batch.set(checkRef, {
        requirement_id: r['id'], name: r['name'], description: r['description'] ?? '', category: r['category'] ?? 'other',
        service_type: r['service_type'] ?? null,
        is_required: r['is_required'] === true, instructions: r['instructions'] ?? '', validity_guidance: r['validity_guidance'] ?? '',
        relocation_type: r['relocation_type'] ?? null, validity_days: r['validity_days'] ?? null,
      });
      createdChecklist.push({ id: checkRef.id, requirement_id: String(r['id']) });
    }
    if (!rules.length && b['include_supporting_doc']) {
      const checkRef = doc(collection(this.db, 'requests', requestRef.id, 'checklist'));
      batch.set(checkRef, {
        requirement_id: '__supporting__',
        name: 'Supporting Document',
        description: 'Owner-uploaded supporting compliance or transfer document',
        category: serviceType === 'rehoming' ? 'rehoming_transfer' : 'veterinary_health',
        service_type: serviceType,
        is_required: false,
        instructions: 'Attach PDF, JPG, or PNG file (max 650 KB).',
        validity_guidance: '',
        relocation_type: type,
        validity_days: null,
      });
      createdChecklist.push({ id: checkRef.id, requirement_id: '__supporting__' });
    }
    if (matchedListingId) {
      batch.update(doc(this.db, 'rehoming_listings', matchedListingId), {
        status: 'closed',
        approved_adopter_name: adopterName || null,
        request_id: requestRef.id,
        updated_at: serverTimestamp(),
      });
    }
    const kindLabel = serviceType === 'rehoming' ? 'Rehoming' : 'Relocation';
    batch.set(doc(collection(this.db, 'requests', requestRef.id, 'history')), {
      old_status: null, new_status: 'request_submitted', actor_user_id: user.id, actor_name: user.name, notes: `${kindLabel} request submitted by pet owner`, created_at: serverTimestamp(),
    });
    this.notify(batch, user.id, `${kindLabel} request submitted`, `Request ${ref} has been submitted.`, 'request', requestRef.id);
    void this.audit('request_created', 'relocation_request', requestRef.id, 'success', { service_type: serviceType }, batch);
    await batch.commit();
    return { id: requestRef.id, reference_no: ref, service_type: serviceType, checklist: createdChecklist };
  }

  // ------------------------------------------------------------------- rehoming board
  /**
   * Auto-creates a tracked rehoming transfer request for any listing owned by `user` where
   * staff approved an adopter while legacy Firestore rules prevented staff from writing /requests directly.
   */
  private async ensureOwnerRehomingRequests(user: Profile) {
    if (user.role !== 'owner') return;
    const snap = await getDocs(query(collection(this.db, 'rehoming_listings'), where('owner_id', '==', user.id)));
    const needsRequest = snap.docs
      .map(norm)
      .filter((l) => l['approved_adopter_name'] && !l['request_id']);
    if (!needsRequest.length) return;

    const allReqs = (await getDocs(collection(this.db, 'requirements'))).docs.map(norm);
    for (const listing of needsRequest) {
      const lid = String(listing['id']);
      let app: Row | null = null;
      try {
        const appsSnap = await getDocs(collection(this.db, 'rehoming_listings', lid, 'applications'));
        app = appsSnap.docs.map(norm).find((a) => a['status'] === 'approved') ?? null;
      } catch {
        app = null;
      }
      const destCity = app?.['city'] || listing['location_city'];
      const destProvince = app?.['province'] || listing['location_province'];
      const adopterPhone = app?.['applicant_phone'] || '';
      const adopterEmail = app?.['applicant_email'] || null;
      const adopterNotes = app?.['home_environment'] || '';

      const handoverDate = new Date();
      handoverDate.setDate(handoverDate.getDate() + 5);
      const dateStr = stamp(handoverDate).slice(0, 10);
      const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
      const ref = `PTH-${today().slice(2).replaceAll('-', '')}-${rand}`;
      const rules = allReqs.filter((r) => this.matches(r, listing['location_province'], destProvince, 'ground', 'rehoming'));
      const vaccinations = (await getDocs(collection(this.db, 'pets', listing['pet_id'], 'vaccinations')).catch(() => null))?.docs.map(norm).slice(0, 30) ?? [];

      const requestRef = doc(collection(this.db, 'requests'));
      const batch = writeBatch(this.db);
      batch.set(requestRef, {
        reference_no: ref,
        service_type: 'rehoming',
        listing_id: lid,
        pet_id: listing['pet_id'],
        pet_name: listing['pet_name'],
        species: listing['species'] ?? 'Dog',
        species_other: listing['species_other'] ?? null,
        breed: listing['breed'] ?? '',
        color: '',
        weight_kg: listing['weight_kg'] ?? null,
        health_notes: listing['health_notes'] ?? '',
        owner_id: user.id,
        owner_name: user.name,
        assigned_staff_id: null,
        assigned_staff_name: null,
        origin_city: listing['location_city'],
        origin_province: listing['location_province'],
        destination_city: destCity,
        destination_province: destProvince,
        relocation_type: 'ground',
        pickup_address: `${listing['location_city']}, ${listing['location_province']}`,
        dropoff_address: `${destCity}, ${destProvince}`,
        emergency_contact_name: listing['approved_adopter_name'],
        emergency_contact_phone: adopterPhone,
        rehoming_reason: listing['rehoming_reason'],
        adopter_name: listing['approved_adopter_name'],
        adopter_email: adopterEmail,
        adopter_phone: adopterPhone || null,
        adopter_notes: adopterNotes || null,
        requested_date: dateStr,
        preferred_time: null,
        notes: `Matched from Rehoming Board listing for ${listing['pet_name']}.`,
        status: 'request_submitted',
        vaccinations: vaccinations.map((v) => ({ vaccine_name: v['vaccine_name'], administered_on: v['administered_on'] ?? null, expires_on: v['expires_on'] ?? null })),
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      for (const r of rules) {
        batch.set(doc(collection(this.db, 'requests', requestRef.id, 'checklist')), {
          requirement_id: r['id'], name: r['name'], description: r['description'] ?? '', category: r['category'] ?? 'other',
          service_type: r['service_type'] ?? null,
          is_required: r['is_required'] === true, instructions: r['instructions'] ?? '', validity_guidance: r['validity_guidance'] ?? '',
          relocation_type: r['relocation_type'] ?? null, validity_days: r['validity_days'] ?? null,
        });
      }
      batch.set(doc(collection(this.db, 'requests', requestRef.id, 'history')), {
        old_status: null, new_status: 'request_submitted', actor_user_id: user.id, actor_name: user.name,
        notes: `Tracked rehoming transfer initialized for approved adopter ${listing['approved_adopter_name']}`, created_at: serverTimestamp(),
      });
      batch.update(doc(this.db, 'rehoming_listings', lid), {
        request_id: requestRef.id,
        updated_at: serverTimestamp(),
      });
      await batch.commit();
    }
  }

  private async listRehoming(user: Profile) {
    if (user.role === 'owner') {
      await this.ensureOwnerRehomingRequests(user).catch(() => undefined);
    }
    const [snap, visibleReqs] = await Promise.all([
      getDocs(collection(this.db, 'rehoming_listings')),
      this.visibleRequests(user).catch(() => [] as Row[]),
    ]);
    const reqMap = new Map<string, Row>(visibleReqs.map((r) => [String(r['id']), r]));
    const listings = snap.docs
      .map(norm)
      .filter((l) => l['request_id'] !== '__removed__')
      .sort(byNewest);
    const linkedRequestIds = new Set<string>();
    const enriched = await Promise.all(
      listings.map(async (listing) => {
        if (listing['request_id']) linkedRequestIds.add(String(listing['request_id']));
        const canSeeAllApps = user.role === 'staff' || user.role === 'admin' || listing['owner_id'] === user.id;
        let applications: Row[] = [];
        try {
          const appCol = collection(this.db, 'rehoming_listings', listing['id'], 'applications');
          const appSnap = canSeeAllApps
            ? await getDocs(appCol)
            : await getDocs(query(appCol, where('applicant_id', '==', user.id)));
          applications = appSnap.docs.map(norm).sort(byNewest);
        } catch {
          applications = [];
        }
        const myApplication = applications.find((a) => a['applicant_id'] === user.id) ?? null;
        const linkedReq =
          (listing['request_id'] ? reqMap.get(String(listing['request_id'])) : null) ??
          visibleReqs.find((r) => r['listing_id'] === listing['id']) ??
          null;
        if (linkedReq?.['id']) linkedRequestIds.add(String(linkedReq['id']));
        return {
          ...listing,
          request_id: listing['request_id'] || linkedReq?.['id'] || null,
          applications,
          my_application: myApplication,
          already_applied: !!myApplication,
          pending_inquiries: applications.filter((a) => a['status'] === 'submitted').length,
          transfer_status: linkedReq?.['status'] ?? null,
          transfer_reference_no: linkedReq?.['reference_no'] ?? null,
          assigned_staff_id: linkedReq?.['assigned_staff_id'] ?? null,
          assigned_staff_name: linkedReq?.['assigned_staff_name'] ?? null,
        };
      }),
    );

    // Also surface direct Pet Rehoming requests filed from the Requests form so Owner, Staff, and Admin see a single unified Rehoming Board.
    const directRehomingCards: Row[] = visibleReqs
      .filter(
        (r) =>
          r['service_type'] === 'rehoming' &&
          r['status'] !== 'cancelled' &&
          !linkedRequestIds.has(String(r['id'])) &&
          (!r['listing_id'] || !listings.some((l) => l['id'] === r['listing_id'])),
      )
      .map((r) => ({
        id: `req-${r['id']}`,
        is_direct_request: true,
        owner_id: r['owner_id'],
        owner_name: r['owner_name'],
        pet_id: r['pet_id'],
        pet_name: r['pet_name'],
        species: r['species'],
        species_other: r['species_other'] ?? null,
        breed: r['breed'] ?? '',
        sex: r['sex'] ?? null,
        weight_kg: r['weight_kg'] ?? null,
        health_notes: r['health_notes'] ?? '',
        photo_data: null,
        vaccinated: Array.isArray(r['vaccinations']) && r['vaccinations'].length > 0,
        spayed_neutered: !!r['spayed_neutered'],
        location_city: r['origin_city'],
        location_province: r['origin_province'],
        rehoming_reason: r['rehoming_reason'] || 'Direct rehoming transfer',
        care_requirements: r['adopter_notes'] || null,
        status: r['status'] === 'completed' ? 'completed' : 'closed',
        approved_adopter_id: null,
        approved_adopter_name: r['adopter_name'] || 'Designated Adopter',
        request_id: r['id'],
        applications: [],
        my_application: null,
        already_applied: false,
        pending_inquiries: 0,
        transfer_status: r['status'],
        transfer_reference_no: r['reference_no'],
        assigned_staff_id: r['assigned_staff_id'] ?? null,
        assigned_staff_name: r['assigned_staff_name'] ?? null,
        created_at: r['created_at'],
      }));

    return { items: [...enriched, ...directRehomingCards].sort(byNewest) };
  }

  private async createRehomingListing(user: Profile, b: Row) {
    this.role(user, 'owner');
    const pet = await this.ownedPet(user, String(b['pet_id'] ?? '')).catch(() => null);
    if (!pet) fail(422, 'Choose one of your registered pets to list for rehoming.');
    const city = text(b['location_city'], 120);
    const province = text(b['location_province'], 120);
    const reason = text(b['rehoming_reason'], 500);
    const care = text(b['care_requirements'], 1000);
    if (!city || !province || !reason) {
      fail(422, 'Enter the city, province, and rehoming reason.');
    }
    const activeListing = (await getDocs(query(collection(this.db, 'rehoming_listings'), where('owner_id', '==', user.id)))).docs
      .map(norm)
      .find((l) => l['pet_id'] === pet['id'] && ['open', 'matched'].includes(String(l['status'])) && l['request_id'] !== '__removed__');
    if (activeListing) fail(409, `${pet['name']} is already listed on the Rehoming Board. Remove that listing first.`);
    const vaccinations = (await getDocs(collection(this.db, 'pets', pet['id'], 'vaccinations'))).docs.map(norm);
    const ref = doc(collection(this.db, 'rehoming_listings'));
    const batch = writeBatch(this.db);
    batch.set(ref, {
      owner_id: user.id,
      owner_name: user.name,
      pet_id: pet['id'],
      pet_name: pet['name'],
      species: pet['species'],
      species_other: pet['species_other'] ?? null,
      breed: pet['breed'] ?? '',
      sex: pet['sex'] ?? null,
      weight_kg: pet['weight_kg'] ?? null,
      health_notes: pet['health_notes'] ?? '',
      photo_data: pet['photo_data'] ?? null,
      vaccinated: vaccinations.length > 0,
      spayed_neutered: !!b['spayed_neutered'],
      location_city: city,
      location_province: province,
      rehoming_reason: reason,
      care_requirements: care || null,
      status: 'open',
      approved_adopter_id: null,
      approved_adopter_name: null,
      request_id: null,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    void this.audit('rehoming_listing_created', 'rehoming_listing', ref.id, 'success', { pet_id: pet['id'] }, batch);
    await batch.commit();
    return { id: ref.id };
  }

  private async removeRehomingListing(user: Profile, lid: string) {
    this.role(user, 'owner');
    const snap = await getDoc(doc(this.db, 'rehoming_listings', lid));
    if (!snap.exists() || snap.data()['request_id'] === '__removed__') fail(404, 'Rehoming listing not found.');
    const listing = norm(snap);
    if (listing['owner_id'] !== user.id) fail(403, 'You can only remove your own rehoming listings.');
    if (!['open', 'closed'].includes(String(listing['status'])) || listing['approved_adopter_id']) {
      fail(409, 'Adopted listings cannot be removed once an adopter has been approved.');
    }
    try {
      const appsSnap = await getDocs(collection(this.db, 'rehoming_listings', lid, 'applications')).catch(() => null);
      const batch = writeBatch(this.db);
      if (appsSnap) {
        for (const appDoc of appsSnap.docs) {
          batch.delete(appDoc.ref);
        }
      }
      batch.delete(doc(this.db, 'rehoming_listings', lid));
      void this.audit('rehoming_listing_removed', 'rehoming_listing', lid, 'success', { pet_id: listing['pet_id'] ?? null }, batch);
      await batch.commit();
      return { ok: true };
    } catch (e: any) {
      const code = String(e?.code ?? '');
      if (code !== 'permission-denied' && code !== 'firestore/permission-denied') throw e;
      // Fallback when live Firestore rules still block hard delete: mark as removed using allowed update fields.
      const fallbackBatch = writeBatch(this.db);
      fallbackBatch.update(doc(this.db, 'rehoming_listings', lid), {
        status: 'closed',
        request_id: '__removed__',
        updated_at: serverTimestamp(),
      });
      void this.audit('rehoming_listing_removed', 'rehoming_listing', lid, 'success', { pet_id: listing['pet_id'] ?? null, mode: 'archived' }, fallbackBatch);
      await fallbackBatch.commit();
      return { ok: true };
    }
  }

  private async applyForRehoming(user: Profile, lid: string, b: Row) {
    this.role(user, 'owner');
    const snap = await getDoc(doc(this.db, 'rehoming_listings', lid));
    if (!snap.exists()) fail(404, 'Rehoming listing not found.');
    const listing = norm(snap);
    if (listing['status'] !== 'open' || listing['request_id'] === '__removed__') fail(409, 'This pet is no longer open for adoption inquiries.');
    if (listing['owner_id'] === user.id) fail(422, 'You cannot apply to adopt your own pet listing.');
    const existingApps = await getDocs(
      query(collection(this.db, 'rehoming_listings', lid, 'applications'), where('applicant_id', '==', user.id)),
    );
    if (!existingApps.empty) fail(409, 'You have already submitted an adoption inquiry for this pet.');
    const phone = text(b['applicant_phone'], 40);
    const city = text(b['city'], 120);
    const province = text(b['province'], 120);
    const home = text(b['home_environment'], 1000);
    if (!phone || !city || !province || !home) {
      fail(422, 'Enter your contact phone, city, province, and home readiness notes.');
    }
    const appRef = doc(collection(this.db, 'rehoming_listings', lid, 'applications'));
    const batch = writeBatch(this.db);
    batch.set(appRef, {
      applicant_id: user.id,
      applicant_name: user.name,
      applicant_email: user.email,
      applicant_phone: phone,
      city,
      province,
      home_environment: home,
      status: 'submitted',
      created_at: serverTimestamp(),
    });
    void this.audit('rehoming_application_submitted', 'rehoming_listing', lid, 'success', {}, batch);
    await batch.commit();
    return { id: appRef.id };
  }

  private async decideRehomingApplication(user: Profile, lid: string, aid: string, b: Row) {
    const decision = String(b['decision'] ?? '');
    if (!['approved', 'declined'].includes(decision)) fail(422, 'Choose approved or declined.');
    const [listingSnap, appSnap, allAppsSnap] = await Promise.all([
      getDoc(doc(this.db, 'rehoming_listings', lid)),
      getDoc(doc(this.db, 'rehoming_listings', lid, 'applications', aid)),
      getDocs(collection(this.db, 'rehoming_listings', lid, 'applications')).catch(() => null),
    ]);
    if (!listingSnap.exists() || !appSnap.exists()) fail(404, 'Rehoming listing or application not found.');
    const listing = norm(listingSnap);
    const app = norm(appSnap);
    if (user.role === 'owner' && listing['owner_id'] !== user.id) fail(403, 'Only the listing owner or staff may review adoption applications.');
    if (user.role === 'admin') fail(403, 'Only the listing owner or relocation staff may approve or decline adoption applications.');
    if (listing['status'] !== 'open') fail(409, 'This listing is already closed to adoption decisions.');

    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'rehoming_listings', lid, 'applications', aid), {
      status: decision,
      reviewed_at: serverTimestamp(),
    });

    let createdRequestId: string | null = null;
    if (decision === 'approved') {
      // Automatically decline any other pending inquiries on this listing since the pet is now being adopted.
      if (allAppsSnap) {
        for (const otherDoc of allAppsSnap.docs) {
          if (otherDoc.id !== aid && otherDoc.data()['status'] === 'submitted') {
            batch.update(otherDoc.ref, { status: 'declined', reviewed_at: serverTimestamp() });
            if (user.role === 'staff') {
              this.notify(
                batch,
                otherDoc.data()['applicant_id'],
                'Adoption listing closed',
                `${listing['pet_name']} has been matched with an adopter and the listing is now closed.`,
                'rehoming',
                lid,
              );
            }
          }
        }
      }

      if (user.role === 'owner') {
        const handoverDate = new Date();
        handoverDate.setDate(handoverDate.getDate() + 5);
        const dateStr = stamp(handoverDate).slice(0, 10);
        const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
        const ref = `PTH-${today().slice(2).replaceAll('-', '')}-${rand}`;
        const rules = (await getDocs(collection(this.db, 'requirements'))).docs
          .map(norm)
          .filter((r) => this.matches(r, listing['location_province'], app['province'], 'ground', 'rehoming'));
        const vaccinations = (await getDocs(collection(this.db, 'pets', listing['pet_id'], 'vaccinations'))).docs.map(norm).slice(0, 30);
        const requestRef = doc(collection(this.db, 'requests'));
        createdRequestId = requestRef.id;
        batch.set(requestRef, {
          reference_no: ref,
          service_type: 'rehoming',
          listing_id: lid,
          pet_id: listing['pet_id'],
          pet_name: listing['pet_name'],
          species: listing['species'] ?? 'Dog',
          species_other: listing['species_other'] ?? null,
          breed: listing['breed'] ?? '',
          color: '',
          weight_kg: listing['weight_kg'] ?? null,
          health_notes: listing['health_notes'] ?? '',
          owner_id: user.id,
          owner_name: user.name,
          assigned_staff_id: null,
          assigned_staff_name: null,
          origin_city: listing['location_city'],
          origin_province: listing['location_province'],
          destination_city: app['city'],
          destination_province: app['province'],
          relocation_type: 'ground',
          pickup_address: `${listing['location_city']}, ${listing['location_province']}`,
          dropoff_address: `${app['city']}, ${app['province']}`,
          emergency_contact_name: app['applicant_name'],
          emergency_contact_phone: app['applicant_phone'],
          rehoming_reason: listing['rehoming_reason'],
          adopter_name: app['applicant_name'],
          adopter_email: app['applicant_email'] ?? null,
          adopter_phone: app['applicant_phone'],
          adopter_notes: app['home_environment'],
          requested_date: dateStr,
          preferred_time: null,
          notes: `Matched from Rehoming Board listing for ${listing['pet_name']}.`,
          status: 'request_submitted',
          vaccinations: vaccinations.map((v) => ({ vaccine_name: v['vaccine_name'], administered_on: v['administered_on'] ?? null, expires_on: v['expires_on'] ?? null })),
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        for (const r of rules) {
          batch.set(doc(collection(this.db, 'requests', requestRef.id, 'checklist')), {
            requirement_id: r['id'], name: r['name'], description: r['description'] ?? '', category: r['category'] ?? 'other',
            service_type: r['service_type'] ?? null,
            is_required: r['is_required'] === true, instructions: r['instructions'] ?? '', validity_guidance: r['validity_guidance'] ?? '',
            relocation_type: r['relocation_type'] ?? null, validity_days: r['validity_days'] ?? null,
          });
        }
        batch.set(doc(collection(this.db, 'requests', requestRef.id, 'history')), {
          old_status: null, new_status: 'request_submitted', actor_user_id: user.id, actor_name: user.name,
          notes: `Adopter ${app['applicant_name']} approved; listing closed automatically and tracked rehoming request created`, created_at: serverTimestamp(),
        });
        this.notify(batch, user.id, 'Rehoming transfer started', `Listing closed automatically. Request ${ref} created for ${listing['pet_name']} to ${app['applicant_name']}.`, 'request', requestRef.id);
      }

      // Automatically close the rehoming listing when being adopted.
      batch.update(doc(this.db, 'rehoming_listings', lid), {
        status: 'closed',
        approved_adopter_id: app['applicant_id'],
        approved_adopter_name: app['applicant_name'],
        request_id: createdRequestId,
        updated_at: serverTimestamp(),
      });
      if (user.role === 'staff') {
        this.notify(batch, listing['owner_id'], 'Adopter approved — listing closed', `${app['applicant_name']} was approved to adopt ${listing['pet_name']}. Your listing has closed automatically.`, 'rehoming', lid);
        this.notify(batch, app['applicant_id'], 'Adoption application approved!', `Your application to adopt ${listing['pet_name']} has been approved!`, 'rehoming', lid);
      }
    } else if (user.role === 'staff') {
      this.notify(batch, app['applicant_id'], 'Adoption application update', `Your application for ${listing['pet_name']} was not selected.`, 'rehoming', lid);
    }

    void this.audit(`rehoming_application_${decision}`, 'rehoming_listing', lid, 'success', { application_id: aid, request_id: createdRequestId, auto_closed: decision === 'approved' }, batch);
    await batch.commit();

    // When staff approves an adopter, also create the tracked rehoming transfer request (gracefully handled if rules are not yet re-published).
    if (decision === 'approved' && user.role === 'staff') {
      try {
        const handoverDate = new Date();
        handoverDate.setDate(handoverDate.getDate() + 5);
        const dateStr = stamp(handoverDate).slice(0, 10);
        const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
        const ref = `PTH-${today().slice(2).replaceAll('-', '')}-${rand}`;
        const rules = (await getDocs(collection(this.db, 'requirements'))).docs
          .map(norm)
          .filter((r) => this.matches(r, listing['location_province'], app['province'], 'ground', 'rehoming'));
        const requestRef = doc(collection(this.db, 'requests'));
        const staffBatch = writeBatch(this.db);
        staffBatch.set(requestRef, {
          reference_no: ref,
          service_type: 'rehoming',
          listing_id: lid,
          pet_id: listing['pet_id'],
          pet_name: listing['pet_name'],
          species: listing['species'] ?? 'Dog',
          species_other: listing['species_other'] ?? null,
          breed: listing['breed'] ?? '',
          color: '',
          weight_kg: listing['weight_kg'] ?? null,
          health_notes: listing['health_notes'] ?? '',
          owner_id: listing['owner_id'],
          owner_name: listing['owner_name'],
          assigned_staff_id: null,
          assigned_staff_name: null,
          origin_city: listing['location_city'],
          origin_province: listing['location_province'],
          destination_city: app['city'],
          destination_province: app['province'],
          relocation_type: 'ground',
          pickup_address: `${listing['location_city']}, ${listing['location_province']}`,
          dropoff_address: `${app['city']}, ${app['province']}`,
          emergency_contact_name: app['applicant_name'],
          emergency_contact_phone: app['applicant_phone'],
          rehoming_reason: listing['rehoming_reason'],
          adopter_name: app['applicant_name'],
          adopter_email: app['applicant_email'] ?? null,
          adopter_phone: app['applicant_phone'],
          adopter_notes: app['home_environment'],
          requested_date: dateStr,
          preferred_time: null,
          notes: `Matched by staff from Rehoming Board listing for ${listing['pet_name']}.`,
          status: 'request_submitted',
          vaccinations: [],
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        for (const r of rules) {
          staffBatch.set(doc(collection(this.db, 'requests', requestRef.id, 'checklist')), {
            requirement_id: r['id'], name: r['name'], description: r['description'] ?? '', category: r['category'] ?? 'other',
            service_type: r['service_type'] ?? null,
            is_required: r['is_required'] === true, instructions: r['instructions'] ?? '', validity_guidance: r['validity_guidance'] ?? '',
            relocation_type: r['relocation_type'] ?? null, validity_days: r['validity_days'] ?? null,
          });
        }
        staffBatch.set(doc(collection(this.db, 'requests', requestRef.id, 'history')), {
          old_status: null, new_status: 'request_submitted', actor_user_id: user.id, actor_name: user.name,
          notes: `Adopter ${app['applicant_name']} approved by staff; listing closed automatically and tracked rehoming transfer started`, created_at: serverTimestamp(),
        });
        staffBatch.update(doc(this.db, 'rehoming_listings', lid), {
          request_id: requestRef.id,
          updated_at: serverTimestamp(),
        });
        this.notify(staffBatch, listing['owner_id'], 'Rehoming transfer request created', `Tracked request ${ref} is ready for ${listing['pet_name']} to ${app['applicant_name']}.`, 'request', requestRef.id);
        await staffBatch.commit();
        createdRequestId = requestRef.id;
      } catch {
        /* Primary adoption approval and automatic listing closure already succeeded */
      }
    }

    return { ok: true, request_id: createdRequestId, auto_closed: decision === 'approved' };
  }

  private async requestDocs(requestId: string): Promise<Row[]> {
    return (await getDocs(collection(this.db, 'requests', requestId, 'documents'))).docs.map((d) => ({ ...norm(d), request_id: requestId, id: `${requestId}:${d.id}` })).sort(byNewest);
  }

  private async requestDetail(user: Profile, id: string) {
    const request = await this.ownedRequest(user, id);
    const [checklistSnap, historySnap, docs] = await Promise.all([
      getDocs(collection(this.db, 'requests', id, 'checklist')),
      getDocs(collection(this.db, 'requests', id, 'history')),
      this.requestDocs(id),
    ]);
    const checklist = checklistSnap.docs.map((d) => {
      const item = norm(d);
      const latest = docs.find((x) => x['requirement_snapshot_id'] === d.id);
      return { ...item, request_id: id, document_status: latest?.['review_status'] ?? null, document_valid_until: latest?.['valid_until'] ?? null };
    });
    const history = historySnap.docs.map(norm).sort((a, c) => String(a['created_at']).localeCompare(String(c['created_at'])));
    const document_history = docs.map((d) => ({ ...d, review_feedback: d['review_feedback'] ?? null }));
    return { request, checklist, history, document_history, vaccinations: request['vaccinations'] ?? [] };
  }

  private async assign(user: Profile, id: string, b: Row) {
    this.role(user, 'admin');
    const request = await this.ownedRequest(user, id);
    const staffId = b['staff_id'] ? String(b['staff_id']) : null;
    let staffName: string | null = null;
    if (staffId) {
      const s = await getDoc(doc(this.db, 'users', staffId));
      if (!s.exists() || s.data()['role'] !== 'staff' || s.data()['active'] !== true) fail(422, 'Choose an active relocation staff account.');
      staffName = s.data()!['name'];
    }
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'requests', id), { assigned_staff_id: staffId, assigned_staff_name: staffName, updated_at: serverTimestamp() });
    void this.audit('request_assigned', 'relocation_request', id, 'success', { staff_id: staffId }, batch);
    this.notify(batch, staffId, 'Relocation request assigned', `Request ${request['reference_no']} was assigned to you.`, 'request', id);
    await batch.commit();
    return { ok: true };
  }

  private async cancel(user: Profile, id: string) {
    this.role(user, 'owner');
    const request = await this.ownedRequest(user, id);
    if (!['request_submitted', 'request_confirmed'].includes(request['status'])) fail(409, 'This request can no longer be cancelled from the owner account.');
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'requests', id), { status: 'cancelled', updated_at: serverTimestamp() });
    batch.set(doc(collection(this.db, 'requests', id, 'history')), {
      old_status: request['status'], new_status: 'cancelled', actor_user_id: user.id, actor_name: user.name, notes: 'Cancelled by pet owner', created_at: serverTimestamp(),
    });
    void this.audit('request_cancelled', 'relocation_request', id, 'success', {}, batch);
    await batch.commit();
    return { ok: true };
  }

  private async allRequiredVerified(requestId: string): Promise<boolean> {
    const [checklist, docs] = await Promise.all([getDocs(collection(this.db, 'requests', requestId, 'checklist')), this.requestDocs(requestId)]);
    return checklist.docs
      .filter((c) => c.data()['is_required'] === true)
      .every((c) => docs.find((d) => d['requirement_snapshot_id'] === c.id)?.['review_status'] === 'verified');
  }

  private async changeStatus(user: Profile, id: string, b: Row) {
    this.role(user, 'staff', 'admin');
    const row = await this.ownedRequest(user, id);
    const next = String(b['status'] ?? '');
    if (!canTransition(row['status'], next)) fail(422, 'That status transition is not allowed.');
    if (next === 'documents_verified' && !(await this.allRequiredVerified(id))) fail(409, 'Required checklist items must be submitted and verified first.');
    const delayReason = text(b['delay_reason'], 120);
    const photoData = typeof b['photo_data'] === 'string' && b['photo_data'].startsWith('data:image/jpeg;base64,') && b['photo_data'].length <= 60000
      ? b['photo_data']
      : null;
    const reqUpdate: Row = { status: next, updated_at: serverTimestamp() };
    if (b['assessment'] && typeof b['assessment'] === 'object') {
      reqUpdate['assessment'] = {
        pet_eligible: !!b['assessment']['pet_eligible'],
        route_feasible: !!b['assessment']['route_feasible'],
        crate_suitable: !!b['assessment']['crate_suitable'],
        docs_achievable: !!b['assessment']['docs_achievable'],
        estimated_quote_note: text(b['assessment']['estimated_quote_note'], 300) || null,
        assessed_by: user.name,
        assessed_at: stamp(new Date()),
      };
    }
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'requests', id), reqUpdate);
    if (row['listing_id'] && ['released', 'completed'].includes(next)) {
      batch.update(doc(this.db, 'rehoming_listings', String(row['listing_id'])), {
        status: next === 'completed' ? 'completed' : 'closed',
        updated_at: serverTimestamp(),
      });
    }
    batch.set(doc(collection(this.db, 'requests', id, 'history')), {
      old_status: row['status'],
      new_status: next,
      actor_user_id: user.id,
      actor_name: user.name,
      notes: text(b['notes'], 500),
      delay_reason: delayReason && delayReason !== 'None' ? delayReason : null,
      photo_data: photoData,
      created_at: serverTimestamp(),
    });
    const delaySuffix = delayReason && delayReason !== 'None' ? ` (${delayReason})` : '';
    this.notify(batch, row['owner_id'], 'Relocation & rehoming update', `${row['reference_no']} is now ${next.replaceAll('_', ' ')}${delaySuffix}.`, 'request', id);
    void this.audit('status_changed', 'relocation_request', id, 'success', { from: row['status'], to: next, delay_reason: delayReason || null }, batch);
    await batch.commit();
    return { ok: true };
  }

  /** Digital Proof of Delivery / Handover Confirmation (Staff only). */
  private async recordHandover(user: Profile, id: string, b: Row) {
    this.role(user, 'staff');
    const row = await this.ownedRequest(user, id);
    const recipientName = text(b['recipient_name'], 120);
    const idType = text(b['id_type'], 60);
    const idReference = text(b['id_reference'], 40);
    const petCondition = text(b['pet_condition'], 120) || 'Healthy & alert';
    const notes = text(b['notes'], 500);
    if (!recipientName || !b['id_verified']) {
      fail(422, 'Enter the receiving person’s name and confirm that their valid ID was checked.');
    }
    const photoData = typeof b['photo_data'] === 'string' && b['photo_data'].startsWith('data:image/jpeg;base64,') && b['photo_data'].length <= 60000
      ? b['photo_data']
      : null;
    const handoverRecord = {
      recipient_name: recipientName,
      id_verified: true,
      id_type: idType || 'Government-issued ID',
      id_reference: idReference || null,
      pet_condition: petCondition,
      notes: notes || null,
      photo_data: photoData,
      recorded_by: user.name,
      recorded_at: stamp(new Date()),
    };
    const nextStatus =
      row['status'] === 'released'
        ? 'completed'
        : row['status'] === 'arrived'
          ? 'released'
          : row['status'];
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'requests', id), {
      handover: handoverRecord,
      status: nextStatus,
      updated_at: serverTimestamp(),
    });
    if (row['listing_id'] && ['released', 'completed'].includes(nextStatus)) {
      batch.update(doc(this.db, 'rehoming_listings', String(row['listing_id'])), {
        status: nextStatus === 'completed' ? 'completed' : 'closed',
        updated_at: serverTimestamp(),
      });
    }
    batch.set(doc(collection(this.db, 'requests', id, 'history')), {
      old_status: row['status'],
      new_status: nextStatus,
      actor_user_id: user.id,
      actor_name: user.name,
      notes: `Proof of handover recorded — received by ${recipientName} (${petCondition})${notes ? ' · ' + notes : ''}`,
      photo_data: photoData,
      created_at: serverTimestamp(),
    });
    this.notify(
      batch,
      row['owner_id'],
      'Safe handover confirmed',
      `${row['pet_name']} (${row['reference_no']}) was safely handed over to ${recipientName}. Condition: ${petCondition}.`,
      'request',
      id,
    );
    void this.audit('handover_confirmed', 'relocation_request', id, 'success', { recipient_name: recipientName, next_status: nextStatus }, batch);
    await batch.commit();
    return { ok: true, status: nextStatus, handover: handoverRecord };
  }

  // --------------------------------------------------------------------------- documents
  private async upload(user: Profile, requestId: string, form?: FormData) {
    this.role(user, 'owner');
    const request = await this.ownedRequest(user, requestId);
    const snapshotId = String(form?.get('requirement_id') ?? '');
    const found = await getDoc(doc(this.db, 'requests', requestId, 'checklist', snapshotId)).catch(() => null);
    if (!found || !found.exists()) return fail(422, 'Choose an item on this request checklist.');
    const snapshot = found;
    const docs = await this.requestDocs(requestId);
    const last = docs.find((d) => d['requirement_snapshot_id'] === snapshotId);
    if (last?.['review_status'] === 'verified') fail(409, 'This checklist item is already verified. Contact relocation staff if a replacement is needed.');
    if (last?.['review_status'] === 'pending') fail(409, 'This document is already waiting for review.');
    const file = form?.get('file');
    if (!(file instanceof File) || file.size < 1 || file.size > MAX_DOCUMENT_BYTES) {
      fail(422, `Choose a document under ${Math.floor(MAX_DOCUMENT_BYTES / 1024)} KB. Large scans can be compressed or saved as a smaller JPG.`);
    }
    const bytes = new Uint8Array(await (file as File).arrayBuffer());
    const mime = sniffMime(bytes);
    if (!mime || !DOCUMENT_TYPES[mime]) fail(422, 'Allowed document types are PDF, JPG, and PNG.');
    let validUntil = text(form?.get('valid_until'), 10);
    if (validUntil !== '' && !isDate(validUntil)) fail(422, 'Enter a valid document expiration date.');
    const days = snapshot.data()!['validity_days'];
    if (validUntil === '' && days) {
      const d = new Date();
      d.setDate(d.getDate() + Number(days));
      validUntil = stamp(d).slice(0, 10);
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const docRef = doc(collection(this.db, 'requests', requestId, 'documents'));
    const batch = writeBatch(this.db);
    batch.set(docRef, {
      owner_id: user.id,
      owner_name: user.name,
      reference_no: request['reference_no'],
      requirement_snapshot_id: snapshotId,
      requirement_name: snapshot.data()!['name'],
      original_name: (file as File).name.replace(/[^\w. -]/g, '_').slice(0, 200),
      mime_type: mime,
      size_bytes: bytes.length,
      valid_until: validUntil || null,
      review_status: 'pending',
      feedback: null,
      created_at: serverTimestamp(),
    });
    batch.set(doc(this.db, 'requests', requestId, 'files', docRef.id), { owner_id: user.id, mime_type: mime, data: btoa(binary) });
    if (['request_submitted', 'request_confirmed', 'documents_pending', 'corrections_required'].includes(request['status'])) {
      batch.update(doc(this.db, 'requests', requestId), { status: 'documents_under_review', updated_at: serverTimestamp() });
      batch.set(doc(collection(this.db, 'requests', requestId, 'history')), {
        old_status: request['status'],
        new_status: 'documents_under_review',
        actor_user_id: user.id,
        actor_name: user.name,
        notes: request['status'] === 'corrections_required' ? 'Corrected document resubmitted' : 'Document uploaded for staff review',
        created_at: serverTimestamp(),
      });
    }
    this.notify(batch, user.id, 'Document submitted', 'Your document is waiting for staff review.', 'request', requestId);
    void this.audit('document_uploaded', 'document', docRef.id, 'success', { mime_type: mime, size_bytes: bytes.length }, batch);
    await batch.commit();
    return { id: docRef.id };
  }

  /** Owners can withdraw unverified documents; staff can delete submitted documents on visible requests. */
  private async removeDocument(user: Profile, composite: string) {
    this.role(user, 'owner', 'staff');
    const [requestId, docId] = this.split(composite);
    await this.ownedRequest(user, requestId);
    const ref = doc(this.db, 'requests', requestId, 'documents', docId);
    const snap = await getDoc(ref).catch(() => null);
    if (!snap || !snap.exists()) return fail(404, 'Document not found.');
    if (user.role === 'owner') {
      if (snap.data()['owner_id'] !== user.id) return fail(404, 'Document not found.');
      if (snap.data()['review_status'] === 'verified') {
        fail(409, 'This document is already verified. Contact relocation staff if a replacement is needed.');
      }
    }
    const batch = writeBatch(this.db);
    batch.delete(ref);
    batch.delete(doc(this.db, 'requests', requestId, 'files', docId));
    void this.audit('document_removed', 'document', docId, 'success', { deleted_by_role: user.role }, batch);
    try {
      await batch.commit();
    } catch (e: any) {
      const code = String(e?.code ?? '');
      if (code === 'permission-denied' || code === 'firestore/permission-denied') {
        fail(
          403,
          'Firestore rules in Firebase Console need to be re-published to delete this document (open Firebase Console → Firestore Database → Rules → paste firestore.rules → Publish).',
        );
      }
      throw e;
    }
    return { ok: true };
  }

  private async listDocuments(user: Profile) {
    const requests = await this.visibleRequests(user);
    const all = (
      await Promise.all(
        requests.map(async (r) =>
          (await this.requestDocs(r['id'])).map((d) => ({
            ...d,
            pet_name: r['pet_name'] ?? null,
            species: r['species'] ?? null,
            species_other: r['species_other'] ?? null,
            breed: r['breed'] ?? null,
            sex: r['sex'] ?? null,
            color: r['color'] ?? null,
            weight_kg: r['weight_kg'] ?? null,
            requested_date: r['requested_date'] ?? null,
            service_type: r['service_type'] ?? 'relocation',
            origin_province: r['origin_province'] ?? null,
            destination_province: r['destination_province'] ?? null,
          })),
        ),
      )
    ).flat();
    return { items: all.sort(byNewest) };
  }

  private split(composite: string): [string, string] {
    const [requestId, docId] = composite.split(':');
    if (!requestId || !docId) fail(404, 'Document not found.');
    return [requestId, docId];
  }

  private async review(user: Profile, composite: string, b: Row) {
    this.role(user, 'staff');
    const [requestId, docId] = this.split(composite);
    const decision = String(b['decision'] ?? '');
    const feedback = text(b['feedback'], 2000);
    if (!['verified', 'corrections'].includes(decision) || (decision === 'corrections' && feedback === '')) fail(422, 'Choose a review result and provide correction details when needed.');
    const request = await this.ownedRequest(user, requestId);
    const snap = await getDoc(doc(this.db, 'requests', requestId, 'documents', docId));
    if (!snap.exists()) fail(404, 'Document not found.');
    if (snap.data()!['review_status'] === 'verified') fail(409, 'This document is already verified.');
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'requests', requestId, 'documents', docId), {
      review_status: decision, feedback: feedback || null, review_feedback: feedback || null, decision,
      reviewer_id: user.id, reviewer_name: user.name, reviewed_at: serverTimestamp(),
    });
    let newStatus: string | null = null;
    if (decision === 'corrections' && request['status'] === 'documents_under_review') newStatus = 'corrections_required';
    if (decision === 'verified' && ['request_submitted', 'request_confirmed', 'documents_pending'].includes(request['status'])) {
      newStatus = 'documents_under_review';
    }
    if (decision === 'verified' && request['status'] === 'documents_under_review') {
      const docs = await this.requestDocs(requestId);
      const checklist = (await getDocs(collection(this.db, 'requests', requestId, 'checklist'))).docs;
      const verified = (cid: string) => (cid === snap.data()!['requirement_snapshot_id'] ? true : docs.find((d) => d['requirement_snapshot_id'] === cid)?.['review_status'] === 'verified');
      if (checklist.filter((c) => c.data()['is_required'] === true).every((c) => verified(c.id))) newStatus = 'documents_verified';
    }
    if (newStatus) {
      batch.update(doc(this.db, 'requests', requestId), { status: newStatus, updated_at: serverTimestamp() });
      batch.set(doc(collection(this.db, 'requests', requestId, 'history')), {
        old_status: request['status'], new_status: newStatus, actor_user_id: user.id, actor_name: user.name,
        notes: decision === 'corrections'
          ? 'Document correction requested'
          : newStatus === 'documents_verified'
            ? 'All required documents are verified'
            : 'Document review started by staff',
        created_at: serverTimestamp(),
      });
      this.notify(batch, request['owner_id'], 'Relocation status updated', `Request ${request['reference_no']} is now ${newStatus.replaceAll('_', ' ')}.`, 'request', requestId);
    }
    this.notify(batch, request['owner_id'], 'Document review update', decision === 'verified' ? 'A submitted document has been verified.' : `A document needs corrections: ${feedback}`, 'request', requestId);
    void this.audit('document_' + decision, 'document', docId, 'success', {}, batch);
    await batch.commit();
    return { ok: true, request_status: newStatus ?? request['status'] };
  }

  /** Reads the stored file as a temporary Blob URL for inline preview in the review modal. */
  async getDocumentPreview(composite: string): Promise<{ url: string; mime_type: string; original_name: string }> {
    this.init();
    const user = this.need();
    const [requestId, docId] = this.split(composite);
    await this.ownedRequest(user, requestId);
    const [meta, file] = await Promise.all([
      getDoc(doc(this.db, 'requests', requestId, 'documents', docId)),
      getDoc(doc(this.db, 'requests', requestId, 'files', docId)),
    ]);
    if (!meta.exists() || !file.exists()) fail(404, 'Document not found.');
    const raw = atob(file.data()!['data']);
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const mime_type = String(meta.data()!['mime_type']);
    const original_name = String(meta.data()!['original_name']);
    const url = URL.createObjectURL(new Blob([bytes], { type: mime_type }));
    await this.audit('document_previewed', 'document', docId);
    return { url, mime_type, original_name };
  }

  /** Called by the screens: reads the stored file, saves it through the browser and records the download. */
  async downloadDocument(composite: string): Promise<void> {
    this.init();
    const user = this.need();
    const [requestId, docId] = this.split(composite);
    await this.ownedRequest(user, requestId);
    const [meta, file] = await Promise.all([
      getDoc(doc(this.db, 'requests', requestId, 'documents', docId)),
      getDoc(doc(this.db, 'requests', requestId, 'files', docId)),
    ]);
    if (!meta.exists() || !file.exists()) fail(404, 'Document not found.');
    const raw = atob(file.data()!['data']);
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: meta.data()!['mime_type'] }));
    const link = document.createElement('a');
    link.href = url;
    link.download = meta.data()!['original_name'];
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    await this.audit('document_downloaded', 'document', docId);
  }

  // ------------------------------------------------------------------------ requirements
  private async saveRequirement(user: Profile, id: string | null, b: Row) {
    this.role(user, 'admin');
    const name = text(b['name'], 300);
    const type = String(b['relocation_type'] ?? '');
    const serviceType = String(b['service_type'] ?? '');
    const days = b['validity_days'] === '' || b['validity_days'] === null || b['validity_days'] === undefined ? null : Number(b['validity_days']);
    const category = String(b['category'] ?? 'other');
    if (
      !name ||
      name.length > 180 ||
      !['veterinary_health', 'vaccination', 'lgu_permit', 'transport', 'rehoming_transfer', 'other'].includes(category) ||
      (type !== '' && !['ground', 'air', 'sea', 'other'].includes(type)) ||
      (serviceType !== '' && !['relocation', 'rehoming'].includes(serviceType)) ||
      (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650))
    ) {
      fail(422, 'Enter a valid requirement name, category, service scope, transport type, and validity period.');
    }
    const data = {
      name, description: text(b['description'], 2000), category,
      service_type: serviceType || null,
      origin_province: text(b['origin_province'], 120) || null, destination_province: text(b['destination_province'], 120) || null,
      relocation_type: type || null, is_required: !!b['is_required'], instructions: text(b['instructions'], 2000),
      validity_guidance: text(b['validity_guidance'], 500), validity_days: days,
      active: !!b['active'], updated_by: user.id,
    };
    const dupReq = (await getDocs(collection(this.db, 'requirements'))).docs.map(norm).find(
      (r) =>
        r['id'] !== id &&
        norm_(r['name']) === norm_(name) &&
        norm_(r['category']) === norm_(category) &&
        norm_(r['service_type']) === norm_(serviceType) &&
        norm_(r['relocation_type']) === norm_(type) &&
        norm_(r['origin_province']) === norm_(b['origin_province']) &&
        norm_(r['destination_province']) === norm_(b['destination_province']),
    );
    if (dupReq) fail(409, 'A requirement with the same name, category and route already exists. Edit that one instead.');
    const batch = writeBatch(this.db);
    const ref = id ? doc(this.db, 'requirements', id) : doc(collection(this.db, 'requirements'));
    if (id) batch.update(ref, data);
    else batch.set(ref, { ...data, created_at: serverTimestamp() });
    void this.audit(id ? 'requirement_updated' : 'requirement_created', 'route_requirement', ref.id, 'success', {}, batch);
    await batch.commit();
    return id ? { ok: true } : { id: ref.id };
  }

  private async toggleRequirement(user: Profile, id: string, b: Row) {
    this.role(user, 'admin');
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'requirements', id), { active: !!b['active'], updated_by: user.id });
    void this.audit(b['active'] ? 'requirement_activated' : 'requirement_deactivated', 'route_requirement', id, 'success', {}, batch);
    await batch.commit();
    return { ok: true };
  }

  // -------------------------------------------------------------------------- schedules
  private async listSchedules(user: Profile): Promise<Row[]> {
    const requests = await this.visibleRequests(user);
    const lists = await Promise.all(
      requests.map(async (r) =>
        (await getDocs(collection(this.db, 'requests', r['id'], 'schedules'))).docs.map((d) => ({
          ...norm(d), id: `${r['id']}:${d.id}`, request_id: r['id'], reference_no: r['reference_no'], pet_name: r['pet_name'], owner_id: r['owner_id'],
        })),
      ),
    );
    return lists.flat();
  }

  private parsePickup(value: string): Date {
    const d = new Date(String(value).replace(' ', 'T'));
    return Number.isNaN(d.getTime()) ? fail(422, 'Enter a valid pickup date and time.') : d;
  }

  private async createSchedule(user: Profile, b: Row) {
    this.role(user, 'staff');
    const requestId = String(b['request_id'] ?? '');
    const r = await this.ownedRequest(user, requestId);
    if (!['documents_verified', 'pickup_scheduled'].includes(r['status'])) fail(409, 'Documents must be verified before a pickup can be scheduled.');
    if (!(await this.allRequiredVerified(requestId))) fail(409, 'Required checklist documents must be verified before scheduling.');
    const pickup = this.parsePickup(b['pickup_at']);
    const pl = text(b['pickup_location'], 250), dl = text(b['dropoff_location'], 250);
    if (pickup.getTime() < Date.now() || !pl || !dl) fail(422, 'Enter a valid future pickup date and both pickup and drop-off locations.');
    const data = {
      pickup_at: stamp(pickup), pickup_location: pl, dropoff_location: dl,
      assigned_staff_id: user.role === 'staff' ? user.id : (r['assigned_staff_id'] ?? null),
      status: 'scheduled', instructions: text(b['instructions'], 1000),
    };
    const activeSched = (await getDocs(collection(this.db, 'requests', requestId, 'schedules'))).docs.map(norm).find((x) => ['scheduled', 'changed'].includes(String(x['status'])));
    if (activeSched) fail(409, `${r['reference_no']} already has an active pickup schedule. Edit that schedule instead of creating another.`);
    const ref = doc(collection(this.db, 'requests', requestId, 'schedules'));
    const batch = writeBatch(this.db);
    batch.set(ref, { ...data, created_at: serverTimestamp(), history: [{ action: 'created', actor_name: user.name, created_at: stamp(new Date()), old_data: null, new_data: data }] });
    if (r['status'] === 'documents_verified') {
      batch.update(doc(this.db, 'requests', requestId), { status: 'pickup_scheduled', updated_at: serverTimestamp() });
      batch.set(doc(collection(this.db, 'requests', requestId, 'history')), {
        old_status: 'documents_verified', new_status: 'pickup_scheduled', actor_user_id: user.id, actor_name: user.name, notes: 'Pickup schedule created', created_at: serverTimestamp(),
      });
    }
    this.notify(batch, r['owner_id'], 'Pickup schedule arranged', `A pickup schedule has been arranged for ${r['reference_no']}.`, 'request', requestId);
    void this.audit('schedule_created', 'pickup_schedule', ref.id, 'success', {}, batch);
    await batch.commit();
    return { id: `${requestId}:${ref.id}` };
  }

  private async loadSchedule(user: Profile, composite: string) {
    const [requestId, sid] = this.split(composite);
    const request = await this.ownedRequest(user, requestId);
    const snap = await getDoc(doc(this.db, 'requests', requestId, 'schedules', sid));
    if (!snap.exists()) return fail(404, 'Schedule not found.');
    return { request, requestId, sid, row: { ...norm(snap), id: composite, request_id: requestId, reference_no: request['reference_no'], pet_name: request['pet_name'], owner_id: request['owner_id'] } };
  }

  private async scheduleDetail(user: Profile, composite: string) {
    const { row } = await this.loadSchedule(user, composite);
    const history = ((row['history'] as Row[]) ?? []).map((h) => ({ ...h, new_data: h['new_data'] ?? {} }));
    const { history: _ignored, ...schedule } = row;
    return { schedule, history };
  }

  private async updateSchedule(user: Profile, composite: string, b: Row) {
    this.role(user, 'staff');
    const { request, requestId, sid, row } = await this.loadSchedule(user, composite);
    const pickup = this.parsePickup(b['pickup_at'] ?? row['pickup_at']);
    const status = String(b['status'] ?? row['status']);
    if (!['scheduled', 'changed', 'completed', 'cancelled'].includes(status)) fail(422, 'Invalid schedule status.');
    if (['scheduled', 'changed'].includes(status) && pickup.getTime() < Date.now()) fail(422, 'Scheduled pickups must be in the future.');
    const pick = (o: Row) => ({ pickup_at: o['pickup_at'], pickup_location: o['pickup_location'], dropoff_location: o['dropoff_location'], instructions: o['instructions'] ?? '', status: o['status'], assigned_staff_id: o['assigned_staff_id'] ?? null });
    const next = { ...pick(row), pickup_at: stamp(pickup), pickup_location: text(b['pickup_location'] ?? row['pickup_location'], 250), dropoff_location: text(b['dropoff_location'] ?? row['dropoff_location'], 250), instructions: text(b['instructions'] ?? row['instructions'], 1000), status };
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, 'requests', requestId, 'schedules', sid), {
      ...next, history: [...((row['history'] as Row[]) ?? []), { action: 'updated', actor_name: user.name, created_at: stamp(new Date()), old_data: pick(row), new_data: next }],
    });
    this.notify(batch, request['owner_id'], 'Pickup schedule changed', `The pickup schedule for ${request['reference_no']} was updated.`, 'request', requestId);
    void this.audit('schedule_updated', 'pickup_schedule', sid, 'success', {}, batch);
    await batch.commit();
    return { ok: true };
  }

  // --------------------------------------------------------------------------- dashboard
  private async dashboard(user: Profile) {
    const requests = await this.visibleRequests(user);
    const docs = (await Promise.all(requests.map((r) => this.requestDocs(r['id'])))).flat();
    const schedules = await this.listSchedules(user);
    const now = stamp(new Date());
    const s: Row = {};
    const upcoming = schedules.filter((x) => String(x['pickup_at']) >= now && ['scheduled', 'changed'].includes(x['status'])).length;
    const count = (list: string[]) => requests.filter((r) => list.includes(r['status'])).length;
    const unreadSnap = await getDocs(query(collection(this.db, 'notifications'), where('user_id', '==', user.id)));
    s['unread_notifications'] = unreadSnap.docs.filter((d) => !d.data()['read_at']).length;
    const listingsSnap = await getDocs(collection(this.db, 'rehoming_listings')).catch(() => null);
    const openListings = listingsSnap
      ? listingsSnap.docs.filter((d) => d.data()['status'] === 'open' && d.data()['request_id'] !== '__removed__').length
      : 0;
    s['open_rehoming'] = openListings;
    s['rehoming_requests'] = requests.filter((r) => r['service_type'] === 'rehoming').length;
    if (user.role === 'owner') {
      const pets = await getDocs(query(collection(this.db, 'pets'), where('owner_id', '==', user.id)));
      const soon = new Date(); soon.setDate(soon.getDate() + 30);
      s['pets'] = pets.size;
      s['requests'] = requests.length;
      s['attention'] = count(['corrections_required', 'documents_pending', 'request_submitted']);
      s['documents_pending'] = docs.filter((d) => d['review_status'] === 'pending').length;
      s['documents_corrections'] = docs.filter((d) => d['review_status'] === 'corrections').length;
      s['upcoming_pickups'] = upcoming;
      s['documents_expiring'] = docs.filter((d) => d['valid_until'] && d['valid_until'] >= today() && d['valid_until'] <= stamp(soon).slice(0, 10)).length;
    } else if (user.role === 'staff') {
      s['requests'] = requests.length;
      s['documents_pending'] = docs.filter((d) => d['review_status'] === 'pending').length;
      s['documents_corrections'] = docs.filter((d) => d['review_status'] === 'corrections').length;
      s['ongoing'] = count(ongoing);
      s['delayed'] = requests.filter((r) => !['completed', 'cancelled'].includes(r['status']) && String(r['requested_date']) < today()).length;
      s['completed'] = count(['completed']);
      s['upcoming_pickups'] = upcoming;
    } else {
      s['requests'] = requests.length;
      s['ongoing'] = count(ongoing);
      s['delayed'] = requests.filter((r) => !['completed', 'cancelled'].includes(r['status']) && String(r['requested_date']) < today()).length;
      s['completed'] = count(['completed']);
      const users = (await getDocs(collection(this.db, 'users'))).docs.map((d) => d.data());
      s['active_users'] = users.filter((u) => u['active'] === true).length;
      s['owners'] = users.filter((u) => u['role'] === 'owner' && u['active'] === true).length;
      s['staff'] = users.filter((u) => u['role'] === 'staff' && u['active'] === true).length;
      s['pets'] = (await getDocs(collection(this.db, 'pets'))).size;
    }
    const recent = [...requests].sort((a, c) => String(c['updated_at'] ?? '').localeCompare(String(a['updated_at'] ?? ''))).slice(0, 6);
    return { stats: s, recent };
  }

  // ----------------------------------------------------------------------------- reports
  private async reportRows(q: Record<string, string>): Promise<Row[]> {
    const from = q['from'] ?? '', to = q['to'] ?? '', status = q['status'] ?? '', serviceType = q['service_type'] ?? '';
    for (const d of [from, to]) if (d && !isDate(d)) fail(422, 'Invalid report date filter.');
    if (status && !isValidStatus(status)) fail(422, 'Invalid status filter.');
    if (serviceType && !isValidServiceType(serviceType)) fail(422, 'Invalid service type filter.');
    if (from && to && from > to) fail(422, 'The report start date must be before its end date.');
    const origin = text(q['origin'], 120).toLowerCase(), destination = text(q['destination'], 120).toLowerCase();
    const all = (await getDocs(collection(this.db, 'requests'))).docs.map(norm);
    return all
      .filter((r) => (!from || r['requested_date'] >= from) && (!to || r['requested_date'] <= to) && (!status || r['status'] === status))
      .filter((r) => !serviceType || (r['service_type'] || 'relocation') === serviceType)
      .filter((r) => (!origin || String(r['origin_province']).toLowerCase().includes(origin)) && (!destination || String(r['destination_province']).toLowerCase().includes(destination)))
      .sort(byNewest);
  }

  private async reportStats(user: Profile) {
    this.role(user, 'admin');
    const requests = (await getDocs(collection(this.db, 'requests'))).docs.map(norm);
    const docs = (await Promise.all(requests.map((r) => this.requestDocs(r['id'])))).flat();
    const tally = (items: Row[], key: string, label: string) => {
      const map = new Map<string, number>();
      for (const i of items) map.set(i[key], (map.get(i[key]) ?? 0) + 1);
      return [...map].map(([k, total]) => ({ [label]: k, total }));
    };
    const first = new Date(); first.setMonth(first.getMonth() - 11); first.setDate(1);
    const cutoff = stamp(first).slice(0, 7);
    const monthly = tally(requests.filter((r) => String(r['created_at']).slice(0, 7) >= cutoff).map((r) => ({ month: String(r['created_at']).slice(0, 7) })), 'month', 'month').sort((a: Row, c: Row) => a['month'].localeCompare(c['month']));
    return {
      summary: {
        requests: requests.length,
        relocations: requests.filter((r) => (r['service_type'] || 'relocation') === 'relocation').length,
        rehomings: requests.filter((r) => r['service_type'] === 'rehoming').length,
        completed: requests.filter((r) => r['status'] === 'completed').length,
        ongoing: requests.filter((r) => ongoing.includes(r['status'])).length,
        delayed: requests.filter((r) => !['completed', 'cancelled'].includes(r['status']) && String(r['requested_date']) < today()).length,
        cancelled: requests.filter((r) => r['status'] === 'cancelled').length,
      },
      statuses: tally(requests, 'status', 'status'),
      monthly,
      documents: tally(docs, 'review_status', 'review_status'),
    };
  }

  /** Builds the CSV in the browser and saves it; admins only. */
  async exportReportCsv(filters: Record<string, string>): Promise<void> {
    this.init();
    const user = this.need();
    this.role(user, 'admin');
    const rows = await this.reportRows(filters);
    const lines = [['Reference', 'Service Type', 'Pet', 'Owner', 'Adopter / Recipient', 'Origin', 'Destination', 'Requested date', 'Status']].concat(
      rows.map((r) => [
        r['reference_no'],
        r['service_type'] === 'rehoming' ? 'Rehoming' : 'Relocation',
        r['pet_name'],
        r['owner_name'],
        r['adopter_name'] || 'Same Owner',
        `${r['origin_city']}, ${r['origin_province']}`,
        `${r['destination_city']}, ${r['destination_province']}`,
        r['requested_date'],
        r['status'],
      ]),
    );
    const blob = new Blob([lines.map((l) => l.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pettrack-relocation-rehoming-report.csv';
    link.click();
    URL.revokeObjectURL(url);
    await this.audit('report_exported', 'relocation_report', null, 'success', { filters });
  }
}