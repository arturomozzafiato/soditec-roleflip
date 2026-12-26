export async function googleCloudAccessToken(): Promise<string> {
  const response = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5_000), cache: 'no-store' },
  );
  if (!response.ok) throw new Error(`Google Cloud metadata HTTP ${response.status}`);
  const { access_token: token } = await response.json() as { access_token?: string };
  if (!token) throw new Error('Cloud service account access token is missing');
  return token;
}
