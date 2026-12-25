"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, getHandle } from "@/server/db/client";
import type { ActionState } from "@/lib/action-state";
import { markCycle, setCardTerms } from "@/server/services/cards";
import { billCut, cancelPlan, createMsiPurchase, createPlan, createRule, setRuleActive, updatePlan, updateRule } from "@/server/services/plans";
import { formatMoney } from "@/domain/money";
import { removeBudget, setBudget } from "@/server/services/budgets";
import { applyBatchMapping, confirmBatch, createBatch, discardBatch, getBatch } from "@/server/services/imports";
import { decodeText, type CsvMapping } from "@/domain/csv";
import {
  addContribution,
  createGoal,
  savePurchase,
  saveTrip,
  setPlanningSettings,
  updateGoal,
  type GoalInput,
  type PurchaseInput,
  type TripInput,
} from "@/server/services/planning";
import { TRIP_BUCKETS } from "@/server/db/schema";
import {
  planForm,
  ruleForm,
  accountForm,
  cardTermsForm,
  markCycleForm,
  categoryForm,
  debtStatusForm,
  movementForm,
  resolveForm,
  snapshotForm,
  toMovementInput,
} from "@/lib/validation";
import { parseMoney } from "@/domain/money";
import { isISODate, todayISO } from "@/domain/dates";
import { createMovement, deleteMovement, updateMovement } from "@/server/services/transactions";
import {
  addOpeningBalance,
  addSnapshot,
  adjustToSnapshot,
  createAccount,
  deleteSnapshot,
  setAccountArchived,
  setDebtStatus,
  updateAccount,
} from "@/server/services/accounts";
import { createCategory, removeCategory, restoreCategory, updateCategory } from "@/server/services/categories";
import { resolveConflict, resolvePending } from "@/server/services/pending";
import { createBackup } from "@/server/services/backup";

const ok = (message: string): ActionState => ({ ok: true, message, at: Date.now() });
const fail = (message: string): ActionState => ({ ok: false, message, at: Date.now() });

function formObject(fd: FormData): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string") o[k] = v;
  return o;
}

/** Ejecuta un caso de uso y traduce errores a mensajes para el usuario. */
async function run(fn: () => Promise<string> | string, paths: string[] = ["/"]): Promise<ActionState> {
  try {
    const message = await fn();
    for (const p of new Set(["/", ...paths])) revalidatePath(p, p === "/" ? "layout" : "page");
    return ok(message);
  } catch (e) {
    if (e instanceof z.ZodError) return fail(e.issues[0]?.message ?? "Datos inválidos.");
    if (e instanceof Error && isRedirect(e)) throw e;
    if (e instanceof Error) {
      console.error(e);
      return fail(e.message);
    }
    return fail("Error inesperado.");
  }
}

function isRedirect(e: Error) {
  return "digest" in e && String((e as { digest?: string }).digest).startsWith("NEXT_REDIRECT");
}

// ───────── Movimientos ─────────

export async function saveMovement(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const db = await getDb();
    const raw = formObject(fd);
    const f = movementForm.parse(raw);
    const input = toMovementInput(f);
    const meta = {
      date: f.date,
      description: f.description,
      paymentMethod: f.paymentMethod,
      notes: f.notes,
      tags: f.tags,
      isRecurring: f.isRecurring,
      certainty: f.certainty,
      tripId: f.tripId,
    };
    if (raw.id) {
      updateMovement(db, raw.id, input, meta, raw.reason || undefined);
      return "Movimiento actualizado.";
    }
    if (raw.msi === "on") {
      if (input.type !== "gasto" && input.type !== "compra") throw new Error("Solo una compra o un gasto puede ser a meses.");
      const months = Number(raw.msiMonths);
      const installmentCents = raw.msiInstallment ? parseMoney(raw.msiInstallment) : null;
      createMsiPurchase(db, input, meta, { months, installmentCents });
      return `Compra a ${months} meses registrada con su plan de cuotas.`;
    }
    createMovement(db, input, meta);
    return "Movimiento registrado.";
  }, ["/movimientos", "/cuentas", "/planes", "/pagos"]);
}

