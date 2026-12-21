import { which } from "bun";
import { it } from "vitest";

// CI must run these tests. Local development needs no PostgreSQL installation.
const available = ["initdb", "pg_ctl", "psql"].every((command) => which(command));
export const postgresTest = it.skipIf(!process.env.CI && !available);
