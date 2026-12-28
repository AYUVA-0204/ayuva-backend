/**
 * Standard consent wording, filled in with the patient, hospital and procedure
 * when it's shown. Starter text in plain language: each hospital's own legal
 * team should approve it before use.
 */

export interface ConsentTemplate {
  key: string;
  title: string;
  /** Asks for the procedure or operation by name. */
  needsProcedure: boolean;
  paragraphs: string[];
}

export const CONSENT_TEMPLATES: ConsentTemplate[] = [
  {
    key: 'admission',
    title: 'Consent to admission and treatment',
    needsProcedure: false,
    paragraphs: [
      'I agree to {patient} being admitted to {hospital} for examination, tests and treatment.',
      'The care team has explained why admission is advised and what the treatment is expected to involve. I could ask questions and they were answered.',
      'I understand that the hospital uses health information to provide this care, and that I may ask for a copy of the records.',
      'I may withdraw this consent at any time by telling the care team.',
    ],
  },
  {
    key: 'surgery',
    title: 'Consent to surgery and anaesthesia',
    needsProcedure: true,
    paragraphs: [
      'I agree to the following procedure for {patient} at {hospital}: {procedure}.',
      'The doctor has explained what the procedure involves, its expected benefits, its common and serious risks, the other options, and what may happen without it.',
      'The type of anaesthesia and its risks were explained. I agree to a blood transfusion if it is needed to save life.',
      'I could ask questions and they were answered. I may withdraw this consent before the procedure starts.',
    ],
  },
  {
    key: 'high_risk',
    title: 'Consent to a high-risk procedure',
    needsProcedure: true,
    paragraphs: [
      'I agree to the following high-risk procedure for {patient} at {hospital}: {procedure}.',
      'The doctor has explained that this procedure carries a high risk, including the risk of serious complications, disability or death, and why it is still advised.',
      'The other options and their risks were explained. I had time to think and to speak to my family.',
      'I may withdraw this consent before the procedure starts.',
    ],
  },
  {
    key: 'lama',
    title: 'Leaving against medical advice',
    needsProcedure: false,
    paragraphs: [
      '{patient} is leaving {hospital} against the advice of the treating doctors.',
      'The doctors have explained the risks of leaving now, including that the condition may get worse and may become life-threatening.',
      'I accept responsibility for this decision. I understand that {patient} may return for treatment at any time.',
    ],
  },
];

export function consentText(
  t: ConsentTemplate,
  values: { patient: string; hospital: string; procedure?: string },
): string[] {
  return t.paragraphs.map((p) =>
    p
      .replace(/\{patient\}/g, values.patient)
      .replace(/\{hospital\}/g, values.hospital)
      .replace(/\{procedure\}/g, values.procedure ?? ''),
  );
}
