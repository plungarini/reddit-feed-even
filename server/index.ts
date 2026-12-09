import { Hono } from 'hono';
import { cors } from 'hono/cors';
import healthRouter from './routes/health';
import previewRouter from './routes/preview';
import tokenRouter from './routes/token';
import widgetRouter from './routes/widget';

const app = new Hono();

app.use('*', cors());

// ─── Routes ──────────────────────────────────────────────────────────────────
app.route('/api/health', healthRouter);
app.route('/api/token', tokenRouter);
app.route('/api/widget', widgetRouter);
app.route('/api/preview', previewRouter);
app.route('/', healthRouter);

export default app;
