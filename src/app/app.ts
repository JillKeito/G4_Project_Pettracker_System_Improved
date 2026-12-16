import { AfterViewChecked, ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { PetTrackApi } from './api';
import {
  assessPetTravelCompliance,
  ComplianceAlert,
  DELAY_REASONS,
  generateDefaultPassword,
  HANDOVER_CONDITIONS,
  MILESTONE_ORDER,
  TEMPERAMENTS,
} from './rules';

type User = {
  id: string;
  name: string;
  email: string;
  role: string;
  must_change_password?: boolean;
};
type Row = any;

@Component({
  imports: [FormsModule],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App implements OnInit, AfterViewChecked, OnDestroy {
  constructor(
    private readonly changeDetector: ChangeDetectorRef,
    private readonly sanitizer: DomSanitizer,
  ) {}

  private readonly api = new PetTrackApi();
  firebaseReady = this.api.configured;

  user: User | null = null;
  csrf = '';
  view = 'overview';
  publicPage = '';
  loading = false;
  mobileNavOpen = false;
  confirmLogout = false;
  loggingOut = false;

  // Password visibility toggles
  showLoginPass = false;
  showSignupPass = false;
  showAccountPass = false;
  showCurrentPass = false;
  showNewPass = false;

  // Filters
  search = '';
  docFilter: 'all' | 'pending' | 'corrections' | 'verified' = 'all';
  requestStatusFilter = '';
  requestServiceFilter = '';
  rehomingFilter: 'all' | 'open' | 'matched' | 'closed' = 'all';

  applyModal: {
    listing: Row;
    applicant_phone: string;
    city: string;
    province: string;
    home_environment: string;
    submitting: boolean;
  } | null = null;

  // In-app modals (replaces window.prompt / window.confirm)
  reviewModal: {
    doc: Row;
    previewUrl: string;
    safeUrl: SafeResourceUrl | null;
    mimeType: string;
    loadingPreview: boolean;
    previewError: string;
    feedback: string;
    submitting: boolean;
  } | null = null;

  statusModal: {
    row: Row;
    nextStatus: string;
    notes: string;
    delay_reason: string;
    photo_data: string | null;
    pet_eligible: boolean;
    route_feasible: boolean;
    crate_suitable: boolean;
    docs_achievable: boolean;
    estimated_quote_note: string;
    submitting: boolean;
  } | null = null;

  handoverModal: {
    request: Row;
    recipient_name: string;
    id_verified: boolean;
    id_type: string;
    id_reference: string;
    pet_condition: string;
    notes: string;
    photo_data: string | null;
    submitting: boolean;
  } | null = null;

  cancelModal: {
    row: Row;
    submitting: boolean;
  } | null = null;

  editAccountModal: {
    id: string;
    name: string;
    email: string;
    role: string;
    submitting: boolean;
  } | null = null;

  resetPasswordModal: {
    row: Row;
    submitting: boolean;
  } | null = null;

  createdAccountModal: {
    name: string;
    email: string;
    role: string;
    default_password: string;
    email_sent: boolean;
    email_error: string | null;
    copied: boolean;
  } | null = null;

  editScheduleModal: {
    id: string;
    reference_no: string;
    status: string;
    pickup_at: string;
    pickup_location: string;
    dropoff_location: string;
    instructions: string;
    submitting: boolean;
  } | null = null;

  private errorValue = '';
  private noticeValue = '';
  get error() {
    return this.errorValue;
  }
  set error(value: string) {
    this.errorValue = value;
    this.changeDetector.markForCheck();
  }
  get notice() {
    return this.noticeValue;
  }
  set notice(value: string) {
    this.noticeValue = value;
    this.changeDetector.markForCheck();
  }

  data: Row[] = [];
  pets: Row[] = [];
  staffList: Row[] = [];
  requestChoices: Row[] = [];
  stats: any = {};
  reportStats: any = null;
  systemInfo: any = null;
  reportRows: Row[] = [];
  reportFilters: Row = { from: '', to: '', status: '', service_type: '', origin: '', destination: '' };
  private chartStatus: any = null;
  private chartMonthly: any = null;
  private chartKey = '';

  private requestDetailsValue: Row | null = null;
  private petDetailValue: Row | null = null;
  private scheduleDetailsValue: Row | null = null;
  get requestDetails() {
    return this.requestDetailsValue;
  }
  set requestDetails(value: Row | null) {
    this.requestDetailsValue = value;
    this.changeDetector.markForCheck();
  }
  get petDetail() {
    return this.petDetailValue;
  }
  set petDetail(value: Row | null) {
    this.petDetailValue = value;
    this.changeDetector.markForCheck();
  }
  get scheduleDetails() {
    return this.scheduleDetailsValue;
  }
  set scheduleDetails(value: Row | null) {
    this.scheduleDetailsValue = value;
    this.changeDetector.markForCheck();
  }

  editingPetId: string | null = null;
  vaccinationForm: Row = { vaccine_name: '', administered_on: '', expires_on: '', notes: '' };
  login = { email: '', password: '' };
  authMode: 'signin' | 'signup' | 'reset' | 'verify' | 'reset-confirm' = 'signin';
  resetEmail = '';
  resetSent = false;
  verifyEmail = '';
  verifyNotice = '';
  verifyNeedsPasswordSetup = false;
  resendingVerification = false;
  checkingVerification = false;
  actionResetCode = '';
  actionResetEmail = '';
  actionResetPassword = '';
  actionResetConfirm = '';
  private verifyPollTimer: ReturnType<typeof setInterval> | null = null;
  sendingSelfReset = false;
  passwordChangeEmailSent = false;
  signupEnabled = true;
  signup = { name: '', email: '', password: '', password_confirm: '', website: '' };
  petForm: Row = {
    name: '',
    species: 'Dog',
    species_other: '',
    breed: '',
    sex: '',
    birth_date: '',
    color: '',
    weight_kg: '',
    microchip_no: '',
    spayed_neutered: false,
    is_brachycephalic: false,
    temperament: '',
    prior_air_travel: false,
    health_notes: '',
  };
  requestForm: Row = {
    service_type: 'relocation',
    service_mode: 'door_to_door',
    pet_id: '',
    origin_city: '',
    origin_province: '',
    destination_city: '',
    destination_province: '',
    relocation_type: 'ground',
    owner_travelling: false,
    flexible_date: false,
    preferred_airline: '',
    flight_no: '',
    crate_type: '',
    crate_dimensions_cm: '',
    combined_weight_kg: '',
    pickup_address: '',
    dropoff_address: '',
    receiver_name: '',
    receiver_phone: '',
    receiver_relationship: '',
    emergency_contact_name: '',
    emergency_contact_phone: '',
    rehoming_reason: '',
    adopter_name: '',
    adopter_email: '',
    adopter_phone: '',
    adopter_notes: '',
    requested_date: '',
    preferred_time: '',
    notes: '',
  };
  rehomingForm: Row = {
    pet_id: '',
    location_city: '',
    location_province: '',
    rehoming_reason: '',
    care_requirements: '',
    spayed_neutered: false,
  };
  accountForm: Row = {
    name: '',
    email: '',
    password: generateDefaultPassword('PT'),
    role: 'staff',
    send_email: true,
  };
  passwordForm: Row = { current_password: '', new_password: '' };
  profileForm: Row = { name: '', email: '' };
  requirementForm: Row = {
    name: '',
    description: '',
    category: 'veterinary_health',
    service_type: '',
    origin_province: '',
    destination_province: '',
    relocation_type: '',
    instructions: '',
    validity_guidance: '',
    validity_days: '',
    is_required: false,
    active: true,
  };
  editingRequirementId: string | null = null;
  scheduleForm: Row = {
    request_id: '',
    pickup_at: '',
    pickup_location: '',
    dropoff_location: '',
    instructions: '',
  };

  readonly milestoneSteps = MILESTONE_ORDER;
  readonly delayReasons = DELAY_REASONS;
  readonly handoverConditions = HANDOVER_CONDITIONS;
  readonly temperaments = TEMPERAMENTS;

  complianceAlerts(): ComplianceAlert[] {
    if (!this.requestDetails?.request) return [];
    return assessPetTravelCompliance(
      this.requestDetails.request,
      this.requestDetails.vaccinations ?? [],
      this.requestDetails.document_history ?? [],
    );
  }

  docExpiresBeforeTravel(doc: Row): boolean {
    return !!(doc?.valid_until && doc?.requested_date && String(doc.valid_until) < String(doc.requested_date));
  }

  private async compressImageFile(file: File): Promise<string> {
    if (file.size > 8 * 1024 * 1024) throw new Error('Choose a photo under 8 MB.');
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 420 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.76);
    if (dataUrl.length > 58000) return canvas.toDataURL('image/jpeg', 0.55);
    return dataUrl;
  }

  async ngOnInit() {
    const handledAction = await this.handleIncomingEmailLink();
    if (!handledAction) {
      await this.restoreSession();
    }
  }

  ngOnDestroy() {
    this.stopVerificationWatcher();
  }

  private startVerificationWatcher() {
    this.stopVerificationWatcher();
    if (this.authMode !== 'verify' || this.verifyNeedsPasswordSetup || typeof window === 'undefined') return;
    this.verifyPollTimer = setInterval(() => {
      if (this.authMode === 'verify' && !this.verifyNeedsPasswordSetup && !this.checkingVerification && !this.user) {
        void this.checkEmailVerification(true);
      }
    }, 2500);
  }

  private stopVerificationWatcher() {
    if (this.verifyPollTimer !== null) {
      clearInterval(this.verifyPollTimer);
      this.verifyPollTimer = null;
    }
  }

  @HostListener('window:focus')
  onWindowFocus() {
    if (this.authMode === 'verify' && !this.verifyNeedsPasswordSetup && !this.checkingVerification && !this.user) {
      void this.checkEmailVerification(true);
    }
  }

  @HostListener('document:visibilitychange')
  onVisibilityChange() {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      this.authMode === 'verify' &&
      !this.verifyNeedsPasswordSetup &&
      !this.checkingVerification &&
      !this.user
    ) {
      void this.checkEmailVerification(true);
    }
  }

  /** Handles direct Firebase email links (?mode=verifyEmail|resetPassword&oobCode=...) or continue URLs. */
  private async handleIncomingEmailLink(): Promise<boolean> {
    if (typeof window === 'undefined' || !window.location?.search) return false;
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const oobCode = params.get('oobCode');
    const emailAction = params.get('emailAction');

    if (emailAction) {
      window.history.replaceState({}, '', window.location.pathname);
      if (emailAction === 'passwordReset') {
        this.notice = 'Your PetTrack password has been updated. Sign in below with your new password.';
      }
      return false; // Let restoreSession() check if emailVerified is now true and auto-enter!
    }

    if (!mode || !oobCode) return false;
    window.history.replaceState({}, '', window.location.pathname);
    this.loading = true;
    this.error = '';
    try {
      const result = await this.call('/email/apply-action', 'POST', { mode, oobCode });
      if (mode === 'verifyEmail') {
        if (result.user) {
          const verifiedUser = result.user as User;
          this.user = verifiedUser;
          this.csrf = result.csrf;
          this.profileForm = { name: verifiedUser.name, email: verifiedUser.email };
          this.authMode = 'signin';
          this.notice = `Email verified! Welcome to PetTrack, ${verifiedUser.name.split(' ')[0]}.`;
          await this.loadView();
        } else {
          this.authMode = 'signin';
          this.notice = 'Your PetTrack email is verified! Sign in below to open your workspace.';
        }
        return true;
      }
      if (mode === 'resetPassword') {
        this.actionResetCode = result.oobCode ?? oobCode;
        this.actionResetEmail = result.email ?? '';
        this.actionResetPassword = '';
        this.actionResetConfirm = '';
        this.authMode = 'reset-confirm';
        return true;
      }
    } catch (e: any) {
      this.authMode = 'signin';
      this.error = e.message;
      return true;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
    return false;
  }

  async completeEmailPasswordReset() {
    this.error = '';
    if (this.actionResetPassword !== this.actionResetConfirm) {
      this.error = 'The two passwords do not match.';
      return;
    }
    this.loading = true;
    try {
      const result = await this.call('/email/confirm-password-reset', 'POST', {
        oobCode: this.actionResetCode,
        email: this.actionResetEmail,
        new_password: this.actionResetPassword,
      });
      this.login.email = result.email || this.actionResetEmail;
      this.login.password = '';
      this.actionResetCode = '';
      this.actionResetPassword = '';
      this.actionResetConfirm = '';
      this.authMode = 'signin';
      this.notice = 'Your PetTrack password has been saved! Sign in now with your new password.';
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  ngAfterViewChecked() {
    const Chart = (window as any).Chart;
    if (this.view !== 'reports' || !this.reportStats || !Chart) return;
    const key = JSON.stringify(this.reportStats);
    if (key === this.chartKey) return;
    this.chartKey = key;
    this.chartStatus?.destroy();
    this.chartMonthly?.destroy();
    const statusCanvas = document.getElementById('statusChart') as HTMLCanvasElement | null;
    const monthCanvas = document.getElementById('monthlyChart') as HTMLCanvasElement | null;
    if (statusCanvas)
      this.chartStatus = new Chart(statusCanvas, {
        type: 'doughnut',
        data: {
          labels: this.reportStats.statuses.map((x: any) => this.label(x.status)),
          datasets: [
            {
              data: this.reportStats.statuses.map((x: any) => Number(x.total)),
              backgroundColor: [
                '#2563eb',
                '#059669',
                '#d97706',
                '#60a5fa',
                '#34d399',
                '#1d4ed8',
                '#64748b',
                '#94a3b8',
              ],
              borderWidth: 2,
              borderColor: '#ffffff',
            },
          ],
        },
        options: {
          responsive: true,
          cutout: '66%',
          plugins: {
            legend: {
              position: 'bottom',
              labels: { padding: 14, usePointStyle: true, color: '#475569', font: { family: 'Inter', size: 12 } },
            },
          },
        },
      });
    if (monthCanvas)
      this.chartMonthly = new Chart(monthCanvas, {
        type: 'bar',
        data: {
          labels: this.reportStats.monthly.map((x: any) => x.month),
          datasets: [
            {
              label: 'Requests',
              data: this.reportStats.monthly.map((x: any) => Number(x.total)),
              backgroundColor: '#2563eb',
              borderRadius: 6,
            },
          ],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: false } },
          scales: {
            y: { beginAtZero: true, ticks: { precision: 0, color: '#64748b' }, grid: { color: '#e2e8f0' } },
            x: { ticks: { color: '#64748b' }, grid: { display: false } },
          },
        },
      });
  }

  showPublic(page: string) {
    this.publicPage = page;
    this.error = '';
    this.notice = '';
  }

  get role() {
    return this.user?.role ?? '';
  }

  get title() {
    return (
      (
        {
          overview: 'Overview',
          pets: 'My pets',
          requests:
            this.role === 'owner'
              ? 'Relocation & rehoming'
              : this.role === 'staff'
                ? 'Authorized requests'
                : 'Relocation & rehoming requests',
          rehoming: 'Rehoming board',
          documents: 'Document review',
          schedule: 'Pickup & handover schedule',
          notifications: 'Notifications',
          users: 'User management',
          requirements: 'Route & rehoming requirements',
          reports: 'Reports & audit',
          system: 'System health & operations',
          profile: 'Account profile',
        } as Record<string, string>
      )[this.view] ?? 'Overview'
    );
  }

  get nav() {
    if (this.role === 'admin')
      return [
        ['overview', 'Overview', 'bi-grid-1x2-fill'],
        ['users', 'User management', 'bi-people-fill'],
        ['requests', 'Requests', 'bi-truck'],
        ['rehoming', 'Rehoming board', 'bi-house-heart-fill'],
        ['requirements', 'Requirements', 'bi-list-check'],
        ['notifications', 'Notifications', 'bi-bell-fill'],
        ['reports', 'Reports & audit', 'bi-bar-chart-line-fill'],
        ['system', 'System health', 'bi-shield-check'],
        ['profile', 'Account profile', 'bi-person-circle'],
      ];
    if (this.role === 'staff')
      return [
        ['overview', 'Overview', 'bi-grid-1x2-fill'],
        ['requests', 'Authorized requests', 'bi-truck'],
        ['rehoming', 'Rehoming board', 'bi-house-heart-fill'],
        ['documents', 'Document review', 'bi-file-earmark-check-fill'],
        ['schedule', 'Pickup & handover', 'bi-calendar-event-fill'],
        ['notifications', 'Notifications', 'bi-bell-fill'],
        ['profile', 'Account profile', 'bi-person-circle'],
      ];
    return [
      ['overview', 'Overview', 'bi-grid-1x2-fill'],
      ['pets', 'My pets', 'bi-heart-pulse-fill'],
      ['requests', 'Track requests', 'bi-truck'],
      ['rehoming', 'Rehoming board', 'bi-house-heart-fill'],
      ['schedule', 'Pickup & handover', 'bi-calendar-event-fill'],
      ['notifications', 'Notifications', 'bi-bell-fill'],
      ['profile', 'Account profile', 'bi-person-circle'],
    ];
  }

  get mobileBottomNav() {
    if (this.role === 'admin')
      return [
        ['overview', 'Home', 'bi-grid-1x2-fill'],
        ['users', 'Users', 'bi-people-fill'],
        ['requests', 'Requests', 'bi-truck'],
        ['reports', 'Reports', 'bi-bar-chart-line-fill'],
      ];
    if (this.role === 'staff')
      return [
        ['overview', 'Home', 'bi-grid-1x2-fill'],
        ['requests', 'Requests', 'bi-truck'],
        ['documents', 'Review', 'bi-file-earmark-check-fill'],
        ['schedule', 'Schedule', 'bi-calendar-event-fill'],
      ];
    return [
      ['overview', 'Home', 'bi-grid-1x2-fill'],
      ['pets', 'Pets', 'bi-heart-pulse-fill'],
      ['requests', 'Track', 'bi-truck'],
      ['rehoming', 'Rehome', 'bi-house-heart-fill'],
    ];
  }

  toggleMobileNav() {
    this.mobileNavOpen = !this.mobileNavOpen;
  }

  closeMobileNav() {
    this.mobileNavOpen = false;
  }

  passwordChecks(pwd: string) {
    const s = pwd || '';
    return [
      { label: '6+ characters', ok: Array.from(s).length >= 6 },
      { label: 'Uppercase', ok: /[A-Z]/.test(s) },
      { label: 'Lowercase', ok: /[a-z]/.test(s) },
      { label: 'Number', ok: /\d/.test(s) },
      { label: 'Special char', ok: /[^a-zA-Z0-9]/.test(s) },
    ];
  }

  milestoneIndex(status: string): number {
    if (status === 'documents_pending' || status === 'corrections_required') return 2;
    const idx = this.milestoneSteps.indexOf(status as any);
    return idx >= 0 ? idx : 0;
  }

  milestonePercent(status: string): number {
    if (status === 'cancelled') return 0;
    return Math.round(((this.milestoneIndex(status) + 1) / this.milestoneSteps.length) * 100);
  }

  transportIcon(type: string): string {
    if (type === 'air') return 'bi-airplane-fill';
    if (type === 'sea') return 'bi-water';
    if (type === 'ground') return 'bi-truck';
    return 'bi-compass-fill';
  }

  selectSpecies(species: string) {
    this.petForm.species = species;
    if (species !== 'Other') this.petForm.species_other = '';
  }

  speciesLabel(item: { species?: string; species_other?: string } | null | undefined): string {
    if (!item?.species) return '';
    return item.species === 'Other' && item.species_other ? String(item.species_other) : String(item.species);
  }

  async restoreSession() {
    try {
      const result = await this.call('/me');
      if (!result.user && !result.email_verification_required && (this.user || this.authMode === 'verify')) {
        return;
      }
      this.user = result.user;
      this.csrf = result.csrf;
      this.signupEnabled = result.signup_enabled !== false;
      if (result.email_verification_required) {
        this.verifyEmail = result.email ?? '';
        this.verifyNeedsPasswordSetup = result.must_change_password === true;
        this.verifyNotice = '';
        this.authMode = 'verify';
        this.startVerificationWatcher();
      } else if (this.user) {
        this.stopVerificationWatcher();
        this.profileForm = { name: this.user.name, email: this.user.email };
        await this.loadView();
      }
    } catch {
      /* Firebase auth initializes asynchronously */
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  async call(
    path: string,
    method = 'GET',
    body?: any,
    form?: FormData,
    query: Record<string, string> = {},
  ): Promise<any> {
    return this.api.call(path, method, body, form, query);
  }

  async signIn() {
    this.error = '';
    this.verifyNotice = '';
    this.loading = true;
    try {
      const result = await this.call('/login', 'POST', this.login);
      if (result.email_verification_required) {
        this.user = null;
        this.verifyEmail = result.email ?? this.login.email;
        this.verifyNeedsPasswordSetup = result.must_change_password === true;
        this.authMode = 'verify';
        this.error = this.verifyNeedsPasswordSetup
          ? 'Open the password-setup email from PetTrack in your inbox to set your private password and verify your staff account, then sign in with your new password.'
          : 'Your PetTrack email is not verified yet. Open the verification email from PetTrack and click the link—this page will open your workspace automatically.';
        this.startVerificationWatcher();
        return;
      }
      const signedIn = result.user as User;
      this.user = signedIn;
      this.csrf = result.csrf;
      this.profileForm = { name: signedIn.name, email: signedIn.email };
      this.notice = `Welcome back, ${signedIn.name.split(' ')[0]}.`;
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  setAuthMode(mode: 'signin' | 'signup' | 'reset' | 'verify' | 'reset-confirm') {
    if (mode !== 'verify') this.stopVerificationWatcher();
    this.authMode = mode;
    this.error = '';
    this.notice = '';
    this.verifyNotice = '';
    this.resetSent = false;
    if (mode === 'reset' && this.login.email) {
      this.resetEmail = this.login.email;
    }
  }

  async requestPasswordReset() {
    this.error = '';
    this.loading = true;
    try {
      await this.call('/password/reset', 'POST', { email: this.resetEmail });
      this.resetSent = true;
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  async sendOwnPasswordReset(requireCurrent = false) {
    if (!this.user) return;
    this.error = '';
    this.passwordChangeEmailSent = false;
    if (requireCurrent && !String(this.passwordForm.current_password ?? '').trim()) {
      this.error = 'Enter your current password to send a password change verification link.';
      return;
    }
    this.sendingSelfReset = true;
    try {
      await this.call('/password/reset-self', 'POST', {
        require_current: requireCurrent,
        current_password: this.passwordForm.current_password,
      });
      this.passwordForm = { current_password: '', new_password: '' };
      this.passwordChangeEmailSent = true;
      this.notice = `Password change verification link sent to ${this.user.email}. Open it in your inbox (or spam folder) to set your new password.`;
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.sendingSelfReset = false;
      this.changeDetector.detectChanges();
    }
  }

  async signUp() {
    this.error = '';
    this.verifyNotice = '';
    if (this.signup.password !== this.signup.password_confirm) {
      this.error = 'The two passwords do not match.';
      return;
    }
    this.loading = true;
    try {
      const result = await this.call('/register', 'POST', this.signup);
      if (result.email_verification_required) {
        this.user = null;
        this.verifyEmail = result.email ?? this.signup.email;
        this.verifyNeedsPasswordSetup = false;
        this.signup = { name: '', email: '', password: '', password_confirm: '', website: '' };
        this.authMode = 'verify';
        if (result.verification_email_error) {
          this.error = result.verification_email_error;
        } else {
          this.verifyNotice = `We sent a PetTrack account verification email to ${this.verifyEmail}. Click the link inside your inbox (or Spam folder) and your workspace will open automatically.`;
        }
        this.startVerificationWatcher();
        return;
      }
      const created = result.user as User;
      this.user = created;
      this.csrf = result.csrf;
      this.profileForm = { name: created.name, email: created.email };
      this.signup = { name: '', email: '', password: '', password_confirm: '', website: '' };
      this.authMode = 'signin';
      this.notice = 'Your account was created. Welcome to PetTrack.';
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  async resendVerificationEmail() {
    this.error = '';
    this.verifyNotice = '';
    this.resendingVerification = true;
    try {
      const result = await this.call('/email/resend-verification', 'POST', {});
      if (result.verified && result.user) {
        const verifiedUser = result.user as User;
        this.user = verifiedUser;
        this.csrf = result.csrf;
        this.profileForm = { name: verifiedUser.name, email: verifiedUser.email };
        this.verifyEmail = '';
        this.authMode = 'signin';
        this.notice = `Email verified! Welcome, ${verifiedUser.name.split(' ')[0]}.`;
        await this.loadView();
        return;
      }
      this.verifyNotice = `A new verification link was sent to ${result.email || this.verifyEmail}. Check your inbox and Spam folder.`;
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.resendingVerification = false;
      this.changeDetector.detectChanges();
    }
  }

  async checkEmailVerification(silent = false) {
    if (!silent) {
      this.error = '';
      this.verifyNotice = '';
    }
    this.checkingVerification = true;
    try {
      const result = await this.call('/email/check-verification', 'POST', {});
      if (result.verified && result.user) {
        this.stopVerificationWatcher();
        const verifiedUser = result.user as User;
        this.user = verifiedUser;
        this.csrf = result.csrf;
        this.profileForm = { name: verifiedUser.name, email: verifiedUser.email };
        this.verifyEmail = '';
        this.error = '';
        this.verifyNotice = '';
        this.authMode = 'signin';
        this.notice = `Email verified! Welcome to PetTrack, ${verifiedUser.name.split(' ')[0]}.`;
        await this.loadView();
        return;
      }
      if (!silent) {
        this.error =
          'We haven’t detected your email click yet. Open the PetTrack verification email in your inbox (check Spam/Promotions too) and click the link—your workspace will open automatically.';
      }
    } catch (e: any) {
      if (!silent) this.error = e.message;
    } finally {
      this.checkingVerification = false;
      this.changeDetector.detectChanges();
    }
  }

  async resendPasswordSetupEmail() {
    this.error = '';
    this.verifyNotice = '';
    this.resendingVerification = true;
    try {
      const result = await this.call('/email/resend-password-setup', 'POST', {});
      this.verifyNotice = `A PetTrack password-setup link has been sent to ${result.email || this.verifyEmail}. Open it in your inbox (or Spam folder) to set your staff password, then return here to sign in.`;
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.resendingVerification = false;
      this.changeDetector.detectChanges();
    }
  }

  async cancelVerification() {
    this.stopVerificationWatcher();
    this.error = '';
    this.verifyNotice = '';
    this.verifyEmail = '';
    this.verifyNeedsPasswordSetup = false;
    await this.signOut();
    this.authMode = 'signin';
    this.changeDetector.detectChanges();
  }

  askSignOut() {
    this.confirmLogout = true;
  }
  cancelSignOut() {
    if (this.loggingOut) return;
    this.confirmLogout = false;
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    this.mobileNavOpen = false;
    this.cancelSignOut();
    this.closeReviewModal();
    this.statusModal = null;
    this.cancelModal = null;
    this.editAccountModal = null;
    this.resetPasswordModal = null;
    this.createdAccountModal = null;
    this.editScheduleModal = null;
    this.applyModal = null;
    this.handoverModal = null;
  }

  async confirmSignOut() {
    this.loggingOut = true;
    try {
      await this.signOut();
    } finally {
      this.loggingOut = false;
      this.confirmLogout = false;
      this.changeDetector.detectChanges();
    }
  }

  async signOut() {
    try {
      await this.call('/logout', 'POST', {});
    } catch {}
    this.user = null;
    this.csrf = '';
    this.data = [];
    this.requestDetails = null;
    this.petDetail = null;
    this.scheduleDetails = null;
    this.passwordChangeEmailSent = false;
    this.view = 'overview';
    this.changeDetector.detectChanges();
  }

  async navigate(view: string) {
    this.mobileNavOpen = false;
    // Enforce role navigation boundaries
    if (this.role === 'admin' && (view === 'schedule' || view === 'documents')) {
      view = 'overview';
    }
    if (this.view === 'reports' && view !== 'reports') {
      this.chartStatus?.destroy();
      this.chartMonthly?.destroy();
      this.chartStatus = null;
      this.chartMonthly = null;
      this.chartKey = '';
    }
    this.view = view;
    this.search = '';
    this.error = '';
    this.notice = '';
    this.passwordChangeEmailSent = false;
    await this.loadView();
  }

  async loadView() {
    if (!this.user) return;
    if (this.role === 'admin' && (this.view === 'schedule' || this.view === 'documents')) {
      this.view = 'overview';
    }
    this.loading = true;
    this.error = '';
    try {
      if (this.view === 'overview') {
        const res = await this.call('/dashboard');
        this.stats = res.stats;
        this.data = res.recent ?? [];
      } else if (this.view === 'pets') {
        const res = await this.call('/pets');
        this.data = res.items ?? [];
      } else if (this.view === 'requests') {
        const res = await this.call('/requests');
        this.data = res.items ?? [];
        this.pets = this.role === 'owner' ? ((await this.call('/pets')).items ?? []) : [];
        this.staffList =
          this.role === 'admin'
            ? ((
                await this.call('/users', 'GET', undefined, undefined, {
                  role: 'staff',
                  active: '1',
                  limit: '100',
                })
              ).items ?? [])
            : [];
      } else if (this.view === 'rehoming') {
        const res = await this.call('/rehoming');
        this.data = res.items ?? [];
        this.pets = this.role === 'owner' ? ((await this.call('/pets')).items ?? []) : [];
      } else if (this.view === 'users') {
        this.data =
          (await this.call('/users', 'GET', undefined, undefined, { limit: '100' })).items ?? [];
      } else if (this.view === 'requirements') {
        this.data = (await this.call('/requirements')).items ?? [];
      } else if (this.view === 'documents') {
        this.data = (await this.call('/documents')).items ?? [];
      } else if (this.view === 'schedule') {
        this.data = (await this.call('/schedules')).items ?? [];
        this.requestChoices =
          this.role === 'staff' ? ((await this.call('/requests')).items ?? []) : [];
      } else if (this.view === 'notifications') {
        this.data = (await this.call('/notifications')).items ?? [];
      } else if (this.view === 'system') {
        this.systemInfo = await this.call('/admin/health');
      } else if (this.view === 'reports') {
        const query = Object.fromEntries(
          Object.entries(this.reportFilters)
            .filter(([, v]) => !!v)
            .map(([k, v]) => [k, String(v)]),
        );
        const [audit, stats, requests] = await Promise.all([
          this.call('/audit'),
          this.call('/reports/stats'),
          this.call('/reports/requests', 'GET', undefined, undefined, query),
        ]);
        this.data = audit.items ?? [];
        this.reportRows = requests.items ?? [];
        this.reportStats = stats;
        this.chartKey = '';
      }
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  // ---- Pets
  async addPet() {
    this.loading = true;
    this.error = '';
    try {
      await this.call(
        this.editingPetId ? `/pets/${this.editingPetId}` : '/pets',
        this.editingPetId ? 'PUT' : 'POST',
        this.petForm,
      );
      this.editingPetId = null;
      this.petForm = {
        name: '',
        species: 'Dog',
        species_other: '',
        breed: '',
        sex: '',
        birth_date: '',
        color: '',
        weight_kg: '',
        microchip_no: '',
        spayed_neutered: false,
        is_brachycephalic: false,
        temperament: '',
        prior_air_travel: false,
        health_notes: '',
      };
      this.notice = 'Pet profile saved.';
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  editPet(pet: Row) {
    this.editingPetId = pet.id;
    this.petForm = { ...pet, species_other: pet.species_other ?? '' };
  }

  async openPet(pet: Row) {
    try {
      this.petDetail = await this.call(`/pets/${pet.id}`);
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  async uploadPetPhoto(pet: Row, event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try {
      await this.call(`/pets/${pet.id}/photo`, 'POST', undefined, form);
      this.notice = 'Pet photo uploaded.';
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      this.changeDetector.detectChanges();
    }
  }

  async addVaccination() {
    if (!this.petDetail) return;
    try {
      await this.call(`/pets/${this.petDetail.pet.id}/vaccinations`, 'POST', this.vaccinationForm);
      this.vaccinationForm = { vaccine_name: '', administered_on: '', expires_on: '', notes: '' };
      await this.openPet({ id: this.petDetail.pet.id });
    } catch (e: any) {
      this.error = e.message;
      this.changeDetector.detectChanges();
    }
  }

  // ---- Requests
  async createRequest() {
    this.loading = true;
    this.error = '';
    try {
      await this.call('/requests', 'POST', this.requestForm);
      const isRehoming = this.requestForm.service_type === 'rehoming';
      this.notice = isRehoming
        ? 'Pet rehoming request submitted. Its handover & verification checklist is ready.'
        : 'Relocation request submitted. Its route checklist is ready.';
      this.requestForm = {
        service_type: 'relocation',
        service_mode: 'door_to_door',
        pet_id: '',
        origin_city: '',
        origin_province: '',
        destination_city: '',
        destination_province: '',
        relocation_type: 'ground',
        owner_travelling: false,
        flexible_date: false,
        preferred_airline: '',
        flight_no: '',
        crate_type: '',
        crate_dimensions_cm: '',
        combined_weight_kg: '',
        pickup_address: '',
        dropoff_address: '',
        receiver_name: '',
        receiver_phone: '',
        receiver_relationship: '',
        emergency_contact_name: '',
        emergency_contact_phone: '',
        rehoming_reason: '',
        adopter_name: '',
        adopter_email: '',
        adopter_phone: '',
        adopter_notes: '',
        requested_date: '',
        preferred_time: '',
        notes: '',
      };
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  // ---- Rehoming Board Actions
  async createRehomingListing() {
    this.loading = true;
    this.error = '';
    try {
      await this.call('/rehoming', 'POST', this.rehomingForm);
      this.notice = 'Your pet has been listed on the local Rehoming Board.';
      this.rehomingForm = {
        pet_id: '',
        location_city: '',
        location_province: '',
        rehoming_reason: '',
        care_requirements: '',
        spayed_neutered: false,
      };
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  openApplyModal(listing: Row) {
    this.applyModal = {
      listing,
      applicant_phone: '',
      city: '',
      province: '',
      home_environment: '',
      submitting: false,
    };
  }

  async submitAdoptionApplication() {
    if (!this.applyModal) return;
    this.applyModal.submitting = true;
    this.error = '';
    try {
      await this.call(`/rehoming/${this.applyModal.listing.id}/apply`, 'POST', {
        applicant_phone: this.applyModal.applicant_phone,
        city: this.applyModal.city,
        province: this.applyModal.province,
        home_environment: this.applyModal.home_environment,
      });
      const petName = this.applyModal.listing.pet_name;
      this.applyModal = null;
      this.notice = `Your adoption inquiry for ${petName} has been submitted!`;
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      if (this.applyModal) this.applyModal.submitting = false;
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  async decideApplication(listing: Row, appRow: Row, decision: 'approved' | 'declined') {
    this.error = '';
    try {
      const res = await this.call(
        `/rehoming/${listing.id}/applications/${appRow.id}/decision`,
        'POST',
        { decision },
      );
      this.notice =
        decision === 'approved'
          ? res.request_id
            ? `Approved ${appRow.applicant_name}! A tracked rehoming transfer request has been created automatically.`
            : `Approved ${appRow.applicant_name} for ${listing.pet_name}.`
          : `Application from ${appRow.applicant_name} declined.`;
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    }
  }

  async closeListing(listing: Row) {
    try {
      await this.call(`/rehoming/${listing.id}/close`, 'POST', {});
      this.notice = `Rehoming listing for ${listing.pet_name} closed.`;
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    }
  }

  rehomingCounts() {
    return {
      all: this.data.length,
      open: this.data.filter((l) => l.status === 'open').length,
      matched: this.data.filter((l) => l.status === 'matched').length,
      closed: this.data.filter((l) => l.status === 'closed' || l.status === 'completed').length,
    };
  }

  filteredListings(): Row[] {
    let items = this.data;
    if (this.rehomingFilter === 'closed') {
      items = items.filter((l) => l.status === 'closed' || l.status === 'completed');
    } else if (this.rehomingFilter !== 'all') {
      items = items.filter((l) => l.status === this.rehomingFilter);
    }
    return this.filtered(items);
  }

  // ---- Accounts (Admin: Default password + email dispatch)
  regenerateDefaultPassword() {
    this.accountForm.password = generateDefaultPassword('PT');
  }

  onAccountRoleChange() {
    if (this.accountForm.role === 'staff') {
      this.accountForm.send_email = true;
      if (!this.accountForm.password) {
        this.regenerateDefaultPassword();
      }
    }
  }

  async createAccount() {
    this.loading = true;
    this.error = '';
    try {
      const res = await this.call('/users', 'POST', this.accountForm);
      this.createdAccountModal = {
        name: res.name || this.accountForm.name,
        email: res.email || this.accountForm.email,
        role: res.role || this.accountForm.role,
        default_password: res.default_password || this.accountForm.password,
        email_sent: res.email_sent === true,
        email_error: res.email_error || null,
        copied: false,
      };
      this.notice = res.email_sent
        ? `Account created and password email sent to ${this.createdAccountModal.email}.`
        : 'Account created with a default temporary password.';
      this.accountForm = {
        name: '',
        email: '',
        password: generateDefaultPassword('PT'),
        role: 'staff',
        send_email: true,
      };
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  async copyCreatedCredentials() {
    if (!this.createdAccountModal) return;
    const text =
      `PetTrack Account Credentials\n` +
      `Name: ${this.createdAccountModal.name}\n` +
      `Role: ${this.label(this.createdAccountModal.role)}\n` +
      `Email: ${this.createdAccountModal.email}\n` +
      `Default Password: ${this.createdAccountModal.default_password}\n` +
      `Note: You will be prompted to set a new private password on first sign-in.`;
    try {
      await navigator.clipboard.writeText(text);
      this.createdAccountModal.copied = true;
      this.changeDetector.detectChanges();
    } catch {
      this.error = 'Could not copy automatically. Please highlight and copy the credentials.';
    }
  }

  createdCredentialsMailto(): string {
    if (!this.createdAccountModal) return '#';
    const subject = encodeURIComponent('Your PetTrack Staff Account & Default Password');
    const body = encodeURIComponent(
      `Hello ${this.createdAccountModal.name},\n\n` +
        `Your PetTrack ${this.label(this.createdAccountModal.role)} account has been created.\n\n` +
        `Sign-in Email: ${this.createdAccountModal.email}\n` +
        `Default Temporary Password: ${this.createdAccountModal.default_password}\n\n` +
        `For your security, you will be asked to set your own private password on first sign-in, or you can use the password reset link also sent to your inbox.\n\n` +
        `— PetTrack Administration`,
    );
    return `mailto:${encodeURIComponent(this.createdAccountModal.email)}?subject=${subject}&body=${body}`;
  }

  async toggleAccount(row: Row) {
    try {
      await this.call(`/users/${row.id}/${row.active ? 'deactivate' : 'activate'}`, 'POST', {});
      this.notice = `Account ${row.active ? 'deactivated' : 'activated'}.`;
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    }
  }

  openEditAccountModal(row: Row) {
    this.editAccountModal = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      submitting: false,
    };
  }

  async submitEditAccount() {
    if (!this.editAccountModal) return;
    this.editAccountModal.submitting = true;
    try {
      await this.call(`/users/${this.editAccountModal.id}`, 'PUT', {
        name: this.editAccountModal.name,
        email: this.editAccountModal.email,
        role: this.editAccountModal.role,
      });
      this.editAccountModal = null;
      this.notice = 'Account details updated.';
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      if (this.editAccountModal) this.editAccountModal.submitting = false;
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  openResetPasswordModal(row: Row) {
    this.resetPasswordModal = { row, submitting: false };
  }

  async confirmResetUserPassword() {
    if (!this.resetPasswordModal) return;
    const row = this.resetPasswordModal.row;
    this.resetPasswordModal.submitting = true;
    try {
      await this.call(`/users/${row.id}/reset-password`, 'POST', {});
      this.resetPasswordModal = null;
      this.notice = `Password reset email sent to ${row.email}.`;
    } catch (e: any) {
      this.error = e.message;
      if (this.resetPasswordModal) this.resetPasswordModal.submitting = false;
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  // ---- Route Requirements (Verified authority reference removed)
  async saveRequirement() {
    try {
      await this.call(
        this.editingRequirementId ? `/requirements/${this.editingRequirementId}` : '/requirements',
        this.editingRequirementId ? 'PUT' : 'POST',
        this.requirementForm,
      );
      this.notice = this.editingRequirementId
        ? 'Route requirement updated.'
        : 'Route requirement saved.';
      this.editingRequirementId = null;
      this.requirementForm = {
        name: '',
        description: '',
        category: 'veterinary_health',
        service_type: '',
        origin_province: '',
        destination_province: '',
        relocation_type: '',
        instructions: '',
        validity_guidance: '',
        validity_days: '',
        is_required: false,
        active: true,
      };
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    }
  }

  editRequirement(row: Row) {
    this.editingRequirementId = String(row.id);
    this.requirementForm = {
      name: row.name ?? '',
      description: row.description ?? '',
      category: row.category ?? 'other',
      service_type: row.service_type ?? '',
      origin_province: row.origin_province ?? '',
      destination_province: row.destination_province ?? '',
      relocation_type: row.relocation_type ?? '',
      instructions: row.instructions ?? '',
      validity_guidance: row.validity_guidance ?? '',
      validity_days: row.validity_days ?? '',
      is_required: !!row.is_required,
      active: row.active !== false,
    };
  }

  cancelRequirementEdit() {
    this.editingRequirementId = null;
    this.requirementForm = {
      name: '',
      description: '',
      category: 'veterinary_health',
      service_type: '',
      origin_province: '',
      destination_province: '',
      relocation_type: '',
      instructions: '',
      validity_guidance: '',
      validity_days: '',
      is_required: false,
      active: true,
    };
  }

  async toggleRequirement(row: Row) {
    try {
      await this.call(`/requirements/${row.id}/status`, 'POST', { active: !row.active });
      this.notice = 'Requirement status updated.';
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    }
  }

  // ---- Schedules (Staff only for create/edit; Owner views own)
  onScheduleRequestChange() {
    const req = this.requestChoices.find((r) => r.id === this.scheduleForm.request_id);
    if (!req) return;
    if (!this.scheduleForm.pickup_location) {
      this.scheduleForm.pickup_location =
        req.pickup_address || `${req.origin_city}, ${req.origin_province}`;
    }
    if (!this.scheduleForm.dropoff_location) {
      this.scheduleForm.dropoff_location =
        req.dropoff_address || `${req.destination_city}, ${req.destination_province}`;
    }
  }

  async createSchedule() {
    try {
      await this.call('/schedules', 'POST', this.scheduleForm);
      this.notice = 'Pickup & drop-off schedule created and owner notified.';
      this.scheduleForm = {
        request_id: '',
        pickup_at: '',
        pickup_location: '',
        dropoff_location: '',
        instructions: '',
      };
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    }
  }

  openEditScheduleModal(row: Row) {
    this.editScheduleModal = {
      id: row.id,
      reference_no: row.reference_no,
      status: row.status || 'scheduled',
      pickup_at: String(row.pickup_at || '').replace(' ', 'T').slice(0, 16),
      pickup_location: row.pickup_location || '',
      dropoff_location: row.dropoff_location || '',
      instructions: row.instructions || '',
      submitting: false,
    };
  }

  async submitEditSchedule() {
    if (!this.editScheduleModal) return;
    this.editScheduleModal.submitting = true;
    try {
      await this.call(`/schedules/${this.editScheduleModal.id}`, 'PUT', {
        status: this.editScheduleModal.status,
        pickup_at: this.editScheduleModal.pickup_at,
        pickup_location: this.editScheduleModal.pickup_location,
        dropoff_location: this.editScheduleModal.dropoff_location,
        instructions: this.editScheduleModal.instructions,
      });
      this.editScheduleModal = null;
      this.notice = 'Schedule updated and owner notified.';
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      if (this.editScheduleModal) this.editScheduleModal.submitting = false;
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  async openSchedule(row: Row) {
    try {
      this.scheduleDetails = await this.call(`/schedules/${row.id}`);
    } catch (e: any) {
      this.error = e.message;
    }
  }

  // ---- Password & Profile
  async saveProfile() {
    try {
      const result = await this.call('/profile', 'PUT', this.profileForm);
      const updated = result.user as User;
      this.user = updated;
      this.profileForm = { name: updated.name, email: updated.email };
      this.notice = 'Profile updated.';
    } catch (e: any) {
      this.error = e.message;
    }
  }

  // ---- Status, Feasibility Assessment, Milestone Photos & Proof of Handover
  openStatusModal(row: Row, nextStatus: string) {
    if (!nextStatus || nextStatus === row.status) return;
    this.statusModal = {
      row,
      nextStatus,
      notes: '',
      delay_reason: 'None',
      photo_data: null,
      pet_eligible: true,
      route_feasible: true,
      crate_suitable: true,
      docs_achievable: true,
      estimated_quote_note: '',
      submitting: false,
    };
  }

  async onStatusPhotoChange(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file || !this.statusModal) return;
    try {
      this.statusModal.photo_data = await this.compressImageFile(file);
      this.changeDetector.detectChanges();
    } catch (e: any) {
      this.error = e.message || 'Could not process photo.';
    }
  }

  async submitStatusUpdate() {
    if (!this.statusModal) return;
    this.statusModal.submitting = true;
    const m = this.statusModal;
    const payload: Row = {
      status: m.nextStatus,
      notes: m.notes,
      delay_reason: m.delay_reason,
      photo_data: m.photo_data,
    };
    if (m.nextStatus === 'request_confirmed') {
      payload.assessment = {
        pet_eligible: m.pet_eligible,
        route_feasible: m.route_feasible,
        crate_suitable: m.crate_suitable,
        docs_achievable: m.docs_achievable,
        estimated_quote_note: m.estimated_quote_note,
      };
    }
    try {
      await this.call(`/requests/${m.row.id}/status`, 'POST', payload);
      this.statusModal = null;
      this.notice = `Request ${m.row.reference_no} moved to ${this.label(m.nextStatus)}.`;
      await this.loadView();
      if (this.requestDetails?.request?.id === m.row.id) {
        await this.openRequest(m.row);
      }
    } catch (e: any) {
      this.error = e.message;
      if (this.statusModal) this.statusModal.submitting = false;
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  openHandoverModal(request: Row) {
    this.handoverModal = {
      request,
      recipient_name: request.adopter_name || request.receiver_name || request.owner_name || '',
      id_verified: false,
      id_type: 'PhilSys National ID',
      id_reference: '',
      pet_condition: 'Healthy & alert',
      notes: '',
      photo_data: null,
      submitting: false,
    };
  }

  async onHandoverPhotoChange(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file || !this.handoverModal) return;
    try {
      this.handoverModal.photo_data = await this.compressImageFile(file);
      this.changeDetector.detectChanges();
    } catch (e: any) {
      this.error = e.message || 'Could not process handover photo.';
    }
  }

  async submitHandover() {
    if (!this.handoverModal) return;
    const m = this.handoverModal;
    if (!m.recipient_name.trim() || !m.id_verified) {
      this.error = 'Confirm the recipient’s name and check that their valid ID was verified.';
      return;
    }
    m.submitting = true;
    this.error = '';
    try {
      await this.call(`/requests/${m.request.id}/handover`, 'POST', {
        recipient_name: m.recipient_name,
        id_verified: m.id_verified,
        id_type: m.id_type,
        id_reference: m.id_reference,
        pet_condition: m.pet_condition,
        notes: m.notes,
        photo_data: m.photo_data,
      });
      this.handoverModal = null;
      this.notice = `Digital Proof of Handover recorded for ${m.request.reference_no}. Owner notified.`;
      await this.loadView();
      await this.openRequest(m.request);
    } catch (e: any) {
      this.error = e.message;
      if (this.handoverModal) this.handoverModal.submitting = false;
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  async assignStaff(row: Row, staffId: string) {
    try {
      await this.call(`/requests/${row.id}/assignment`, 'POST', { staff_id: staffId || null });
      this.notice = 'Request assignment updated.';
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    }
  }

  openCancelModal(row: Row) {
    this.cancelModal = { row, submitting: false };
  }

  async confirmCancelRequest() {
    if (!this.cancelModal) return;
    this.cancelModal.submitting = true;
    const row = this.cancelModal.row;
    try {
      await this.call(`/requests/${row.id}/cancel`, 'POST', {});
      this.cancelModal = null;
      this.notice = `Request ${row.reference_no} cancelled.`;
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      if (this.cancelModal) this.cancelModal.submitting = false;
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  // ---- Staff Document Review Modal & Actions
  async openReviewModal(doc: Row) {
    this.closeReviewModal();
    this.reviewModal = {
      doc,
      previewUrl: '',
      safeUrl: null,
      mimeType: doc.mime_type || '',
      loadingPreview: true,
      previewError: '',
      feedback: doc.review_feedback || doc.feedback || '',
      submitting: false,
    };
    this.changeDetector.detectChanges();
    try {
      const preview = await this.api.getDocumentPreview(String(doc.id));
      if (this.reviewModal && this.reviewModal.doc.id === doc.id) {
        this.reviewModal.previewUrl = preview.url;
        this.reviewModal.mimeType = preview.mime_type;
        this.reviewModal.safeUrl = this.sanitizer.bypassSecurityTrustResourceUrl(preview.url);
        this.reviewModal.loadingPreview = false;
        this.changeDetector.detectChanges();
      }
    } catch (e: any) {
      if (this.reviewModal) {
        this.reviewModal.loadingPreview = false;
        this.reviewModal.previewError = e?.message || 'Unable to load inline preview. You can still download the file.';
        this.changeDetector.detectChanges();
      }
    }
  }

  closeReviewModal() {
    if (this.reviewModal?.previewUrl) {
      URL.revokeObjectURL(this.reviewModal.previewUrl);
    }
    this.reviewModal = null;
  }

  async submitDocumentReview(decision: 'verified' | 'corrections') {
    if (!this.reviewModal) return;
    const doc = this.reviewModal.doc;
    const feedback = this.reviewModal.feedback.trim();
    if (decision === 'corrections' && !feedback) {
      this.error = 'Please explain what the owner needs to correct before requesting a correction.';
      return;
    }
    this.reviewModal.submitting = true;
    this.error = '';
    try {
      const res = await this.call(`/documents/${doc.id}/review`, 'POST', { decision, feedback });
      this.closeReviewModal();
      this.notice =
        decision === 'verified'
          ? `Document verified.${res.request_status === 'documents_verified' ? ' All required documents are now verified!' : ''}`
          : 'Correction request sent to pet owner.';
      await this.loadView();
      if (this.requestDetails && doc.request_id && this.requestDetails.request.id === doc.request_id) {
        await this.openRequest({ id: doc.request_id });
      }
    } catch (e: any) {
      this.error = e.message;
      if (this.reviewModal) this.reviewModal.submitting = false;
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  async quickVerifyDocument(row: Row) {
    this.error = '';
    try {
      const res = await this.call(`/documents/${row.id}/review`, 'POST', {
        decision: 'verified',
        feedback: '',
      });
      this.notice =
        res.request_status === 'documents_verified'
          ? 'Document verified. All required documents for this request are now verified!'
          : 'Document verified.';
      await this.loadView();
      if (this.requestDetails && row.request_id && this.requestDetails.request.id === row.request_id) {
        await this.openRequest({ id: row.request_id });
      }
    } catch (e: any) {
      this.error = e.message;
    }
  }

  docCounts() {
    return {
      all: this.data.length,
      pending: this.data.filter((d) => d.review_status === 'pending').length,
      corrections: this.data.filter((d) => d.review_status === 'corrections').length,
      verified: this.data.filter((d) => d.review_status === 'verified').length,
    };
  }

  filteredDocuments(): Row[] {
    let items = this.data;
    if (this.docFilter !== 'all') {
      items = items.filter((d) => d.review_status === this.docFilter);
    }
    return this.filtered(items);
  }

  filteredRequests(): Row[] {
    let items = this.data;
    if (this.requestStatusFilter) {
      items = items.filter((r) => r.status === this.requestStatusFilter);
    }
    if (this.requestServiceFilter) {
      items = items.filter((r) => (r.service_type || 'relocation') === this.requestServiceFilter);
    }
    return this.filtered(items);
  }

  // ---- Notifications, Reports, Downloads
  async markRead(row: Row) {
    try {
      await this.call(`/notifications/${row.id}/read`, 'POST', {});
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    }
  }

  async exportReport() {
    try {
      const filters = Object.fromEntries(
        Object.entries(this.reportFilters)
          .filter(([, v]) => !!v)
          .map(([k, v]) => [k, String(v)]),
      );
      await this.api.exportReportCsv(filters);
    } catch (e: any) {
      this.error = e.message;
    }
  }

  async downloadDocument(row: Row, event: Event) {
    event.preventDefault();
    try {
      await this.api.downloadDocument(String(row.id));
    } catch (e: any) {
      this.error = e.message;
      this.changeDetector.detectChanges();
    }
  }

  printSummary() {
    window.print();
  }

  async openNotification(row: Row) {
    if (row.record_type !== 'request' || !row.record_id) return;
    await this.navigate('requests');
    await this.openRequest({ id: row.record_id });
  }

  async openRequest(row: Row) {
    this.error = '';
    try {
      this.requestDetails = await this.call(`/requests/${row.id}`);
    } catch (e: any) {
      this.error = e.message;
    }
  }

  async openRequestFromOverview(row: Row) {
    this.view = 'requests';
    this.search = '';
    this.error = '';
    this.notice = '';
    await this.loadView();
    await this.openRequest(row);
    this.changeDetector.detectChanges();
  }

  async startRequestForPet(pet: Row) {
    this.requestForm.pet_id = pet.id;
    await this.navigate('requests');
  }

  async uploadDocument(row: Row, event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    form.append('requirement_id', String(row.id));
    if (row.upload_valid_until) form.append('valid_until', String(row.upload_valid_until));
    try {
      await this.call(`/requests/${row.request_id}/documents`, 'POST', undefined, form);
      this.notice = 'Document submitted for staff review.';
      await this.openRequest({ id: row.request_id });
    } catch (e: any) {
      this.error = e.message;
    }
  }

  filtered(items: Row[]) {
    const needle = this.search.trim().toLowerCase();
    return needle ? items.filter((x) => JSON.stringify(x).toLowerCase().includes(needle)) : items;
  }

  label(value: string) {
    return (value || '').replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  encode(value: string) {
    return encodeURIComponent(value);
  }

  transitions(status: string): string[] {
    return (
      (
        {
          request_submitted: ['request_confirmed', 'documents_under_review', 'cancelled'],
          request_confirmed: ['documents_pending', 'documents_under_review', 'cancelled'],
          documents_pending: ['documents_under_review', 'cancelled'],
          documents_under_review: ['corrections_required', 'documents_verified'],
          corrections_required: ['documents_under_review', 'cancelled'],
          documents_verified: ['pickup_scheduled'],
          pickup_scheduled: ['picked_up'],
          picked_up: ['in_transit'],
          in_transit: ['arrived'],
          arrived: ['released'],
          released: ['completed'],
        } as Record<string, string[]>
      )[status] ?? []
    );
  }
}
