import { z } from "zod";

const OUTDATED_PAGE =
    "This page is out of date. Copy anything you need, then reload it.";

/**
 * Who the page was opened as; a write is refused when someone else is logged
 * in now. Missing from pages opened before a deploy that added it.
 */
export const pageUserIdSchema = z
    .string({ error: OUTDATED_PAGE })
    .min(1, OUTDATED_PAGE);
