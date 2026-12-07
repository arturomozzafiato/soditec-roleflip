export async function register() {
  if (process.env.NEXT_RUNTIME !== 'edge') {
    const { restoreDatabaseFromR2IfNeeded } = await import('./lib/db-cloud-sync');
    await restoreDatabaseFromR2IfNeeded();
  }
}
