export type FeinVoiceId = 'minh' | 'linh' | 'hoang' | 'vy';

export interface FeinVoiceProfile {
  id: FeinVoiceId;
  shortName: string;
  fullName: string;
  className: string;
  teamRole: string;
  gender: 'male' | 'female';
  primaryEmail: string;
  emails: readonly string[];
  pickerLabel: string;
  studioLabel: string;
  r2DatasetPrefix: string;
  r2ModelPrefix: string;
  fallbackVbeeVoice: string;
}

export const DEFAULT_FEIN_VOICE_ID: FeinVoiceId = 'linh';
export const DEFAULT_VOICE_STUDIO_ID: FeinVoiceId = 'minh';

export const FEIN_VOICE_PROFILES: readonly FeinVoiceProfile[] = [
  {
    id: 'minh',
    shortName: 'Nhật Minh',
    fullName: 'Trịnh Nhật Minh',
    className: 'ICT-03 - K71',
    teamRole: 'Thành viên · Kỹ thuật AI',
    gender: 'male',
    primaryEmail: 'minhtn.edu@gmail.com',
    emails: ['minhtn.edu@gmail.com', 'minhtn.aiv@gmail.com', 'minhtn.work@gmail.com'],
    pickerLabel: 'Fein · Nhật Minh (Nam)',
    studioLabel: 'Phòng thu #1 · Trịnh Nhật Minh',
    r2DatasetPrefix: 'voice-dataset',
    r2ModelPrefix: 'voice-model',
    fallbackVbeeVoice: 'hn_male_manhdung_news_48k-fhg',
  },
  {
    id: 'linh',
    shortName: 'Khánh Linh',
    fullName: 'Bùi Khánh Linh',
    className: 'ICT-03 - K71',
    teamRole: 'Trưởng nhóm',
    gender: 'female',
    primaryEmail: 'buil65690@gmail.com',
    emails: ['buil65690@gmail.com'],
    pickerLabel: 'Fein · Khánh Linh (Nữ)',
    studioLabel: 'Phòng thu #2 · Bùi Khánh Linh',
    r2DatasetPrefix: 'voice-datasets/linh',
    r2ModelPrefix: 'voice-models/linh',
    fallbackVbeeVoice: 'hn_female_ngochuyen_full_48k-fhg',
  },
  {
    id: 'hoang',
    shortName: 'Huy Hoàng',
    fullName: 'Dương Huy Hoàng',
    className: 'IT2-03 - K71',
    teamRole: 'Thành viên · Hệ thống',
    gender: 'male',
    primaryEmail: 'duonghuyhoang810@gmail.com',
    emails: ['duonghuyhoang810@gmail.com'],
    pickerLabel: 'Fein · Huy Hoàng (Nam)',
    studioLabel: 'Phòng thu #3 · Dương Huy Hoàng',
    r2DatasetPrefix: 'voice-datasets/hoang',
    r2ModelPrefix: 'voice-models/hoang',
    fallbackVbeeVoice: 'hn_male_manhdung_news_48k-fhg',
  },
  {
    id: 'vy',
    shortName: 'Minh Vy',
    fullName: 'Nguyễn Minh Vy',
    className: 'ED2-01 - K71',
    teamRole: 'Thành viên · Sư phạm số',
    gender: 'female',
    primaryEmail: 'ngminhvy08@gmail.com',
    emails: ['ngminhvy08@gmail.com'],
    pickerLabel: 'Fein · Minh Vy (Nữ)',
    studioLabel: 'Phòng thu #4 · Nguyễn Minh Vy',
    r2DatasetPrefix: 'voice-datasets/vy',
    r2ModelPrefix: 'voice-models/vy',
    fallbackVbeeVoice: 'hn_female_maiphuong_vdts_48k-fhg',
  },
] as const;

export function isFeinVoiceId(raw: unknown): raw is FeinVoiceId {
  return raw === 'minh' || raw === 'linh' || raw === 'hoang' || raw === 'vy';
}

export function normalizeFeinVoiceId(raw: unknown, fallback: FeinVoiceId = DEFAULT_FEIN_VOICE_ID): FeinVoiceId {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (isFeinVoiceId(clean)) return clean;
    if (clean === 'hn_female_ngochuyen_full_48k-fhg') return 'linh';
    if (clean === 'hn_female_maiphuong_vdts_48k-fhg') return 'vy';
    if (clean === 'hn_male_manhdung_news_48k-fhg') return 'hoang';
  }
  return fallback;
}

export function getFeinVoiceProfile(raw: unknown): FeinVoiceProfile {
  const id = normalizeFeinVoiceId(raw);
  return FEIN_VOICE_PROFILES.find((p) => p.id === id) || FEIN_VOICE_PROFILES[0];
}

export function findAdminVoiceProfileByEmail(email: string | null | undefined): FeinVoiceProfile | null {
  if (!email) return null;
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  return FEIN_VOICE_PROFILES.find((p) => p.emails.includes(clean)) || null;
}
