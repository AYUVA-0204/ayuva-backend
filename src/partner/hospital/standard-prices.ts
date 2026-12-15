import type { ChargeCategory } from './schemas/service-price.schema';

export interface StandardPrice {
  name: string;
  category: ChargeCategory;
  /** Suggested starting price in rupees: the hospital changes it before adding. */
  price: number;
  unit: string;
  taxPct: number;
}

/**
 * Common inpatient services a hospital charges for, with suggested starting
 * prices. Nothing is added until a hospital admin reviews the list (and its
 * prices) in Settings → Service prices and chooses what to add.
 *
 * Room rent is not here: each ward's daily bed rate charges it automatically
 * (Inpatient & Wards → the ward). GST is 0: healthcare services by a clinical
 * establishment are exempt.
 */
export const STANDARD_PRICES: StandardPrice[] = [
  // Registration and records
  {
    name: 'Admission / registration charges',
    category: 'other',
    price: 300,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Medical records & file charges',
    category: 'other',
    price: 200,
    unit: 'each',
    taxPct: 0,
  },
  // Doctors
  {
    name: 'Doctor visit (ward round)',
    category: 'consultation',
    price: 500,
    unit: 'per visit',
    taxPct: 0,
  },
  {
    name: 'Specialist consultation (inpatient)',
    category: 'consultation',
    price: 800,
    unit: 'per visit',
    taxPct: 0,
  },
  {
    name: 'ICU doctor visit',
    category: 'consultation',
    price: 1000,
    unit: 'per visit',
    taxPct: 0,
  },
  {
    name: 'Emergency consultation',
    category: 'consultation',
    price: 700,
    unit: 'per visit',
    taxPct: 0,
  },
  {
    name: 'Dietician consultation',
    category: 'consultation',
    price: 300,
    unit: 'per visit',
    taxPct: 0,
  },
  // Nursing
  {
    name: 'Nursing care (general ward)',
    category: 'nursing',
    price: 400,
    unit: 'per day',
    taxPct: 0,
  },
  {
    name: 'Nursing care (ICU)',
    category: 'nursing',
    price: 1200,
    unit: 'per day',
    taxPct: 0,
  },
  // Bedside procedures
  {
    name: 'IV cannulation',
    category: 'procedure',
    price: 300,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Injection administration (IM / IV)',
    category: 'procedure',
    price: 100,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Dressing (small)',
    category: 'procedure',
    price: 250,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Dressing (large)',
    category: 'procedure',
    price: 500,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Urinary catheterisation',
    category: 'procedure',
    price: 500,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: "Ryle's tube insertion",
    category: 'procedure',
    price: 400,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Nebulisation',
    category: 'procedure',
    price: 150,
    unit: 'per session',
    taxPct: 0,
  },
  {
    name: 'Minor suturing',
    category: 'procedure',
    price: 800,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Blood transfusion (procedure)',
    category: 'procedure',
    price: 1000,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Physiotherapy session',
    category: 'procedure',
    price: 400,
    unit: 'per session',
    taxPct: 0,
  },
  // Bedside investigations
  {
    name: 'ECG',
    category: 'investigation',
    price: 300,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Blood sugar (bedside)',
    category: 'investigation',
    price: 50,
    unit: 'each',
    taxPct: 0,
  },
  {
    name: 'Portable X-ray',
    category: 'investigation',
    price: 600,
    unit: 'each',
    taxPct: 0,
  },
  // Equipment and support
  {
    name: 'Oxygen',
    category: 'other',
    price: 100,
    unit: 'per hour',
    taxPct: 0,
  },
  {
    name: 'Cardiac monitor',
    category: 'other',
    price: 500,
    unit: 'per day',
    taxPct: 0,
  },
  {
    name: 'Infusion / syringe pump',
    category: 'other',
    price: 300,
    unit: 'per day',
    taxPct: 0,
  },
  {
    name: 'Ventilator',
    category: 'other',
    price: 3000,
    unit: 'per day',
    taxPct: 0,
  },
  {
    name: 'Ambulance (within city)',
    category: 'other',
    price: 1500,
    unit: 'each',
    taxPct: 0,
  },
];
