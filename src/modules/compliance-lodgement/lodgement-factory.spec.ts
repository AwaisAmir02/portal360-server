import { generateLodgementsForEntity, EntityLodgementInput } from './lodgement-factory';

describe('LodgementFactory', () => {
  it('should generate expected lodgements for a COMPANY with quarterly BAS, NSW payroll/workcover, and ACN present', () => {
    const input: EntityLodgementInput = {
      entityId: 'ent-company-1',
      clientId: 'workspace-client-1',
      entityType: 'COMPANY',
      basEnabled: true,
      basFrequency: 'QUARTERLY',
      payrollEnabled: true,
      payrollState: 'NSW',
      workcoverEnabled: true,
      workcoverState: 'NSW',
      acn: '123456789',
    };

    const seeds = generateLodgementsForEntity(input);

    const types = seeds.map(s => s.lodgementType);

    // Rule 1: COMPANY always generates COMPANY_TAX_RETURN, STP_FINALISATION, TPAR, FBT_RETURN
    expect(types).toContain('COMPANY_TAX_RETURN');
    expect(types).toContain('STP_FINALISATION');
    expect(types).toContain('TPAR');
    expect(types).toContain('FBT_RETURN');

    // Rule 2: BAS (quarterly), IAS
    expect(types).toContain('BAS');
    expect(types).toContain('IAS');
    const basSeed = seeds.find(s => s.lodgementType === 'BAS');
    expect(basSeed?.frequency).toBe('QUARTERLY');
    const iasSeed = seeds.find(s => s.lodgementType === 'IAS');
    expect(iasSeed?.frequency).toBe('MONTHLY');

    // Rule 3: Payroll tax NSW + PAYG_WITHHOLDING
    expect(types).toContain('PAYROLL_TAX_NSW');
    expect(types).toContain('PAYG_WITHHOLDING');
    const prSeed = seeds.find(s => s.lodgementType === 'PAYROLL_TAX_NSW');
    expect(prSeed?.agency).toBe('Revenue NSW');
    expect(prSeed?.jurisdiction).toBe('NSW');

    // Rule 4: WorkCover for NSW
    expect(types).toContain('WORKCOVER_PREMIUM');
    const wcSeed = seeds.find(s => s.lodgementType === 'WORKCOVER_PREMIUM');
    expect(wcSeed?.agency).toBe('icare NSW');
    expect(wcSeed?.jurisdiction).toBe('NSW');

    // Rule 5: ASIC (due to COMPANY and ACN)
    expect(types).toContain('ASIC_ANNUAL_REVIEW');
    expect(types).toContain('ASIC_SOLVENCY_RESOLUTION');

    // Rule 6: Land Tax
    expect(types).toContain('LAND_TAX');

    // Check unique types
    const uniqueTypes = new Set(types);
    expect(types.length).toBe(uniqueTypes.size);
  });

  it('should generate expected lodgements for an INDIVIDUAL with no BAS, payroll, or workcover', () => {
    const input: EntityLodgementInput = {
      entityId: 'ent-indiv-1',
      clientId: 'workspace-client-1',
      entityType: 'INDIVIDUAL',
      basEnabled: false,
      payrollEnabled: false,
      workcoverEnabled: false,
    };

    const seeds = generateLodgementsForEntity(input);
    const types = seeds.map(s => s.lodgementType);

    // Should only have: INDIVIDUAL_TAX_RETURN, STP_FINALISATION, TPAR, LAND_TAX
    expect(types).toHaveLength(4);
    expect(types).toContain('INDIVIDUAL_TAX_RETURN');
    expect(types).toContain('STP_FINALISATION');
    expect(types).toContain('TPAR');
    expect(types).toContain('LAND_TAX');

    // Check unique types
    const uniqueTypes = new Set(types);
    expect(types.length).toBe(uniqueTypes.size);
  });

  it('should prevent duplicate lodgementTypes', () => {
    const input: EntityLodgementInput = {
      entityId: 'ent-partnership-1',
      clientId: 'workspace-client-1',
      entityType: 'PARTNERSHIP',
      basEnabled: true,
      basFrequency: 'QUARTERLY',
      payrollEnabled: true,
      payrollState: 'VIC',
      workcoverEnabled: true,
      workcoverState: 'VIC',
      acn: '123456789', // generates ASIC
    };

    const seeds = generateLodgementsForEntity(input);
    const types = seeds.map(s => s.lodgementType);

    const seen = new Set<string>();
    for (const t of types) {
      expect(seen.has(t)).toBe(false);
      seen.add(t);
    }
  });
});
