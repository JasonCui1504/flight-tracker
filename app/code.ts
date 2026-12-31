"use client";

const CODE_KEY = "flights-code";

export const readCode = () => {
  try {
    return localStorage.getItem(CODE_KEY);
  } catch {
    return null;
  }
};
export const saveCode = (code: string | null) => {
  try {
    if (code) localStorage.setItem(CODE_KEY, code);
    else localStorage.removeItem(CODE_KEY);
  } catch {
    // Private browsing: the code just isn't remembered.
  }
};

/** An answer the site gave on purpose, whose message can be shown. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Calls one of the owner's own endpoints with the access code. */
export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const code = readCode();
  let r: Response;
  let answer: T & { error?: string };
  try {
    r = await fetch(`/api/${path}`, {
      method,
      headers: { ...(code && { "x-flights-code": code }), ...(body !== undefined && { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    answer = await r.json();
  } catch {
    throw new ApiError("Couldn't reach the site. Check your connection and try again.", 0);
  }
  if (!r.ok) throw new ApiError(answer.error ?? "Something went wrong. Try again.", r.status);
  return answer;
}
