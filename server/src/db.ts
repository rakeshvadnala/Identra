import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export function createDb(connectionString: string) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
    // Password hashes never leave the database layer unless a query asks for them explicitly.
    omit: { account: { passwordHash: true }, apiClient: { secretHash: true }, accessToken: { tokenHash: true } },
  });
}

export type Db = ReturnType<typeof createDb>;
/** The client handed to an interactive transaction callback. */
export type Tx = Omit<Db, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;
