/**
 * A starter list of risks for the surgical consent sheet, picked by the words
 * in the operation's name. Well-known risks in plain language, not a complete
 * list: the surgeon edits it for this patient before anyone signs, and each
 * hospital should approve the wording before use.
 */

interface Operation {
  on: RegExp;
  risks: string[];
  /** Not open surgery: the usual surgical risks aren't added. */
  minor?: boolean;
}

const ANY_SURGERY = [
  'Bleeding during or after the operation, which may need a blood transfusion',
  'Infection of the wound or deeper inside',
  'Blood clots in the legs, which can travel to the lungs',
  'Pain, scarring or slow healing',
  'Another operation, if there is a complication',
];

const ANAESTHESIA: Record<string, string> = {
  general:
    'General anaesthesia: sickness, sore throat or damage to teeth, and in rare cases a severe allergic reaction or heart or breathing problems',
  spinal:
    'Spinal anaesthesia: headache or low blood pressure, and in rare cases nerve damage',
  epidural:
    'Epidural anaesthesia: headache or low blood pressure, and in rare cases nerve damage',
  regional:
    'Nerve block: numbness or weakness that lasts longer than planned, and in rare cases nerve damage',
  local:
    'Local anaesthetic: pain at the injection, and in rare cases a reaction to the medicine',
  sedation: 'Sedation: drowsiness, sickness or slow breathing',
};

const NERVES_AND_VESSELS = 'Injury to nerves or blood vessels nearby';

