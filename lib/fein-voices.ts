export const feinVoices = [
  ['hn_female_ngochuyen_full_48k-fhg', 'Hà Nội · Ngọc Huyền'],
  ['hn_female_maiphuong_vdts_48k-fhg', 'Hà Nội · Mai Phương'],
] as const;
export function northernFeinVoice(code: unknown) {
  return feinVoices.find(([voice]) => voice === code)?.[0];
}

export function northernDeviceVoice(voices: SpeechSynthesisVoice[]) {
  return voices.find(voice => /^vi(?:-|_|$)/i.test(voice.lang) &&
    /hà[ -]?nội|ha[ -]?noi|hanoi|northern|miền bắc/i.test(voice.name));
}

export const feinVoiceKey = 'roleflip-fein-voice';
export const feinVoiceSample = 'Xin chào, mình là Fein. Bạn muốn cùng mình ôn lại phần nào?';
