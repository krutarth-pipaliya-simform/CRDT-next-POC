import dotenv from "dotenv";
import path from "path";

// Anything that reads a port or a URL imports this first, so the app, the
// stand-ins and the test workers all see the same `.env`.
dotenv.config({ path: path.resolve(__dirname, "../../.env"), quiet: true });
