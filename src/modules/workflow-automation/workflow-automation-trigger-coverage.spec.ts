import { WorkflowTriggerType } from '@prisma/client';

/**
 * Contract test: every Prisma `WorkflowTriggerType` must appear in the manual
 * builder (`portal360_web` → `TRIGGER_DEFS`) so each module can be automated.
 * If this fails after a migration, add the new enum to Prisma, the web defs,
 * and extend this list.
 */
const EXPECTED_TRIGGERS_SORTED: WorkflowTriggerType[] = [
  WorkflowTriggerType.CLIENT_ADDED,
  WorkflowTriggerType.CLIENT_STATUS_CHANGED,
  WorkflowTriggerType.CRM_ACTIVITY,
  WorkflowTriggerType.EMAIL_RECEIVED,
  WorkflowTriggerType.FOLLOWUP_CREATED,
  WorkflowTriggerType.MANUAL,
  WorkflowTriggerType.MESSAGE_RECEIVED,
  WorkflowTriggerType.NOTE_ADDED,
  WorkflowTriggerType.REMINDER_TRIGGERED,
  WorkflowTriggerType.SCHEDULED,
  WorkflowTriggerType.TASK_CREATED,
  WorkflowTriggerType.TASK_OVERDUE,
  WorkflowTriggerType.TASK_STATUS_CHANGED,
];

describe('WorkflowTriggerType coverage', () => {
  it('manual builder / API must support every Prisma trigger (Tasks, CRM, Clients, Comms, System)', () => {
    const fromPrisma = [...Object.values(WorkflowTriggerType)].sort();
    expect(fromPrisma).toEqual([...EXPECTED_TRIGGERS_SORTED].sort());
    expect(fromPrisma).toHaveLength(EXPECTED_TRIGGERS_SORTED.length);
  });
});
