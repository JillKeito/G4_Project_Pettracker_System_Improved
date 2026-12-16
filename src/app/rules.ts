// Pure business rules shared by the data layer and the unit tests (no Firebase imports here).

export const STATUSES = [
  'request_submitted', 'request_confirmed', 'documents_pending', 'documents_under_review',
  'corrections_required', 'documents_verified', 'pickup_scheduled', 'picked_up', 'in_transit',
  'arrived', 'released', 'completed', 'cancelled',
] as const;

/** Allowed manual transitions performed by staff/admin. Mirrors the map in firestore.rules. */
export const TRANSITIONS: Record<string, string[]> = {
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
};

export const MILESTONE_ORDER = [
  'request_submitted',
  'request_confirmed',
  'documents_under_review',
  'documents_verified',
  'pickup_scheduled',
  'picked_up',
  'in_transit',
  'arrived',
  'released',
  'completed',
] as const;

export const SERVICE_TYPES = ['relocation', 'rehoming'] as const;
export const LISTING_STATUSES = ['open', 'matched', 'completed', 'closed'] as const;
export const SERVICE_MODES = ['door_to_door', 'airport_to_airport', 'direct_handover'] as const;
export const CRATE_TYPES = ['hard_sided', 'soft_sided', 'needs_assistance'] as const;
export const TEMPERAMENTS = [
  'Calm & friendly',
  'Shy / anxious',
  'Uncomfortable with strangers',
  'Needs careful handling',
] as const;
export const DELAY_REASONS = [
  'None',
  'Typhoon / Weather Advisory',
  'Airline Flight Rescheduled',
  'Traffic / Road Closure',
  'Document Correction Needed',
  'Pet Health Hold',
  'Recipient Unavailable',
] as const;
export const HANDOVER_CONDITIONS = [
  'Healthy & alert',
  'Calm — needs rest & water',
  'Minor travel stress noted',
  'Veterinary check advised',
] as const;

export type ComplianceAlert = {
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
};

/** Evaluates Philippine domestic relocation & rehoming rules against the travel/handover date. */
export function assessPetTravelCompliance(
  request: {
    requested_date?: string | null;
    relocation_type?: string | null;
    service_type?: string | null;
    birth_date?: string | null;
    is_brachycephalic?: boolean | null;
    crate_dimensions_cm?: string | null;
    combined_weight_kg?: number | null;
  },
  vaccinations: Array<{ vaccine_name?: string | null; administered_on?: string | null; expires_on?: string | null }> = [],
  documents: Array<{ requirement_name?: string | null; valid_until?: string | null; review_status?: string | null }> = [],
): ComplianceAlert[] {
  const alerts: ComplianceAlert[] = [];
  const travelDateStr = String(request.requested_date ?? '');
  const travelDate = isDate(travelDateStr) ? new Date(travelDateStr + 'T00:00:00Z') : null;
  const isAir = request.relocation_type === 'air';
  const isAirOrSea = isAir || request.relocation_type === 'sea';

  // 1. Minimum age check (3.5 months / 105 days for PH domestic flights)
  if (isAir && travelDate && request.birth_date && isDate(request.birth_date)) {
    const birth = new Date(request.birth_date + 'T00:00:00Z');
    const ageDays = Math.floor((travelDate.getTime() - birth.getTime()) / 86400000);
    if (ageDays < 105) {
      alerts.push({
        severity: 'error',
        title: 'Minimum domestic flight age not met',
        detail: `Pet will be ~${Math.max(0, Math.round(ageDays / 30 * 10) / 10)} months old on ${travelDateStr}. Philippine domestic airlines require dogs and cats to be at least 3.5 months old.`,
      });
    }
  }

  // 2. Brachycephalic (snub-nosed) airline caution
  if (isAir && request.is_brachycephalic) {
    alerts.push({
      severity: 'warning',
      title: 'Brachycephalic (snub-nosed) breed alert',
      detail: 'Confirm airline breed acceptance and heat/cargo embargoes before finalizing flight arrangements.',
    });
  }

  // 3. Anti-rabies 14-day waiting period & validity on travel/handover date
  const rabiesList = vaccinations.filter((v) => String(v.vaccine_name ?? '').toLowerCase().includes('rabies'));
  if (!rabiesList.length) {
    alerts.push({
      severity: 'warning',
      title: 'No anti-rabies vaccination on record',
      detail: 'Add an updated anti-rabies vaccination record (administered at least 14 days before travel/handover).',
    });
  } else if (travelDate) {
    const latest = [...rabiesList].sort((a, b) => String(b.administered_on ?? '').localeCompare(String(a.administered_on ?? '')))[0];
    if (latest.administered_on && isDate(latest.administered_on)) {
      const given = new Date(latest.administered_on + 'T00:00:00Z');
      const daysBefore = Math.floor((travelDate.getTime() - given.getTime()) / 86400000);
      if (daysBefore < 14) {
        alerts.push({
          severity: 'error',
          title: 'Anti-rabies 14-day waiting period',
          detail: `Rabies shot given on ${latest.administered_on} is only ${daysBefore} day(s) before ${travelDateStr}. First rabies vaccination must be at least 14 days prior.`,
        });
      }
    }
    if (latest.expires_on && isDate(latest.expires_on) && latest.expires_on < travelDateStr) {
      alerts.push({
        severity: 'error',
        title: 'Anti-rabies vaccination expires before departure',
        detail: `Rabies validity ends ${latest.expires_on}, prior to the scheduled date (${travelDateStr}). Renewal is required.`,
      });
    }
  }

  // 4. Uploaded document validity checked against actual travel/handover date
  if (travelDateStr) {
    for (const d of documents) {
      if (d.valid_until && isDate(d.valid_until) && d.valid_until < travelDateStr) {
        alerts.push({
          severity: 'error',
          title: `Document expires before ${travelDateStr}`,
          detail: `${d.requirement_name || 'Submitted document'} is valid only until ${d.valid_until} and must be renewed to cover the scheduled departure/handover date.`,
        });
      }
    }
  }

  // 5. BAI 3-day VHC & online shipping permit reminder
  if (isAirOrSea) {
    alerts.push({
      severity: 'info',
      title: 'PH BAI 3-day VHC & Shipping Permit window',
      detail: 'Veterinary Health Certificates are valid for 3 days from issuance; file the BAI Local Shipping Permit via nvqsd.bai.gov.ph 3 days before departure.',
    });
  }

  return alerts;
}

