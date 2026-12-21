import { ZodError } from 'zod';
export class AppError extends Error {
    statusCode;
    code;
    details;
    constructor(statusCode, message, code = 'APP_ERROR', details) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
    }
}
export function asyncHandler(fn) {
    return (req, res, next) => {
        Promise.resolve(fn(req, res, next)).catch(next);
    };
}
export function notFoundHandler(req, res) {
    res.status(404).json({
        error: 'Route not found',
        code: 'NOT_FOUND',
        path: req.originalUrl,
    });
}
export function errorHandler(err, _req, res, _next) {
    if (err instanceof ZodError) {
        res.status(400).json({
            error: 'Validation failed',
            code: 'VALIDATION_ERROR',
            details: err.flatten().fieldErrors,
        });
        return;
    }
    if (err instanceof AppError) {
        res.status(err.statusCode).json({
            error: err.message,
            code: err.code,
            ...(err.details !== undefined ? { details: err.details } : {}),
        });
        return;
    }
    const typed = err;
    if (typed?.statusCode && typed.statusCode >= 400 && typed.statusCode < 600) {
        res.status(typed.statusCode).json({
            error: typed.message || 'Request failed',
            code: typed.code || 'REQUEST_ERROR',
        });
        return;
    }
    console.error('[CodeMate API Error]', err);
    res.status(500).json({
        error: 'An unexpected server error occurred',
        code: 'INTERNAL_SERVER_ERROR',
    });
}
