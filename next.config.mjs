const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // YouTube refuses to play when it cannot see which site embeds it, so the origin is still sent.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
  { key: 'Permissions-Policy', value: 'microphone=(self), camera=(), geolocation=(), payment=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Without this Next.js makes browsers ask again for every file in public/ on every page.
      ...['lessons', 'fein-avatar', 'brand', 'fonts', 'audio'].map((folder) => ({
        source: `/${folder}/:path*`,
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }],
      })),
    ];
  },
  distDir: process.env.ROLEFLIP_DEMO === '1' ? '.next-roleflip-demo' : '.next',
  poweredByHeader: false,
  serverExternalPackages: ['unpdf', 'youtube-transcript-plus'],
  devIndicators: false,
  // The demo lessons play these files, and lib/course-cover.ts reads the brand images.
  outputFileTracingIncludes: {
    '/*': ['./public/lessons/**/*'],
  },
  outputFileTracingExcludes: {
    '*': [
      '.roleflip-data/**',
      '.roleflip-demo-data/**',
      '.roleflip-preview-data/**',
      '.roleflip-*-data/**',
      '*.tsbuildinfo',
      '.next-roleflip-demo/**',
      '*.zip',
      'docs/**',
      'tests/**',
      'voice-engine/**',
    ],
  },
};
export default nextConfig;