export async function removeMovement(_: ActionState, fd: FormData): Promise<ActionState> {
  const id = String(fd.get("id") ?? "");
  const res = await run(async () => {
    deleteMovement(await getDb(), id, String(fd.get("reason") ?? "") || undefined);
    return "Movimiento eliminado.";
  }, ["/movimientos", "/cuentas"]);
  if (res.ok && fd.get("redirect")) redirect(String(fd.get("redirect")));
  return res;
}

// ───────── Cuentas ─────────

export async function saveAccount(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  let newId: string | null = null;
  const res = await run(async () => {
    const db = await getDb();
    const f = accountForm.parse(raw);
    const input = {
      name: f.name,
      institution: f.institution,
      subtype: f.subtype,
      last4: f.last4,
      isLiquid: f.isLiquid,
      parentAccountId: f.parentAccountId,
      notes: f.notes,
    };
    if (raw.id) {
      updateAccount(db, raw.id, input);
      return "Cuenta actualizada.";
    }
    let opening: { amountCents: number; date: string; certainty: "confirmado" | "pendiente" } | undefined;
    if (f.openingAmount) {
      const amountCents = parseMoney(f.openingAmount);
      const date = f.openingDate || todayISO();
      if (!isISODate(date)) throw new Error("Fecha del saldo inicial inválida.");
      if (amountCents !== 0) opening = { amountCents, date, certainty: f.openingCertainty };
    }
    newId = createAccount(db, input, { opening });
    return "Cuenta creada.";
  }, ["/cuentas", raw.id ? `/cuentas/${raw.id}` : "/cuentas"]);
  if (res.ok && newId) redirect(`/cuentas/${newId}`);
  return res;
}

export async function toggleArchiveAccount(_: ActionState, fd: FormData): Promise<ActionState> {
  const id = String(fd.get("id"));
  const archived = fd.get("archived") === "1";
  return run(async () => {
    setAccountArchived(await getDb(), id, archived);
    return archived ? "Cuenta archivada." : "Cuenta restaurada.";
  }, ["/cuentas", `/cuentas/${id}`]);
}

export async function saveSnapshot(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const f = snapshotForm.parse(raw);
    addSnapshot(await getDb(), { accountId: f.accountId, asOf: f.asOf, balanceCents: f.balance, certainty: f.certainty, note: f.note });
    return "Saldo registrado.";
  }, ["/cuentas", `/cuentas/${raw.accountId}`]);
}

export async function removeSnapshot(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    deleteSnapshot(await getDb(), String(fd.get("id")));
    return "Saldo eliminado.";
  }, ["/cuentas", `/cuentas/${fd.get("accountId")}`]);
}

export async function adjustSnapshot(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    adjustToSnapshot(await getDb(), String(fd.get("id")));
    return "Ajuste de conciliación creado.";
  }, ["/cuentas", `/cuentas/${fd.get("accountId")}`, "/movimientos"]);
}

export async function saveOpeningBalance(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const amountCents = parseMoney(raw.amount ?? "");
    if (amountCents === 0) throw new Error("El importe no puede ser 0.");
    addOpeningBalance(await getDb(), raw.accountId ?? "", {
      amountCents,
      date: raw.date ?? "",
      certainty: raw.certainty === "pendiente" ? "pendiente" : "confirmado",
      note: raw.note || null,
    });
    return "Saldo inicial registrado.";
  }, ["/cuentas", `/cuentas/${raw.accountId}`, "/movimientos"]);
}

export async function changeDebtStatus(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const f = debtStatusForm.parse(raw);
    setDebtStatus(await getDb(), f.accountId, f.status, { note: f.note, sourceLabel: f.sourceLabel, date: f.date });
    return "Estado de la deuda actualizado.";
  }, ["/cuentas", `/cuentas/${raw.accountId}`]);
}

// ───────── Calendario de tarjetas ─────────

export async function saveCardTerms(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const f = cardTermsForm.parse(raw);
    setCardTerms(await getDb(), f.accountId, {
      statementDay: f.statementDay,
      dueDay: f.dueDay,
      certainty: f.certainty,
      effectiveFrom: todayISO(),
      note: f.note,
    });
    return "Calendario guardado.";
  }, ["/pagos", "/cuentas", `/cuentas/${raw.accountId}`]);
}

