import { isFirebaseConfigured } from '../environments/firebase.config';
import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    })
      .compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should offer sign-in and owner-only sign-up', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Every journey');
    expect(compiled.querySelector('input[autocomplete="username"]')).toBeTruthy();
    expect(compiled.textContent).toContain('Create an account');
  });

   it('should show the setup banner only while the Firebase settings are placeholders', async () => {
     const fixture = TestBed.createComponent(App);
     await fixture.whenStable();
     fixture.detectChanges();
     const compiled = fixture.nativeElement as HTMLElement;
     const bannerShown = (compiled.textContent ?? '').includes('Firebase is not set up yet');
     expect(bannerShown).toBe(!isFirebaseConfigured);
   });

  it('should show the sign-up form without any role selector', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    fixture.componentInstance.setAuthMode('signup');
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('input[name="signupEmail"]')).toBeTruthy();
    expect(compiled.querySelector('input[name="signupConfirm"]')).toBeTruthy();
    expect(compiled.querySelector('select')).toBeNull();
  });

  it('should reject mismatched passwords before calling the server', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    app.signup = { name: 'Ana', email: 'ana@example.test', password: 'abc', password_confirm: 'xyz', website: '' };
    await app.signUp();
    expect(app.error).toContain('do not match');
    expect(app.user).toBeNull();
  });

  it('should provide a forgot-password email reset flow on the sign-in screen', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Forgot password?');
    fixture.componentInstance.setAuthMode('reset');
    fixture.detectChanges();
    expect(compiled.querySelector('input[name="resetEmail"]')).toBeTruthy();
    expect(compiled.textContent).toContain('Send reset link to email');
  });

  it('should separate Admin and Staff navigation per requirements', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;

    app.user = { id: 'a1', name: 'Admin', email: 'admin@test.ph', role: 'admin' };
    const adminViews = app.nav.map((n) => n[0]);
    expect(adminViews).not.toContain('schedule');
    expect(adminViews).not.toContain('documents');
    expect(adminViews).toContain('users');
    expect(adminViews).toContain('requirements');

    app.user = { id: 's1', name: 'Staff', email: 'staff@test.ph', role: 'staff' };
    const staffViews = app.nav.map((n) => n[0]);
    expect(staffViews).toContain('schedule');
    expect(staffViews).toContain('documents');
    expect(staffViews).toContain('profile');
  });

  it('should toggle mobile navigation drawer and provide role-aware bottom nav tabs', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app.mobileNavOpen).toBe(false);
    app.toggleMobileNav();
    expect(app.mobileNavOpen).toBe(true);
    app.closeMobileNav();
    expect(app.mobileNavOpen).toBe(false);

    app.user = { id: 's1', name: 'Staff', email: 'staff@test.ph', role: 'staff' };
    expect(app.mobileBottomNav.map((n) => n[0])).toEqual(['overview', 'requests', 'documents', 'schedule']);

    app.user = { id: 'a1', name: 'Admin', email: 'admin@test.ph', role: 'admin' };
    expect(app.mobileBottomNav.map((n) => n[0])).toEqual(['overview', 'users', 'requests', 'reports']);
    expect(app.nav.map((n) => n[0])).toContain('rehoming');

    app.user = { id: 'o1', name: 'Owner', email: 'owner@test.ph', role: 'owner' };
    expect(app.mobileBottomNav.map((n) => n[0])).toEqual(['overview', 'pets', 'requests', 'rehoming']);
    expect(app.nav.map((n) => n[0])).toContain('rehoming');
  });

  it('should hold newly signed-up users on the Verify Your Email screen until verified', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    app.call = async (path: string) => {
      if (path === '/register') {
        return {
          user: null,
          email_verification_required: true,
          email: 'owner@gmail.com',
          name: 'Ana Cruz',
          verification_email_sent: true,
          verification_email_error: null,
          csrf: '',
        };
      }
      return { user: null, csrf: '' };
    };

    app.signup = {
      name: 'Ana Cruz',
      email: 'owner@gmail.com',
      password: 'Valid-Password9!',
      password_confirm: 'Valid-Password9!',
      website: '',
    };
    await app.signUp();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(app.user).toBeNull();
    expect(app.authMode).toBe('verify');
    expect(app.verifyEmail).toBe('owner@gmail.com');
    expect(compiled.textContent).toContain('Check your email to verify');
    expect(compiled.textContent).toContain('Yes, I verified');
    expect(compiled.textContent).toContain('Resend verification email');
    app.ngOnDestroy();
  });

  it('should block unverified users on login and unlock automatically when verified', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    let verified = false;
    app.call = async (path: string) => {
      if (path === '/login') {
        return {
          user: null,
          email_verification_required: true,
          email: 'owner@gmail.com',
          name: 'Ana Cruz',
          csrf: '',
        };
      }
      if (path === '/email/check-verification') {
        if (!verified) return { verified: false, email: 'owner@gmail.com' };
        return {
          verified: true,
          user: { id: 'u1', name: 'Ana Cruz', email: 'owner@gmail.com', role: 'owner' },
          csrf: '',
        };
      }
      if (path === '/dashboard') return { stats: {}, recent: [] };
      return { user: null, csrf: '' };
    };

    app.login = { email: 'owner@gmail.com', password: 'Valid-Password9!' };
    await app.signIn();
    expect(app.user).toBeNull();
    expect(app.authMode).toBe('verify');
    expect(app.error).toContain('not verified yet');

    await app.checkEmailVerification(false);
    expect(app.user).toBeNull();
    expect(app.error).toContain('haven’t detected');

    verified = true;
    app.onWindowFocus();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(app.user?.email).toBe('owner@gmail.com');
    expect(app.authMode).toBe('signin');
    app.ngOnDestroy();
  });

  it('should guide unverified admin-created staff accounts to set their password via email link', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    let resentSetup = false;
    app.call = async (path: string) => {
      if (path === '/login') {
        return {
          user: null,
          email_verification_required: true,
          must_change_password: true,
          email: 'staff@gmail.com',
          name: 'Staff User',
          csrf: '',
        };
      }
      if (path === '/email/resend-password-setup') {
        resentSetup = true;
        return { ok: true, email: 'staff@gmail.com' };
      }
      return { user: null, csrf: '' };
    };

    app.login = { email: 'staff@gmail.com', password: 'PT-Temp9!2' };
    await app.signIn();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(app.user).toBeNull();
    expect(app.authMode).toBe('verify');
    expect(app.verifyNeedsPasswordSetup).toBe(true);
    expect(compiled.textContent).toContain('Set your password in email');
    expect(compiled.textContent).toContain('Send / resend password setup email');

    await app.resendPasswordSetupEmail();
    expect(resentSetup).toBe(true);
    expect(app.verifyNotice).toContain('staff@gmail.com');
  });

  it('should use a single email-verified password change flow in Account Profile', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    const owner = { id: 'o1', name: 'Hazel Joy', email: 'owner@gmail.com', role: 'owner' };
    let payload: any = null;
    app.call = async (path: string, _method = 'GET', body?: any) => {
      if (path === '/me') return { user: owner, csrf: '', signup_enabled: true };
      if (path === '/dashboard') return { stats: {}, recent: [] };
      if (path === '/password/reset-self') {
        payload = body;
        return { ok: true, email: owner.email };
      }
      return { user: owner, csrf: '' };
    };

    app.user = owner;
    app.view = 'profile';
    fixture.detectChanges();
    await fixture.whenStable();
    app.view = 'profile';
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Send password change link to email');
    expect(compiled.textContent).not.toContain('Reset password via email');
    expect(compiled.querySelector('input[name="profileNew"]')).toBeNull();

    app.passwordForm.current_password = 'Current-Pass9!';
    await app.sendOwnPasswordReset(true);
    fixture.detectChanges();

    expect(payload).toEqual({ require_current: true, current_password: 'Current-Pass9!' });
    expect(app.passwordChangeEmailSent).toBe(true);
    expect(compiled.textContent).toContain('Password change verification sent');
  });

  it('enforces Rehoming Board flow for owner, adopter, staff, and admin with automatic closure on adoption', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    const owner = { id: 'o1', name: 'Stephanie Sunshine', email: 'owner@gmail.com', role: 'owner' };
    const adopter = { id: 'o2', name: 'Sofia Mendoza', email: 'sofia@gmail.com', role: 'owner' };
    const staff = { id: 's1', name: 'Staff User', email: 'staff@gmail.com', role: 'staff' };
    const admin = { id: 'a1', name: 'Admin User', email: 'admin@gmail.com', role: 'admin' };
    const inquiry = {
      id: 'app1',
      applicant_id: 'o2',
      applicant_name: 'Sofia Mendoza',
      applicant_phone: '+63 917 555 0100',
      city: 'Cagayan de Oro',
      province: 'Misamis Oriental',
      home_environment: 'Quiet indoor home with avian vet nearby',
      status: 'submitted',
    };
    const listing: any = {
      id: 'l1',
      owner_id: 'o1',
      owner_name: 'Stephanie Sunshine',
      pet_id: 'p1',
      pet_name: 'Louie',
      species: 'Bird',
      breed: 'Parrot',
      location_city: 'Tagoloan',
      location_province: 'Misamis Oriental',
      rehoming_reason: 'Moving',
      status: 'open',
      pending_inquiries: 1,
      my_application: inquiry,
      already_applied: true,
      applications: [inquiry],
    };
    let deletedPath = '';
    let decisionPayload: any = null;
    let assignedStaffPayload: any = null;
    app.call = async (path: string, method = 'GET', body?: any) => {
      if (path === '/rehoming') return { items: [listing] };
      if (path === '/pets') return { items: [] };
      if (path === '/users') return { items: [{ id: 's1', name: 'Staff User', role: 'staff', active: true }] };
      if (path === '/rehoming/l1' && method === 'DELETE') {
        deletedPath = path;
        return { ok: true };
      }
      if (path === '/rehoming/l1/applications/app1/decision' && method === 'POST') {
        decisionPayload = body;
        listing.status = 'closed';
        listing.approved_adopter_id = 'o2';
        listing.approved_adopter_name = 'Sofia Mendoza';
        listing.request_id = 'req-rehome-1';
        listing.transfer_reference_no = 'PTH-261217-AA11BB';
        listing.transfer_status = 'request_submitted';
        inquiry.status = 'approved';
        return { ok: true, request_id: 'req-rehome-1', auto_closed: true };
      }
      if (path === '/requests/req-rehome-1/assignment' && method === 'POST') {
        assignedStaffPayload = body;
        listing.assigned_staff_id = body.staff_id;
        listing.assigned_staff_name = 'Staff User';
        return { ok: true };
      }
      return {};
    };

    // Staff: no Close listing or Remove listing button
    app.user = staff;
    app.view = 'rehoming';
    await app.loadView();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('Close listing');
    expect(el.textContent).not.toContain('Remove listing');
    expect(el.textContent).toContain('Pending inquiries');

    // Admin: no Close listing or Remove listing button either
    app.user = admin;
    await app.loadView();
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Close listing');
    expect(el.textContent).not.toContain('Remove listing');

    // Adopter: sees their own adoption inquiry card and status
    app.user = adopter;
    await app.loadView();
    fixture.detectChanges();
    expect(el.textContent).toContain('Your adoption inquiry');
    expect(el.textContent).not.toContain('Remove listing');

    // Owner: sees Remove listing with confirmation modal while open
    app.user = owner;
    await app.loadView();
    fixture.detectChanges();
    expect(el.textContent).toContain('Remove listing');
    expect(el.textContent).not.toContain('Close listing');

    const removeBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Remove listing'),
    );
    removeBtn?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Remove rehoming listing?');
    await app.confirmRemoveListing();
    expect(deletedPath).toBe('/rehoming/l1');

    // Approving an adopter automatically closes the listing, connects pipeline across Owner/Staff/Admin, and hides Remove listing
    const approveBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Approve & Adopt'),
    );
    approveBtn?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Approve Sofia Mendoza?');
    await app.confirmApproveAdoption();
    fixture.detectChanges();
    expect(decisionPayload).toEqual({ decision: 'approved' });
    expect(el.textContent).toContain('Being Adopted');
    expect(el.textContent).toContain('Listing closed automatically on adoption');
    expect(el.textContent).toContain('Upload docs & track');
    expect(el.textContent).not.toContain('Remove listing');

    // Admin assigns a Staff coordinator directly on the Rehoming Board card
    app.user = admin;
    await app.loadView();
    fixture.detectChanges();
    expect(el.textContent).toContain('Staff coordinator:');
    expect(el.textContent).toContain('Inspect transfer');
    await app.assignStaffFromRehoming(listing, 's1');
    fixture.detectChanges();
    expect(assignedStaffPayload).toEqual({ staff_id: 's1' });

    // Staff sees the assigned coordinator and Manage handover button on the Rehoming Board
    app.user = staff;
    await app.loadView();
    fixture.detectChanges();
    expect(el.textContent).toContain('Coordinator:');
    expect(el.textContent).toContain('Staff User');
    expect(el.textContent).toContain('Manage handover');
    app.ngOnDestroy();
  });

  it('shows Delete with confirmation on Submitted documents for staff', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    const staff = { id: 's1', name: 'Staff User', email: 'staff@gmail.com', role: 'staff' };
    const docRow = {
      id: 'r1:d1',
      request_id: 'r1',
      original_name: 'Louie_Veterinary_Health_Certificate.pdf',
      requirement_name: 'Veterinary Health Certificate',
      owner_name: 'Jillianekate Ejem',
      reference_no: 'PTR-261120-D1833C',
      mime_type: 'application/pdf',
      review_status: 'verified',
      reviewer_name: 'Admin',
      created_at: '2026-11-20 16:44:00',
    };
    let deletedPath = '';
    app.call = async (path: string, method = 'GET') => {
      if (path === '/documents') return { items: [docRow] };
      if (path === '/documents/r1:d1' && method === 'DELETE') {
        deletedPath = path;
        return { ok: true };
      }
      return {};
    };

    app.user = staff;
    app.view = 'documents';
    await app.loadView();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Delete');

    const deleteBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'Delete',
    );
    deleteBtn?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Delete submitted document?');
    await app.confirmDeleteDocument();
    expect(deletedPath).toBe('/documents/r1:d1');
  });

  it('removes Travel Crate & Weight and renders Document Requirements Attachment on relocation and rehoming request form', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    const owner = { id: 'o1', name: 'Hazel Joy', email: 'owner@gmail.com', role: 'owner' };
    app.call = async (path: string) => {
      if (path === '/requests') return { items: [] };
      if (path === '/pets') return { items: [{ id: 'p1', name: 'Louie', species: 'Bird' }] };
      if (path === '/requirements') {
        return {
          items: [
            { id: 'req1', name: 'Veterinary Health Certificate', active: true, service_type: null, is_required: true },
            { id: 'req2', name: 'Rehoming Transfer Agreement', active: true, service_type: 'rehoming', is_required: true },
          ],
        };
      }
      return {};
    };

    app.user = owner;
    app.view = 'requests';
    await app.loadView();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('TRAVEL CRATE & WEIGHT');
    expect(el.textContent).toContain('DOCUMENT REQUIREMENTS & ATTACHMENTS');
    expect(el.textContent).toContain('Veterinary Health Certificate');
    expect(el.textContent).not.toContain('Rehoming Transfer Agreement');

    const rehomingToggle = Array.from(el.querySelectorAll('.service-toggle button')).find((b) =>
      b.textContent?.includes('Pet Rehoming'),
    ) as HTMLButtonElement | undefined;
    rehomingToggle?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Rehoming Transfer Agreement');
  });

  it('renders the redesigned interactive dashboard for owner, staff, and admin roles', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    app.call = async (path: string) => {
      if (path === '/dashboard') {
        return {
          stats: {
            pets: 2,
            requests: 1,
            open_rehoming: 1,
            attention: 1,
            upcoming_pickups: 0,
            unread_notifications: 1,
            documents_pending: 2,
            documents_corrections: 0,
            active_users: 10,
            owners: 7,
            staff: 2,
            ongoing: 1,
            completed: 4,
          },
          recent: [
            {
              id: 'r1',
              pet_name: 'Louie',
              reference_no: 'PTR-261217-A1B2C3',
              service_type: 'relocation',
              relocation_type: 'air',
              origin_city: 'Cagayan de Oro',
              origin_province: 'Misamis Oriental',
              destination_city: 'Cebu City',
              destination_province: 'Cebu',
              requested_date: '2026-12-24',
              status: 'documents_verified',
            },
          ],
        };
      }
      if (path === '/pets') return { items: [] };
      return { items: [] };
    };

    // Owner dashboard
    app.user = { id: 'o1', name: 'Stephanie Sunshine', email: 'owner@test.ph', role: 'owner' };
    app.view = 'overview';
    await app.loadView();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Pet Owner Workspace');
    expect(el.textContent).toContain('Good to see you, Stephanie!');
    expect(el.textContent).toContain('Quick actions');
    expect(el.textContent).toContain('Compliance & readiness');
    expect(el.textContent).toContain('% complete');
    expect(el.textContent).not.toContain('Live workspace record');

    // Staff dashboard
    app.user = { id: 's1', name: 'Maria Santos', email: 'staff@test.ph', role: 'staff' };
    await app.loadView();
    fixture.detectChanges();
    expect(el.textContent).toContain('Staff Operations Desk');
    expect(el.textContent).toContain('Operations pulse');
    expect(el.textContent).toContain('Verify submitted documents');

    // Admin dashboard
    app.user = { id: 'a1', name: 'Admin User', email: 'admin@test.ph', role: 'admin' };
    await app.loadView();
    fixture.detectChanges();
    expect(el.textContent).toContain('System Administration');
    expect(el.textContent).toContain('Platform health snapshot');
  });

  it('opens the Request Details dossier modal immediately when clicking Open details in zoneless mode', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    const reqRow = {
      id: 'req-1',
      reference_no: 'PTR-261217-DD99EE',
      service_type: 'relocation',
      relocation_type: 'air',
      pet_name: 'Louie',
      species: 'Bird',
      breed: 'Parrot',
      origin_city: 'Tagoloan',
      origin_province: 'Misamis Oriental',
      destination_city: 'Cebu City',
      destination_province: 'Cebu',
      requested_date: '2026-12-25',
      status: 'request_submitted',
    };
    app.call = async (path: string) => {
      if (path === '/requests') return { items: [reqRow] };
      if (path === '/pets') return { items: [] };
      if (path === '/requirements') return { items: [] };
      if (path === '/requests/req-1') {
        await new Promise((r) => setTimeout(r, 15));
        return {
          request: reqRow,
          checklist: [{ id: 'c1', request_id: 'req-1', name: 'Veterinary Health Certificate', is_required: true }],
          history: [{ id: 'h1', new_status: 'request_submitted', notes: 'Submitted', created_at: '2026-12-17 03:00:00' }],
          document_history: [],
          vaccinations: [],
        };
      }
      return {};
    };

    app.user = { id: 'o1', name: 'Stephanie Sunshine', email: 'owner@test.ph', role: 'owner' };
    app.view = 'requests';
    await app.loadView();
    const el = fixture.nativeElement as HTMLElement;
    const openBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Open details'),
    ) as HTMLButtonElement | undefined;
    expect(openBtn).toBeTruthy();

    openBtn!.click();
    await new Promise((r) => setTimeout(r, 30));

    // Notice we did NOT call fixture.detectChanges() after the async promise resolved!
    expect(el.querySelector('.modal-dossier')).toBeTruthy();
    expect(el.textContent).toContain('Route checklist');
    expect(el.textContent).toContain('Print summary');
  });
});
