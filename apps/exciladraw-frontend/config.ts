/** The drawing server. One process answers the websocket and the HTTP API. */
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8080"

export const SERVER_URL = process.env.NEXT_PUBLIC_API_URL || WS_URL.replace(/^ws/, "http").replace(/\/+$/, "")

// the site passes these on to the server (see next.config.ts). asking the
// server directly would cost a permission check before every request, which
// from far away is as slow as the request itself
export const HTTP_BACKEND = "/api"
