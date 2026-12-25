/**
 * Esquema SQLite (Drizzle). Fase 1: núcleo, trazabilidad, cuentas, libro mayor, categorías,
 * estado de deudas y respaldos. Las tablas de fases posteriores se agregan con migraciones.
 *
 * Convenciones: ids UUID en TEXT · fechas "YYYY-MM-DD" · timestamps ISO UTC ·
 * dinero en centavos (INTEGER) · tasas en puntos base (INTEGER).
 */
import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
const now = () => new Date().toISOString();
const createdAt = () => text("created_at").notNull().$defaultFn(now);
const updatedAt = () => text("updated_at").notNull().$defaultFn(now);

export const CERTAINTY = ["confirmado", "historico", "reportado", "proyeccion", "recomendacion", "objetivo", "pendiente"] as const;
export type Certainty = (typeof CERTAINTY)[number];

// ───────────── Núcleo y trazabilidad ─────────────

export const users = sqliteTable("users", {
  id: id(),
  name: text("name").notNull(),
  locale: text("locale").notNull().default("es-MX"),
  currency: text("currency").notNull().default("MXN"),
  createdAt: createdAt(),
});

export const sources = sqliteTable("sources", {
  id: id(),
  code: text("code").unique(), // clave corta (opcional)
  label: text("label").notNull(),
  kind: text("kind", { enum: ["user_update", "document", "bank_statement", "manual", "import"] }).notNull(),
  sourceDate: text("source_date"),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: id(),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action", { enum: ["create", "update", "delete", "status_change", "resolve"] }).notNull(),
    beforeJson: text("before_json"),
    afterJson: text("after_json"),
    reason: text("reason"),
    at: text("at").notNull().$defaultFn(now),
  },
  (t) => [index("audit_entity_idx").on(t.entity, t.entityId)],
);

export const pendingItems = sqliteTable("pending_items", {
  id: id(),
  entity: text("entity"),
  entityId: text("entity_id"),
  question: text("question").notNull(),
  detail: text("detail"),
  dueDate: text("due_date"),
  sourceId: text("source_id").references(() => sources.id),
  status: text("status", { enum: ["abierto", "resuelto", "descartado"] }).notNull().default("abierto"),
  resolution: text("resolution"),
  resolvedAt: text("resolved_at"),
  createdAt: createdAt(),
});

export const conflicts = sqliteTable("conflicts", {
  id: id(),
  code: text("code").unique(), // clave corta (opcional)
  topic: text("topic").notNull(),
  entity: text("entity"),
  entityId: text("entity_id"),
  /** [{ label, value, sourceCode }] */
  valuesJson: text("values_json").notNull(),
  note: text("note"),
  status: text("status", { enum: ["abierto", "resuelto", "descartado"] }).notNull().default("abierto"),
  resolution: text("resolution"),
  resolvedAt: text("resolved_at"),
  createdAt: createdAt(),
});

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

// ───────────── Cuentas y libro mayor ─────────────

export const ACCOUNT_SUBTYPES = [
  "bank",
  "cash",
  "savings",
  "receivable",
  "credit_card",
  "loan",
  "financing_plan",
  "other_liability",
  "system",
] as const;

export const accounts = sqliteTable(
  "accounts",
  {
    id: id(),
    name: text("name").notNull(),
    institution: text("institution"),
    kind: text("kind", { enum: ["asset", "liability", "equity"] }).notNull(),
    subtype: text("subtype", { enum: ACCOUNT_SUBTYPES }).notNull(),
    currency: text("currency").notNull().default("MXN"),
    /** Solo los últimos 4 dígitos. Nunca números completos, CLABE ni CVV. */
    last4: text("last4"),
    parentAccountId: text("parent_account_id"),
    isLiquid: integer("is_liquid", { mode: "boolean" }).notNull().default(false),
    isSystem: integer("is_system", { mode: "boolean" }).notNull().default(false),
    systemKey: text("system_key").unique(), // opening_balances | reconciliation_adjustments
    archivedAt: text("archived_at"),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("accounts_last4_chk", sql`${t.last4} IS NULL OR (length(${t.last4}) = 4 AND ${t.last4} GLOB '[0-9][0-9][0-9][0-9]')`),
    check("accounts_liquid_chk", sql`${t.isLiquid} = 0 OR ${t.kind} = 'asset'`),
  ],
);

