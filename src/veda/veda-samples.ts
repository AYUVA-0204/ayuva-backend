import type { VedaCopy, VedaTopic } from './veda-rules';

/**
 * The sample entries bundled with the app, for the medical team to start from.
 * They go in as drafts: nothing here reaches patients as verified.
 */
export const VEDA_SAMPLES: (VedaCopy & { topic: VedaTopic; slug: string })[] = [
  {
    topic: 'medicines',
    slug: 'amlodipine',
    title: 'Amlodipine',
    subtitle: 'Blood pressure tablet',
    also: ['bp', 'hypertension', 'angina'],
    sections: [
      {
        heading: 'What it’s used for',
        body: 'High blood pressure and some kinds of chest pain (angina). It relaxes the blood vessels.',
      },
      {
        heading: 'Common side effects',
        body: 'Swollen ankles, headache, flushing and tiredness.',
      },
      {
        heading: 'Mixes badly with',
        body: 'Some medicines, including high-dose simvastatin, certain antibiotics and antifungals. Show your doctor or pharmacist everything you take.',
      },
    ],
    caution:
      'Don’t stop it on your own: blood pressure can climb again without any symptoms.',
    test: 'lipid',
  },
  {
    topic: 'medicines',
    slug: 'cetirizine',
    title: 'Cetirizine',
    subtitle: 'Allergy medicine',
    also: ['antihistamine', 'allergy', 'sneezing'],
    sections: [
      {
        heading: 'What it’s used for',
        body: 'Sneezing, runny nose, itchy eyes and hives caused by allergies.',
      },
      {
        heading: 'Common side effects',
        body: 'Sleepiness, dry mouth and headache.',
      },
      {
        heading: 'Mixes badly with',
        body: 'Alcohol and other medicines that make you sleepy.',
      },
    ],
    caution:
      'See how it affects you before you drive. With kidney problems, ask a doctor about the dose.',
    test: 'CBC',
  },
  {
    topic: 'medicines',
    slug: 'metformin',
    title: 'Metformin',
    subtitle: 'Type 2 diabetes tablet',
    also: ['sugar', 'diabetes'],
    sections: [
      {
        heading: 'What it’s used for',
        body: 'Type 2 diabetes. It lowers the sugar your liver makes and helps your body use insulin.',
      },
      {
        heading: 'Common side effects',
        body: 'Upset stomach, loose motions and a metallic taste, mostly in the first weeks. Taking it with food helps.',
      },
      {
        heading: 'Worth knowing',
        body: 'Long use can lower vitamin B12. Tell the team you take it before a scan with contrast dye or an operation.',
      },
    ],
    caution:
      'If you’re vomiting, badly dehydrated or have kidney disease, ask a doctor before taking it.',
    test: 'HbA1c',
  },
  {
    topic: 'medicines',
    slug: 'paracetamol',
    title: 'Paracetamol',
    subtitle: 'Pain and fever relief',
    also: ['acetaminophen', 'fever', 'pain'],
    sections: [
      {
        heading: 'What it’s used for',
        body: 'Fever and mild to moderate pain.',
      },
      {
        heading: 'Common side effects',
        body: 'Uncommon at the right dose. A rash or swelling means stop and get help.',
      },
      {
        heading: 'Mixes badly with',
        body: 'Other products that also contain paracetamol: many cold and flu medicines do. Check the label, so you don’t double the dose.',
      },
    ],
    caution:
      'Too much can badly damage the liver, even if you feel fine at first. After an overdose, go to a hospital straight away.',
    test: 'liver',
  },
  {
    topic: 'conditions',
    slug: 'dengue',
    title: 'Dengue',
    subtitle: 'Mosquito-borne viral fever',
    also: ['fever', 'platelets', 'mosquito'],
    sections: [
      {
        heading: 'Common signs',
        body: 'Sudden high fever, severe headache, pain behind the eyes, joint and muscle pain, and a rash.',
      },
      {
        heading: 'What helps',
        body: 'Rest, plenty of fluids, and paracetamol for fever. Avoid aspirin and ibuprofen: they can make bleeding more likely.',
      },
      {
        heading: 'Go to a hospital now if',
        body: 'There’s bad stomach pain, repeated vomiting, bleeding, trouble breathing, or unusual sleepiness, especially as the fever goes down.',
      },
    ],
    caution:
      'The danger period often starts when the fever drops, not when it’s highest.',
    test: 'dengue',
  },
  {
    topic: 'conditions',
    slug: 'hypertension',
    title: 'High blood pressure',
    subtitle: 'Hypertension',
    also: ['bp', 'hypertension', 'heart'],
    sections: [
      {
        heading: 'Common signs',
        body: 'Usually none. The only way to know is to measure it.',
      },
      {
        heading: 'What helps',
        body: 'Less salt, regular walking, less alcohol, no tobacco, a healthy weight, and taking prescribed tablets every day.',
      },
      {
        heading: 'Get help now if',
        body: 'A reading is 180/120 or more with chest pain, breathlessness, weakness on one side, or trouble seeing or speaking.',
      },
    ],
    caution:
      'One high reading isn’t a diagnosis. Your doctor will look at several.',
    test: 'lipid',
  },
  {
    topic: 'conditions',
    slug: 'diabetes',
    title: 'Type 2 diabetes',
    subtitle: 'High blood sugar over time',
    also: ['sugar', 'diabetes'],
    sections: [
      {
        heading: 'Common signs',
        body: 'Thirst, passing urine often, tiredness, blurred sight, slow-healing cuts. Many people have no signs.',
      },
      {
        heading: 'What helps',
        body: 'Regular meals with fewer sweets and refined grains, daily activity, and medicines when they’re needed.',
      },
      {
        heading: 'Get help now if',
        body: 'There’s confusion, fast breathing, repeated vomiting or unusual drowsiness.',
      },
    ],
    caution:
      'Eyes, kidneys and feet need a yearly check, even when sugar is controlled.',
    test: 'HbA1c',
  },
  {
    topic: 'conditions',
    slug: 'anaemia',
    title: 'Anaemia',
    subtitle: 'Low haemoglobin',
    also: ['anemia', 'iron', 'tired'],
    sections: [
      {
        heading: 'Common signs',
        body: 'Tiredness, pale skin, breathlessness on stairs, a racing heart, or dizziness.',
      },
      {
        heading: 'What helps',
        body: 'Finding the cause first: low iron, low B12, blood loss, or something else. Treatment depends on it.',
      },
      {
        heading: 'Get help now if',
        body: 'There’s chest pain, fainting, breathlessness at rest, or black or bloody stools.',
      },
    ],
    caution:
      'Don’t start iron tablets without a test. Some people, such as those with thalassaemia, can be harmed by extra iron.',
    test: 'CBC',
  },
  {
    topic: 'ayurveda',
    slug: 'dosha',
    title: 'Dosha guide',
    subtitle: 'Vata, Pitta and Kapha',
    also: ['vata', 'pitta', 'kapha', 'prakriti'],
    sections: [
      {
        heading: 'The idea',
        body: 'Ayurveda describes three doshas: Vata (movement), Pitta (digestion and heat) and Kapha (structure). Each person is said to have their own balance.',
      },
      {
        heading: 'Traditional advice',
        body: 'Vata: warm, regular meals and rest. Pitta: cooling foods and less spice. Kapha: lighter meals and more activity.',
      },
      {
        heading: 'What the evidence says',
        body: 'Doshas are a traditional framework, not something a medical test measures.',
      },
    ],
    caution: 'Use it alongside medical care, not in place of it.',
    test: '',
  },
  {
    topic: 'ayurveda',
    slug: 'ashwagandha',
    title: 'Ashwagandha',
    subtitle: 'Withania somnifera',
    also: ['stress', 'sleep'],
    sections: [
      { heading: 'Traditional use', body: 'Strength, stress and sleep.' },
      {
        heading: 'What the evidence says',
        body: 'Small studies suggest it may help with stress and sleep for a short time. Long-term safety isn’t well known.',
      },
      {
        heading: 'With your medicines',
        body: 'It may affect thyroid, diabetes, blood pressure, immune-suppressing and sedative medicines.',
      },
    ],
    caution:
      'Avoid it in pregnancy. Rare liver injury has been reported: stop and see a doctor if your skin or eyes turn yellow.',
    test: 'TSH',
  },
  {
    topic: 'ayurveda',
    slug: 'turmeric',
    title: 'Turmeric (Haldi)',
    subtitle: 'Curcuma longa',
    also: ['haldi', 'curcumin'],
    sections: [
      {
        heading: 'Traditional use',
        body: 'Joints, digestion and minor wounds.',
      },
      {
        heading: 'What the evidence says',
        body: 'Some studies show modest relief in knee arthritis. The amount used in cooking is safe for most people.',
      },
      {
        heading: 'With your medicines',
        body: 'High-dose supplements may raise the risk of bleeding with blood thinners, and may affect diabetes medicines.',
      },
    ],
    caution:
      'Avoid high-dose supplements with gallstones or before an operation unless a doctor agrees.',
    test: 'liver',
  },
  {
    topic: 'ayurveda',
    slug: 'tulsi',
    title: 'Tulsi (Holy basil)',
    subtitle: 'Ocimum tenuiflorum',
    also: ['basil', 'cough'],
    sections: [
      {
        heading: 'Traditional use',
        body: 'Coughs, colds and stress, often as tea.',
      },
      {
        heading: 'What the evidence says',
        body: 'Early studies are small. It isn’t a proven treatment for any infection.',
      },
      {
        heading: 'With your medicines',
        body: 'It may lower blood sugar a little and may affect blood thinners.',
      },
    ],
    caution: 'Ask a doctor first if you’re pregnant or trying for a baby.',
    test: '',
  },
  {
    topic: 'decoder',
    slug: 'hba1c',
    title: 'HbA1c',
    subtitle: 'Average blood sugar, about 3 months',
    also: ['sugar', 'diabetes'],
    sections: [
      {
        heading: 'What it measures',
        body: 'How much sugar is attached to your red blood cells. It reflects roughly the last three months.',
      },
      {
        heading: 'Usual adult guide',
        body: 'Below 5.7%: normal. 5.7–6.4%: prediabetes range. 6.5% or more: diabetes range, confirmed by a repeat or second test.',
      },
      { heading: 'Getting ready', body: 'No fasting needed.' },
    ],
    caution:
      'Anaemia, pregnancy and some blood conditions can make it misleading.',
    test: 'HbA1c',
  },
  {
    topic: 'decoder',
    slug: 'tsh',
    title: 'TSH',
    subtitle: 'Thyroid control hormone',
    also: ['thyroid', 't3', 't4'],
    sections: [
      {
        heading: 'What it measures',
        body: 'The signal your brain sends to the thyroid. It goes up when the thyroid is underactive, and down when it’s overactive.',
      },
      {
        heading: 'Usual adult guide',
        body: 'Often about 0.4–4.0 mIU/L, but labs differ and pregnancy has its own ranges. Use the range on your report.',
      },
      {
        heading: 'Getting ready',
        body: 'Tell the lab about thyroid tablets and biotin supplements.',
      },
    ],
    caution:
      'A slightly abnormal result is often repeated before any treatment.',
    test: 'TSH',
  },
  {
    topic: 'decoder',
    slug: 'haemoglobin',
    title: 'Haemoglobin (CBC)',
    subtitle: 'Carries oxygen in the blood',
    also: ['hb', 'cbc', 'anaemia'],
    sections: [
      {
        heading: 'What it measures',
        body: 'The protein in red blood cells that carries oxygen. It’s part of the complete blood count.',
      },
      {
        heading: 'Usual adult guide',
        body: 'Anaemia is usually below 13 g/dL in men and below 12 g/dL in women who aren’t pregnant.',
      },
      { heading: 'Getting ready', body: 'No fasting needed.' },
    ],
    caution:
      'Low haemoglobin is a sign, not a diagnosis. The cause needs finding.',
    test: 'CBC',
  },
  {
    topic: 'decoder',
    slug: 'mri',
    title: 'MRI scan',
    subtitle: 'Detailed pictures, no X-rays',
    also: ['scan', 'brain', 'spine'],
    sections: [
      {
        heading: 'What it shows',
        body: 'Soft tissue such as the brain, spine, joints and organs, using a strong magnet and radio waves.',
      },
      {
        heading: 'What it’s like',
        body: 'You lie still in a loud tunnel, often for 20–45 minutes. Ear protection is given.',
      },
      {
        heading: 'Getting ready',
        body: 'Remove all metal. Some scans need a contrast injection.',
      },
    ],
    caution:
      'Tell the team about a pacemaker, implants, metal in the body, kidney disease or pregnancy before you enter the room.',
    test: 'MRI',
  },
];
