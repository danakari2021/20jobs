import { describe, expect, it } from 'vitest';
import { can, permissionsFor, ROLES } from '../shared/permissions';
import { getIndustry, INDUSTRIES, INDUSTRY_KEYS } from '../shared/industries';

describe('permissions', () => {
  it('keeps the cashier out of the catalog and settings', () => {
    expect(can('cashier', 'sales:create')).toBe(true);
    expect(can('cashier', 'products:write')).toBe(false);
    expect(can('cashier', 'settings:write')).toBe(false);
    expect(can('cashier', 'reports:read')).toBe(false);
  });

  it('gives the owner everything', () => {
    expect(permissionsFor('owner').length).toBeGreaterThanOrEqual(14);
    expect(can('owner', 'staff:manage')).toBe(true);
  });

  it('makes the auditor read-only', () => {
    const auditor = permissionsFor('auditor');
    expect(auditor.every((permission) => permission.endsWith(':read'))).toBe(true);
    expect(can('auditor', 'sales:void')).toBe(false);
  });

  it('defines a matrix for every role', () => {
    for (const role of ROLES) expect(Array.isArray(permissionsFor(role))).toBe(true);
  });
});

describe('industry templates', () => {
  it('ships exactly twenty templates with unique keys', () => {
    expect(INDUSTRIES).toHaveLength(20);
    expect(new Set(INDUSTRY_KEYS).size).toBe(20);
  });

  it('localizes every template name into four languages', () => {
    for (const industry of INDUSTRIES) {
      for (const locale of ['en', 'fa', 'ckb', 'ar'] as const) {
        expect(industry.names[locale]?.length ?? 0).toBeGreaterThan(0);
      }
    }
  });

  it('never enables an irrelevant module for service businesses', () => {
    const salon = getIndustry('salon');
    expect(salon.modules).not.toContain('inventory');
    expect(salon.term).toBe('services');
    const grocery = getIndustry('grocery');
    expect(grocery.modules).toContain('inventory');
    expect(grocery.weightBased).toBe(true);
  });

  it('falls back to a valid template for unknown keys', () => {
    expect(getIndustry('not-a-real-industry').key).toBe('grocery');
  });
});