export const balanceSnapshots = sqliteTable(
  "balance_snapshots",
  {
    id: id(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    asOf: text("as_of").notNull(),
    /** Saldo natural: saldo para activos, deuda para pasivos. */
    balanceCents: integer("balance_cents").notNull(),
    certainty: text("certainty", { enum: CERTAINTY }).notNull(),
    sourceId: text("source_id").references(() => sources.id),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("snapshots_account_idx").on(t.accountId, t.asOf)],
);

export const categories = sqliteTable(
  "categories",
  {
    id: id(),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["income", "expense"] }).notNull(),
    parentId: text("parent_id"),
    color: text("color"),
    isSystem: integer("is_system", { mode: "boolean" }).notNull().default(false),
    systemKey: text("system_key").unique(),
    /** Ingreso no líquido (aportación patronal, rendimientos): fuera de promedios y de "ingreso del mes". */
    excludeFromAverages: integer("exclude_from_averages", { mode: "boolean" }).notNull().default(false),
    archivedAt: text("archived_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("categories_name_kind_uq").on(t.name, t.kind)],
);

export const transactions = sqliteTable(
  "transactions",
  {
    id: id(),
    date: text("date").notNull(),
    description: text("description").notNull(),
    type: text("type", {
      enum: [
        "ingreso",
        "gasto",
        "compra",
        "suscripcion",
        "cargo_financiero",
        "reembolso",
        "transferencia",
        "pago_tarjeta",
        "pago_prestamo",
        "saldo_inicial",
        "ajuste",
        "cargo_msi",
      ],
    }).notNull(),
    paymentMethod: text("payment_method"),
    notes: text("notes"),
    certainty: text("certainty", { enum: ["confirmado", "pendiente"] }).notNull().default("confirmado"),
    sourceId: text("source_id").references(() => sources.id),
    isRecurring: integer("is_recurring", { mode: "boolean" }).notNull().default(false),
    /** Viaje al que pertenece el gasto (Fase 3). */
    tripId: text("trip_id"),
    dedupHash: text("dedup_hash").notNull(),
    externalId: text("external_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: text("deleted_at"),
  },
  (t) => [index("tx_date_idx").on(t.date), index("tx_dedup_idx").on(t.dedupHash)],
);

export const postings = sqliteTable(
  "postings",
  {
    id: id(),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    accountId: text("account_id").references(() => accounts.id),
    categoryId: text("category_id").references(() => categories.id),
    amountCents: integer("amount_cents").notNull(),
    memo: text("memo"),
  },
  (t) => [
    check("postings_one_ref_chk", sql`(${t.accountId} IS NULL) <> (${t.categoryId} IS NULL)`),
    check("postings_nonzero_chk", sql`${t.amountCents} <> 0`),
    index("postings_tx_idx").on(t.transactionId),
    index("postings_account_idx").on(t.accountId),
    index("postings_category_idx").on(t.categoryId),
  ],
);

export const tags = sqliteTable("tags", {
  id: id(),
  name: text("name").notNull().unique(),
});

export const transactionTags = sqliteTable(
  "transaction_tags",
  {
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.transactionId, t.tagId] })],
);

