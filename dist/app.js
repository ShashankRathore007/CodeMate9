import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { allowedCorsOrigins } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import adminRoutes from './routes/admin.routes.js';
import aiRoutes from './routes/ai.routes.js';
import authRoutes from './routes/auth.routes.js';
import contestsRoutes from './routes/contests.routes.js';
import dailyRoutes from './routes/daily.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import healthRoutes from './routes/health.routes.js';
import mentorRoutes from './routes/mentor.routes.js';
import notificationsRoutes from './routes/notifications.routes.js';
import platformsRoutes from './routes/platforms.routes.js';
export function createApp() {
    const app = express();
    app.set('trust proxy', 1);
    app.use(helmet());
    app.use(cors({
        origin: (origin, callback) => {
            if (!origin || allowedCorsOrigins.includes(origin)) {
                callback(null, true);
                return;
            }
            callback(new Error('Origin not allowed by CORS policy'));
        },
        credentials: true,
    }));
    app.use(express.json({ limit: '1mb' }));
    const apiLimiter = rateLimit({
        windowMs: 60 * 1000,
        max: 120,
        standardHeaders: true,
        legacyHeaders: false,
    });
    app.use('/api', apiLimiter);
    app.use('/api/health', healthRoutes);
    app.use('/api/auth', authRoutes);
    app.use('/api/dashboard', dashboardRoutes);
    app.use('/api/daily', dailyRoutes);
    app.use('/api/contests', contestsRoutes);
    app.use('/api/ai', aiRoutes);
    app.use('/api/platforms', platformsRoutes);
    app.use('/api/mentor', mentorRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/notifications', notificationsRoutes);
    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
}
