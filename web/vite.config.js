import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';

// Compressed once here, so the server never spends CPU on it. It serves the .br files with preCompressed.
// It reads the files back from disk, because Vite still changes the code after the bundle hooks run.
const compress = {
  name: 'compress',
  apply: 'build',
  writeBundle({ dir }) {
    for (const name of readdirSync(dir, { recursive: true })) {
      if (/\.(js|css|html)$/.test(name)) writeFileSync(join(dir, `${name}.br`), brotliCompressSync(readFileSync(join(dir, name))));
    }
  },
};

export default {
  plugins: [compress],
  build: { rolldownOptions: { input: ['index.html', 'roles.html'].map((page) => join(import.meta.dirname, page)) } },
  // Only for "npm run web:dev": the page and the API share one origin, as they do when deployed.
  // '/api/' keeps its last slash, or it would also catch /api.js.
  server: { proxy: { '/api/': 'http://localhost:3000', '/healthz': 'http://localhost:3000', '/docs': 'http://localhost:3000' } },
};