export async function markCycleAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const f = markCycleForm.parse(raw);
    markCycle(await getDb(), f);
    const msg = { pagado: "Marcado como pagado.", pago_minimo: "Marcado: pagaste el mínimo.", sin_saldo: "Marcado sin saldo.", no_pagado: "Marcado como no pagado.", pendiente: "Marca quitada." };
    return msg[f.status];
  }, ["/pagos", `/cuentas/${raw.accountId}`]);
}

// ───────── Planes a meses y recurrentes ─────────

export async function savePlan(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const f = planForm.parse(raw);
    const input = {
      accountId: f.accountId,
      billingAccountId: f.billingAccountId,
      kind: f.kind,
      description: f.description,
      purchaseDate: f.purchaseDate,
      months: f.months,
      installmentCents: f.installment,
      billedCount: f.billedCount,
      remainingCents: f.remaining,
      asOf: f.asOf,
      annualRateBp: f.ratePct,
      dueDay: f.dueDay,
      certainty: f.certainty,
      notes: f.notes,
    };
    const db = await getDb();
    if (raw.id) {
      updatePlan(db, raw.id, input, raw.reason || undefined);
      return "Plan actualizado.";
    }
    createPlan(db, input);
    return "Plan registrado.";
  }, ["/planes", "/pagos"]);
}

export async function cancelPlanAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    cancelPlan(await getDb(), String(fd.get("id")), String(fd.get("reason") ?? "") || undefined);
    return "Plan cancelado.";
  }, ["/planes"]);
}

export async function billCutAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const r = billCut(await getDb(), String(fd.get("cardAccountId")), String(fd.get("cutDate")));
    return `${r.billed} cuota(s) registradas (${formatMoney(r.totalCents)}).`;
  }, ["/planes", "/cuentas", "/movimientos", "/pagos"]);
}

export async function saveRule(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const f = ruleForm.parse(raw);
    const input = {
      name: f.name,
      kind: f.kind,
      amountCents: f.amount,
      accountId: f.accountId,
      categoryId: f.categoryId,
      frequency: f.frequency,
      dayOfMonth: f.dayOfMonth,
      weekendAdjust: f.weekendAdjust,
      startDate: f.startDate,
      endDate: f.endDate,
      certainty: f.certainty,
      notes: f.notes,
    };
    const db = await getDb();
    if (raw.id) {
      updateRule(db, raw.id, input);
      return "Recurrente actualizado.";
    }
    createRule(db, input);
    return "Recurrente registrado.";
  }, ["/planes"]);
}

export async function toggleRule(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const active = fd.get("active") === "1";
    setRuleActive(await getDb(), String(fd.get("id")), active);
    return active ? "Activado." : "Desactivado.";
  }, ["/planes"]);
}

// ───────── Presupuestos ─────────

export async function saveBudget(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const limitCents = parseMoney(raw.limit ?? "");
    const alertPct = Number(raw.alertPct || 80);
    setBudget(await getDb(), { categoryId: raw.categoryId ?? "", limitCents, alertPct, fromMonth: raw.fromMonth ?? "" });
    return "Presupuesto guardado.";
  }, ["/presupuestos"]);
}

export async function deleteBudget(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    removeBudget(await getDb(), String(fd.get("categoryId")), String(fd.get("fromMonth")));
    return "Presupuesto quitado desde ese mes.";
  }, ["/presupuestos"]);
}

// ───────── Importación CSV ─────────

export async function uploadCsv(_: ActionState, fd: FormData): Promise<ActionState> {
  const file = fd.get("file");
  let id: string | null = null;
  const res = await run(async () => {
    if (!(file instanceof File) || file.size === 0) throw new Error("Elige un archivo CSV.");
    if (file.size > 2_000_000) throw new Error("El archivo es demasiado grande (máx. 2 MB).");
    const text = decodeText(new Uint8Array(await file.arrayBuffer()));
    id = createBatch(await getDb(), { filename: file.name.slice(0, 120), accountId: String(fd.get("accountId") ?? ""), text });
    return "Archivo cargado.";
  }, ["/importar"]);
  if (res.ok && id) redirect(`/importar/${id}`);
  return res;
}

