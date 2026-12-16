import { AfterViewChecked, ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { PetTrackApi } from './api';
import {
  assessPetTravelCompliance,
  ComplianceAlert,
  DELAY_REASONS,
  DOCUMENT_TYPES,
  generateDefaultPassword,
  HANDOVER_CONDITIONS,
  matchesRequirement,
  MAX_DOCUMENT_BYTES,
  MILESTONE_ORDER,
  sniffMime,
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
  rehomingFilter: 'all' | 'open' | 'closed' | 'mine' | 'applied' | 'inquiries' = 'all';
  rehomingSpeciesFilter = '';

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

  removeListingModal: {
    listing: Row;
    submitting: boolean;
    error?: string;
  } | null = null;

  approveAdoptionModal: {
    listing: Row;
    app: Row;
    submitting: boolean;
    error?: string;
  } | null = null;

  deleteDocumentModal: {
    doc: Row;
    submitting: boolean;
    error?: string;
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
  routeRequirements: Row[] = [];
  requestAttachments: Record<string, { file: File; fileName: string; sizeBytes: number }> = {};
  requestAttachmentValidUntil: Record<string, string> = {};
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
  openingRequestId = '';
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
  private rehomingUnsub: (() => void) | null = null;
  private silentRefreshingRehoming = false;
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
    this.stopRehomingLiveSync();
  }

  private startRehomingLiveSync() {
    if (this.rehomingUnsub || !this.user || this.view !== 'rehoming') return;
    this.rehomingUnsub = this.api.subscribeRehoming(() => {
      void this.silentRefreshRehoming();
    });
  }

  private stopRehomingLiveSync() {
    if (this.rehomingUnsub) {
      this.rehomingUnsub();
      this.rehomingUnsub = null;
    }
  }

  async silentRefreshRehoming() {
    if (!this.user || this.view !== 'rehoming' || this.loading || this.silentRefreshingRehoming) return;
    this.silentRefreshingRehoming = true;
    try {
      const res = await this.call('/rehoming');
      if (this.view === 'rehoming') {
        this.data = res.items ?? [];
        this.changeDetector.detectChanges();
      }
    } catch {
      /* background sync */
    } finally {
      this.silentRefreshingRehoming = false;
    }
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
    } else if (this.user && this.view === 'rehoming' && !this.loading) {
      void this.silentRefreshRehoming();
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

  get todayFormatted(): string {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date());
  }

  get overviewRoleBadge(): { label: string; icon: string } {
    if (this.role === 'staff') return { label: 'Staff Operations Desk', icon: 'bi-briefcase-fill' };
    if (this.role === 'admin') return { label: 'System Administration', icon: 'bi-shield-lock-fill' };
    return { label: 'Pet Owner Workspace', icon: 'bi-stars' };
  }

  get overviewSpotlight(): { icon: string; tone: 'ok' | 'warn'; text: string; target: string; action: string } {
    if (this.role === 'owner') {
      const attn = Number(this.stats?.attention ?? 0);
      const corr = Number(this.stats?.documents_corrections ?? 0);
      if (corr > 0) {
        return {
          icon: 'bi-exclamation-triangle-fill',
          tone: 'warn',
          text: `${corr} document(s) need correction before verification can proceed.`,
          target: 'requests',
          action: 'Review requests',
        };
      }
      if (attn > 0) {
        return {
          icon: 'bi-clock-history',
          tone: 'warn',
          text: `${attn} active request(s) are awaiting document uploads or confirmation.`,
          target: 'requests',
          action: 'Track requests',
        };
      }
      return {
        icon: 'bi-patch-check-fill',
        tone: 'ok',
        text: 'All pet records and active journeys are up to date.',
        target: 'pets',
        action: 'View pet passports',
      };
    }
    if (this.role === 'staff') {
      const pendingDocs = Number(this.stats?.documents_pending ?? 0);
      const delayed = Number(this.stats?.delayed ?? 0);
      if (pendingDocs > 0) {
        return {
          icon: 'bi-file-earmark-medical-fill',
          tone: 'warn',
          text: `${pendingDocs} owner document submission(s) are waiting for verification.`,
          target: 'documents',
          action: 'Verify now',
        };
      }
      if (delayed > 0) {
        return {
          icon: 'bi-calendar-x-fill',
          tone: 'warn',
          text: `${delayed} request(s) are past their target travel/handover date.`,
          target: 'requests',
          action: 'Inspect queue',
        };
      }
      return {
        icon: 'bi-check2-circle',
        tone: 'ok',
        text: 'Verification queue is clear — ready for upcoming pickups and handovers.',
        target: 'schedule',
        action: 'Open schedule',
      };
    }
    const delayed = Number(this.stats?.delayed ?? 0);
    if (delayed > 0) {
      return {
        icon: 'bi-exclamation-octagon-fill',
        tone: 'warn',
        text: `${delayed} request(s) across the platform are past their requested date.`,
        target: 'requests',
        action: 'Review requests',
      };
    }
    return {
      icon: 'bi-shield-fill-check',
      tone: 'ok',
      text: 'Platform operations, security rules, and active accounts are running normally.',
      target: 'reports',
      action: 'View analytics',
    };
  }

  get overviewCards(): Array<{
    label: string;
    value: number;
    sub: string;
    icon: string;
    tone: string;
    target: string;
    alert?: boolean;
  }> {
    const s = this.stats ?? {};
    if (this.role === 'owner') {
      return [
        {
          label: 'Registered pets',
          value: s.pets ?? 0,
          sub: 'Pet profiles & vaccine passports',
          icon: 'bi-heart-pulse-fill',
          tone: 'mint',
          target: 'pets',
        },
        {
          label: 'Active requests',
          value: s.requests ?? 0,
          sub: 'Tracked relocations & rehomings',
          icon: 'bi-truck',
          tone: 'blue',
          target: 'requests',
        },
        {
          label: 'Open rehomings',
          value: s.open_rehoming ?? 0,
          sub: 'Pets seeking a verified home',
          icon: 'bi-house-heart-fill',
          tone: 'emerald',
          target: 'rehoming',
        },
        {
          label: 'Needs attention',
          value: s.attention ?? 0,
          sub: 'Pending uploads or corrections',
          icon: 'bi-exclamation-triangle-fill',
          tone: 'amber',
          target: 'requests',
          alert: Number(s.attention ?? 0) > 0,
        },
        {
          label: 'Upcoming pickups',
          value: s.upcoming_pickups ?? 0,
          sub: 'Confirmed handover schedules',
          icon: 'bi-calendar-event-fill',
          tone: 'indigo',
          target: 'schedule',
        },
        {
          label: 'Unread updates',
          value: s.unread_notifications ?? 0,
          sub: 'Milestone & review alerts',
          icon: 'bi-bell-fill',
          tone: 'rose',
          target: 'notifications',
          alert: Number(s.unread_notifications ?? 0) > 0,
        },
      ];
    }
    if (this.role === 'staff') {
      return [
        {
          label: 'Authorized requests',
          value: s.requests ?? 0,
          sub: 'Assigned & open requests queue',
          icon: 'bi-truck',
          tone: 'blue',
          target: 'requests',
        },
        {
          label: 'Awaiting doc review',
          value: s.documents_pending ?? 0,
          sub: 'Owner files ready to inspect',
          icon: 'bi-file-earmark-check-fill',
          tone: 'amber',
          target: 'documents',
          alert: Number(s.documents_pending ?? 0) > 0,
        },
        {
          label: 'Corrections pending',
          value: s.documents_corrections ?? 0,
          sub: 'Awaiting owner resubmission',
          icon: 'bi-exclamation-circle-fill',
          tone: 'rose',
          target: 'documents',
          alert: Number(s.documents_corrections ?? 0) > 0,
        },
        {
          label: 'Upcoming pickups',
          value: s.upcoming_pickups ?? 0,
          sub: 'Scheduled pickup & drop-offs',
          icon: 'bi-calendar-check-fill',
          tone: 'indigo',
          target: 'schedule',
        },
        {
          label: 'In transit / active',
          value: s.ongoing ?? 0,
          sub: 'Picked up through arrival',
          icon: 'bi-arrow-repeat',
          tone: 'blue',
          target: 'requests',
        },
        {
          label: 'Rehoming transfers',
          value: s.rehoming_requests ?? 0,
          sub: 'Tracked adopter handovers',
          icon: 'bi-house-heart-fill',
          tone: 'emerald',
          target: 'requests',
        },
        {
          label: 'Open listings',
          value: s.open_rehoming ?? 0,
          sub: 'Active local adoption posts',
          icon: 'bi-search-heart-fill',
          tone: 'mint',
          target: 'rehoming',
        },
        {
          label: 'Completed journeys',
          value: s.completed ?? 0,
          sub: 'Safely handed over & closed',
          icon: 'bi-patch-check-fill',
          tone: 'mint',
          target: 'requests',
        },
      ];
    }
    return [
      {
        label: 'Active users',
        value: s.active_users ?? 0,
        sub: 'Verified platform accounts',
        icon: 'bi-people-fill',
        tone: 'blue',
        target: 'users',
      },
      {
        label: 'Pet owners',
        value: s.owners ?? 0,
        sub: 'Active owner memberships',
        icon: 'bi-person-heart',
        tone: 'indigo',
        target: 'users',
      },
      {
        label: 'Relocation staff',
        value: s.staff ?? 0,
        sub: 'Operations & review team',
        icon: 'bi-person-badge-fill',
        tone: 'emerald',
        target: 'users',
      },
      {
        label: 'Registered pets',
        value: s.pets ?? 0,
        sub: 'Pet passports across owners',
        icon: 'bi-heart-pulse-fill',
        tone: 'mint',
        target: 'requests',
      },
      {
        label: 'Total requests',
        value: s.requests ?? 0,
        sub: 'All relocations & rehomings',
        icon: 'bi-truck',
        tone: 'blue',
        target: 'requests',
      },
      {
        label: 'In progress',
        value: s.ongoing ?? 0,
        sub: 'Active transit & handovers',
        icon: 'bi-arrow-repeat',
        tone: 'amber',
        target: 'requests',
        alert: Number(s.delayed ?? 0) > 0,
      },
      {
        label: 'Open rehomings',
        value: s.open_rehoming ?? 0,
        sub: 'Pets listed for local adoption',
        icon: 'bi-house-heart-fill',
        tone: 'emerald',
        target: 'rehoming',
      },
      {
        label: 'Completed',
        value: s.completed ?? 0,
        sub: 'Fulfilled journeys to date',
        icon: 'bi-patch-check-fill',
        tone: 'mint',
        target: 'reports',
      },
    ];
  }

  get overviewQuickActions(): Array<{
    title: string;
    desc: string;
    icon: string;
    tone: string;
    view: string;
    badge?: number;
  }> {
    const s = this.stats ?? {};
    if (this.role === 'owner') {
      return [
        {
          title: 'Manage pet passports',
          desc: 'Update photos, breed info & anti-rabies shots',
          icon: 'bi-heart-pulse-fill',
          tone: 'mint',
          view: 'pets',
        },
        {
          title: 'Start relocation or rehoming',
          desc: 'Book domestic travel or transfer to an adopter',
          icon: 'bi-send-plus-fill',
          tone: 'blue',
          view: 'requests',
        },
        {
          title: 'Browse Rehoming Board',
          desc: 'List a pet for adoption or apply locally',
          icon: 'bi-house-heart-fill',
          tone: 'emerald',
          view: 'rehoming',
          badge: Number(s.open_rehoming ?? 0) || undefined,
        },
        {
          title: 'View pickup schedules',
          desc: 'Check confirmed pickup & handover windows',
          icon: 'bi-calendar-event-fill',
          tone: 'indigo',
          view: 'schedule',
          badge: Number(s.upcoming_pickups ?? 0) || undefined,
        },
      ];
    }
    if (this.role === 'staff') {
      return [
        {
          title: 'Verify submitted documents',
          desc: 'Preview VHC, rabies records & request fixes',
          icon: 'bi-file-earmark-check-fill',
          tone: 'amber',
          view: 'documents',
          badge: Number(s.documents_pending ?? 0) || undefined,
        },
        {
          title: 'Update request milestones',
          desc: 'Confirm assessments, transit & proof of handover',
          icon: 'bi-truck',
          tone: 'blue',
          view: 'requests',
        },
        {
          title: 'Coordinate pickup schedules',
          desc: 'Arrange pickup & drop-off windows for verified pets',
          icon: 'bi-calendar-plus-fill',
          tone: 'indigo',
          view: 'schedule',
        },
        {
          title: 'Screen adoption inquiries',
          desc: 'Review incoming applications on the Rehoming Board',
          icon: 'bi-house-heart-fill',
          tone: 'emerald',
          view: 'rehoming',
          badge: Number(s.open_rehoming ?? 0) || undefined,
        },
      ];
    }
    return [
      {
        title: 'User & staff accounts',
        desc: 'Create staff credentials & manage active roles',
        icon: 'bi-person-plus-fill',
        tone: 'blue',
        view: 'users',
      },
      {
        title: 'Assign & oversee requests',
        desc: 'Assign relocation staff & monitor progress',
        icon: 'bi-diagram-3-fill',
        tone: 'indigo',
        view: 'requests',
      },
      {
        title: 'Route & document checklists',
        desc: 'Configure required permits & validity rules',
        icon: 'bi-list-check',
        tone: 'emerald',
        view: 'requirements',
      },
      {
        title: 'Reports & security audit',
        desc: 'Export CSV summaries & inspect audit logs',
        icon: 'bi-bar-chart-line-fill',
        tone: 'mint',
        view: 'reports',
      },
    ];
  }

  get overviewPulse(): {
    title: string;
    subtitle: string;
    tip: string;
    rows: Array<{ label: string; value: number; icon: string; tone: 'ok' | 'warn' | 'alert' | 'info' }>;
  } {
    const s = this.stats ?? {};
    if (this.role === 'owner') {
      return {
        title: 'Compliance & readiness',
        subtitle: 'Document & travel health across your pets',
        tip: 'Tip: Philippine BAI Veterinary Health Certificates are valid for 3 days—upload clear scans early for fast staff review.',
        rows: [
          {
            label: 'Documents under staff review',
            value: s.documents_pending ?? 0,
            icon: 'bi-hourglass-split',
            tone: Number(s.documents_pending ?? 0) > 0 ? 'info' : 'ok',
          },
          {
            label: 'Corrections requested',
            value: s.documents_corrections ?? 0,
            icon: 'bi-exclamation-diamond-fill',
            tone: Number(s.documents_corrections ?? 0) > 0 ? 'alert' : 'ok',
          },
          {
            label: 'Expiring within 30 days',
            value: s.documents_expiring ?? 0,
            icon: 'bi-calendar2-week-fill',
            tone: Number(s.documents_expiring ?? 0) > 0 ? 'warn' : 'ok',
          },
        ],
      };
    }
    if (this.role === 'staff') {
      return {
        title: 'Operations pulse',
        subtitle: 'Live workload & schedule health',
        tip: 'Tip: Once all required checklist items are verified, schedule pickup promptly to notify the pet owner.',
        rows: [
          {
            label: 'Pending document reviews',
            value: s.documents_pending ?? 0,
            icon: 'bi-file-earmark-medical-fill',
            tone: Number(s.documents_pending ?? 0) > 0 ? 'warn' : 'ok',
          },
          {
            label: 'Past target travel date',
            value: s.delayed ?? 0,
            icon: 'bi-clock-fill',
            tone: Number(s.delayed ?? 0) > 0 ? 'alert' : 'ok',
          },
          {
            label: 'Unread staff notifications',
            value: s.unread_notifications ?? 0,
            icon: 'bi-bell-fill',
            tone: Number(s.unread_notifications ?? 0) > 0 ? 'info' : 'ok',
          },
        ],
      };
    }
    return {
      title: 'Platform health snapshot',
      subtitle: 'Live operational & SLA indicators',
      tip: 'Tip: Keep route requirements updated so new relocation and rehoming filings generate accurate checklists.',
      rows: [
        {
          label: 'Requests in active transit',
          value: s.ongoing ?? 0,
          icon: 'bi-truck',
          tone: 'info',
        },
        {
          label: 'Past target travel date',
          value: s.delayed ?? 0,
          icon: 'bi-exclamation-octagon-fill',
          tone: Number(s.delayed ?? 0) > 0 ? 'alert' : 'ok',
        },
        {
          label: 'Unread admin notifications',
          value: s.unread_notifications ?? 0,
          icon: 'bi-bell-fill',
          tone: Number(s.unread_notifications ?? 0) > 0 ? 'warn' : 'ok',
        },
      ],
    };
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
    if (
      this.reviewModal ||
      this.handoverModal ||
      this.deleteDocumentModal ||
      this.statusModal ||
      this.cancelModal ||
      this.removeListingModal ||
      this.approveAdoptionModal ||
      this.applyModal ||
      this.editAccountModal ||
      this.resetPasswordModal ||
      this.createdAccountModal ||
      this.editScheduleModal ||
      this.confirmLogout
    ) {
      this.cancelSignOut();
      this.closeReviewModal();
      this.statusModal = null;
      this.cancelModal = null;
      this.editAccountModal = null;
      this.resetPasswordModal = null;
      this.createdAccountModal = null;
      this.editScheduleModal = null;
      this.removeListingModal = null;
      this.approveAdoptionModal = null;
      this.deleteDocumentModal = null;
      this.applyModal = null;
      this.handoverModal = null;
    } else if (this.requestDetails) {
      this.requestDetails = null;
    }
    this.changeDetector.detectChanges();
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
    this.stopRehomingLiveSync();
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
    if (this.view !== 'rehoming') {
      this.stopRehomingLiveSync();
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
        if (this.role === 'owner') {
          const [petsRes, reqsRes] = await Promise.all([
            this.call('/pets'),
            this.call('/requirements', 'GET', undefined, undefined, { active: '1' }).catch(() => ({ items: [] })),
          ]);
          this.pets = petsRes.items ?? [];
          this.routeRequirements = reqsRes.items ?? [];
        } else {
          this.pets = [];
          this.routeRequirements = [];
        }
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
        this.startRehomingLiveSync();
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
    if (this.loading || this.petDuplicateMsg()) return;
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

  async removePetPhoto(pet: Row) {
    if (!confirm(`Remove the photo of ${pet.name}?`)) return;
    try {
      await this.call(`/pets/${pet.id}/photo`, 'DELETE');
      this.notice = 'Pet photo removed.';
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      this.changeDetector.detectChanges();
    }
  }

  async removeVaccination(pet: Row, v: Row) {
    if (!confirm(`Remove the ${v.vaccine_name} record?`)) return;
    try {
      await this.call(`/pets/${pet.id}/vaccinations/${v.id}`, 'DELETE');
      this.notice = 'Vaccination record removed.';
      await this.openPet(pet);
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      this.changeDetector.detectChanges();
    }
  }

  removeDocument(doc: Row) {
    this.openDeleteDocumentModal(doc);
  }

  openDeleteDocumentModal(doc: Row) {
    this.deleteDocumentModal = { doc, submitting: false, error: '' };
    this.changeDetector.markForCheck();
  }

  async confirmDeleteDocument() {
    if (!this.deleteDocumentModal) return;
    this.deleteDocumentModal.submitting = true;
    this.deleteDocumentModal.error = '';
    this.changeDetector.markForCheck();
    const docRow = this.deleteDocumentModal.doc;
    this.error = '';
    try {
      await this.call(`/documents/${docRow.id}`, 'DELETE');
      this.deleteDocumentModal = null;
      if (this.view === 'documents') {
        this.data = this.data.filter((d) => d.id !== docRow.id);
      }
      this.notice = 'Document deleted.';
      this.changeDetector.detectChanges();
      if (this.view === 'documents') {
        await this.loadView();
      }
      if (this.requestDetails?.request?.id && this.requestDetails.request.id === docRow.request_id) {
        await this.openRequest({ id: docRow.request_id });
      }
    } catch (e: any) {
      this.error = e.message;
      if (this.deleteDocumentModal) {
        this.deleteDocumentModal.submitting = false;
        this.deleteDocumentModal.error = e.message;
      }
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  clearStatusPhoto(input: HTMLInputElement) {
    input.value = '';
    if (this.statusModal) this.statusModal.photo_data = null;
  }

  clearHandoverPhoto(input: HTMLInputElement) {
    input.value = '';
    if (this.handoverModal) this.handoverModal.photo_data = null;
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

  // ---- Double-entry & completeness guards (shared by owner, staff and admin forms)
  /** Case/space-insensitive comparison key. */
  private k(v: unknown): string {
    return String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  }
  private filled(v: unknown): boolean {
    return String(v ?? '').trim() !== '';
  }

  signupMsg(): string {
    const p = this.signup.password || '';
    if (p && !this.passwordChecks(p).every((c) => c.ok)) return 'Password must have 6+ characters, upper & lower case letters, a number and a special character.';
    if (this.signup.password_confirm && p !== this.signup.password_confirm) return 'The two passwords do not match.';
    return '';
  }
  resetPasswordMsg(): string {
    const p = this.actionResetPassword || '';
    return p && !this.passwordChecks(p).every((c) => c.ok) ? 'Password must have 6+ characters, upper & lower case letters, a number and a special character.' : '';
  }

  petDuplicateMsg(): string {
    const f = this.petForm;
    if (!this.filled(f['name'])) return '';
    const dup = this.pets.find(
      (p) =>
        p.id !== this.editingPetId &&
        this.k(p.name) === this.k(f['name']) &&
        this.k(p.species) === this.k(f['species']) &&
        this.k(p.species_other) === this.k(f['species'] === 'Other' ? f['species_other'] : ''),
    );
    return dup ? `You already have a ${f['species']} named ${String(f['name']).trim()}. Edit that profile or use a different name.` : '';
  }

  /** Empty string = OK. Fields are all required; same vaccine + same given date is a double entry. */
  vaccinationMsg(): string {
    const f = this.vaccinationForm;
    if (f['administered_on'] && f['expires_on'] && String(f['expires_on']) < String(f['administered_on'])) {
      return 'The expiry date cannot be before the date it was given.';
    }
    if (!this.filled(f['vaccine_name']) || !f['administered_on']) return '';
    const dup = (this.petDetail?.vaccinations ?? []).find(
      (v: Row) => this.k(v.vaccine_name) === this.k(f['vaccine_name']) && String(v.administered_on ?? '') === String(f['administered_on']),
    );
    return dup ? `${String(f['vaccine_name']).trim()} given on ${f['administered_on']} is already recorded.` : '';
  }

  requestDuplicateMsg(): string {
    const f = this.requestForm;
    if (!f['pet_id']) return '';
    const st = f['service_type'] ?? 'relocation';
    const dup = this.data.find(
      (r) => r.pet_id === f['pet_id'] && (r.service_type ?? 'relocation') === st && !['completed', 'cancelled'].includes(String(r.status)),
    );
    return dup ? `This pet already has an active ${st} request (${dup.reference_no}). Cancel or finish it before filing another.` : '';
  }

  listingDuplicateMsg(): string {
    const id = this.rehomingForm['pet_id'];
    if (!id) return '';
    const dup = this.data.find((l) => l.pet_id === id && ['open', 'matched'].includes(String(l.status)));
    return dup ? 'This pet is already listed on the Rehoming Board. Remove that listing first.' : '';
  }

  accountDuplicateMsg(): string {
    const email = this.k(this.accountForm['email']);
    if (!email) return '';
    return this.data.some((u) => this.k(u.email) === email) ? 'An account with this email already exists.' : '';
  }

  requirementDuplicateMsg(): string {
    const f = this.requirementForm;
    if (!this.filled(f['name'])) return '';
    const dup = this.data.find(
      (r) =>
        r.id !== this.editingRequirementId &&
        this.k(r.name) === this.k(f['name']) &&
        this.k(r.category) === this.k(f['category']) &&
        this.k(r.service_type) === this.k(f['service_type']) &&
        this.k(r.relocation_type) === this.k(f['relocation_type']) &&
        this.k(r.origin_province) === this.k(f['origin_province']) &&
        this.k(r.destination_province) === this.k(f['destination_province']),
    );
    return dup ? 'A requirement with the same name, category and route already exists. Edit that one instead.' : '';
  }

  scheduleDuplicateMsg(): string {
    const id = this.scheduleForm['request_id'];
    if (!id) return '';
    const dup = this.data.find((s) => s.request_id === id && ['scheduled', 'changed'].includes(String(s.status)));
    return dup ? 'This request already has an active pickup schedule. Edit that schedule instead of creating another.' : '';
  }

  statusModalValid(): boolean {
    return !!this.statusModal && !this.statusModal.submitting;
  }
  handoverModalValid(): boolean {
    const m = this.handoverModal;
    return !!m && this.filled(m.recipient_name) && m.id_verified === true;
  }
  editAccountModalValid(): boolean {
    const m = this.editAccountModal;
    return !!m && this.filled(m.name) && this.filled(m.role);
  }
  applyModalValid(): boolean {
    const m = this.applyModal;
    return !!m && this.filled(m.applicant_phone) && this.filled(m.city) && this.filled(m.province) && this.filled(m.home_environment);
  }
  editScheduleModalValid(): boolean {
    const m = this.editScheduleModal;
    return !!m && this.filled(m.pickup_at) && this.filled(m.pickup_location) && this.filled(m.dropoff_location);
  }

  async addVaccination() {
    if (!this.petDetail) return;
    const f = this.vaccinationForm;
    if (!this.filled(f['vaccine_name']) || !f['administered_on'] || !f['expires_on'] || this.vaccinationMsg()) return;
    try {
      await this.call(`/pets/${this.petDetail.pet.id}/vaccinations`, 'POST', this.vaccinationForm);
      this.vaccinationForm = { vaccine_name: '', administered_on: '', expires_on: '', notes: '' };
      await this.openPet({ id: this.petDetail.pet.id });
    } catch (e: any) {
      this.error = e.message;
      this.changeDetector.detectChanges();
    }
  }

  // ---- Requests & Request Document Attachments
  matchingRequestRequirements(): Row[] {
    return this.routeRequirements.filter((r) =>
      matchesRequirement(
        r,
        String(this.requestForm.origin_province ?? ''),
        String(this.requestForm.destination_province ?? ''),
        String(this.requestForm.relocation_type ?? 'ground'),
        String(this.requestForm.service_type ?? 'relocation'),
      ),
    );
  }

  async onRequestAttachmentSelected(key: string, event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.error = '';
    if (file.size < 1 || file.size > MAX_DOCUMENT_BYTES) {
      input.value = '';
      this.error = `Choose a document under ${Math.floor(MAX_DOCUMENT_BYTES / 1024)} KB. Large scans can be compressed or saved as a smaller JPG.`;
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mime = sniffMime(bytes);
      if (!mime || !DOCUMENT_TYPES[mime]) {
        input.value = '';
        this.error = 'Allowed document types are PDF, JPG, and PNG.';
        return;
      }
      this.requestAttachments = {
        ...this.requestAttachments,
        [key]: { file, fileName: file.name, sizeBytes: file.size },
      };
    } catch {
      input.value = '';
      this.error = 'Could not read the selected file.';
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  removeRequestAttachment(key: string) {
    const next = { ...this.requestAttachments };
    delete next[key];
    this.requestAttachments = next;
    this.changeDetector.markForCheck();
  }

  async createRequest() {
    if (this.loading || this.requestDuplicateMsg()) return;
    this.loading = true;
    this.error = '';
    try {
      const matching = this.matchingRequestRequirements();
      const usingSupporting = matching.length === 0 && !!this.requestAttachments['__supporting__'];
      const res = await this.call('/requests', 'POST', {
        ...this.requestForm,
        include_supporting_doc: usingSupporting,
      });

      const checklist: Array<{ id: string; requirement_id: string | null }> = res?.checklist ?? [];
      const keysToUpload = matching.length
        ? matching.map((r) => String(r.id)).filter((id) => !!this.requestAttachments[id])
        : usingSupporting
          ? ['__supporting__']
          : [];

      let uploadedCount = 0;
      const uploadErrors: string[] = [];
      for (const reqKey of keysToUpload) {
        const attachment = this.requestAttachments[reqKey];
        const snap = checklist.find((c) => c.requirement_id === reqKey);
        if (!attachment || !snap?.id) continue;
        const form = new FormData();
        form.append('file', attachment.file);
        form.append('requirement_id', String(snap.id));
        const validUntil = this.requestAttachmentValidUntil[reqKey];
        if (validUntil) form.append('valid_until', String(validUntil));
        try {
          await this.call(`/requests/${res.id}/documents`, 'POST', undefined, form);
          uploadedCount++;
        } catch (err: any) {
          uploadErrors.push(`${attachment.fileName}: ${err?.message || 'upload failed'}`);
        }
      }

      const isRehoming = this.requestForm.service_type === 'rehoming';
      if (uploadErrors.length) {
        this.error = `Request submitted, but some attachments failed: ${uploadErrors.join('; ')}`;
      }
      this.notice = uploadedCount
        ? `${isRehoming ? 'Pet rehoming' : 'Relocation'} request submitted with ${uploadedCount} attached document(s) for staff review.`
        : isRehoming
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
      this.requestAttachments = {};
      this.requestAttachmentValidUntil = {};
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
    }
  }

  // ---- Rehoming Board Actions
  onRehomingPetChange() {
    const selected = this.pets.find((p) => p.id === this.rehomingForm.pet_id);
    if (selected) {
      this.rehomingForm.spayed_neutered = !!selected.spayed_neutered;
    }
  }

  async createRehomingListing() {
    if (this.loading || this.listingDuplicateMsg()) return;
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

  openApproveAdoptionModal(listing: Row, appRow: Row) {
    this.approveAdoptionModal = { listing, app: appRow, submitting: false, error: '' };
    this.changeDetector.markForCheck();
  }

  async confirmApproveAdoption() {
    if (!this.approveAdoptionModal) return;
    this.approveAdoptionModal.submitting = true;
    this.approveAdoptionModal.error = '';
    this.changeDetector.markForCheck();
    const { listing, app } = this.approveAdoptionModal;
    this.error = '';
    try {
      const res = await this.call(
        `/rehoming/${listing.id}/applications/${app.id}/decision`,
        'POST',
        { decision: 'approved' },
      );
      this.approveAdoptionModal = null;
      this.notice = `Approved ${app.applicant_name}! Listing for ${listing.pet_name} closed automatically${res.request_id ? ' and a tracked rehoming transfer has started.' : '.'}`;
      this.changeDetector.detectChanges();
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      if (this.approveAdoptionModal) {
        this.approveAdoptionModal.submitting = false;
        this.approveAdoptionModal.error = e.message;
      }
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
          ? `Approved ${appRow.applicant_name}! Listing for ${listing.pet_name} closed automatically${res.request_id ? ' and a tracked rehoming transfer has started.' : '.'}`
          : `Application from ${appRow.applicant_name} declined.`;
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      this.changeDetector.markForCheck();
    }
  }

  openRemoveListingModal(listing: Row) {
    this.removeListingModal = { listing, submitting: false, error: '' };
    this.changeDetector.markForCheck();
  }

  async confirmRemoveListing() {
    if (!this.removeListingModal) return;
    this.removeListingModal.submitting = true;
    this.removeListingModal.error = '';
    this.changeDetector.markForCheck();
    const listing = this.removeListingModal.listing;
    this.error = '';
    try {
      await this.call(`/rehoming/${listing.id}`, 'DELETE');
      this.removeListingModal = null;
      this.data = this.data.filter((item) => item.id !== listing.id);
      this.notice = `Rehoming listing for ${listing.pet_name} removed.`;
      this.changeDetector.detectChanges();
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      if (this.removeListingModal) {
        this.removeListingModal.submitting = false;
        this.removeListingModal.error = e.message;
      }
    } finally {
      this.changeDetector.detectChanges();
    }
  }

  async openTransferFromRehoming(requestId: string) {
    if (!requestId) return;
    await this.openRequestFromOverview({ id: requestId });
  }

  async assignStaffFromRehoming(item: Row, staffId: string) {
    if (!item?.request_id) return;
    this.error = '';
    try {
      await this.call(`/requests/${item.request_id}/assignment`, 'POST', { staff_id: staffId || null });
      this.notice = 'Rehoming transfer staff coordinator updated.';
      await this.loadView();
    } catch (e: any) {
      this.error = e.message;
      this.changeDetector.markForCheck();
    }
  }

  rehomingStatusBadge(item: Row): { text: string; tone: string } {
    if (item.status === 'open') {
      return { text: 'Open for Adoption', tone: 'completed' };
    }
    if (item.approved_adopter_name || item.status === 'matched' || item.status === 'completed') {
      if (item.transfer_status === 'completed' || item.status === 'completed') {
        return { text: 'Adopted', tone: 'verified' };
      }
      return { text: 'Being Adopted', tone: 'scheduled' };
    }
    return { text: 'Adopted', tone: 'verified' };
  }

  canOwnerRemoveListing(item: Row): boolean {
    if (this.role !== 'owner' || item.owner_id !== this.user?.id) return false;
    if (item.is_direct_request) return false;
    if (item.approved_adopter_id || item.approved_adopter_name) return false;
    return item.status === 'open' || item.status === 'closed';
  }

  rehomingCounts() {
    const uid = this.user?.id;
    return {
      all: this.data.length,
      open: this.data.filter((l) => l.status === 'open').length,
      closed: this.data.filter((l) => l.status !== 'open').length,
      mine: this.data.filter((l) => l.owner_id === uid).length,
      applied: this.data.filter((l) => !!l.already_applied).length,
      inquiries: this.data.filter((l) => l.status === 'open' && Number(l.pending_inquiries ?? 0) > 0).length,
    };
  }

  filteredListings(): Row[] {
    let items = this.data;
    if (this.rehomingFilter === 'open') {
      items = items.filter((l) => l.status === 'open');
    } else if (this.rehomingFilter === 'closed') {
      items = items.filter((l) => l.status !== 'open');
    } else if (this.rehomingFilter === 'mine') {
      items = items.filter((l) => l.owner_id === this.user?.id);
    } else if (this.rehomingFilter === 'applied') {
      items = items.filter((l) => !!l.already_applied);
    } else if (this.rehomingFilter === 'inquiries') {
      items = items.filter((l) => l.status === 'open' && Number(l.pending_inquiries ?? 0) > 0);
    }
    if (this.rehomingSpeciesFilter) {
      items = items.filter((l) => String(l.species ?? '') === this.rehomingSpeciesFilter);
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
    if (this.loading || this.accountDuplicateMsg()) return;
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
    } finally {
      this.changeDetector.detectChanges();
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
    if (this.loading || this.requirementDuplicateMsg()) return;
    this.loading = true;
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
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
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
    } finally {
      this.changeDetector.detectChanges();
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
    if (this.loading || this.scheduleDuplicateMsg()) return;
    this.loading = true;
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
    } finally {
      this.loading = false;
      this.changeDetector.detectChanges();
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
    this.error = '';
    try {
      this.scheduleDetails = await this.call(`/schedules/${row.id}`);
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.changeDetector.detectChanges();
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
    } finally {
      this.changeDetector.detectChanges();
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
    } finally {
      this.changeDetector.detectChanges();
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
    } finally {
      this.changeDetector.detectChanges();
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
    } finally {
      this.changeDetector.detectChanges();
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
    if (!row?.id) return;
    this.error = '';
    this.openingRequestId = String(row.id);
    this.changeDetector.detectChanges();
    try {
      this.requestDetails = await this.call(`/requests/${row.id}`);
    } catch (e: any) {
      this.error = e.message;
    } finally {
      this.openingRequestId = '';
      this.changeDetector.detectChanges();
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
    } finally {
      this.changeDetector.detectChanges();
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
