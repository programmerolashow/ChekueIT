/**
 * ChekueIT MySQL schema (Drizzle ORM). Source of truth for migrations:
 *   npm run db:generate  -> writes a new SQL file to ./drizzle (review it!)
 *   npm run db:migrate   -> applies pending files to DATABASE_URL (staging only)
 * Applied migration files are frozen: never edit one, add a new migration.
 *
 * Mirrors the former Firestore collections (see firebase-blueprint.json):
 * users, verifications, organizations, org_members, authoritative_records,
 * api_keys, audit_logs, shared_reports, feedback. The separate `admins`
 * collection is folded into users.role ('admin'), changed only by SQL.
 *
 * Conventions: snake_case columns, DATETIME(3) in UTC, ids are app-generated
 * prefixed strings (ver_…, org_…), Firebase Auth UIDs key users.
 */
import { sql } from 'drizzle-orm';
import {
  char,
  datetime,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  smallint,
  text,
  tinyint,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

const createdAt = () => datetime('created_at', { mode: 'date', fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`);

export const VERIFICATION_TYPES = ['document', 'qr', 'url'] as const;
export const RISK_CLASSIFICATIONS = ['Low Risk', 'Moderate Risk', 'Elevated Risk', 'High Risk', 'Critical Risk'] as const;
export const VERIFICATION_STATUSES = ['VERIFIED', 'SAFE INDICATORS', 'SUSPICIOUS', 'HIGH RISK', 'UNVERIFIED', 'ANALYSIS FAILED'] as const;

/* ------------------------------------------------------------------ users */

export const users = mysqlTable(
  'users',
  {
    uid: varchar('uid', { length: 128 }).primaryKey(), // Firebase Auth UID
    email: varchar('email', { length: 254 }).notNull(),
    displayName: varchar('display_name', { length: 120 }).notNull(),
    role: mysqlEnum('role', ['user', 'business', 'admin']).notNull().default('user'),
    orgId: varchar('org_id', { length: 64 }),
    retentionDays: smallint('retention_days', { unsigned: true }).notNull().default(90),
    createdAt: createdAt(),
    updatedAt: datetime('updated_at', { mode: 'date', fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`)
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex('users_email_uq').on(t.email)]
);

/* ---------------------------------------------------------- verifications */

export const verifications = mysqlTable(
  'verifications',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    referenceId: varchar('reference_id', { length: 64 }).notNull(),
    ownerUid: varchar('owner_uid', { length: 128 })
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    orgId: varchar('org_id', { length: 64 }),
    type: mysqlEnum('type', VERIFICATION_TYPES).notNull(),
    subjectTitle: varchar('subject_title', { length: 240 }).notNull(),
    riskScore: tinyint('risk_score', { unsigned: true }).notNull(),
    riskClassification: mysqlEnum('risk_classification', RISK_CLASSIFICATIONS).notNull(),
    verificationStatus: mysqlEnum('verification_status', VERIFICATION_STATUSES).notNull(),
    summary: text('summary').notNull(),
    /** Documents only: indexed copy of reportPayload.sha256Hash for duplicate checks. */
    sha256Hash: char('sha256_hash', { length: 64 }),
    reportPayload: json('report_payload').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('verifications_owner_created_idx').on(t.ownerUid, t.createdAt),
    index('verifications_owner_hash_idx').on(t.ownerUid, t.sha256Hash),
    index('verifications_created_idx').on(t.createdAt),
  ]
);

/* --------------------------------------------------------- organizations */

export const organizations = mysqlTable(
  'organizations',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    name: varchar('name', { length: 140 }).notNull(),
    officialDomain: varchar('official_domain', { length: 253 }).notNull(),
    sector: varchar('sector', { length: 80 }).notNull(),
    ownerUid: varchar('owner_uid', { length: 128 })
      .notNull()
      .references(() => users.uid, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [index('organizations_owner_idx').on(t.ownerUid)]
);

export const orgMembers = mysqlTable(
  'org_members',
  {
    orgId: varchar('org_id', { length: 64 })
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    uid: varchar('uid', { length: 128 })
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    email: varchar('email', { length: 254 }).notNull(),
    memberRole: mysqlEnum('member_role', ['owner', 'analyst', 'viewer']).notNull(),
    addedAt: datetime('added_at', { mode: 'date', fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.uid] }), index('org_members_uid_idx').on(t.uid)]
);