export const reconciliations = sqliteTable("reconciliations", {
  id: id(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  snapshotId: text("snapshot_id")
    .notNull()
    .references(() => balanceSnapshots.id, { onDelete: "cascade" }),
  ledgerBalanceCents: integer("ledger_balance_cents").notNull(),
  differenceCents: integer("difference_cents").notNull(),
  status: text("status", { enum: ["ok", "diferencia", "ajustado"] }).notNull(),
  adjustmentTransactionId: text("adjustment_transaction_id").references(() => transactions.id),
  at: text("at").notNull().$defaultFn(now),
});

// ───────────── Deudas (estado confirmado por el usuario) ─────────────

export const debts = sqliteTable("debts", {
  id: id(),
  accountId: text("account_id")
    .notNull()
    .unique()
    .references(() => accounts.id, { onDelete: "cascade" }),
  debtType: text("debt_type", { enum: ["tarjeta", "prestamo", "plan_financiamiento", "msi", "otra"] }).notNull(),
  status: text("status", { enum: ["activa", "liquidada", "pendiente_confirmacion"] })
    .notNull()
    .default("pendiente_confirmacion"),
  statusConfirmedAt: text("status_confirmed_at"),
  statusSourceId: text("status_source_id").references(() => sources.id),
  statusNote: text("status_note"),
  /** Tasa anual conocida, en puntos base (informativo en Fase 1). */
  annualRateBp: integer("annual_rate_bp"),
  strategyOrder: integer("strategy_order"),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ───────────── Calendario de tarjetas (Fase 2) ─────────────

/**
 * Términos de una tarjeta, versionados: la versión vigente es la de effective_from más reciente.
 * Los días son días del mes (1–31), NO importes. Si el día no existe en un mes se usa el último día.
 */
export const creditCardTerms = sqliteTable(
  "credit_card_terms",
  {
    id: id(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    statementDay: integer("statement_day").notNull(),
    dueDay: integer("due_day").notNull(),
    creditLimitCents: integer("credit_limit_cents"),
    effectiveFrom: text("effective_from").notNull(),
    certainty: text("certainty", { enum: ["confirmado", "reportado"] }).notNull(),
    sourceId: text("source_id").references(() => sources.id),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    check("terms_statement_day_chk", sql`${t.statementDay} BETWEEN 1 AND 31`),
    check("terms_due_day_chk", sql`${t.dueDay} BETWEEN 1 AND 31`),
    index("terms_account_idx").on(t.accountId, t.effectiveFrom),
  ],
);

/** Un periodo (corte → fecha límite) de una tarjeta y si el usuario confirmó que lo pagó. */
export const cardStatements = sqliteTable(
  "card_statements",
  {
    id: id(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    closingDate: text("closing_date").notNull(),
    dueDate: text("due_date").notNull(),
    statementBalanceCents: integer("statement_balance_cents"),
    minimumPaymentCents: integer("minimum_payment_cents"),
    noInterestPaymentCents: integer("no_interest_payment_cents"),
    status: text("status", { enum: ["pendiente", "pagado", "pago_minimo", "no_pagado", "sin_saldo"] }).notNull().default("pendiente"),
    statusAt: text("status_at"),
    note: text("note"),
    sourceId: text("source_id").references(() => sources.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("card_statements_uq").on(t.accountId, t.closingDate)],
);

// ───────────── Planes a meses y recurrentes (Fase 2) ─────────────

/**
 * Compra a meses (MSI), financiamiento o préstamo en cuotas.
 * accountId: pasivo donde vive el saldo pendiente (p. ej. "Tarjeta A · Meses sin intereses" o la propia tarjeta).
 * billingAccountId: tarjeta que factura la cuota en cada corte (usa su calendario). Si es null, se usa dueDay.
 * billedCount / remainingCents: estado al día asOf (cuotas ya facturadas y saldo aún no facturado).
 */
export const installmentPlans = sqliteTable(
  "installment_plans",
  {
    id: id(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    billingAccountId: text("billing_account_id").references(() => accounts.id),
    kind: text("kind", { enum: ["msi", "financiamiento", "prestamo"] }).notNull(),
    description: text("description").notNull(),
    purchaseDate: text("purchase_date"),
    originalCents: integer("original_cents"),
    months: integer("months").notNull(),
    installmentCents: integer("installment_cents").notNull(),
    billedCount: integer("billed_count").notNull(),
    remainingCents: integer("remaining_cents").notNull(),
    asOf: text("as_of").notNull(),
    annualRateBp: integer("annual_rate_bp").notNull().default(0),
    dueDay: integer("due_day"),
    status: text("status", { enum: ["activo", "terminado", "cancelado"] }).notNull().default("activo"),
    certainty: text("certainty", { enum: ["confirmado", "reportado"] }).notNull(),
    sourceId: text("source_id").references(() => sources.id),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("plans_months_chk", sql`${t.months} >= 1`),
    check("plans_billed_chk", sql`${t.billedCount} >= 0 AND ${t.billedCount} <= ${t.months}`),
    check("plans_remaining_chk", sql`${t.remainingCents} >= 0`),
    check("plans_installment_chk", sql`${t.installmentCents} > 0`),
    check("plans_due_day_chk", sql`${t.dueDay} IS NULL OR ${t.dueDay} BETWEEN 1 AND 31`),
  ],
);

/** Ingresos y gastos que se repiten. Son proyecciones: nunca se registran solos en el libro mayor. */
export const recurringRules = sqliteTable(
  "recurring_rules",
  {
    id: id(),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["ingreso", "gasto"] }).notNull(),
    amountCents: integer("amount_cents").notNull(),
    accountId: text("account_id").references(() => accounts.id),
    categoryId: text("category_id").references(() => categories.id),
    frequency: text("frequency", { enum: ["semanal", "quincenal", "mensual", "bimestral", "anual"] }).notNull(),
    dayOfMonth: integer("day_of_month"),
    /** Si la fecha cae en sábado/domingo: se mueve al día hábil anterior o siguiente. */
    weekendAdjust: text("weekend_adjust", { enum: ["ninguno", "anterior", "siguiente"] }).notNull().default("ninguno"),
    startDate: text("start_date").notNull(),
    endDate: text("end_date"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    certainty: text("certainty", { enum: ["confirmado", "estimado"] }).notNull(),
    sourceId: text("source_id").references(() => sources.id),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("rules_amount_chk", sql`${t.amountCents} > 0`),
    check("rules_day_chk", sql`${t.dayOfMonth} IS NULL OR ${t.dayOfMonth} BETWEEN 1 AND 31`),
  ],
);

// ───────────── Presupuestos (Fase 2) ─────────────

/**
 * Límite mensual por categoría de gasto, versionado por mes: aplica desde startMonth hasta endMonth (o indefinido).
 * Cambiar el límite cierra la versión anterior y abre una nueva, para conservar el historial.
 */
export const budgets = sqliteTable(
  "budgets",
  {
    id: id(),
    categoryId: text("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    limitCents: integer("limit_cents").notNull(),
    alertPct: integer("alert_pct").notNull().default(80),
    startMonth: text("start_month").notNull(),
    endMonth: text("end_month"),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("budgets_limit_chk", sql`${t.limitCents} > 0`),
    check("budgets_alert_chk", sql`${t.alertPct} BETWEEN 1 AND 100`),
    index("budgets_category_idx").on(t.categoryId, t.startMonth),
  ],
);

// ───────────── Importación CSV (Fase 2) ─────────────

export const importBatches = sqliteTable("import_batches", {
  id: id(),
  filename: text("filename").notNull(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  status: text("status", { enum: ["mapeo", "revision", "confirmado", "descartado"] }).notNull(),
  rawText: text("raw_text").notNull(),
  mappingJson: text("mapping_json"),
  rowCount: integer("row_count").notNull().default(0),
  importedCount: integer("imported_count").notNull().default(0),
  sourceId: text("source_id").references(() => sources.id),
  createdAt: createdAt(),
  confirmedAt: text("confirmed_at"),
});

export const importRows = sqliteTable(
  "import_rows",
  {
    id: id(),
    batchId: text("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    rawJson: text("raw_json").notNull(),
    date: text("date"),
    description: text("description"),
    /** Flujo para la cuenta importada: + entra (abono), − sale (cargo). */
    amountCents: integer("amount_cents"),
    kind: text("kind", { enum: ["gasto", "ingreso", "reembolso", "entre_cuentas"] }),
    categoryId: text("category_id").references(() => categories.id),
    counterAccountId: text("counter_account_id").references(() => accounts.id),
    categorySuggested: integer("category_suggested", { mode: "boolean" }).notNull().default(false),
    decision: text("decision", { enum: ["importar", "omitir"] }).notNull().default("importar"),
    flag: text("flag", { enum: ["duplicado", "anterior_saldo_inicial", "repetido_en_archivo", "error"] }),
    flagDetail: text("flag_detail"),
    duplicateOfTransactionId: text("duplicate_of_transaction_id").references(() => transactions.id),
    transactionId: text("transaction_id").references(() => transactions.id),
  },
  (t) => [index("import_rows_batch_idx").on(t.batchId, t.idx)],
);

// ───────────── Planificación (Fase 3) ─────────────

export const GOAL_KINDS = ["emergencia", "viaje", "equipo", "educacion", "proyecto", "compra", "otro"] as const;

/**
 * Meta financiera. Si tiene accountId, el acumulado = saldo de esa cuenta (dinero separado).
 * Si no, el acumulado = suma de aportaciones (apartado virtual dentro de tu dinero disponible).
 */
export const goals = sqliteTable(
  "goals",
  {
    id: id(),
    name: text("name").notNull(),
    kind: text("kind", { enum: GOAL_KINDS }).notNull(),
    targetCents: integer("target_cents").notNull(),
    targetDate: text("target_date"),
    monthlyContributionCents: integer("monthly_contribution_cents"),
    accountId: text("account_id").references(() => accounts.id),
    priority: integer("priority").notNull().default(3),
    status: text("status", { enum: ["activa", "pausada", "cumplida", "cancelada"] }).notNull().default("activa"),
    description: text("description"),
    sourceId: text("source_id").references(() => sources.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("goals_target_chk", sql`${t.targetCents} > 0`), check("goals_priority_chk", sql`${t.priority} BETWEEN 1 AND 5`)],
);

/** Aportaciones (o retiros, negativos) a una meta sin cuenta propia. */
export const goalContributions = sqliteTable(
  "goal_contributions",
  {
    id: id(),
    goalId: text("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    amountCents: integer("amount_cents").notNull(),
    transactionId: text("transaction_id").references(() => transactions.id),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [check("contrib_nonzero_chk", sql`${t.amountCents} <> 0`), index("contrib_goal_idx").on(t.goalId, t.date)],
);

export const plannedPurchases = sqliteTable(
  "planned_purchases",
  {
    id: id(),
    name: text("name").notNull(),
    estimatedPriceCents: integer("estimated_price_cents").notNull(),
    priority: integer("priority").notNull().default(3),
    categoryId: text("category_id").references(() => categories.id),
    desiredDate: text("desired_date"),
    paymentMethod: text("payment_method", { enum: ["contado", "tarjeta", "msi", "financiado"] }).notNull().default("contado"),
    msiMonths: integer("msi_months"),
    annualRateBp: integer("annual_rate_bp"),
    cardAccountId: text("card_account_id").references(() => accounts.id),
    status: text("status", { enum: ["idea", "evaluando", "ahorrando", "aprobada", "comprada", "descartada"] }).notNull().default("idea"),
    goalId: text("goal_id").references(() => goals.id),
    transactionId: text("transaction_id").references(() => transactions.id),
    url: text("url"),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("purchases_price_chk", sql`${t.estimatedPriceCents} > 0`), check("purchases_priority_chk", sql`${t.priority} BETWEEN 1 AND 5`)],
);

export const TRIP_BUCKETS = ["transporte", "hospedaje", "alimentacion", "actividades", "adicionales", "imprevistos"] as const;

export const trips = sqliteTable("trips", {
  id: id(),
  name: text("name").notNull(),
  destination: text("destination"),
  startDate: text("start_date").notNull(),
  endDate: text("end_date"),
  status: text("status", { enum: ["planeado", "ahorrando", "en_curso", "terminado", "cancelado"] }).notNull().default("planeado"),
  goalId: text("goal_id").references(() => goals.id),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const tripBudgetItems = sqliteTable(
  "trip_budget_items",
  {
    id: id(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    bucket: text("bucket", { enum: TRIP_BUCKETS }).notNull(),
    plannedCents: integer("planned_cents").notNull(),
    notes: text("notes"),
  },
  (t) => [uniqueIndex("trip_bucket_uq").on(t.tripId, t.bucket), check("trip_item_chk", sql`${t.plannedCents} >= 0`)],
);

// ───────────── Respaldos ─────────────

export const backups = sqliteTable("backups", {
  id: id(),
  createdAt: createdAt(),
  filePath: text("file_path").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: text("sha256").notNull(),
  kind: text("kind", { enum: ["manual", "auto", "pre_restore", "pre_migration"] }).notNull(),
  note: text("note"),
});
