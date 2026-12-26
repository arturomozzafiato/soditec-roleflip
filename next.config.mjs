/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.ROLEFLIP_DEMO === '1' ? '.next-roleflip-demo' : '.next',
  poweredByHeader: false,
  serverExternalPackages: ['unpdf', 'youtube-transcript-plus'],
  devIndicators: false,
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
      'public/lessons/**',
      'tests/**',
      'voice-engine/**',
    ],
  },
};
export default nextConfig;
