import { migrationRunner } from '@forge/sql';

/**
 * Forge SQL schema. Timestamps are epoch milliseconds (BIGINT) so that no
 * value depends on the database's time zone or date format.
 */
const MIGRATIONS: Array<[string, string]> = [
  [
    'v001_desk',
    `CREATE TABLE IF NOT EXISTS desk (
      project_key VARCHAR(64) NOT NULL,
      project_id VARCHAR(32),
      service_desk_id VARCHAR(32),
      kb_space_id VARCHAR(32),
      kb_space_key VARCHAR(255),
      kb_space_name VARCHAR(255),
      last_scan_at BIGINT,
      summary JSON,
      settings JSON,
      PRIMARY KEY (project_key)
    )`,
  ],
  [
    'v002_topic',
    `CREATE TABLE IF NOT EXISTS topic (
      project_key VARCHAR(64) NOT NULL,
      id VARCHAR(48) NOT NULL,
      label VARCHAR(512),
      top_terms JSON,
      gap_type VARCHAR(16),
      reason TEXT,
      status VARCHAR(16) NOT NULL DEFAULT 'open',
      request_count INT NOT NULL DEFAULT 0,
      customer_count INT NOT NULL DEFAULT 0,
      requests_after_article INT NOT NULL DEFAULT 0,
      requests_after_article_linked INT NOT NULL DEFAULT 0,
      median_resolve_hours DOUBLE,
      total_resolve_hours DOUBLE,
      first_seen BIGINT,
      last_seen BIGINT,
      kb_match JSON,
      hidden_match JSON,
      centroid JSON,
      question_centroid JSON,
      merged_ids JSON,
      draft JSON,
      published JSON,
      priority DOUBLE NOT NULL DEFAULT 0,
      active TINYINT NOT NULL DEFAULT 1,
      updated_at BIGINT,
      PRIMARY KEY (project_key, id)
    )`,
  ],
  [
    'v003_topic_request',
    `CREATE TABLE IF NOT EXISTS topic_request (
      project_key VARCHAR(64) NOT NULL,
      topic_id VARCHAR(48) NOT NULL,
      issue_key VARCHAR(64) NOT NULL,
      summary VARCHAR(512),
      reporter_id VARCHAR(128),
      created BIGINT,
      resolved BIGINT,
      similarity DOUBLE,
      linked_page_ids JSON,
      PRIMARY KEY (project_key, topic_id, issue_key)
    )`,
  ],
  [
    'v004_exclusion',
    `CREATE TABLE IF NOT EXISTS exclusion (
      project_key VARCHAR(64) NOT NULL,
      topic_id VARCHAR(48) NOT NULL,
      issue_key VARCHAR(64) NOT NULL,
      created_by VARCHAR(128),
      created_at BIGINT,
      PRIMARY KEY (project_key, topic_id, issue_key)
    )`,
  ],
  [
    'v005_activity',
    `CREATE TABLE IF NOT EXISTS activity (
      id VARCHAR(64) NOT NULL,
      project_key VARCHAR(64) NOT NULL,
      topic_id VARCHAR(48),
      kind VARCHAR(32) NOT NULL,
      actor VARCHAR(128),
      detail JSON,
      at BIGINT NOT NULL,
      PRIMARY KEY (id),
      KEY idx_activity_project_at (project_key, at)
    )`,
  ],
  ['v006_topic_request_issue_idx', 'CREATE INDEX idx_topic_request_issue ON topic_request (project_key, issue_key)'],
];

let ready: Promise<void> | null = null;

/** Applies pending migrations once per function container. */
export function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      for (const [name, statement] of MIGRATIONS) migrationRunner.enqueue(name, statement);
      await migrationRunner.run();
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

export const MIGRATION_NAMES = MIGRATIONS.map(([n]) => n);
