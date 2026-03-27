-- Kanban-style workflow: add REVIEW between IN_PROGRESS and COMPLETED.
ALTER TYPE "TaskStatus" ADD VALUE 'REVIEW';