export const authoritativeRecords = mysqlTable(
  'authoritative_records',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    orgId: varchar('org_id', { length: 64 })
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    referenceNumber: varchar('reference_number', { length: 128 }).notNull(),
    sha256Hash: char('sha256_hash', { length: 64 }).notNull(),
    documentCategory: varchar('document_category', { length: 100 }).notNull(),
    recipientName: varchar('recipient_name', { length: 140 }).notNull(),
    issuedDate: varchar('issued_date', { length: 40 }).notNull(),
    status: mysqlEnum('status', ['active', 'revoked']).notNull().default('active'),
    createdByUid: varchar('created_by_uid', { length: 128 })
      .notNull()
      .references(() => users.uid, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    // Registry lookups during document verification are by hash.
    index('authoritative_records_hash_idx').on(t.sha256Hash),
    // One registry entry per document per organisation.
    uniqueIndex('authoritative_records_org_hash_uq').on(t.orgId, t.sha256Hash),
    index('authoritative_records_org_created_idx').on(t.orgId, t.createdAt),
  ]
);

/* ---------------------------------------------------------------- api_keys */

export const apiKeys = mysqlTable(
  'api_keys',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    ownerUid: varchar('owner_uid', { length: 128 })
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    orgId: varchar('org_id', { length: 64 }),
    name: varchar('name', { length: 100 }).notNull(),
    keyPrefix: varchar('key_prefix', { length: 24 }).notNull(),
    /** SHA-256 of the raw key; the raw key is never stored. */
    keyHash: char('key_hash', { length: 64 }).notNull(),
    status: mysqlEnum('status', ['active', 'revoked']).notNull().default('active'),
    usageCount: int('usage_count', { unsigned: true }).notNull().default(0),
    lastUsedAt: datetime('last_used_at', { mode: 'date', fsp: 3 }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('api_keys_hash_uq').on(t.keyHash), index('api_keys_owner_idx').on(t.ownerUid, t.createdAt)]
);

/* -------------------------------------------------------------- audit_logs */

/** Append-only: the application never updates or deletes rows. */
export const auditLogs = mysqlTable(
  'audit_logs',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    actorUid: varchar('actor_uid', { length: 128 }).notNull(),
    actorEmail: varchar('actor_email', { length: 254 }).notNull(),
    action: varchar('action', { length: 100 }).notNull(),
    targetType: varchar('target_type', { length: 60 }).notNull(),
    targetId: varchar('target_id', { length: 128 }).notNull(),
    details: varchar('details', { length: 600 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('audit_logs_actor_created_idx').on(t.actorUid, t.createdAt), index('audit_logs_created_idx').on(t.createdAt)]
);

/* ----------------------------------------------------------- shared_reports */

/** Immutable public snapshots, created only by POST /api/share after signature checks. */
export const sharedReports = mysqlTable('shared_reports', {
  shareId: varchar('share_id', { length: 128 }).primaryKey(),
  referenceId: varchar('reference_id', { length: 64 }).notNull(),
  type: mysqlEnum('type', VERIFICATION_TYPES).notNull(),
  subjectTitle: varchar('subject_title', { length: 240 }).notNull(),
  riskScore: tinyint('risk_score', { unsigned: true }).notNull(),
  riskClassification: mysqlEnum('risk_classification', RISK_CLASSIFICATIONS).notNull(),
  verificationStatus: mysqlEnum('verification_status', VERIFICATION_STATUSES).notNull(),
  summary: text('summary').notNull(),
  reportPayload: json('report_payload').notNull(),
  originalCreatedAt: datetime('original_created_at', { mode: 'date', fsp: 3 }).notNull(),
  createdAt: createdAt(),
});

/* ---------------------------------------------------------------- feedback */

export const feedback = mysqlTable(
  'feedback',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    /** NULL for guest submissions. */
    submitterUid: varchar('submitter_uid', { length: 128 }).references(() => users.uid, { onDelete: 'set null' }),
    contactEmail: varchar('contact_email', { length: 254 }),
    category: mysqlEnum('category', ['feature_request', 'bug_report']).notNull(),
    severityOrPriority: mysqlEnum('severity_or_priority', ['low', 'medium', 'high']).notNull(),
    subject: varchar('subject', { length: 140 }).notNull(),
    message: text('message').notNull(),
    pageContext: varchar('page_context', { length: 60 }).notNull(),
    status: mysqlEnum('status', ['new', 'reviewed', 'resolved']).notNull().default('new'),
    createdAt: createdAt(),
  },
  (t) => [index('feedback_status_created_idx').on(t.status, t.createdAt)]
);
