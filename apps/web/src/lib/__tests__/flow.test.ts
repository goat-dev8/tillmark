import { describe, expect, it } from 'vitest';
import { computeFlowSteps, flowProgress, type FlowInput } from '../../components/flow';

const BASE: FlowInput = {
  connected: false,
  created: false,
  demoVerified: null,
  paidCount: null,
  latestPaidTx: null,
};

describe('computeFlowSteps', () => {
  it('fresh visitor: connect is current, create is next, sign + proof are done on recorded facts', () => {
    const steps = computeFlowSteps(BASE);
    expect(steps.map((s) => s.state)).toEqual(['current', 'next', 'done', 'done']);
    expect(steps[2].tag).toBe('RECORDED');
    expect(steps[2].sub).toContain('4,627-byte ML-DSA-87 sig');
    expect(steps[3].tag).toBe('RECORDED');
    expect(steps[3].sub).toContain('7 paid');
  });

  it('connected visitor: create becomes current', () => {
    const steps = computeFlowSteps({ ...BASE, connected: true });
    expect(steps.map((s) => s.state)).toEqual(['done', 'current', 'done', 'done']);
  });

  it('invoice created: create is done', () => {
    const steps = computeFlowSteps({ ...BASE, connected: true, created: true });
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'done']);
    expect(steps[1].sub).toContain('saved on this device');
  });

  it('live verify() true: sign step is LIVE and names pqcVerify', () => {
    const steps = computeFlowSteps({ ...BASE, demoVerified: true });
    expect(steps[2].state).toBe('done');
    expect(steps[2].tag).toBe('LIVE');
    expect(steps[2].sub).toContain('pqcVerify');
  });

  it('live verify() false: sign step is not claimed done', () => {
    const steps = computeFlowSteps({ ...BASE, demoVerified: false });
    expect(steps[2].state).toBe('next');
    expect(steps[2].sub).toContain('does not verify');
    const created = computeFlowSteps({ ...BASE, demoVerified: false, connected: true, created: true });
    expect(created[2].state).toBe('current');
  });

  it('live indexer count: proof step is LIVE with the latest tx', () => {
    const steps = computeFlowSteps({ ...BASE, paidCount: 4, latestPaidTx: '0x2df33274…' });
    expect(steps[3].state).toBe('done');
    expect(steps[3].tag).toBe('LIVE');
    expect(steps[3].sub).toContain('4 paid on v2');
    expect(steps[3].sub).toContain('0x2df33274…');
  });

  it('indexer reports zero v2 pays: proof step is current, never faked done', () => {
    const steps = computeFlowSteps({ ...BASE, paidCount: 0 });
    expect(steps[3].state).toBe('current');
    expect(steps[3].tag).toBe('LIVE');
  });
});

describe('flowProgress', () => {
  it('fresh visitor starts at 1/3 — the chain already proved steps 3–4', () => {
    expect(flowProgress(computeFlowSteps(BASE))).toBeCloseTo(1 / 3);
  });

  it('connected visitor is at 2/3, all done is 1, nothing done is 0', () => {
    expect(flowProgress(computeFlowSteps({ ...BASE, connected: true }))).toBeCloseTo(2 / 3);
    expect(flowProgress(computeFlowSteps({ ...BASE, connected: true, created: true }))).toBe(1);
    expect(flowProgress(computeFlowSteps({ ...BASE, demoVerified: false, paidCount: 0 }))).toBe(0);
  });
});
