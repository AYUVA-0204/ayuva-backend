import type { VisitVitals } from './visit-vitals.schema';

export const bmi = (kg?: number, cm?: number): number | null =>
  kg && cm ? Math.round((kg / (cm / 100) ** 2) * 10) / 10 : null;

/** A visit's vitals as the portal, the patient's app and the printed file show them. */
export function visitView(v: VisitVitals) {
  return {
    at: v.at.toISOString(),
    byName: v.byName,
    heightCm: v.heightCm ?? null,
    weightKg: v.weightKg ?? null,
    bmi: bmi(v.weightKg, v.heightCm),
    systolic: v.systolic ?? null,
    diastolic: v.diastolic ?? null,
    pulse: v.pulse ?? null,
    spo2: v.spo2 ?? null,
    tempC: v.tempC ?? null,
    sugar: v.sugar ?? null,
    complaint: v.complaint,
  };
}

export type VisitView = ReturnType<typeof visitView>;
