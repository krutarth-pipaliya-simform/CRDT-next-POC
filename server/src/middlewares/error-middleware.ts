import { STATUS_CODES } from "node:http";

import type { NextFunction, Request, Response } from "express";

import { envConfig } from "../config/env.js";
import { handleHttpError } from "../services/http-error.js";

export function notFoundHandler(req: Request, res: Response): void {
    res.status(404).json({
        error: "Not Found",
        message: `Cannot ${req.method} ${req.originalUrl}`,
        timestamp: new Date().toISOString(),
    });
}

export function errorHandler(
    err: Error,
    _req: Request,
    res: Response,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _next: NextFunction,
): void {
    const statusCode = handleHttpError(err);
    const isProduction = envConfig.nodeEnv === "production";

    res.status(statusCode).json({
        error: STATUS_CODES[statusCode],
        message: isProduction ? "An unexpected error occurred." : err.message,
        timestamp: new Date().toISOString(),
    });
}
