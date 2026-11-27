// Lädt .env (falls vorhanden) – muss als ERSTER Import in Einstiegspunkten stehen.
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
