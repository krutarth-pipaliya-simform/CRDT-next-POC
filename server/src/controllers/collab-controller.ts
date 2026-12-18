import type { Request, Response } from "express";

import { envConfig } from "../config/env.js";
import { hasBearerSecret } from "../services/collab-auth.js";
import { getCollabMetrics } from "../services/ws-service.js";

/**
 * Lists every open room, and room names carry workspace and document ids, so
 * it answers only to `Authorization: Bearer <COLLAB_SECRET>`.
 */
export function getCollabStats(req: Request, res: Response): void {
    if (!hasBearerSecret(req.get("authorization"), envConfig.collabSecret)) {
        res.status(401).json({ error: "Unauthorized" });
        return;
    }
    const stats = getCollabMetrics();
    res.status(200).json(stats);
}
