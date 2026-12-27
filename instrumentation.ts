export async function register() {
  if (process.env.NEXT_RUNTIME !== 'edge') {
    const { flushDatabaseOnShutdown, restoreDatabaseFromR2IfNeeded } = await import('./lib/db-cloud-sync');
    flushDatabaseOnShutdown();
    try {
      await restoreDatabaseFromR2IfNeeded();
    } catch (error) {
      // Next.js caches a rejected registration for the lifetime of the process.
      // Database-backed requests can retry the restore after R2 recovers.
      console.error('[db-cloud-sync] Startup restore failed. Requests can retry:', error);
      return;
    }
    if (
      process.env.NEXT_PHASE !== 'phase-production-build' &&
      process.env.ROLEFLIP_DISABLE_AUTO_RESUME !== '1'
    ) {
      const { listCourseJobs } = await import('./lib/course-generator');
      try {
        listCourseJobs(10);
      } catch {
        // ignore if DB not initialized
      }
    }
  }
}
