import { getAuth } from "@/lib/auth/better-auth";

/**
 * Public Better Auth endpoint. The public instance disables every mutation;
 * only session reads such as `/api/auth/get-session` remain available.
 */
export async function GET(request: Request) {
  return getAuth().handler(request);
}

export async function POST(request: Request) {
  return getAuth().handler(request);
}
