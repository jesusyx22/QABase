-- Soporte de sincronización directa, auto-sync y circuit breaker de Mesa de Ayuda.

ALTER TABLE helpdesk_sync_state ADD COLUMN auto_sync_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE helpdesk_sync_state ADD COLUMN interval_minutes INTEGER NOT NULL DEFAULT 15;
ALTER TABLE helpdesk_sync_state ADD COLUMN auth_blocked INTEGER NOT NULL DEFAULT 0;
