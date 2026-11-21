import { test, expect } from 'vitest';
import { isSimulatedMac, SIM_MAC_PREFIX } from '../../../shared/simMac.js';

test('02:51:4d… is simulated, in any notation and case', () => {
  expect(SIM_MAC_PREFIX).toBe('02514d');
  for (const m of ['02514d000001', '02:51:4D:00:00:01', '02-51-4d-aa-bb-cc', ' 02514D123456 ']) expect(isSimulatedMac(m)).toBe(true);
});

test('real a4:c1:38… and anything else is not simulated', () => {
  for (const m of ['a4c1384167e1', 'A4:C1:38:41:67:E1', 'aa', '02514e000001', '', null, undefined, 42]) expect(isSimulatedMac(m)).toBe(false);
});
