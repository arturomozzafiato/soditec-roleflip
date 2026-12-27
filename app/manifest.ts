import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'RoleFlip',
    short_name: 'RoleFlip',
    description: 'Học bằng cách giảng lại cho Sâu Fein.',
    lang: 'vi',
    start_url: '/',
    display: 'standalone',
    background_color: '#f4f7fb',
    theme_color: '#0b3b66',
    icons: [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
