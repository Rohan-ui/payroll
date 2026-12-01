import { afterEach, describe, expect, it } from 'vitest';
import { parseUrlState } from './PayrollContext';

const open = (url: string) => window.history.replaceState(null, '', url);

afterEach(() => open('/'));

describe('which page an address opens', () => {
  it('keeps a page whose own tab shares a Settings tab name', () => {
    open('/onboarding?tab=documents');
    expect(parseUrlState().view).toBe('onboarding');
  });

  it('opens offboarding from its address, so a refresh stays there', () => {
    open('/offboarding');
    expect(parseUrlState().view).toBe('offboarding');
  });

  it('still opens Settings tabs from their links', () => {
    open('/?tab=documents');
    expect(parseUrlState().view).toBe('organization');
    open('/organization?tab=users');
    expect(parseUrlState().view).toBe('organization');
  });
});