const OPERATIONS: Operation[] = [
  // Abdomen
  {
    on: /\bhernia|hernio/,
    risks: [
      'The hernia coming back',
      'Long-lasting pain or numbness near the wound',
      'Infection of the mesh, which may have to be removed',
    ],
  },
  {
    on: /append(ic|ec)/,
    risks: [
      'A collection of pus inside the abdomen',
      'Injury to the bowel, or a blockage later from scar tissue',
    ],
  },
  {
    on: /cholecyst|gall\s?bladder|\bchole\b/,
    risks: [
      'A bile leak or an injury to the bile duct',
      'A stone left in the bile duct',
    ],
  },
  {
    on: /laparoscop|\blap\b/,
    risks: ['A change from keyhole to open surgery'],
  },
  {
    on: /bowel|colectomy|colostomy|ileostomy|gastrectomy|anastomosis|whipple|laparotomy/,
    risks: [
      'A leak where the bowel or stomach is joined',
      'A stoma (a bag on the abdomen), for a time or for life',
      'A blockage later from scar tissue',
    ],
  },
  {
    on: /h(a)?emorrhoid|\bpiles\b|fistul(ectomy|otomy)|fissure|sphincterotomy/,
    risks: [
      'Pain when passing stool',
      'Trouble holding wind or stool',
      'The problem coming back',
    ],
  },
  // Bones and joints
  {
    on: /arthroplasty|(knee|hip|shoulder|joint) replacement|\bt[kh]r\b/,
    risks: [
      'Infection of the new joint, which may need more operations',
      'The new joint loosening or wearing out over the years',
      'Stiffness, or pain that does not fully go',
      NERVES_AND_VESSELS,
    ],
  },
  {
    on: /\bhip\b.*(replacement|arthroplasty)|\bthr\b/,
    risks: [
      'The new hip coming out of place',
      'A small difference in leg length',
    ],
  },
  {
    on: /fractur|\borif\b|\bcrif\b|nailing|plating|k-?wir|\bdhs\b|bone fixation/,
    risks: [
      'The bone healing slowly, out of line or not at all',
      'Plates, screws or nails loosening or breaking, or having to be removed',
      'Stiffness of the joint nearby',
      NERVES_AND_VESSELS,
    ],
  },
  {
    on: /arthroscop|\bacl\b|menisc|ligament|rotator cuff/,
    risks: [
      'Stiffness or swelling of the joint',
      'The repair loosening or tearing again',
      NERVES_AND_VESSELS,
    ],
  },
  {
    on: /laminectomy|dis[ck]ectomy|spinal (fusion|decompression|fixation)|\bspine\b/,
    risks: [
      'Nerve injury causing weakness, numbness, or bladder or bowel trouble',
      'A leak of the fluid around the spinal cord',
      'Pain that does not improve or comes back',
    ],
  },
  {
    on: /amputat/,
    risks: [
      'Pain felt in the part that was removed',
      'The wound not healing, which may need a higher amputation',
    ],
  },
  // Brain and heart
  {
    on: /craniotomy|craniectomy|burr hole|\bvp shunt\b|\bbrain\b|intracranial/,
    risks: [
      'Stroke, weakness, or trouble with speech or sight',
      'Fits (seizures)',
      'Infection around the brain, or a leak of the fluid around it',
      'A risk to life, higher than in most operations',
    ],
  },
  {
    on: /\bcabg\b|bypass graft|valve (replacement|repair)|\b[am]vr\b|open[- ]heart/,
    risks: [
      'Stroke or heart attack',
      'An irregular heartbeat, which may need a pacemaker',
      'Kidney failure, which may need dialysis',
      'A risk to life, higher than in most operations',
    ],
  },
  {
    minor: true,
    on: /angioplast|\bptca\b|\bpci\b|angiogra|coronary stent/,
    risks: [
      'Bleeding or bruising where the tube goes in',
      'Heart attack, stroke or an irregular heartbeat',
      'A reaction to the dye, or kidney damage from it',
      'The artery narrowing or a stent blocking later',
      'Emergency bypass surgery, in rare cases',
    ],
  },
  {
    minor: true,
    on: /pacemaker/,
    risks: [
      'Bleeding or bruising at the wound',
      'A collapsed lung',
      'A wire moving, which needs another procedure',
      'Infection of the pacemaker, which would have to be removed',
    ],
  },
  // Pregnancy and gynaecology
  {
    on: /c(a)?esar(e|i)an|\blscs\b|\bc-?section\b/,
    risks: [
      'Heavy bleeding, which in rare cases needs removal of the womb',
      'Injury to the bladder or bowel',
      'A small cut to the baby, or the baby needing help with breathing',
      'Risks in later pregnancies, including the scar on the womb opening',
    ],
  },
  {
    on: /hysterectomy/,
    risks: [
      'Injury to the bladder, the bowel or the tubes from the kidneys',
      'Early menopause, if the ovaries are removed',
      'No more periods and no more pregnancies',
    ],
  },
  {
    on: /myomectomy|fibroid|ovar(y|ian)|salping|ectopic/,
    risks: [
      'Injury to the bladder or bowel',
      'Loss of the ovary or tube on that side, and in rare cases of the womb',
      'Scar tissue that can make pregnancy harder',
    ],
  },
  {
    minor: true,
    on: /\bd\s?(&|and)\s?c\b|curettage|\bmtp\b/,
    risks: [
      'Heavy bleeding or infection',
      'A small hole in the womb',
      'Tissue left behind, so that the procedure has to be repeated',
      'Scarring inside the womb',
    ],
  },
  {
    on: /tubectomy|tubal ligation|vasectomy|sterili[sz]ation/,
    risks: [
      'The operation failing, with a pregnancy later',
      'Not being able to have children later: it should be treated as permanent',
    ],
  },
  {
    on: /mastectomy|lumpectomy|\bbreast\b/,
    risks: [
      'Fluid collecting under the wound',
      'Numbness, or a change in the shape of the breast or chest',
      'Swelling of the arm, if lymph nodes are removed',
    ],
  },
  // Eye, ear, nose, throat and neck
  {
    minor: true,
    on: /cataract|phaco|\biol\b/,
    risks: [
      'Infection inside the eye',
      'Loss of sight, in rare cases',
      'Swelling or raised pressure in the eye',
      'Clouding behind the new lens later, which is treated with a laser',
      'Glasses still being needed',
    ],
  },
  {
    minor: true,
    on: /vitrectomy|trabeculectomy|retina|squint|glaucoma|pterygium/,
    risks: [
      'Infection inside the eye',
      'Loss of sight, in rare cases',
      'Bleeding or raised pressure in the eye',
      'Another operation on the eye',
    ],
  },
  {
    on: /thyroid/,
    risks: [
      'A hoarse or weak voice, from injury to the nerve of the voice box',
      'Low calcium, which may need tablets for life',
      'Bleeding in the neck that presses on the windpipe',
      'Thyroid tablets for life',
    ],
  },
  {
    on: /tonsil|adenoid/,
    risks: [
      'Bleeding up to two weeks after the operation',
      'Pain on swallowing or in the ears',
      'Damage to teeth or lips',
    ],
  },
  {
    on: /septoplast|rhinoplast|\bfess\b|sinus surgery/,
    risks: [
      'Nosebleeds, or a hole in the wall between the nostrils',
      'Loss of smell',
      'Injury to the eye or a leak of the fluid around the brain, in rare cases',
    ],
  },
  {
    on: /tympanoplast|mastoid|stapedectomy|grommet|myringotomy/,
    risks: [
      'Loss of hearing in that ear',
      'Weakness of the face on that side, in rare cases',
      'Dizziness, ringing in the ear or a change in taste',
    ],
  },
  {
    on: /tracheostom/,
    risks: [
      'Bleeding, or a blocked or displaced tube',
      'Injury to the gullet or a lung',
      'A change in the voice',
    ],
  },
  // Kidneys, bladder and genitals
  {
    on: /prostat|\bturp\b/,
    risks: [
      'Blood in the urine, or clots that block it',
      'Trouble holding urine',
      'Trouble with erections or ejaculation',
      'Narrowing of the water passage later',
    ],
  },
  {
    on: /\bpcnl\b|\bursl?\b|\brirs\b|ureteroscop|lithotrip|nephrolith|kidney stone/,
    risks: [
      'Pieces of stone left behind, which need more treatment',
      'Injury to the kidney or the tube from it',
      'Infection spreading to the blood',
      'Blood in the urine',
    ],
  },
  {
    on: /nephrectomy/,
    risks: [
      'Injury to the bowel, the spleen or a large blood vessel',
      'Less kidney function, and in rare cases dialysis',
    ],
  },
  {
    on: /hydrocele|varicocele|orchi(d|e)|testi(s|c)/,
    risks: [
      'Swelling or bruising of the scrotum',
      'Injury to the testicle or its blood supply',
      'The problem coming back',
    ],
  },
  // Skin, veins and small procedures
  {
    on: /skin graft|\bflap\b/,
    risks: [
      'The graft or flap not taking',
      'A change in the colour or feeling of the skin',
      'Scarring where the skin is taken from',
    ],
  },
  {
    on: /debridement/,
    risks: ['More tissue having to be removed later'],
  },
  {
    on: /varicose/,
    risks: ['Numb patches of skin', 'The veins coming back'],
  },
  {
    on: /\ba-?v fistula|arteriovenous fistula/,
    risks: [
      'The fistula blocking, or not growing enough to be used',
      'Coldness, pain or swelling of the hand',
    ],
  },
  {
    minor: true,
    on: /\bendoscopy\b|(gastro|colono|sigmoido|broncho|cysto)scop|\bercp\b/,
    risks: [
      'A tear in the wall of the organ being looked at, which may need surgery',
      'Bleeding, mostly after a sample or a polyp is taken',
      'Something small being missed',
    ],
  },
  {
    minor: true,
    on: /\bercp\b/,
    risks: ['Inflammation of the pancreas'],
  },
  {
    minor: true,
    on: /biopsy/,
    risks: [
      'Bleeding, bruising or infection',
      'The sample not giving a clear answer, so that it has to be repeated',
    ],
  },
  {
    minor: true,
    on: /\btooth\b|\bteeth\b|dental|\bmolar/,
    risks: [
      'Infection, or a painful dry socket',
      'Numbness of the lip, chin or tongue',
      'Injury to the teeth nearby',
    ],
  },
];

/** The risks to start the consent sheet with: this operation's own first. */
export function risksFor(procedure: string, anaesthesia: string): string[] {
  const name = procedure.toLowerCase();
  const matched = OPERATIONS.filter((o) => o.on.test(name));
  const minor = matched.length > 0 && matched.every((o) => o.minor);
  return [
    ...new Set([
      ...matched.flatMap((o) => o.risks),
      ...(minor ? [] : ANY_SURGERY),
      ...(ANAESTHESIA[anaesthesia] ? [ANAESTHESIA[anaesthesia]] : []),
    ]),
  ];
}
