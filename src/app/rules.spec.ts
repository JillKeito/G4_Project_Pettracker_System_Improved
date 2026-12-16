import { describe, expect, it } from 'vitest';
import {
  assessPetTravelCompliance,
  canTransition,
  csvCell,
  generateDefaultPassword,
  isDate,
  isEmail,
  isValidServiceType,
  isValidStatus,
  isWeightKg,
  matchesRequirement,
  passwordProblem,
  sniffMime,
  STATUSES,
  TRANSITIONS,
} from './rules';

describe('relocation and rehoming workflow', () => {
  it('allows the happy path step by step', () => {
    const path = ['request_submitted', 'request_confirmed', 'documents_under_review', 'documents_verified', 'pickup_scheduled', 'picked_up', 'in_transit', 'arrived', 'released', 'completed'];
    for (let i = 0; i < path.length - 1; i++) expect(canTransition(path[i], path[i + 1])).toBe(true);
  });
  it('blocks skipping verification, jumping ahead and going backwards', () => {
    expect(canTransition('request_confirmed', 'documents_verified')).toBe(false);
    expect(canTransition('pickup_scheduled', 'in_transit')).toBe(false);
    expect(canTransition('picked_up', 'pickup_scheduled')).toBe(false);
  });
  it('treats completed and cancelled as final and rejects unknown statuses', () => {
    expect(canTransition('completed', 'cancelled')).toBe(false);
    expect(canTransition('cancelled', 'request_submitted')).toBe(false);
    expect(canTransition('bogus', 'completed')).toBe(false);
    expect(isValidStatus('bogus')).toBe(false);
  });
  it('only transitions between known statuses', () => {
    for (const [from, targets] of Object.entries(TRANSITIONS)) {
      expect(STATUSES as readonly string[]).toContain(from);
      for (const t of targets) expect(STATUSES as readonly string[]).toContain(t);
    }
  });
  it('accepts relocation and rehoming service types only', () => {
    expect(isValidServiceType('relocation')).toBe(true);
    expect(isValidServiceType('rehoming')).toBe(true);
    expect(isValidServiceType('boarding')).toBe(false);
  });
});

describe('validation', () => {
  it('accepts real dates only', () => {
    expect(isDate('2028-02-29')).toBe(true);
    expect(isDate('2026-02-30')).toBe(false);
    expect(isDate('11/07/2026')).toBe(false);
    expect(isDate("2026-01-01' OR '1'='1")).toBe(false);
  });
  it('checks weight and email', () => {
    expect(isWeightKg('12.5')).toBe(true);
    for (const bad of [0, -1, 501, 'heavy', null, true]) expect(isWeightKg(bad)).toBe(false);
    expect(isEmail('a@b.co')).toBe(true);
    expect(isEmail('not-an-email')).toBe(false);
  });
});

describe('password policy', () => {
  it('rejects short, repetitive, common and incomplete passwords', () => {
    expect(passwordProblem('Ab1!x')).not.toBeNull();
    expect(passwordProblem('abcdefghijkl')).not.toBeNull();
    expect(passwordProblem('aaaaaaaaaaaaaaaaaaaa')).not.toBeNull();
    expect(passwordProblem('Pettrack12345')).not.toBeNull();
  });
  it('requires lowercase, uppercase, a number and a special character at any length', () => {
    expect(passwordProblem('ABCDEF1!')).toContain('lowercase');
    expect(passwordProblem('abcdef1!')).toContain('uppercase');
    expect(passwordProblem('Abcdef!!')).toContain('number');
    expect(passwordProblem('Abcdef12')).toContain('special');
    expect(passwordProblem('correct horse battery staple')).not.toBeNull();
  });
  it('accepts passwords with all four character types', () => {
    expect(passwordProblem('Ab1!sh')).toBeNull();
    expect(passwordProblem('Tr1cky-Pa55w')).toBeNull();
    expect(passwordProblem('Correct-Horse-Battery-9')).toBeNull();
  });
  it('rejects passwords containing the email name or first name', () => {
    expect(passwordProblem('Marisol-Rules-99!', 'marisol@example.test')).not.toBeNull();
    expect(passwordProblem('Jonathan#Rules99', 'x@example.test', 'Jonathan Cruz')).not.toBeNull();
    expect(passwordProblem('Tr1cky-Pa55w-bo', 'bo@example.test')).toBeNull();
  });
  it('generates default staff passwords that satisfy the password policy', () => {
    for (let i = 0; i < 10; i++) {
      const generated = generateDefaultPassword('PT');
      expect(passwordProblem(generated, 'staff@pettrack.ph', 'Maria Santos')).toBeNull();
    }
  });
});

describe('uploads and exports', () => {
  it('detects the real file type from its first bytes', () => {
    expect(sniffMime(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]))).toBe('application/pdf');
    expect(sniffMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffMime(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]))).toBeNull();
  });
  it('neutralises spreadsheet formulas and quotes special characters in CSV', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('Dela Cruz, Juan')).toBe('"Dela Cruz, Juan"');
    expect(csvCell('plain')).toBe('plain');
  });
});

describe('Philippine domestic pet travel compliance', () => {
  it('flags underage pets, brachycephalic air breeds, 14-day rabies window, and docs expiring before departure', () => {
    const alerts = assessPetTravelCompliance(
      {
        requested_date: '2026-12-22',
        relocation_type: 'air',
        birth_date: '2026-10-15',
        is_brachycephalic: true,
        crate_dimensions_cm: null,
        combined_weight_kg: null,
      },
      [{ vaccine_name: 'Anti-Rabies Vaccine', administered_on: '2026-12-15', expires_on: '2027-12-15' }],
      [{ requirement_name: 'Veterinary Health Certificate', valid_until: '2026-12-20' }],
    );
    const titles = alerts.map((a) => a.title).join(' | ');
    expect(titles).toContain('Minimum domestic flight age');
    expect(titles).toContain('Brachycephalic');
    expect(titles).toContain('14-day waiting period');
    expect(titles).toContain('Document expires before 2026-12-22');
    expect(titles).not.toContain('Crate dimensions');
    expect(titles).toContain('BAI 3-day VHC');
  });

  it('matches active requirements by service type, transport mode, and provinces', () => {
    const req = {
      active: true,
      service_type: 'rehoming',
      relocation_type: 'ground',
      origin_province: 'Misamis Oriental',
      destination_province: null,
    };
    expect(matchesRequirement(req, 'misamis oriental', 'Cebu', 'ground', 'rehoming')).toBe(true);
    expect(matchesRequirement(req, 'Misamis Oriental', 'Cebu', 'air', 'rehoming')).toBe(false);
    expect(matchesRequirement(req, 'Misamis Oriental', 'Cebu', 'ground', 'relocation')).toBe(false);
    expect(matchesRequirement({ ...req, active: false }, 'Misamis Oriental', 'Cebu', 'ground', 'rehoming')).toBe(false);
  });

  it('passes clean compliant domestic ground rehoming with zero errors', () => {
    const alerts = assessPetTravelCompliance(
      {
        requested_date: '2026-12-22',
        relocation_type: 'ground',
        service_type: 'rehoming',
        birth_date: '2024-02-19',
        is_brachycephalic: false,
      },
      [{ vaccine_name: 'Anti-Rabies Vaccine', administered_on: '2026-07-01', expires_on: '2027-07-01' }],
      [{ requirement_name: 'Veterinary Health Certificate', valid_until: '2026-12-24' }],
    );
    expect(alerts.filter((a) => a.severity === 'error')).toHaveLength(0);
  });
});
