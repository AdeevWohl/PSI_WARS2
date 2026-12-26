/**
 * Per-card art crops for the live card frame. The printed art has a cost/name strip on the left
 * and stat boxes + text at the bottom; the illustration is the area right of the strip and above
 * the boxes. `fy` is the subject's vertical focus (fraction of the image height, kept centred in
 * the art window when possible); `z` is the zoom (image width as a multiple of the window width —
 * just enough to push the left strip out of view).
 */
export interface Crop {
  fy: number;
  z: number;
  /** Lowest part of the image that may show (printed art hides its stat boxes below ~76%). */
  bottom?: number;
}

/**
 * Full illustrations (paintings with no printed frame): shown at full width, cropped only to fill the
 * window. The value is the subject's vertical focus.
 */
const FOCUS: Record<string, number> = {
  BU_BB: 0.45, BU_PH: 0.42, BU_SL: 0.58, BU_ML: 0.35, BU_BC2: 0.5, BU_SC2: 0.48,
  BU_CS: 0.4, BU_MA: 0.36, BU_CW: 0.5, BU_HR: 0.42, BU_AA: 0.42, BU_CF: 0.36,
  BU_PI2: 0.42, BU_RC: 0.45, BU_SA2: 0.42, BU_NI: 0.4, BU_AS: 0.42, BU_CE: 0.34,
  BU_SD: 0.5, BU_SH: 0.4, BU_SM: 0.42, BU_AW: 0.42, BU_TN: 0.36, BU_FD: 0.42,
  BU_SH2: 0.45, BU_VS: 0.4, BU_CA: 0.35, BU_RO: 0.35, BU_FT: 0.42, BU_GM: 0.42,
  PW_BP: 0.5, PW_OS: 0.4, PW_SB: 0.42, PW_EF: 0.5, PW_SP: 0.45, PW_MA: 0.45,
  PW_RC: 0.4, PW_SJ: 0.42, PW_M: 0.45, PW_FE: 0.42, PW_CI: 0.5, PW_BR: 0.35,
  PW_UC: 0.4, PW_C: 0.42, PW_ES: 0.45, PW_IN: 0.5, PW_PS: 0.5, RS_RF: 0.5,
  EQ_SH: 0.4, EQ_AM: 0.55, EQ_IP: 0.5, PW_NG: 0.45, PW_PG: 0.35, PW_SR: 0.45,
};
export const FULL_ART: Record<string, Crop> = Object.fromEntries(Object.entries(FOCUS).map(([id, fy]) => [id, { fy, z: 1, bottom: 1 }]));

const UNIT = 1.19; // hides the left strip (x < 16%)
const WIDE = 1.08; // Creation Units / Creation Oracle: thinner strip

export const CROPS: Record<string, Crop> = {
  'cards/BU_DSH': { fy: 0.33, z: UNIT }, 'cards/BU_JPA': { fy: 0.36, z: UNIT }, 'cards/BU_LS': { fy: 0.35, z: UNIT },
  'cards/BU_SA': { fy: 0.45, z: UNIT }, 'cards/BU_SC': { fy: 0.35, z: UNIT }, 'cards/BU_TS': { fy: 0.4, z: UNIT },
  'cards/BU_AD': { fy: 0.35, z: UNIT }, 'cards/BU_BM': { fy: 0.35, z: UNIT }, 'cards/BU_JP': { fy: 0.36, z: UNIT },
  'cards/BU_KC': { fy: 0.3, z: UNIT }, 'cards/BU_LP': { fy: 0.4, z: UNIT }, 'cards/BU_TI': { fy: 0.35, z: UNIT },
  'cards/BU_ZM': { fy: 0.4, z: UNIT }, 'cards/BU_DC': { fy: 0.38, z: UNIT }, 'cards/BU_HB': { fy: 0.4, z: UNIT },
  'cards/BU_LQ': { fy: 0.38, z: UNIT }, 'cards/BU_NA': { fy: 0.4, z: UNIT }, 'cards/BU_TB': { fy: 0.42, z: UNIT },
  'cards/EQ_CO': { fy: 0.35, z: UNIT }, 'cards/EQ_KA': { fy: 0.4, z: UNIT }, 'cards/EQ_MS': { fy: 0.35, z: UNIT },
  'cards/EQ_PA': { fy: 0.38, z: UNIT }, 'cards/EQ_PB': { fy: 0.35, z: UNIT }, 'cards/EQ_VCS': { fy: 0.36, z: UNIT },
  'cards/PW_CR': { fy: 0.4, z: UNIT }, 'cards/PW_EH': { fy: 0.33, z: UNIT }, 'cards/PW_EM': { fy: 0.38, z: UNIT },
  'cards/PW_HEP': { fy: 0.42, z: UNIT }, 'cards/PW_RR': { fy: 0.35, z: UNIT }, 'cards/TR_GSF': { fy: 0.3, z: UNIT },
  'cards/RS_CO': { fy: 0.36, z: WIDE }, 'cards/CU_BA': { fy: 0.36, z: WIDE }, 'cards/CU_DS': { fy: 0.36, z: WIDE },
  'cards/CU_MA': { fy: 0.36, z: WIDE }, 'cards/CU_NG': { fy: 0.34, z: WIDE },
  'cards/BU_FB': { fy: 0.38, z: UNIT }, 'cards/BU_GS': { fy: 0.4, z: UNIT }, 'cards/BU_WR': { fy: 0.38, z: UNIT },
  'cards/BU_BC': { fy: 0.35, z: UNIT }, 'cards/BU_UO': { fy: 0.38, z: UNIT }, 'cards/BU_VC': { fy: 0.35, z: UNIT },
  'cards/BU_PI': { fy: 0.38, z: UNIT }, 'cards/BU_SS': { fy: 0.38, z: UNIT }, 'cards/BU_TG': { fy: 0.38, z: UNIT },
  'cards/BU_XP': { fy: 0.35, z: UNIT }, 'cards/PW_MD': { fy: 0.35, z: UNIT },
};

export function cropFor(art: string | undefined, fullIllustration = false): Crop {
  const id = art?.split('/').pop() ?? '';
  if (FULL_ART[id]) return FULL_ART[id]!;
  if (fullIllustration) return { fy: 0.42, z: 1, bottom: 1 };
  return (art && CROPS[art]) || { fy: 0.37, z: art?.includes('/CU_') || art?.includes('/RS_') ? WIDE : UNIT };
}
