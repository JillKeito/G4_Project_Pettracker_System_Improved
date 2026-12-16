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
});
