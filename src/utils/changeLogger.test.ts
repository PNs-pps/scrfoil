import { describe, it, expect } from 'vitest';
import {
  buildChangeLogEntry,
  buildCutRecordUpdateChanges,
  buildFoilRollCreateChanges,
  buildFoilRollUpdateChanges,
  buildRoleChangeChanges,
  buildSandwichCreateChanges,
  buildZeroOutChanges,
  computeVisibilityScope,
  filterChangeLogsByRole,
} from './changeLogger';
import { FoilRoll, PuSandwichCutRecord, StockCutRecord } from '../types';

describe('changeLogger diff engine & RBAC scoping', () => {
  it('tags visibilityScope accurately for staff vs admin actions', () => {
    expect(computeVisibilityScope('CREATE', 'foil_roll')).toBe('staff_visible');
    expect(computeVisibilityScope('UPDATE', 'foil_cut')).toBe('staff_visible');
    expect(computeVisibilityScope('ADJUST', 'cycle_count')).toBe('staff_visible');
    expect(computeVisibilityScope('REALLOCATE', 'foil_cut')).toBe('staff_visible');
    expect(computeVisibilityScope('DELETE', 'foil_cut')).toBe('admin_only');
    expect(computeVisibilityScope('ROLE_CHANGE', 'staff_access')).toBe('admin_only');
    expect(computeVisibilityScope('ADJUST', 'integrity_fix')).toBe('admin_only');
  });

  it('filters change logs properly per role tier', () => {
    const staffEntry = buildChangeLogEntry({
      action: 'CREATE',
      module: 'foil_cut',
      targetId: 'cut-1',
      targetLabel: 'SO 6911380',
      actorEmail: 'staff@factory.com',
      actorRole: 'staff',
      changes: [],
    });
    const adminEntry = buildChangeLogEntry({
      action: 'DELETE',
      module: 'foil_roll',
      targetId: 'roll-1',
      targetLabel: 'VIP36 #02',
      actorEmail: 'sorryco@gmail.com',
      actorRole: 'admin',
      changes: [],
    });

    const all = [staffEntry, adminEntry];
    expect(filterChangeLogsByRole(all, 'admin')).toHaveLength(2);
    expect(filterChangeLogsByRole(all, 'staff')).toEqual([staffEntry]);
    expect(filterChangeLogsByRole(all, 'visitor')).toEqual([]);
  });

  it('records added values for new foil roll creation', () => {
    const roll: FoilRoll = {
      id: 'roll-1',
      lotNumber: 'VIP36',
      rollNumber: '02',
      width: 830,
      pattern: 'ไม้เข้ม',
      totalMeters: 1500,
      remainingMeters: 1500,
      usedMeters: 0,
      ngMeters: 0,
      dateReceived: '2026-11-25',
      status: 'active',
      createdAt: '2026-11-25T08:00:00Z',
    };
    const changes = buildFoilRollCreateChanges(roll);
    expect(changes.every((c) => c.changeKind === 'add')).toBe(true);
    expect(changes.find((c) => c.field === 'totalMeters')?.newValue).toBe(1500);
    expect(changes.find((c) => c.field === 'lotNumber')?.newValue).toBe('VIP36');
  });

  it('computes field-level old -> new diffs with numeric delta on updates', () => {
    const oldRoll: FoilRoll = {
      id: 'roll-1',
      lotNumber: 'VIP36',
      rollNumber: '02',
      width: 830,
      pattern: 'ไม้เข้ม',
      totalMeters: 1500,
      remainingMeters: 500,
      usedMeters: 950,
      ngMeters: 50,
      dateReceived: '2026-11-01',
      status: 'active',
      notes: '',
      createdAt: '2026-11-01T08:00:00Z',
    };
    const newRoll: FoilRoll = {
      ...oldRoll,
      remainingMeters: 480,
      notes: 'ตรวจนับเพิ่ม',
    };
    const changes = buildFoilRollUpdateChanges(oldRoll, newRoll);
    const remDiff = changes.find((c) => c.field === 'remainingMeters');
    const noteDiff = changes.find((c) => c.field === 'notes');
    expect(remDiff).toMatchObject({
      changeKind: 'update',
      oldValue: 500,
      newValue: 480,
      delta: -20,
      unit: 'ม.',
    });
    expect(noteDiff).toMatchObject({
      changeKind: 'add',
      oldValue: null,
      newValue: 'ตรวจนับเพิ่ม',
    });
  });

  it('tracks cut record updates and zero-out adjustments accurately', () => {
    const oldCut: StockCutRecord = {
      id: 'cut-1',
      foilId: 'roll-1',
      lotNumber: 'VIP36',
      rollNumber: '02',
      width: 830,
      pattern: 'ไม้เข้ม',
      soNumber: 'so6911380',
      usedMeters: 100,
      ngMeters: 10,
      totalDeducted: 110,
      remainingBefore: 500,
      remainingAfter: 390,
      usageDate: '2026-11-25',
      recordedDate: '2026-11-25',
      recordedBy: 'staff@factory.com',
      createdAt: '2026-11-25T08:00:00Z',
    };
    const cutChanges = buildCutRecordUpdateChanges(oldCut, {
      ...oldCut,
      usedMeters: 120,
      totalDeducted: 130,
    });
    expect(cutChanges.find((c) => c.field === 'usedMeters')?.delta).toBe(20);
    expect(cutChanges.find((c) => c.field === 'totalDeducted')?.delta).toBe(20);

    const roll: FoilRoll = {
      id: 'roll-1',
      lotNumber: 'VIP36',
      rollNumber: '02',
      width: 830,
      pattern: 'ไม้เข้ม',
      totalMeters: 1500,
      remainingMeters: 24.5,
      usedMeters: 1400,
      ngMeters: 75.5,
      dateReceived: '2026-11-01',
      status: 'active',
      createdAt: '2026-11-01T08:00:00Z',
    };
    const zeroChanges = buildZeroOutChanges(roll, true);
    expect(zeroChanges[0]).toMatchObject({
      field: 'remainingMeters',
      oldValue: 24.5,
      newValue: 0,
      delta: -24.5,
    });
  });

  it('tracks sandwich creation and staff role changes', () => {
    const sandwich: PuSandwichCutRecord = {
      id: 'sw-1',
      soNumber: 'so6911400',
      productionDate: '2026-11-25',
      coilColor: 'ขาว',
      thickness: '0.35',
      coilNumber: 'C-01',
      weightBefore: 1200,
      weightAfter: 1050,
      weightUsed: 150,
      steelOrigin: 'เหล็กนอก',
      soLengthMeters: 80,
      createdAt: '2026-11-25T09:00:00Z',
    };
    const swChanges = buildSandwichCreateChanges(sandwich);
    expect(swChanges.find((c) => c.field === 'weightUsed')?.newValue).toBe(150);

    const roleChanges = buildRoleChangeChanges(
      'op@factory.com',
      {
        id: 'op_at_factory_com',
        email: 'op@factory.com',
        displayName: 'OP 1',
        role: 'staff',
        isActive: true,
        updatedAt: '2026-11-25T08:00:00Z',
        updatedBy: 'sorryco@gmail.com',
      },
      {
        id: 'op_at_factory_com',
        email: 'op@factory.com',
        displayName: 'OP 1',
        role: 'admin',
        isActive: true,
        updatedAt: '2026-11-25T09:00:00Z',
        updatedBy: 'sorryco@gmail.com',
      }
    );
    expect(roleChanges).toHaveLength(1);
    expect(roleChanges[0]).toMatchObject({
      field: 'role',
      oldValue: 'staff',
      newValue: 'admin',
    });
  });
});
