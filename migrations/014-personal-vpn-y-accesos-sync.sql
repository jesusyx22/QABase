-- Usuario VPN / IP fija en Personal QA, origen en asignaciones y registro de Excels de firewall procesados.

ALTER TABLE personal_qa ADD COLUMN vpn_username TEXT NULL;
ALTER TABLE personal_qa ADD COLUMN source_ip TEXT NULL;

ALTER TABLE access_assignments ADD COLUMN source_ticket_reference TEXT NULL;

CREATE TABLE helpdesk_firewall_imports (
  attachment_id INTEGER PRIMARY KEY
    REFERENCES helpdesk_attachments (id) ON DELETE CASCADE,
  ticket_reference TEXT NOT NULL,
  processed_at TEXT NOT NULL,
  rules_parsed INTEGER NOT NULL DEFAULT 0,
  assignments_created INTEGER NOT NULL DEFAULT 0,
  assignments_updated INTEGER NOT NULL DEFAULT 0,
  accesses_created INTEGER NOT NULL DEFAULT 0,
  unmatched_users_json TEXT NOT NULL DEFAULT '[]'
);

UPDATE personal_qa SET vpn_username = 'sol-jcutipa' WHERE source_id = 1 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-bpari' WHERE source_id = 2 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-cvilcal' WHERE source_id = 3 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-csoncoc' WHERE source_id = 4 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-eamador' WHERE source_id = 5 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-eccori' WHERE source_id = 6 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-aroman' WHERE source_id = 7 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'alezamap' WHERE source_id = 8 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-rcaira' WHERE source_id = 9 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-mvillacorta' WHERE source_id = 10 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-kgomezc' WHERE source_id = 11 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-carquem' WHERE source_id = 12 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-dhuarinom' WHERE source_id = 13 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-dlarotap' WHERE source_id = 14 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-jgomeza' WHERE source_id = 15 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-pcondoriy' WHERE source_id = 16 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-wvilcapazac' WHERE source_id = 17 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'sol-yquispea' WHERE source_id = 18 AND vpn_username IS NULL;
UPDATE personal_qa SET vpn_username = 'jarratia', source_ip = '10.4.24.18' WHERE source_id = 19 AND vpn_username IS NULL AND source_ip IS NULL;
UPDATE personal_qa SET vpn_username = 'jmaron' WHERE source_id = 21 AND vpn_username IS NULL;
