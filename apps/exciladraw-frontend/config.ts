export const WS_URL = process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8080"

// one server answers both the websocket and the HTTP API, so its address is
// only configured once. NEXT_PUBLIC_API_URL is for running the two apart
export const HTTP_BACKEND = process.env.NEXT_PUBLIC_API_URL || WS_URL.replace(/^ws/, "http").replace(/\/+$/, "")