/** Matches an active route/rehoming requirement against a request's route, transport mode, and service type. */
export function matchesRequirement(
  rule: {
    active?: boolean | null;
    origin_province?: string | null;
    destination_province?: string | null;
    relocation_type?: string | null;
    service_type?: string | null;
  },
  originProvince: string,
  destinationProvince: string,
  relocationType: string,
  serviceType = 'relocation',
): boolean {
  const normVal = (v: unknown) => String(v ?? '').trim().toLowerCase();
  const ok = (want: unknown, have: string) => !normVal(want) || normVal(want) === normVal(have);
  return (
    rule.active === true &&
    ok(rule.origin_province, originProvince) &&
    ok(rule.destination_province, destinationProvince) &&
    ok(rule.relocation_type, relocationType) &&
    ok(rule.service_type, serviceType)
  );
}

export const canTransition = (from: string, to: string) => (TRANSITIONS[from] ?? []).includes(to);
export const isValidStatus = (s: string) => (STATUSES as readonly string[]).includes(s);
export const isValidServiceType = (s: string) => (SERVICE_TYPES as readonly string[]).includes(s);

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export const isWeightKg = (v: unknown) => {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean' || Array.isArray(v)) return false;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 500;
};

const COMMON = ['password1234', 'passw0rd1234', '123456789012', 'qwertyuiop12', 'letmein12345', 'welcome12345', 'administrator', 'pettrack12345', 'iloveyou1234', 'changeme1234'];

/** Returns a readable problem with the password, or null when it is acceptable. */
export function passwordProblem(password: string, email = '', name = ''): string | null {
  const chars = Array.from(password);
  if (chars.length < 6 || chars.length > 200) return 'Use a password between 6 and 200 characters.';
  const missing: string[] = [];
  if (!/[a-z]/.test(password)) missing.push('a lowercase letter');
  if (!/[A-Z]/.test(password)) missing.push('an uppercase letter');
  if (!/\d/.test(password)) missing.push('a number');
  if (!/[^a-zA-Z0-9]/.test(password)) missing.push('a special character (such as ! @ # $ %)');
  if (missing.length) return `Password must include ${missing.join(', ')}.`;
  if (new Set(chars).size < 5) return 'That password is too repetitive.';
  const lower = password.toLowerCase();
  if (COMMON.includes(lower)) return 'That password is too common.';
  const local = (email.split('@')[0] ?? '').toLowerCase();
  if (local.length >= 4 && lower.includes(local)) return 'The password must not contain your email name.';
  const first = (name.trim().split(/\s+/)[0] ?? '').toLowerCase();
  if (first.length >= 4 && lower.includes(first)) return 'The password must not contain your name.';
  return null;
}

/** Generates a strong default temporary password that satisfies passwordProblem(). */
export function generateDefaultPassword(prefix = 'PT'): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const special = '!@#$%&*';
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const pick = (pool: string, b: number) => pool[b % pool.length];
  return (
    `${prefix}-${pick(upper, bytes[0])}${pick(lower, bytes[1])}${pick(lower, bytes[2])}` +
    `${pick(digits, bytes[3])}${pick(digits, bytes[4])}${pick(upper, bytes[5])}` +
    `${pick(special, bytes[6])}${pick(digits, bytes[7])}`
  );
}

/** Neutralise spreadsheet formulas in CSV cells (CSV injection). */
export function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}

export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 190;

/** Largest document file kept inside a Firestore document (free Spark plan has no Cloud Storage). */
export const MAX_DOCUMENT_BYTES = 650 * 1024;
export const DOCUMENT_TYPES: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

/** Check the real file signature instead of trusting the file name or browser-supplied type. */
export function sniffMime(bytes: Uint8Array): string | null {
  const startsWith = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  return null;
}