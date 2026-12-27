import { restoreDatabaseFromR2IfNeeded } from '@/lib/db-cloud-sync';
import { DEFAULT_FEIN_VOICE_ID } from '@/lib/fein-voice-profiles';
import { route } from '@/lib/http';
import { listAllVoiceProfilesSummary } from '@/lib/voice-studio-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => {
    await restoreDatabaseFromR2IfNeeded();
    return {
      defaultVoiceId: DEFAULT_FEIN_VOICE_ID,
      // Public route: no email addresses.
      voices: listAllVoiceProfilesSummary().map(({ id, shortName, pickerLabel, gender, hasCustomVoiceReady }) => ({
        id,
        shortName,
        pickerLabel,
        gender,
        hasCustomVoiceReady,
      })),
    };
  });
}