export async function applyMappingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const col = (k: string) => (raw[k] === "" || raw[k] === undefined ? null : Number(raw[k]));
    const twoCols = raw.amountMode === "dos";
    const mapping: CsvMapping = {
      headerRow: Number(raw.headerRow ?? 0),
      dateCol: Number(raw.dateCol ?? 0),
      descCol: Number(raw.descCol ?? 1),
      amountCol: twoCols ? null : col("amountCol"),
      debitCol: twoCols ? col("debitCol") : null,
      creditCol: twoCols ? col("creditCol") : null,
      dateFormat: (raw.dateFormat as CsvMapping["dateFormat"]) ?? "DD/MM/YYYY",
      decimal: raw.decimal === "," ? "," : ".",
      positiveIs: raw.positiveIs === "cargo" ? "cargo" : "abono",
    };
    if (twoCols ? mapping.debitCol === null || mapping.creditCol === null : mapping.amountCol === null) {
      throw new Error("Elige la(s) columna(s) del importe.");
    }
    applyBatchMapping(await getDb(), raw.id ?? "", mapping);
    return "Vista previa lista: revisa y confirma.";
  }, ["/importar", `/importar/${raw.id}`]);
}

export async function confirmImport(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const db = await getDb();
    const data = getBatch(db, raw.id ?? "");
    if (!data) throw new Error("La importación no existe.");
    const decisions = data.rows.map((r) => ({
      id: r.id,
      decision: (raw[`d_${r.id}`] === "importar" ? "importar" : "omitir") as "importar" | "omitir",
      kind: (raw[`k_${r.id}`] || r.kind || "gasto") as "gasto" | "ingreso" | "reembolso" | "entre_cuentas",
      categoryId: raw[`c_${r.id}`] || null,
      counterAccountId: raw[`x_${r.id}`] || null,
      description: (raw[`t_${r.id}`] ?? r.description ?? "").trim(),
    }));
    const res = confirmBatch(db, data.batch.id, decisions);
    return `Importación confirmada: ${res.imported} movimiento(s) creados, ${res.skipped} omitido(s).`;
  }, ["/importar", `/importar/${raw.id}`, "/movimientos", "/cuentas", "/presupuestos"]);
}

export async function discardImport(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    discardBatch(await getDb(), String(fd.get("id")));
    return "Importación descartada.";
  }, ["/importar", `/importar/${fd.get("id")}`]);
}

// ───────── Planificación (Fase 3) ─────────

const optMoneyRaw = (v: string | undefined) => (v && v.trim() ? parseMoney(v) : null);
const optDate = (v: string | undefined) => {
  if (!v) return null;
  if (!isISODate(v)) throw new Error("Fecha inválida.");
  return v;
};

export async function saveGoalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const target = parseMoney(raw.target ?? "");
    const input = {
      name: raw.name ?? "",
      kind: (raw.kind ?? "otro") as GoalInput["kind"],
      targetCents: target,
      targetDate: optDate(raw.targetDate),
      monthlyContributionCents: optMoneyRaw(raw.monthly),
      accountId: raw.accountId || null,
      priority: Number(raw.priority || 3),
      description: raw.description || null,
    };
    const db = await getDb();
    if (raw.id) {
      updateGoal(db, raw.id, { ...input, status: (raw.status as "activa") || undefined });
      return "Meta actualizada.";
    }
    createGoal(db, input);
    return "Meta creada.";
  }, ["/metas", "/compras", "/viajes"]);
}

export async function contributeGoalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const amount = parseMoney(raw.amount ?? "");
    if (amount <= 0) throw new Error("Captura un importe positivo (marca 'retiro' si sacas dinero).");
    addContribution(await getDb(), {
      goalId: raw.goalId ?? "",
      date: raw.date ?? "",
      amountCents: raw.retiro === "on" ? -amount : amount,
      fromAccountId: raw.fromAccountId || null,
      note: raw.note || null,
    });
    return raw.retiro === "on" ? "Retiro registrado." : "Aportación registrada.";
  }, ["/metas", "/viajes", "/compras", "/cuentas", "/movimientos"]);
}

