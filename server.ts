import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { getDb } from './server/db.js';
import { registerRoutes } from './server/routes.js';

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  console.log('Initializing NEUROADAPT PostgreSQL database...');
  await getDb();
  console.log('NEUROADAPT database ready.');

  // Register all backend API routes
  registerRoutes(app);

  // Serve uploads
  app.use('/uploads', express.static(path.resolve(process.cwd(), 'uploads')));

  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(process.cwd(), 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(process.cwd(), 'dist/index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NEUROADAPT server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
