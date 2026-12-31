import { noStore } from "@/lib/access";
import { forOwner, newViewCode, stopSharing, viewCode } from "@/lib/owner";

export const GET = forOwner(async () => Response.json({ code: await viewCode() }, noStore));

/** Makes a view code. Any earlier one stops working. */
export const POST = forOwner(async () => Response.json({ code: await newViewCode() }, noStore));

export const DELETE = forOwner(async () => {
  await stopSharing();
  return Response.json({ code: null }, noStore);
});
