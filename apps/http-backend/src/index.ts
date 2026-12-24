import { app } from "./app";

// runs the API by itself. the websocket server also serves it, which is how it
// is deployed
app.listen(Number(process.env.PORT) || 3001);
