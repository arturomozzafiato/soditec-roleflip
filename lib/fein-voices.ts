import {
  DEFAULT_FEIN_VOICE_ID,
  FEIN_VOICE_PROFILES,
  getFeinVoiceProfile,
  isFeinVoiceId,
  normalizeFeinVoiceId,
  type FeinVoiceId,
} from './fein-voice-profiles';

export {
  DEFAULT_FEIN_VOICE_ID,
  FEIN_VOICE_PROFILES,
  getFeinVoiceProfile,
  isFeinVoiceId,
  normalizeFeinVoiceId,
  type FeinVoiceId,
};

export const feinVoices = [
  ['hn_female_ngochuyen_full_48k-fhg', 'Hà Nội · Ngọc Huyền'],
  ['hn_female_maiphuong_vdts_48k-fhg', 'Hà Nội · Mai Phương'],
] as const;

export const extraVbeeVoices = ['hn_male_manhdung_news_48k-fhg'] as const;

export function northernFeinVoice(code: unknown) {
  return feinVoices.find(([voice]) => voice === code)?.[0];
}

export function acceptedFeinVoiceSelection(code: unknown): string | undefined {
  if (typeof code !== 'string') return undefined;
  const trimmed = code.trim();
  if (isFeinVoiceId(trimmed)) return trimmed;
  if ((extraVbeeVoices as readonly string[]).includes(trimmed)) return trimmed;
  return northernFeinVoice(trimmed);
}

export function northernDeviceVoice(voices: SpeechSynthesisVoice[]) {
  return voices.find(
    (voice) =>
      /^vi(?:-|_|$)/i.test(voice.lang) &&
      /hà[ -]?nội|ha[ -]?noi|hanoi|northern|miền bắc/i.test(voice.name),
  );
}

export const feinVoiceKey = 'roleflip-fein-voice';
export const feinVoiceSample = 'Xin chào, mình là Fein. Bạn muốn cùng mình ôn lại phần nào?';
