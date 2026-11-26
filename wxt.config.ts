import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  manifestVersion: 3,
  outDir: 'Output',
  zip: { zipSources: false }, // o zip de código-fonte só serve para revisão da loja do Firefox
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: ({ browser }) => ({
    name: 'SaveID',
    description: 'Backup de favoritos e extensões, local ou no Google Drive',
    permissions: ['bookmarks', 'management', 'storage', 'alarms', 'downloads', 'identity', ...(browser === 'firefox' ? [] : ['downloads.ui'])],
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'saveid@saveid.app',
          strict_min_version: '142.0',
          // Favoritos vão para o Google Drive do próprio usuário quando ele escolhe esse destino.
          data_collection_permissions: { required: ['bookmarksInfo'] },
        },
      },
    }),
  }),
});
