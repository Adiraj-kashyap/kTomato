// Only for "npm run web:dev": the page and the API share one origin, as they do when deployed.
// '/api/' keeps its last slash, or it would also catch /api.js.
export default {
  server: { proxy: { '/api/': 'http://localhost:3000', '/healthz': 'http://localhost:3000', '/docs': 'http://localhost:3000' } },
};
