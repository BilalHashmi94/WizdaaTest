import { NextResponse } from "next/server";
import { getStore, getDelayMs } from "@/mocks/hcmStore";

/**
 * GET /api/hcm/balances — batch corpus endpoint.
 *
 * Expensive: the `x-hcm-cost: expensive` response header signals to the data
 * layer that this call should not be made on every render or focus event.
 * The mock also adds an artificial delay (default 300 ms) to reinforce that cost.
 */
export async function GET() {
  // Batch corpus is inherently slow — add a realistic base delay even without a flag.
  const flagDelay = getDelayMs();
  const corpusDelay = flagDelay > 0 ? flagDelay : 300;
  await new Promise((r) => setTimeout(r, corpusDelay));

  const store = getStore();
  const cells = Array.from(store.values());
  return NextResponse.json(cells, {
    headers: { "x-hcm-cost": "expensive" },
  });
}
