const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');

const config = require('./src/config');
const db = require('./src/db/database');
const { seedDatabase } = require('./src/db/seed');
const { renderHtmlShell } = require('./src/views/pageRenderer');

const authRoutes = require('./src/routes/auth');
const storeRoutes = require('./src/routes/store');
const cartRoutes = require('./src/routes/cart');
const orderRoutes = require('./src/routes/orders');
const adminRoutes = require('./src/routes/admin');
const seoRoutes = require('./src/routes/seo');

// Ensure upload dir exists & run idempotent DB seed on startup
fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });
seedDatabase({ force: false });

const app = express();
app.set('trust proxy', 1); // Required behind Render's TLS reverse proxy

// Security headers (CSP tuned for Google Fonts, inline theme bootstrap, and local assets)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: config.isProd ? [] : null
    }
  },
  crossOriginEmbedderPolicy: false
}));

// Fast gzip/deflate compression for Core Web Vitals
app.use(compression());

// Body parsers & cookies
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());

// Health check for Render zero-downtime deployment
app.get('/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get();
    return res.json({ status: 'ok', uptime: process.uptime(), service: 'ns-store' });
  } catch (err) {
    return res.status(500).json({ status: 'error', error: err.message });
  }
});

// SEO endpoints (robots.txt, sitemap.xml, IndexNow key)
app.use(seoRoutes);

// Rate limiting
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again shortly.' }
});

const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down briefly.' }
});

app.use('/api/', apiLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/store', storeRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/admin', adminRoutes);

// Unknown API routes return clean JSON 404
app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Serve user-uploaded product/category/blog images
app.use('/uploads', express.static(config.UPLOAD_DIR, {
  maxAge: config.isProd ? '7d' : 0,
  etag: true
}));

// Static frontend assets with caching headers
app.use(express.static(path.join(config.ROOT_DIR, 'public'), {
  index: false,
  maxAge: config.isProd ? '7d' : 0,
  etag: true
}));

// Clean-URL Server-Injected HTML Routes (SEO + SPA navigation)
const spaRouteHandler = (req, res) => {
  res.status(200).type('text/html').send(renderHtmlShell(req));
};

const knownPaths = [
  '/',
  '/shop',
  '/category/:slug',
  '/product/:slug',
  '/blogs',
  '/blog/:slug',
  '/about',
  '/contact',
  '/track-order',
  '/cart',
  '/checkout',
  '/login',
  '/register',
  '/account',
  '/admin',
  '/shipping-returns',
  '/privacy',
  '/terms'
];
for (const routePath of knownPaths) {
  app.get(routePath, spaRouteHandler);
}

// 404 fallback page (returns proper HTTP 404 status for SEO!)
app.use((req, res) => {
  res.status(404).type('text/html').send(renderHtmlShell(req));
});

// Error handler
app.use((err, _req, res, _next) => {
  console.error('[ERROR]', err);
  if (res.headersSent) return;
  res.status(500).json({ error: config.isProd ? 'Internal server error.' : err.message });
});

app.listen(config.PORT, '0.0.0.0', () => {
  console.log(`\n  NS Store running at http://localhost:${config.PORT}`);
  console.log(`  Environment: ${config.NODE_ENV}`);
  console.log(`  Database: ${config.DB_PATH}`);
  console.log(`  Admin Email: ${config.ADMIN_EMAIL}\n`);
});