export async function savePurchaseAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const method = (raw.paymentMethod ?? "contado") as PurchaseInput["paymentMethod"];
    const ratePct = raw.ratePct ? Number(raw.ratePct.replace(",", ".")) : null;
    if (ratePct !== null && (!Number.isFinite(ratePct) || ratePct < 0)) throw new Error("Tasa inválida.");
    savePurchase(await getDb(), raw.id || null, {
      name: raw.name ?? "",
      estimatedPriceCents: parseMoney(raw.price ?? ""),
      priority: Number(raw.priority || 3),
      categoryId: raw.categoryId || null,
      desiredDate: optDate(raw.desiredDate),
      paymentMethod: method,
      msiMonths: raw.months ? Number(raw.months) : null,
      annualRateBp: ratePct !== null ? Math.round(ratePct * 100) : null,
      cardAccountId: raw.cardAccountId || null,
      status: (raw.status ?? "idea") as PurchaseInput["status"],
      goalId: raw.goalId || null,
      url: raw.url || null,
      notes: raw.notes || null,
    });
    return raw.id ? "Compra actualizada." : "Compra agregada.";
  }, ["/compras"]);
}

export async function savePlanningSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    setPlanningSettings(await getDb(), { variableCents: optMoneyRaw(raw.variable), reserveCents: optMoneyRaw(raw.reserve) });
    return "Supuestos guardados.";
  }, ["/compras", "/simulador", "/metas"]);
}

export async function saveTripAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const items: TripInput["items"] = {};
    for (const b of TRIP_BUCKETS) {
      const v = optMoneyRaw(raw[`i_${b}`]);
      if (v !== null) items[b] = v;
    }
    saveTrip(await getDb(), raw.id || null, {
      name: raw.name ?? "",
      destination: raw.destination || null,
      startDate: raw.startDate ?? "",
      endDate: optDate(raw.endDate),
      status: (raw.status ?? "planeado") as TripInput["status"],
      goalId: raw.goalId || null,
      notes: raw.notes || null,
      items,
    });
    return raw.id ? "Viaje actualizado." : "Viaje creado.";
  }, ["/viajes", "/movimientos"]);
}

// ───────── Categorías ─────────

export async function saveCategory(_: ActionState, fd: FormData): Promise<ActionState> {
  const raw = formObject(fd);
  return run(async () => {
    const db = await getDb();
    const f = categoryForm.parse(raw);
    if (raw.id) {
      updateCategory(db, raw.id, { name: f.name, color: f.color, excludeFromAverages: f.excludeFromAverages });
      return "Categoría actualizada.";
    }
    createCategory(db, f);
    return "Categoría creada.";
  }, ["/categorias", "/movimientos"]);
}

export async function deleteCategory(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const db = await getDb();
    const id = String(fd.get("id"));
    if (fd.get("restore") === "1") {
      restoreCategory(db, id);
      return "Categoría restaurada.";
    }
    const r = removeCategory(db, id);
    return r === "archived" ? "La categoría tiene movimientos: se archivó (el historial se conserva)." : "Categoría eliminada.";
  }, ["/categorias"]);
}

// ───────── Pendientes y contradicciones ─────────

export async function resolvePendingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const f = resolveForm.parse(formObject(fd));
    const db = await getDb();
    if (fd.get("kind") === "conflict") resolveConflict(db, f.id, f.status, f.resolution);
    else resolvePending(db, f.id, f.status, f.resolution);
    return f.status === "abierto" ? "Reabierto." : "Registrado.";
  }, ["/pendientes"]);
}

// ───────── Respaldos ─────────

export async function backupNow(_: ActionState): Promise<ActionState> {
  return run(async () => {
    const r = await createBackup(await getHandle(), "manual", "Respaldo desde Ajustes");
    return `Respaldo creado (${Math.round(r.sizeBytes / 1024)} KB).`;
  }, ["/ajustes"]);
}

export async function restoreBackup(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    if (String(fd.get("confirm") ?? "").trim().toUpperCase() !== "RESTAURAR") throw new Error('Escribe RESTAURAR para confirmar.');
    const { restoreBackupFile, recordRestore, syncBackupFiles } = await import("@/server/services/backup");
    const { resetHandle } = await import("@/server/db/client");
    const r = await restoreBackupFile(await getHandle(), String(fd.get("id") ?? ""));
    await resetHandle();
    const fresh = await getHandle(); // reabre y aplica migraciones si el respaldo es de una versión anterior
    syncBackupFiles(fresh);
    recordRestore(fresh.db, r.restoredFrom, r.preRestoreFile);
    revalidatePath("/", "layout");
    // La lista de respaldos cambia por completo: se redirige para mostrar el aviso.
    redirect(`/ajustes?restaurado=${encodeURIComponent(r.restoredFrom)}`);
  }, ["/ajustes"]);
}
