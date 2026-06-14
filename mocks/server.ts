/**
 * MSW Node server — used in Vitest tests.
 * Each test file imports this and calls server.listen() / server.resetHandlers() / server.close().
 */
import { setupServer } from "msw/node";
import { handlers } from "./handlers";

export const server = setupServer(...handlers);
